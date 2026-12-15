import { createError } from 'h3';
import { PublicationUnavailableError } from '../../infrastructure/taiko-publication/client.ts';

export type PrincipalScope='bind_read'|'bind_write'|'bind_current'|'bind_remove'|'bind_visibility'|'hiroba_bind'|'score_token_issue'|'bind_migrate';
const publicErrors = new WeakSet<Error>();
export const principalFailure = (statusCode: number, statusMessage: string) => {
  const error = createError({ statusCode, statusMessage });
  publicErrors.add(error);
  return error;
};
export const safePrincipalError = (error: unknown) =>
  error instanceof Error && publicErrors.has(error) ? error : new PublicationUnavailableError();
