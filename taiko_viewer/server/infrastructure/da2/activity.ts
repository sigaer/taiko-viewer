import {CROSS_NETWORK_SUSPECT} from './visit-classification.ts';
import {transaction} from './connection.ts';
import {identity} from './identity.ts';
import {activityDayKey, shiftDayKey} from '../../services/user-activity/daily-activity.ts';
import {visitKey} from '../../services/user-activity/visit-recorder.ts';
import {shouldMarkVisitorSuspect, visitNetworkKeySource} from '../../services/user-activity/visit-rules.ts';
const DAILY_VISITORS_RETENTION_DAYS = 90;

type AccountDay = {day:string; account:string};
type Visitor = {day:string; device:string; account:string|null; suspect:number};

export function activitySummary(today:string, since:string, accounts:AccountDay[], visits:Visitor[]) {
  if (!since) throw Error('Missing daily visitor history');
  const week = shiftDayKey(today,-6);
  const daily = new Map<string,Set<string>>();
  const weekly = new Set<string>();
  const monthly = new Set<string>();
  function add(day:string, key:string, windowKey=key) {
    const set = daily.get(day) ?? new Set<string>();
    set.add(key);
    daily.set(day,set);
    if (day>=week) weekly.add(windowKey);
    monthly.add(windowKey);
  }
  for (const a of accounts) add(a.day,'u'+a.account);
  // Same attribution as ACTIVITY_WINDOW_SQL. Exact numeric comparison for uint64 ids.
  const owners = new Map<string,string>();
  for (const {device,account} of visits) {
    if (account && BigInt(account)>BigInt(owners.get(device) ?? '0')) owners.set(device,account);
  }
  let suspectDevicesToday=0;
  for (const v of visits) {
    if (v.suspect) {
      if (v.day===today) suspectDevicesToday++;
      continue;
    }
    const key=v.account ? 'u'+v.account : 'd'+v.device;
    const owner=v.account ?? owners.get(v.device);
    add(v.day,key,owner ? 'u'+owner : key);
  }
  const activeOn=(day:string)=>day<since ? null : daily.get(day)?.size ?? 0;
  const logged=[...(daily.get(today) ?? [])].filter(k=>k.startsWith('u')).length;
  return {since,activeOn,days:[...daily.keys()].filter(day=>day>=since).sort(),
    dauToday:activeOn(today),dauYesterday:activeOn(shiftDayKey(today,-1)),
    dauLoggedIn:logged,dauAnonymous:(daily.get(today)?.size ?? 0)-logged,
    wau7d:weekly.size,mau30d:monthly.size,suspectDevicesToday};
}

export async function dailyActivity() {
  const today=activityDayKey();
  const start=shiftDayKey(today,-29);
  const [accounts,visits]=await Promise.all([
    transaction('product',(sql,run)=>sql<AccountDay[]>`SELECT day::text,user_id::text AS account
      FROM product.web_user_daily_activity WHERE run_id=${run} AND day BETWEEN ${start} AND ${today}`),
    transaction('admin',async(sql,run)=>{
      const [meta]=await sql`SELECT min(day)::text AS since FROM admin.web_daily_visitors WHERE run_id=${run}`;
      const rows=await sql<Visitor[]>`SELECT day::text,visitor_key AS device,user_id::text AS account,is_suspect AS suspect
        FROM admin.web_daily_visitors WHERE run_id=${run} AND day BETWEEN ${start} AND ${today}`;
      return {since:meta.since,rows};
    })
  ]);
  return activitySummary(today,visits.since,accounts,visits.rows);
}

let lastPurge='';
export async function recordViewerVisit(device:string,ip:string,token:string,source:string) {
  const account=token ? (await identity.browser(token))?.subject ?? null : null;
  const day=activityDayKey();
  const purge=lastPurge!==day;
  await transaction('admin',async(sql,run)=>{
    const [state]=await sql`SELECT state_json::jsonb->>'salt' AS salt FROM admin.web_admin_ingest_state
      WHERE run_id=${run} AND source_key=${source}`;
    if (!state?.salt) throw Error('Missing traffic salt');
    const visitor=visitKey(state.salt,'device',device);
    const network=visitKey(state.salt,'ip',visitNetworkKeySource(ip || 'unknown'));
    await sql`SET LOCAL lock_timeout='1s'`;
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run+'/visit/'+network},0))`;
    const [others]=await sql`SELECT count(*)::int AS n FROM admin.web_daily_visitors
      WHERE run_id=${run} AND day=${day} AND ip_key=${network} AND visitor_key<>${visitor}`;
    await sql`INSERT INTO admin.web_daily_visitors AS v
        (run_id,partition_key,day,visitor_key,ip_key,user_id,is_suspect,first_seen_at)
      VALUES(${run},'runtime',${day},${visitor},${network},${account},${shouldMarkVisitorSuspect(others.n)?1:0},localtimestamp)
      ON CONFLICT(run_id,day,visitor_key) DO UPDATE SET user_id=coalesce(excluded.user_id,v.user_id),
        is_suspect=CASE WHEN excluded.user_id IS NOT NULL AND v.is_suspect=${CROSS_NETWORK_SUSPECT}
          THEN 0 ELSE v.is_suspect END`;
    if (purge) await sql`DELETE FROM admin.web_daily_visitors
      WHERE run_id=${run} AND day<${shiftDayKey(day,-DAILY_VISITORS_RETENTION_DAYS)}`;
  });
  if (purge) lastPurge=day;
}
