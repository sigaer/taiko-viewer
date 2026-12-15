import { createHash } from 'node:crypto';
import { createError, getCookie, getHeader, type H3Event } from 'h3';
import { validateSourceServicePolicy, validSourceIdentity } from '../account/source-service-policy.ts';
import { currentScoreScope, withDomainScoreRead } from '../../services/taiko-domain/publication.ts';
import { MANUAL_SOURCE_ID } from '../../internal/account/source-lifecycle.ts';
import { PublicationUnavailableError } from '../taiko-publication/client.ts';
import { numericId, transaction } from './connection.ts';
import { identity } from './identity.ts';
import { readDocument } from './document.ts';

type Scope = 'source_read' | 'history_read';
const inactive = () => createError({statusCode:401, statusMessage:'请登录或使用已授权的访问凭据'});
const denied = () => createError({statusCode:403, statusMessage:'没有访问该账号成绩的权限'});

export async function sourceActor(event: H3Event) {
  const header = getHeader(event, 'authorization');
  if (header === undefined) {
    const session = getCookie(event, 'stv_session');
    if (!session || !/^[a-f0-9]{64}$/.test(session)) throw inactive();
    const owner = await identity.browser(session);
    if (!owner) throw inactive();
    return {userId:numericId(owner.subject), session:owner.sessionHash, tokenId:null, approved:null};
  }
  const bearer = /^Bearer ([A-Za-z0-9_-]{16,256})$/i.exec(header.trim());
  if (!bearer) throw inactive();
  const digest = createHash('sha256').update(bearer[1]!).digest('hex');
  const [row] = await transaction('product', (sql,run) => sql`
    SELECT t.id::text AS token, t.user_id, a.id::text AS approved
    FROM product.web_developer_tokens t LEFT JOIN product.web_developer_applications a
      ON a.run_id=t.run_id AND a.user_id=t.user_id AND a.id=t.application_id AND a.status='approved'
    WHERE t.run_id=${run} AND t.token_hash=${digest} AND t.status='active' AND t.revoked_at IS NULL`);
  if (!row || !await identity.exists(numericId(row.user_id))) throw inactive();
  const userId = numericId(row.user_id);
  // Original Bot credentials are independent of the OAuth v1 client/consent contract.
  const approved = row.approved && await identity.exists(userId, true) ? String(row.approved) : null;
  return {userId, session:null, tokenId:String(row.token), approved};
}

type Actor = Awaited<ReturnType<typeof sourceActor>>;
export function sourcePolicy(actor: Actor) {
  return transaction('identity', async (sql, run) => {
    const [row] = await sql`SELECT * FROM identity.taiko_source_service_grants
      WHERE run_id=${run} AND developer_token_id=${actor.tokenId} AND status='active'
        AND (expires_at IS NULL OR expires_at>localtimestamp)`;
    if (!row) return null;
    if (numericId(row.developer_user_id)!==actor.userId || !/^[A-Za-z0-9_-]{1,64}$/.test(row.service_name)
      || !/^[a-f0-9]{32}$/.test(row.revision_nonce)) throw new PublicationUnavailableError();
    const read = (id:string) => readDocument(sql,'identity',run,row.partition_key,id);
    const policy = validateSourceServicePolicy(await read(row.scopes_json_document),await read(row.sources_json_document));
    return { ...policy, principals:row.principals_json_document ? await read(row.principals_json_document) : null,
      name:row.service_name, revision:row.revision_nonce, id:row.id, expires:row.expires_at };
  });
}

export async function sourceProof(event:H3Event, source:string, scope:Scope) {
  const actor = await sourceActor(event);
  if (MANUAL_SOURCE_ID.test(source)) {
    const [manual] = await transaction('identity',(sql,run)=>sql`
      SELECT FROM identity.taiko_manual_accounts WHERE run_id=${run} AND taiko_id=${source}`);
    if (!manual) throw denied();
  }
  if (actor.approved) return {actor};
  if (actor.tokenId) {
    const grant = await sourcePolicy(actor);
    if (grant && grant.scopes.includes(scope) && (grant.sources==='*' || grant.sources.includes(source))
        && !(scope==='source_read' && grant.name==='approved-developer-scores')) return {actor,grant};
  }
  const rows = await transaction('identity',(sql,run)=>sql`
    SELECT b.id,b.source,b.manual_account_id FROM identity.web_taiko_bindings b
      WHERE b.run_id=${run} AND b.taiko_id=${source} AND b.user_id=${actor.userId}
      AND NOT EXISTS (SELECT FROM identity.web_taiko_binding_revocations v
        WHERE v.run_id=b.run_id AND v.binding_id=b.id) LIMIT 2`);
  const binding = rows[0];
  if (rows.length!==1 || (MANUAL_SOURCE_ID.test(source)
    ? binding.source!=='manual' || binding.manual_account_id!==source
    : !['wahlap','hiroba'].includes(binding.source) || binding.manual_account_id!==null)) throw denied();
  return {actor,binding};
}

export async function readPrivateSource<T>(event:H3Event,input:unknown,scope:Scope,task:()=>Promise<T>) {
  const source = typeof input==='string' ? input.trim() : '';
  if (!validSourceIdentity(source)) throw createError({statusCode:400,statusMessage:'成绩账号标识无效'});
  const initial = JSON.stringify(await sourceProof(event, source, scope));
  const verify = async () => {
    if (JSON.stringify(await sourceProof(event, source, scope))!==initial) throw denied();
  };
  const result = await withDomainScoreRead(source,async()=>{
    await verify();
    const data = await task();
    await verify();
    if (!currentScoreScope(source)?.lease.alive()) throw new PublicationUnavailableError();
    return data;
  });
  await verify();
  return result;
}
