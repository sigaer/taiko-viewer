import { transaction, type Tx } from './connection.ts';
import { TRAFFIC_SOURCE, summarizeMinute, type TrafficMinute } from '../../utils/admin/traffic-rules.ts';

export async function readTrafficState(sql:Tx,run:string) {
  const [row] = await sql`SELECT state_json FROM admin.web_admin_ingest_state
    WHERE run_id=${run} AND source_key=${TRAFFIC_SOURCE}`;
  return row ? JSON.parse(row.state_json) : null;
}

export function ingestTraffic(action:(sql:Tx,run:string)=>Promise<boolean>) {
  return transaction('admin',async(sql,run)=>{
    const [lock] = await sql`SELECT pg_try_advisory_xact_lock(
      hashtextextended(${run+'/traffic/'+TRAFFIC_SOURCE},0)) AS acquired`;
    return lock.acquired ? action(sql,run) : false;
  });
}

// UTC wall-clock buckets must stay text until the server casts them. Driver date serialization applies the host offset.
export async function readMinute(sql:Tx,run:string,bucket:string):Promise<TrafficMinute|undefined>{
  const [row] = await sql`SELECT extra_json FROM admin.web_admin_access_rollups
    WHERE run_id=${run} AND source_key=${TRAFFIC_SOURCE} AND granularity='minute' AND bucket_start=${bucket}::text::timestamp`;
  return row ? JSON.parse(row.extra_json) : undefined;
}

export async function saveMinute(sql:Tx,run:string,time:string,bucket:TrafficMinute) {
  const summary=summarizeMinute(bucket);
  await sql`INSERT INTO admin.web_admin_access_rollups
      (run_id,partition_key,id,source_key,granularity,bucket_start,metric_count,pv_count,uv_count,home_pv_count,extra_json,created_at,updated_at)
    VALUES (${run},'runtime',nextval('admin.traffic_minute_seq'),${TRAFFIC_SOURCE},'minute',${time}::text::timestamp,
      ${bucket.raw},${summary.pv},${summary.ips.size},${summary.homePv},${JSON.stringify(bucket)},localtimestamp,localtimestamp)
    ON CONFLICT (run_id,source_key,granularity,bucket_start) DO UPDATE SET
      metric_count=excluded.metric_count,pv_count=excluded.pv_count,uv_count=excluded.uv_count,
      home_pv_count=excluded.home_pv_count,extra_json=excluded.extra_json,updated_at=localtimestamp`;
}

export async function checkpoint(sql:Tx,run:string,state:unknown) {
  await sql`INSERT INTO admin.web_admin_ingest_state(run_id,partition_key,source_key,state_json,created_at,updated_at)
    VALUES (${run},'runtime',${TRAFFIC_SOURCE},${JSON.stringify(state)},localtimestamp,localtimestamp)
    ON CONFLICT(run_id,source_key) DO UPDATE SET state_json=excluded.state_json,updated_at=localtimestamp`;
}

export function minutePage(sql:Tx,run:string,cursor:string,end:string){
  return sql`SELECT to_char(bucket_start,'YYYY-MM-DD HH24:MI:SS') AS bucket,extra_json
    FROM admin.web_admin_access_rollups WHERE run_id=${run} AND source_key=${TRAFFIC_SOURCE}
      AND granularity='minute' AND bucket_start>${cursor}::text::timestamp AND bucket_start<${end}::text::timestamp
    ORDER BY bucket_start LIMIT 128`;
}
