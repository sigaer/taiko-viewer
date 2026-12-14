"""Non-uniform target layouts. Commit one table and its exact readback together."""
from datetime import timezone
from decimal import Decimal
from hashlib import sha256
import json
from uuid import UUID
from zoneinfo import ZoneInfo

from psycopg2.extras import execute_values
from da2.db import transaction
from da2.engine import Engine, fingerprint
from da2.relations import parse
from .delta import SOURCE, PAGE

TABLES = {
    'principal': ('bind','taiko_bind_identity_state'),
    'community': ('forum_sections','forum_threads','forum_posts','forum_user_profiles',
                  'forum_thread_history','forum_feedback'),
    'annual': ('web_beta_invites','web_beta_participants','web_beta_sessions','web_beta_pending',
               'web_beta_events','web_beta_feedback','web_annual_summary_access'),
    'ugc': ('ugc_charts','ugc_tags','chart_difficulty_votes','chart_tag_votes','chart_tips','chart_tip_helpful'),
    'admin': ('web_admin_action_logs',),
    'product': ('web_developer_applications','web_developer_api_clients','web_taiko_open_api_daily_usage',
                'web_user_daily_activity','web_growth_measurements','web_player_goals'),
}
MAPPING = {'before_data':'before_json','after_data':'after_json','extra_data':'extra_json',
           'metadata':'metadata_json','context_data':'context_json','answers':'answers_json',
           'dimensions':'dimensions_json'}


def fields(cur, domain, name):
    if name not in TABLES[domain]:
        raise ValueError('invalid domain')
    cur.execute("""SELECT column_name,data_type FROM information_schema.columns
                WHERE table_schema=%s AND table_name=%s ORDER BY ordinal_position""", (domain,name))
    return dict(cur)


def cast(item, kind):
    if item is None:
        return item
    if kind == 'boolean':
        if item not in (0,1):
            raise ValueError('non-boolean value')
        return bool(item)
    if kind == 'uuid':
        return str(UUID(item))
    if kind == 'timestamp with time zone':
        return item.replace(tzinfo=ZoneInfo('Asia/Shanghai')).astimezone(timezone.utc)
    if kind == 'double precision':
        if Decimal(str(float(item))) != Decimal(item):
            raise ValueError('lossy decimal')
        return float(item)
    if kind == 'jsonb':
        parse(item)
    return item


def canonical(item):
    if isinstance(item, dict):
        return ['obj',sorted((k,canonical(v)) for k,v in item.items())]
    if isinstance(item, list):
        return ['arr',[canonical(v) for v in item]]
    if isinstance(item, (Decimal,int)) and not isinstance(item,bool):
        return ['num',str(Decimal(item).normalize())]
    return ['value',item]


def checksum(table, columns, rows):
    def values(row):
        for item,kind in zip(row,columns.values(),strict=True):
            if item is not None and kind=='jsonb':
                yield json.dumps(canonical(parse(item)),ensure_ascii=False,separators=(',',':'))
            elif item is not None and kind=='timestamp with time zone':
                yield item.astimezone(timezone.utc)
            else:
                yield item
    return fingerprint({table:(values(row) for row in rows)})


def readback(cur, domain, table, columns, run):
    if table not in TABLES[domain]:
        raise ValueError('invalid source table')
    select = ','.join('"'+key+'"' + ('::text' if kind=='jsonb' else '') for key,kind in columns.items())
    cur.execute(f'SELECT {select} FROM {domain}.{table} WHERE run_id=%s',(run,))
    return checksum(table,columns,cur)


def load(cur, engine, name, columns, data):
    run,domain = engine.run,engine.domain
    key = 'native/'+name
    cur.execute("SELECT set_config('taiko.run_id',%s,true)",(run,))
    expected = checksum(name,columns,data)
    cur.execute(f"""SELECT expected_count,expected_hash,status FROM {domain}.partition
                WHERE run_id=%s AND partition_key=%s FOR UPDATE""",(run,key))
    prior = cur.fetchone()
    if prior is not None and prior != (*expected,'verified'):
        raise ValueError('partition conflict')
    if not prior:
        cur.execute(f"""INSERT INTO {domain}.partition(run_id,partition_key,expected_count,expected_hash,status)
                    VALUES (%s,%s,%s,%s,'loading')""",(run,key,*expected))
        names = ','.join('"'+k+'"' for k in columns)
        execute_values(cur,f'INSERT INTO {domain}.{name} ({names}) VALUES %s',data,page_size=PAGE)
    if readback(cur,domain,name,columns,run) != expected:
        raise ValueError('native readback mismatch')
    if not prior:
        cur.execute(f"""UPDATE {domain}.partition SET imported_count=expected_count,
             actual_hash=expected_hash,status='verified' WHERE run_id=%s AND partition_key=%s""",(run,key))


def migrate_native(source, conn, marks, apply):
    result = {}
    for domain, tables in TABLES.items():
        snapshot = sha256(''.join(t+'/'+marks[t]['sha256'] for t in tables).encode()).hexdigest()
        engine = Engine(conn, domain, 'viewer-native', snapshot, 'typed-native-v1', resume_input=True) if apply else None
        for name in tables:
            try:
                spec = SOURCE[name]
                with transaction(conn, domain, 'loader') as cur:
                    cols = fields(cur,domain,name)
                    keys = {MAPPING.get(k,k) for k in cols} - {'run_id','partition_key'}
                    if keys != set(spec['fields']) or spec['domain'] != domain:
                        raise ValueError('column mismatch')
                    order = ','.join('`'+k+'`' for k in spec['primary'])
                    source.execute(f'SELECT * FROM taiko.`{name}` ORDER BY {order}')
                    data = []
                    for row in source:
                        src = dict(zip(spec['fields'],row,strict=True))
                        src.update(run_id=engine.run if engine else None, partition_key='native/'+name)
                        data.append(tuple(cast(src[MAPPING.get(k,k)],kind) for k,kind in cols.items()))
                    if len(data)!=marks[name]['rows']:
                        raise ValueError('count mismatch')
                    if engine:
                        load(cur,engine,name,cols,data)
                    result[name] = len(data)
            except Exception as exc:
                print('HOLD',name,type(exc).__name__,getattr(exc,'pgcode',None),flush=True)
                raise
    return result
