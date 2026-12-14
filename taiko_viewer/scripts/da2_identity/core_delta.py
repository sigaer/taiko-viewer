"""Typed source migration with no duplicate raw export and no live authorization."""
from collections import defaultdict
from hashlib import sha256

from da2.engine import Engine, fingerprint
from da2.relations import SCORE_SQL, document, folded, layout, parse
from . import IDENTITY, PRODUCT
from .delta import PAGE, SOURCE, verify_type

GROUPS = {'identity': IDENTITY, 'product': PRODUCT, 'score': SCORE_SQL}


def projection(name, columns, rows, seen, offset):
    spec = SOURCE[name]
    if sorted(c.removesuffix('_document') for c in columns) != sorted(spec['fields']):
        raise ValueError('projection field mismatch')
    result = {name: [], 'document_node': []}
    issues = []
    for i, row in enumerate(rows, offset):
        source = dict(zip(spec['fields'], verify_type(row, spec), strict=True))
        values = []
        for column in columns:
            field = column.removesuffix('_document')
            item = source[field]
            if item is not None and column != field:
                item = document(result['document_node'], f'{name}/{i}/{field}', parse(item))
            if (name, field) in {('web_user_accounts', 'username'), ('web_user_accounts', 'email'),
                                 ('web_taiko_bindings', 'taiko_id')}:
                candidate = folded(item)
                if candidate in seen[field]:
                    issues.append(('collation_candidate', f'{field}/{i}'))
                seen[field].add(candidate)
            values.append(item)
        result[name].append(tuple(values))
    return result, issues


def migrate(cur, conn, marks, apply):
    from da2.db import transaction
    report = {}
    for domain, names in GROUPS.items():
        snapshot = sha256(''.join(t + '/' + marks[t]['sha256'] for t in names).encode()).hexdigest()
        engine = Engine(conn, domain, 'viewer-core', snapshot, 'typed-p512-v1', resume_input=True) if apply else None
        for table in names:
            spec = SOURCE[table]
            if spec['domain'] != domain:
                raise ValueError('wrong target domain')
            if engine:
                columns = [c for c, _ in layout(engine, table)]
            else:
                with transaction(conn, domain, 'loader') as target:
                    target.execute("""SELECT column_name FROM information_schema.columns
                      WHERE table_schema=%s AND table_name=%s AND ordinal_position>2 ORDER BY ordinal_position""",
                                   (domain, table))
                    columns = [r[0] for r in target]
            seen = defaultdict(set)
            count = batches = conflicts = nodes = 0
            order = ','.join('`' + k + '`' for k in spec['primary'])
            hashes = []
            while True:
                cur.execute(f'SELECT * FROM taiko.`{table}` ORDER BY {order} LIMIT {PAGE} OFFSET {count}')
                rows = list(cur)
                if not rows and count:
                    break
                data, issues = projection(table, columns, rows, seen, count)
                hashes.append(fingerprint(data)[1])
                if engine:
                    status = engine.load(f'core/{table}/{batches:08d}', data, issues)
                    if status not in ('verified', 'quarantined'):
                        raise ValueError('core partition failed: ' + table)
                    if status == 'quarantined' and not issues:
                        raise ValueError('unexpected core quarantine')
                count += len(rows)
                nodes += len(data['document_node'])
                conflicts += len(issues)
                batches += 1
                if len(rows) < PAGE:
                    break
            if count != marks[table]['rows']:
                raise ValueError('table count changed')
            report[table] = dict(rows=count, batches=batches, conflicts=conflicts, nodes=nodes,
                                 sha256=sha256(''.join(hashes).encode()).hexdigest())
    return report
