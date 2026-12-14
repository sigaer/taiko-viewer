import { errors } from 'oidc-provider';
import type { SessionBinding } from '../../services/reverse-oidc/adapter.ts';
import { transaction, type Tx } from './connection.ts';
import { readDocument, writeDocument } from './document.ts';
import { lockSession } from './identity.ts';

async function requireSession(sql: Tx, run: string, binding: SessionBinding) {
  await lockSession(sql, binding.sessionHash);
  const [live] = await sql`SELECT FROM identity.live_session WHERE run_id=${run}
    AND user_id::text=${binding.subject} AND session_hash=${binding.sessionHash}`;
  if (!live) throw new errors.InvalidGrant('Viewer session has been revoked');
}

export const consent = {
  offer(id: string, csrf: string, account: SessionBinding) {
    return transaction('identity', async (sql, run) => {
      await requireSession(sql, run, account);
      const [row] = await sql`INSERT INTO identity.web_oidc_provider_consent AS c
         (run_id,partition_key,interaction_id,csrf_hash,subject,session_hash,expires_at)
         VALUES(${run},'runtime',${id},${csrf},${account.subject},${account.sessionHash},
            floor(extract(epoch from now()))+600)
         ON CONFLICT(run_id,interaction_id) DO UPDATE SET csrf_hash=excluded.csrf_hash
         WHERE c.subject=excluded.subject AND c.session_hash=excluded.session_hash
         AND c.expires_at>extract(epoch from now()) RETURNING csrf_hash`;
      return row?.csrf_hash === csrf;
    });
  },
  take(id: string, csrf: string, account: SessionBinding) {
    return transaction('identity', async (sql, run) => {
      await requireSession(sql, run, account);
      const deleted = await sql`DELETE FROM identity.web_oidc_provider_consent
       WHERE run_id=${run} AND interaction_id=${id} AND csrf_hash=${csrf} AND subject=${account.subject}
       AND session_hash=${account.sessionHash} AND expires_at>extract(epoch from now())`;
      return deleted.count === 1;
    });
  },
};

