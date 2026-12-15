export const PROVIDER_TABLES = [
  `CREATE TABLE IF NOT EXISTS web_oidc_provider_objects (
    model VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payload JSON NOT NULL,
    expires_at BIGINT NOT NULL,
    consumed BIGINT DEFAULT NULL,
    grant_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
    uid VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
    user_code VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
    subject VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
    session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
    PRIMARY KEY (model,id), INDEX idx_grant (grant_id), INDEX idx_uid (model,uid),
    INDEX idx_user_code (model,user_code), INDEX idx_expiry (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS web_oidc_provider_consent (
    interaction_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    csrf_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    subject VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at BIGINT NOT NULL, INDEX idx_expiry (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
];
