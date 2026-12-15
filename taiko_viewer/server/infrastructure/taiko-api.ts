// Resolve runtime overrides before applying the shared external service default.
// Public reads can use a separate endpoint. Management tokens stay on the admin origin.
export const taikoAdminApiBase = (config: { taikoAdminApiBase?: unknown }) =>
  String(config.taikoAdminApiBase || process.env.TAIKO_ADMIN_API_BASE || "http://8.138.33.103:4290").replace(/\/$/, "");

export const taikoPublicApiBase = (config: { taikoApiBase?: unknown; taikoAdminApiBase?: unknown }) =>
  String(config.taikoApiBase || process.env.TAIKO_API_BASE || taikoAdminApiBase(config)).replace(/\/$/, "");
