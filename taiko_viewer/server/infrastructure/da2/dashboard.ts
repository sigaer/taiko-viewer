import {dailyActivity} from './activity.ts';
import {createConnection} from 'node:net';
import {transaction} from './connection.ts';
import {countAdminUsers, type UserCountSnapshot} from '../../utils/admin/user-counts.ts';

type Projection = {
  run:string;
  bindings: UserCountSnapshot['botBindings'];
  growth:Record<string,number>;
  uploads: {
    totalUploads:number; uploads24h:number; uploaders24h:number;
    dailyUploads:{day:string; count:number; uploaders:number}[];
  };
};

// The Viewer has no principal or score grants. The Bot exports a bounded
// projection only, without QQ identifiers, history content or account secrets.
// A failed sibling query can release the page-level lock while this socket
// is still serving the request. Keep retries on the same projection.
let projectionPending: Promise<Projection> | undefined;
function readBotStats() {
  return projectionPending ||= fetchBotStats().finally(() => { projectionPending = undefined; });
}

function fetchBotStats() {
  return new Promise<Projection>((resolve,reject)=>{
    const socket=createConnection('/run/taiko-da2-dashboard.sock');
    const chunks:Buffer[]=[];
    let bytes=0;
    socket.setTimeout(20000,()=>socket.destroy(Error('Dashboard worker timeout')));
    socket.once('error',reject);
    socket.on('data',(part:Buffer)=>{
      bytes+=part.length;
      if (bytes>4*1024*1024) return socket.destroy(Error('Dashboard projection too large'));
      chunks.push(part);
    });
    socket.once('end',()=>{
      try {
        const data=JSON.parse(Buffer.concat(chunks).toString('utf8')) as Projection;
        if (!data.run || !Array.isArray(data.bindings) || !Array.isArray(data.uploads.dailyUploads))
          throw Error('Incomplete dashboard projection');
        resolve(data);
      } catch(error) {reject(error);}
    });
  });
}

export async function dashboardStats() {
  const [activity, bot, accounts, commands] = await Promise.all([
    dailyActivity(),
    readBotStats(),
    transaction('identity',async(sql,run)=>{
      const users=await sql`SELECT id::text FROM identity.web_user_accounts WHERE run_id=${run}`;
      const bindings=await sql`SELECT user_id::text,taiko_id,source FROM identity.web_taiko_bindings WHERE run_id=${run}`;
      const newUsers=await sql`SELECT created_at::date::text AS day_key, count(*)::int AS total
        FROM identity.web_user_accounts WHERE run_id=${run} AND created_at>=now()-interval '30 days'
        GROUP BY 1 ORDER BY 1`;
      const newBindings=await sql`SELECT created_at::date::text AS day_key, count(*)::int AS total
        FROM identity.web_taiko_bindings WHERE run_id=${run} AND created_at>=now()-interval '30 days'
        GROUP BY 1 ORDER BY 1`;
      return {run,users,bindings,newUsers,newBindings};
    }),
    transaction('admin',async(sql,run)=>{
      const series=await sql`SELECT source_key, to_char(bucket_start,'YYYY-MM-DD HH24:MI:SS') AS bucket_start,metric_count
        FROM admin.web_admin_access_rollups WHERE run_id=${run} AND granularity='hour'
        AND source_key IN ('taiko_commands_v2:total','taiko_commands_v2:platform:qq_official','taiko_commands_v2:platform:onebot_v11')
        AND bucket_start>=localtimestamp-interval '48 hours' ORDER BY bucket_start`;
      const top=await sql`SELECT source_key,sum(metric_count)::int AS total FROM admin.web_admin_access_rollups
        WHERE run_id=${run} AND granularity='day' AND starts_with(source_key,'taiko_commands_v2:command:')
        AND bucket_start>=localtimestamp-interval '30 days' GROUP BY 1 ORDER BY total DESC LIMIT 10`;
      const [meta]=await sql`SELECT state_json::jsonb->>'statsStartedAt' AS since FROM admin.web_admin_ingest_state
        WHERE run_id=${run} AND source_key='taiko_commands_v2_meta'`;
      const backups=await sql`SELECT target_key,created_at AT TIME ZONE 'Asia/Shanghai' AS stamp,
          extra_data->>'label' AS label FROM admin.web_admin_action_logs
        WHERE run_id=${run} AND target_type='backup' AND action='create'
        ORDER BY created_at DESC,id DESC LIMIT 12`;
      return {series,top,since:meta?.since || null,backups};
    })
  ]);
  if (accounts.run!==bot.run) throw Error('Different dashboard revisions');
  const growth=new Map(Object.entries(bot.growth));
  for(const {day_key,total} of accounts.newBindings) growth.set(day_key,(growth.get(day_key)??0)+total);
  const series=(key:string)=>commands.series.filter(r=>r.source_key==='taiko_commands_v2:'+key)
    .map(r=>({bucket_start:String(r.bucket_start),metric_count:Number(r.metric_count)}));
  return {
    userCounts:countAdminUsers({
      viewerUsers:accounts.users.map(row=>({id:row.id})),
      viewerBindings:accounts.bindings.map(row=>({user_id:row.user_id,taiko_id:row.taiko_id,source:row.source})),
      botBindings:bot.bindings
    }),
    newUserRows: [accounts.newUsers.map(row=>({day_key:String(row.day_key),total:Number(row.total)}))],
    newBindingRows: [Array.from(growth,([day_key,total])=>({day_key,total}))],
    botHourly:series('total'),botHourlyQq:series('platform:qq_official'),botHourlyOnebot:series('platform:onebot_v11'),
    uploadStats:bot.uploads,taikoCommandStatsSince:commands.since,
    topCommands:commands.top.map(r=>({name:String(r.source_key).slice('taiko_commands_v2:command:'.length),count:r.total})),
    activity,backupRows:commands.backups.map(row=>({
      name:row.label || row.target_key,category:'audit',createdAt:row.stamp.toISOString()
    }))
  };
}
