import { AsyncLocalStorage } from 'node:async_hooks';
import { createConnection } from 'node:net';
import { createError } from 'h3';
import type { BindingRow } from '../../internal/account/binding-read.ts';
import type { ScoreTokenResult } from '../account/score-token.ts';
import { acceptanceTarget } from './acceptance.ts';

type Owner = { userId: number; binding: { id: string; taiko_id: string; source: string }; credential: string };
export type ManualActor = ({kind:"viewer"; userId:number} | {kind:"bot"; identityKey:string}) & {credential:string};
type ManualWrite = { manual: ManualActor; operation: 'edit' | 'rename'; args: { nickname?: string }; binding: { taiko_id: string; source: 'manual' } };
const writes = new AsyncLocalStorage<Owner | ManualWrite>();
export function withManualWrite<T>(manual: ManualActor, taikoId: string, task: () => Promise<T>, nickname?: string) {
  return writes.run({ manual, operation: nickname ? 'rename' : 'edit', args: { nickname },
    binding: { taiko_id: taikoId, source: 'manual' } }, task);
}
export function owner(binding: BindingRow, credential: string): Owner {
  return { userId: binding.user_id, binding: { id: String(binding.id), taiko_id: binding.taiko_id, source: binding.source }, credential };
}
export function withWriteOwner<T>(binding: BindingRow, credential: string, work: () => Promise<T>) {
  return writes.run(owner(binding, credential), work);
}
const unavailable = () => createError({ statusCode: 503, statusMessage: '成绩服务暂不可用，请稍后重试' });

function openChannel(action: string, body: object) {
  const { database, run, pin } = acceptanceTarget();
  if (database !== 'taiko_da2' || !pin || run !== process.env.TAIKO_DA2_INTERNAL_RUN) throw unavailable();
  const data = JSON.stringify({ run, pin, action, body }) + '\n';
  if (Buffer.byteLength(data) > 32768) throw unavailable();
  const socket = createConnection('/run/taiko-da2-account.sock');
  socket.on('connect', () => socket.write(data));
  return socket;
}

export function openScoreWrite(identity: string, lifetime: number) {
  const proof = writes.getStore();
  if (!proof || proof.binding.taiko_id !== identity) throw unavailable();
  return openChannel('write', { ...proof, lifetime });
}

export class RequestNotSent extends Error {}

export function accountRequest<T>(action: string, body: object = {}) {
  return new Promise<T>((resolve, reject) => {
    const socket = openChannel(action, body);
    let data = '';
    socket.setTimeout(180000, () => socket.destroy(unavailable()));
    socket.setEncoding('utf8');
    socket.on('data', part => {
      data += part;
      if (data.length > 16 * 1024 * 1024) socket.destroy(unavailable());
    });
    let connected = false;
    socket.once('connect', () => { connected = true; });
    socket.once('error', () => reject(action === 'sync' && !connected ? new RequestNotSent() : unavailable()));
    socket.once('end', () => {
      try {
        const result = JSON.parse(data);
        if (result.ok === true) resolve(result.value);
        else if ([400, 403, 404, 409, 429, 502, 503].includes(result.status))
          reject(createError({ statusCode: result.status, statusMessage: result.message }));
        else reject(unavailable());
      } catch { reject(unavailable()); }
    });
  });
}
export const wahlapRanking = (path: string) => accountRequest<any>('ranking', { path });
export const wahlapSearch = (keyword: string) => accountRequest<any>('search', { keyword });
export const tokenAction = (binding: BindingRow, credential: string, action: 'issue' | 'revoke' | 'status') =>
  accountRequest<ScoreTokenResult & { available: boolean }>('token', { ...owner(binding, credential), action });
