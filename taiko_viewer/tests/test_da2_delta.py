import os
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
from uuid import uuid4

import pytest

pytestmark = pytest.mark.skipif(not os.getenv("DA2_TEST_SOCKET"), reason="private DA2 PostgreSQL required")


def test_extension_replay():
    from da2.db import laboratory
    from da2.engine import Engine
    from da2_identity.delta import EXTENSIONS, SOURCE, scan

    def scalar(t):
        return {'date': date(2026, 12, 14), 'datetime': datetime(2026, 12, 14), 'decimal': Decimal('1.20'),
                'text': 'fixture', 'longtext': 'fixture', 'varchar': 'fixture', 'char': 'fixture'}.get(
                    t.rstrip('?').split('(')[0], 1)

    class Batch:
        def execute(self, query, params):
            assert query.startswith('SELECT * FROM taiko.') and params == ()

        def __iter__(self):
            return iter([self.row])

    batch = Batch()
    with laboratory() as conn:
        for name in EXTENSIONS:
            spec = SOURCE[name]
            batch.description = [(k,) for k in spec['fields']]
            batch.row = tuple(map(scalar, spec['types']))
            engine = Engine(conn, spec['domain'], 'synthetic-viewer', str(uuid4()), 'p512-v1')
            digest = sha256(repr(spec['fields']).encode() + b'\0' + sha256(repr(batch.row).encode()).digest())
            watermark = dict(rows=1, sha256=digest.hexdigest())
            proof = scan(batch, name, watermark, engine)
            assert proof['rows'] == 1 and scan(batch, name, watermark, engine) == proof
            with pytest.raises(ValueError, match='watermark mismatch'):
                scan(batch, name, dict(watermark, rows=0))


def test_document_and_ambiguity():
    from collections import defaultdict
    from da2_identity.core_delta import projection
    from da2_identity.delta import SOURCE

    fields = SOURCE['web_user_accounts']['fields']
    fixture = dict(id=42, username='Alice', email='test@example.invalid', password_hash='fixture',
                   email_verified=1, created_at=datetime(2026, 12, 14), updated_at=datetime(2026, 12, 14))
    seen = defaultdict(set)
    row = tuple(fixture.get(k) for k in fields)
    business, issues = projection('web_user_accounts', fields, [row], seen, 0)
    assert not issues and 'export_line' not in business
    fixture.update(id=43, username='alice', email='other@example.invalid')
    _, conflicts = projection('web_user_accounts', fields, [tuple(fixture.get(k) for k in fields)], seen, 512)
    assert conflicts == [('collation_candidate', 'username/512')]
