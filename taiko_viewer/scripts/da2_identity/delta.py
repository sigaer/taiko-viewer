"""Deterministic, bounded Viewer batches. Only verified source watermarks are admissible."""
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re

from da2.engine import Engine, fingerprint
from da2.relations import layout

SOURCE = json.loads(Path(__file__).with_name('source_layout.json').read_text())
EXTENSIONS = tuple(t for t, spec in SOURCE.items() if spec['extension'])
PAGE = 512


def validate(cur):
    cur.execute("""SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE FROM information_schema.columns
        WHERE TABLE_SCHEMA='taiko' ORDER BY TABLE_NAME,ORDINAL_POSITION""")
    observed = list(cur)
    expected = [(t, col, typ.rstrip('?'), 'YES' if typ.endswith('?') else 'NO')
                for t, spec in SOURCE.items() for col, typ in zip(spec['fields'], spec['types'], strict=True)]
    if observed != expected or len(SOURCE) != 88 or len(EXTENSIONS) != 32:
        raise ValueError('Viewer source schema drift')
    cur.execute("""SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.statistics
        WHERE TABLE_SCHEMA='taiko' AND INDEX_NAME='PRIMARY' ORDER BY TABLE_NAME,SEQ_IN_INDEX""")
    if list(cur) != [(t, k) for t, spec in SOURCE.items() for k in spec['primary']]:
        raise ValueError('Viewer source key drift')


def verify_type(row, spec):
    for value, typ in zip(row, spec['types'], strict=True):
        if value is None and typ.endswith('?'):
            continue
        kind = typ.rstrip('?').split('(')[0].split()[0]
        required = {'date': date, 'datetime': datetime, 'decimal': Decimal,
                    'text': str, 'longtext': str, 'mediumtext': str, 'varbinary': bytes, 'json': str, 'varchar': str, 'char': str,
                    'bigint': int, 'int': int, 'tinyint': int, 'smallint': int}[kind]
        if type(value) is not required or (isinstance(value, str) and '\x00' in value):
            raise ValueError('unsupported Viewer scalar')
    return tuple(row)


def scan(cur, name, watermark, engine=None):
    if name not in SOURCE or (engine is not None and name not in EXTENSIONS) or not re.fullmatch('[0-9a-f]{64}', watermark['sha256']):
        raise ValueError('unapproved source table or digest')
    spec = SOURCE[name]
    keys = spec['primary']
    if not keys or not all(re.fullmatch('[a-z_0-9]+', k) for k in [name, *keys]):
        raise ValueError('unsupported key')
    if engine is not None:
        if (engine.domain != spec['domain'] or
                [c for c, _ in layout(engine, name)] != spec['fields']):
            raise ValueError('Viewer target drift')
    order = ','.join('`' + k + '`' for k in keys)
    indices = [spec['fields'].index(k) for k in keys]
    previous, hashes, batches = (), [], []
    while True:
        where = ' WHERE (' + order + ') > (' + ','.join(['%s'] * len(keys)) + ')' if previous else ''
        cur.execute(f'SELECT * FROM taiko.`{name}`{where} ORDER BY {order} LIMIT {PAGE}', previous)
        if [c[0] for c in cur.description] != spec['fields']:
            raise ValueError('column order changed')
        rows = [verify_type(r, spec) for r in cur]
        if not rows and previous:
            break
        hashes.extend(sha256(repr(row).encode()).digest() for row in rows)
        payload = {name: rows}
        batches.append(fingerprint(payload)[1])
        if engine is not None:
            key = f'viewer/{name}/{len(batches):08d}'
            if engine.load(key, payload) != 'verified':
                raise ValueError('Viewer batch failed or quarantined')
        if len(rows) < PAGE:
            break
        previous = tuple(rows[-1][i] for i in indices)
    checksum = sha256(repr(spec['fields']).encode() + b'\0' + b''.join(sorted(hashes))).hexdigest()
    if len(hashes) != watermark['rows'] or checksum != watermark['sha256']:
        raise ValueError('Viewer source watermark mismatch')
    return {'rows': len(hashes), 'batches': len(batches), 'root': sha256(''.join(batches).encode()).hexdigest()}


def process(cur, watermarks, conn=None):
    """Caller owns one consistent read-only MySQL snapshot. Never activates source runs."""
    validate(cur)
    if set(watermarks) != set(SOURCE):
        raise ValueError('incomplete source cut')
    report = {t: scan(cur, t, watermarks[t]) for t in SOURCE}
    if conn is None:
        return report
    for name in EXTENSIONS:
        proof = report[name]
        # Use per-table watermarks. Unchanged tables resume the same run on a later cut.
        engine = Engine(conn, SOURCE[name]['domain'], 'viewer-extension',
                        name + '/' + watermarks[name]['sha256'], 'viewer-p512-v1', resume_input=True)
        if scan(cur, name, watermarks[name], engine) != proof:
            raise ValueError('Viewer batch changed during import')
    return report
