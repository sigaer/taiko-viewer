"""SQL-only candidate for session validation, revocation and single-use OIDC codes."""

from hashlib import sha256

from da2.db import transaction


class IdentityRepository:
    def __init__(self, conn, run):
        self.conn = conn
        self.run = run

    def _lock(self, cur, token):
        digest = sha256(token.encode()).hexdigest()
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (digest,))
        return digest

    def subject(self, token: str) -> str | None:
        with transaction(self.conn, "identity") as cur:
            digest = self._lock(cur, token)
            cur.execute(
                """SELECT user_id::text FROM identity.live_session
                         WHERE run_id=%s AND session_hash=%s""",
                (self.run, digest),
            )
            result = cur.fetchone()
            return result[0] if result else None

    def revoke(self, token: str) -> bool:
        with transaction(self.conn, "identity") as cur:
            digest = self._lock(cur, token)
            cur.execute(
                """INSERT INTO identity.session_revocation(run_id,session_hash)
                         VALUES(%s,%s) ON CONFLICT DO NOTHING""",
                (self.run, digest),
            )
            return cur.rowcount == 1

    def consume(self, token: str, code: str) -> bool:
        with transaction(self.conn, "identity") as cur:
            digest = self._lock(cur, token)
            cur.execute(
                """INSERT INTO identity.oidc_consumption(run_id,model,id)
                         SELECT run_id,'AuthorizationCode',id FROM identity.live_code
                         WHERE run_id=%s AND session_hash=%s AND id=%s ON CONFLICT DO NOTHING""",
                (self.run, digest, code),
            )
            return cur.rowcount == 1