export function postgresAdapter(bound: Set<string>, current: () => SessionBinding | undefined) {
  return class PostgresProviderAdapter {
    model: string;
    constructor(model: string) {
      this.model = model;
    }
    async upsert(id: string, payload: any, expiresIn: number) {
      if (!Number.isFinite(expiresIn) || expiresIn <= 0) throw Error('Provider expiry required');
      await transaction('identity', async (sql, run) => {
        let binding = current();
        if (payload.grantId) {
          const [grant] = await sql`SELECT session_hash,subject FROM identity.web_oidc_provider_objects
           WHERE run_id=${run} AND model='Grant' AND id=${payload.grantId}
           AND expires_at>extract(epoch from now()) FOR UPDATE`;
          if (!grant?.session_hash) throw new errors.InvalidGrant('Authorization has been revoked');
          binding = { subject: grant.subject, sessionHash: grant.session_hash };
        }
        if (bound.has(this.model) && !binding) throw new errors.InvalidGrant('Viewer session required');
        if (binding) await requireSession(sql, run, binding);
        const [previous] = await sql`SELECT payload_document FROM identity.web_oidc_provider_objects
            WHERE run_id=${run} AND model=${this.model} AND id=${id} FOR UPDATE`;
        const doc = await writeDocument(sql, 'identity', run, JSON.parse(JSON.stringify(payload)));
        const written = await sql`INSERT INTO identity.web_oidc_provider_objects AS o
          (run_id,partition_key,model,id,payload_document,expires_at,grant_id,uid,user_code,subject,session_hash)
          VALUES (${run},'runtime',${this.model},${id},${doc},floor(extract(epoch from now()))+${Math.ceil(expiresIn)},
            ${payload.grantId || null},${payload.uid || null},${payload.userCode || null},${binding?.subject || null},${binding?.sessionHash || null})
          ON CONFLICT(run_id,model,id) DO UPDATE SET partition_key=excluded.partition_key,
          payload_document=excluded.payload_document,
          expires_at=excluded.expires_at,grant_id=excluded.grant_id,uid=excluded.uid,user_code=excluded.user_code,
          session_hash=coalesce(excluded.session_hash,o.session_hash),subject=coalesce(excluded.subject,o.subject)
          WHERE o.consumed IS NULL AND (o.session_hash IS NULL OR excluded.session_hash IS NULL OR
             (o.session_hash=excluded.session_hash AND o.subject=excluded.subject))`;
        if (written.count !== 1) throw new errors.InvalidGrant('Authorization already used or changed');
        if (previous)
          await sql`DELETE FROM identity.document_node WHERE run_id=${run}
          AND partition_key='runtime' AND document_id=${previous.payload_document}`;
      });
    }
    lookup(column: 'id' | 'uid' | 'user_code', value: string) {
      return transaction('identity', async (sql, run) => {
        const [row] = await sql`SELECT o.*,extract(epoch from c.consumed_at)::bigint AS receipt
         FROM identity.web_oidc_provider_objects o
         LEFT JOIN identity.oidc_consumption c ON c.run_id=o.run_id AND c.model=o.model AND c.id=o.id
         WHERE o.run_id=${run} AND o.model=${this.model} AND ${sql('o.' + column)}=${value}
          AND o.expires_at>extract(epoch from now()) AND (o.session_hash IS NULL OR EXISTS
            (SELECT FROM identity.live_session s WHERE s.run_id=o.run_id AND s.session_hash=o.session_hash
              AND s.user_id::text=o.subject)) LIMIT 1 FOR SHARE OF o`;
        if (!row || (bound.has(this.model) && !row.session_hash)) return undefined;
        const payload = await readDocument(sql, 'identity', run, row.partition_key, row.payload_document);
        if (row.consumed != null || row.receipt != null) payload.consumed = Number(row.consumed ?? row.receipt);
        return payload;
      });
    }
    find(id: string) {
      return this.lookup('id', id);
    }
    findByUid(uid: string) {
      return this.lookup('uid', uid);
    }
    findByUserCode(code: string) {
      return this.lookup('user_code', code);
    }
    async consume(id: string) {
      await transaction('identity', async (sql, run) => {
        const [row] = await sql`SELECT session_hash,subject FROM identity.web_oidc_provider_objects
          WHERE run_id=${run} AND model=${this.model} AND id=${id} FOR UPDATE`;
        if (!row?.session_hash) throw new errors.InvalidGrant('Viewer session required');
        await requireSession(sql, run, { sessionHash: row.session_hash, subject: row.subject });
        const result = await sql`UPDATE identity.web_oidc_provider_objects
          SET consumed=floor(extract(epoch from statement_timestamp()))
          WHERE run_id=${run} AND model=${this.model} AND id=${id} AND consumed IS NULL
          AND expires_at>extract(epoch from statement_timestamp()) AND NOT EXISTS
             (SELECT FROM identity.oidc_consumption WHERE run_id=${run} AND model=${this.model} AND id=${id})`;
        if (result.count !== 1) throw new errors.InvalidGrant('Authorization already used or revoked');
      });
    }
    async remove(id: string, grant: boolean) {
      await transaction('identity', async (sql, run) => {
        const predicate = grant
          ? sql`(grant_id=${id} OR (model='Grant' AND id=${id}))`
          : sql`model=${this.model} AND id=${id}`;
        const deleted =
          await sql`DELETE FROM identity.web_oidc_provider_objects WHERE run_id=${run} AND ${predicate}
            RETURNING payload_document`;
        if (deleted.length)
          await sql`DELETE FROM identity.document_node WHERE run_id=${run}
          AND partition_key='runtime' AND document_id IN ${sql(deleted.map((r) => r.payload_document))}`;
      });
    }
    destroy(id: string) {
      return this.remove(id, this.model === 'Grant');
    }
    revokeByGrantId(id: string) {
      return this.remove(id, true);
    }
  };
}
