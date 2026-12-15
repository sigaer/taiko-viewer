import { postgresAdapter } from '../../infrastructure/da2/oidc.ts';
import { AsyncLocalStorage } from 'node:async_hooks';

export type SessionBinding = { subject: string; sessionHash: string };
export const authorizationBinding = new AsyncLocalStorage<SessionBinding>();
const boundModels = new Set(['Grant', 'AuthorizationCode', 'AccessToken', 'RefreshToken']);

export function databaseAdapter() {
  return postgresAdapter(boundModels,()=>authorizationBinding.getStore());
}
