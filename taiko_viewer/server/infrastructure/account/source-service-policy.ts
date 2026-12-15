export const SOURCE_SERVICE_SCOPES = [
  'source_read', 'scores_read_any', 'history_read', 'wahlap_update', 'hiroba_sync',
  'hiroba_credential_status', 'hiroba_bind', 'bind_read', 'bind_write', 'bind_current',
  'bind_remove', 'bind_visibility', 'score_token_issue', 'bind_migrate'
] as const;
export type SourceServiceScope = typeof SOURCE_SERVICE_SCOPES[number];
export const validSourceIdentity = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

export function validateSourceServicePolicy(scopes: unknown, sources: unknown) {
  if (!Array.isArray(scopes) || !scopes.length || scopes.length > SOURCE_SERVICE_SCOPES.length ||
    new Set(scopes).size !== scopes.length || scopes.some(value => !SOURCE_SERVICE_SCOPES.includes(value))) throw new Error('Invalid service scopes');
  if (sources !== '*' && (!Array.isArray(sources) || !sources.length || sources.length > 128 ||
    new Set(sources).size !== sources.length || sources.some(value => !validSourceIdentity(value)))) throw new Error('Invalid service sources');
  return { scopes: Object.freeze([...scopes].sort()) as readonly SourceServiceScope[],
    sources: sources === '*' ? '*' as const : Object.freeze([...sources].sort()) as readonly string[] };
}
