export const SCORE_TOKEN_TABLE_SQL = `CREATE TABLE IF NOT EXISTS public_score_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  taiko_id VARCHAR(25) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  token_mask VARCHAR(32) NOT NULL,
  last_used_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_public_score_tokens_taiko_id (taiko_id),
  UNIQUE KEY uniq_public_score_tokens_token_hash (token_hash),
  KEY idx_public_score_tokens_last_used_at (last_used_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
