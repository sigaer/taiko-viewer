/** Explicit source authority, including approved developer current-score reads. */
export const SOURCE_SERVICE_GRANT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS taiko_source_service_grants (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  developer_token_id BIGINT UNSIGNED NOT NULL,
  developer_user_id BIGINT UNSIGNED NOT NULL,
  service_name VARCHAR(64) NOT NULL,
  scopes_json TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  principals_json TEXT DEFAULT NULL,
  revision_nonce CHAR(32) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  issued_by_user_id BIGINT UNSIGNED NOT NULL,
  expires_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_source_service_token(developer_token_id),
  KEY idx_source_service_user(developer_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`;

export const SOURCE_SERVICE_GRANT_AUDIT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS taiko_source_service_grant_audit (
  operation_id CHAR(32) NOT NULL PRIMARY KEY,
  developer_token_id BIGINT UNSIGNED NOT NULL,
  operator_user_id BIGINT UNSIGNED NOT NULL,
  service_name VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL,
  scopes_json TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  principals_json TEXT DEFAULT NULL,
  expires_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_source_service_audit_token(developer_token_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`;

export const SOURCE_SERVICE_PRINCIPAL_MIGRATIONS = [
  'ALTER TABLE taiko_source_service_grants ADD COLUMN principals_json TEXT DEFAULT NULL AFTER sources_json',
  'ALTER TABLE taiko_source_service_grant_audit ADD COLUMN principals_json TEXT DEFAULT NULL AFTER sources_json'
];
