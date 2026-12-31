import { createHash } from 'node:crypto';
import { createError, isError } from 'h3';
import { numericId, transaction, type Tx } from './connection.ts';

type Title = { title: string; titleplateId: number };
type ReadTitle = (taikoId: string) => Promise<Title>;
const digest = (value: unknown[]) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const errors: Record<string, [number, string]> = {
  TB401: [400, '手动账号请使用认领码绑定'],
  TB402: [400, '手动账号请使用“从 viewer 解绑”或“永久删除”'],
  TB404: [404, '未找到该绑定记录'],
  TB409: [409, '该游戏账号已被其他账号绑定'],
  TB413: [409, 'hiroba-provider-conflict'],
  TB410: [409, '绑定验证记录已变化，请重新开始验证'],
  TB412: [409, '绑定账号数量已达上限'],
  TB411: [409, '这是最后一个绑定 ID，请再次确认后再删除'],
  '23505': [409, '绑定验证记录已变化，请重新开始验证'],
};

function reject(statusCode: number, statusMessage: string): never {
  throw createError({ statusCode, statusMessage });
}
async function write<T>(action: (sql: Tx, run: string) => Promise<T>) {
  try {
    return await transaction('identity', action);
  } catch (err) {
    if (isError(err)) throw err;
    const failure = errors[String((err as { code?: string })?.code)];
    if (failure) return reject(...failure);
    return reject(503, '绑定服务暂不可用，请稍后重试');
  }
}
function validate(user: number, taikoId: string) {
  if (!Number.isSafeInteger(user) || user <= 0) reject(403, '账号归属无效');
  if (!/^[0-9]{1,25}$/.test(taikoId)) reject(400, '鼓众 ID 无效');
}
function titleInfo({ title, titleplateId }: Title) {
  if (typeof title !== 'string' || Buffer.byteLength(title) > 1024 || !Number.isInteger(titleplateId)
      || titleplateId < -2147483648 || titleplateId > 2147483647) reject(503, '绑定服务暂不可用，请稍后重试');
  return { title, titleplateId };
}

export async function prepareHirobaVerification(user: number, taikoId: string, name: string, ttl: number) {
  validate(user, taikoId);
  const verificationId = await write(async sql => {
    const [row] = await sql`SELECT identity.prepare_hiroba_binding(${user},${taikoId},${name},${ttl}) AS id`;
    return numericId(row.id);
  });
  return { verificationId, taikoId, source: 'hiroba', challengeName: name };
}

export async function prepareViewerBindingVerification(user: number, taikoId: string, read: ReadTitle, ttl: number) {
  validate(user, taikoId);
  await write(async sql => {
    const [target] = await sql`SELECT * FROM identity.viewer_binding_target(${user},${taikoId})`;
    if (target?.provider && target.provider !== 'wahlap') reject(...errors.TB413);
  });
  const { title, titleplateId } = titleInfo(await read(taikoId));
  const verificationId = await write(async sql => {
    const [row] = await sql`SELECT identity.prepare_viewer_binding(${user},${taikoId},${title},${titleplateId},${ttl}) AS id`;
    return numericId(row.id);
  });
  return { verificationId, taikoId, source: 'wahlap', originalTitle: title, originalTitleplateId: titleplateId,
    message: `已记录当前称号「${title || '（空）'}」，请前往鼓众广场修改称号后再回来确认。` };
}

// A lost response can be acknowledged only against an unchanged binding and
// its confirmation receipt. Replaying never makes a different binding current.
async function snapshot(sql: Tx, run: string, user: number, taikoId: string) {
  const [target] = await sql`SELECT * FROM identity.viewer_binding_target(${user},${taikoId})`;
  const [pending] = await sql`SELECT id,provider,challenge_name,original_title,original_titleplate_id,
      expires_at AT TIME ZONE 'Asia/Shanghai' AS expires_at, expires_at>localtimestamp AS active
    FROM identity.web_taiko_binding_verifications WHERE run_id=${run} AND user_id=${user} AND taiko_id=${taikoId}`;
  if (pending?.active) {
    const id = numericId(pending.id);
    const original = titleInfo({ title: pending.original_title, titleplateId: Number(pending.original_titleplate_id) });
    const provider = pending.provider;
    if (!['wahlap', 'hiroba'].includes(provider) || (target.provider && target.provider !== provider)) reject(...errors.TB413);
    const challenge = digest([id,user,taikoId,provider,pending.challenge_name,original.title,original.titleplateId,pending.expires_at.getTime()]);
    return { id, original, challenge, target, provider };
  }
  if (!pending && target.binding_id) {
    const [saved] = await sql`SELECT c.verification_id,c.verified_hash,c.challenge_hash,b.verified_title,b.verified_titleplate_id
      FROM identity.web_taiko_binding_confirmations c JOIN identity.web_taiko_bindings b
        ON b.run_id=c.run_id AND b.id=c.binding_id AND b.user_id=c.user_id AND b.taiko_id=c.taiko_id AND b.source=c.source
      WHERE c.run_id=${run} AND c.user_id=${user} AND c.taiko_id=${taikoId}
      ORDER BY c.verification_id DESC LIMIT 1`;
    if (saved && saved.verified_hash === digest([saved.verified_title || '',Number(saved.verified_titleplate_id)])) {
      return { id: numericId(saved.verification_id), receipt: saved };
    }
  }
  return reject(400, '未找到有效的绑定验证记录，请重新开始验证');
}

export async function confirmViewerBindingVerification(user: number, taikoId: string, read: ReadTitle, verificationId?: unknown,
  verifyHiroba?: (taikoId: string, verification: number) => Promise<Title>) {
  validate(user, taikoId);
  const initial = await write((sql, run) => snapshot(sql, run, user, taikoId));
  // Old pages have only the Taiko ID. A newer tab must never confirm a
  // replacement challenge, even if the same player was looked up again.
  if (verificationId !== undefined && String(verificationId) !== String(initial.id)) reject(...errors.TB410);
  if (initial.receipt) return { ok: true };
  // Do not hold any transaction while the external service is consulted.
  const overseas = initial.provider === 'hiroba';
  if (overseas && (!verifyHiroba || verificationId !== initial.id)) reject(...errors.TB410);
  const { title, titleplateId } = titleInfo(overseas ? await verifyHiroba!(taikoId, initial.id) : await read(taikoId));
  if (!overseas && title === initial.original.title && titleplateId === initial.original.titleplateId)
    reject(400, '称号尚未变化，请修改后再确认');
  const verified = digest([title,titleplateId]);
  await write(async (sql, run) => {
    const current = await snapshot(sql, run, user, taikoId);
    if (current.receipt) {
      if (current.receipt.challenge_hash === initial.challenge && current.receipt.verified_hash === verified) return;
      reject(...errors.TB410);
    }
    if (initial.id !== current.id || initial.challenge !== current.challenge) reject(...errors.TB410);
    await sql`SELECT identity.confirm_viewer_binding(${user},${taikoId},${initial.id},${initial.target.binding_id},
      ${initial.provider},${title},${titleplateId},${initial.challenge},${verified})`;
  });
  return { ok: true };
}

export async function removeOrdinaryBinding(user: number, binding: number, force: unknown) {
  return write(async sql => {
    const [row] = await sql`SELECT * FROM identity.remove_viewer_binding(${user},${binding},${force === true})`;
    return { ok: true, removedTaikoId: row.removed, remainingCount: Number(row.remaining) };
  });
}
