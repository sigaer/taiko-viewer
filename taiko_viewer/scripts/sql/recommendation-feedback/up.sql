CREATE TABLE IF NOT EXISTS web_recommendation_feedback (
  feedback_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  binding_id BIGINT UNSIGNED NOT NULL,
  owner_context CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  batch_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  action_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  frozen JSON NOT NULL,
  created_at CHAR(24) CHARACTER SET ascii NOT NULL,
  UNIQUE KEY feedback_action (user_id,binding_id,owner_context,batch_id,action_id),
  FOREIGN KEY (binding_id) REFERENCES web_taiko_bindings(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES web_user_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS web_recommendation_feedback_events (
  feedback_id CHAR(36) CHARACTER SET ascii NOT NULL,
  revision INT UNSIGNED NOT NULL,
  owner_context CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_digest CHAR(64) CHARACTER SET ascii NOT NULL,
  kind VARCHAR(8) CHARACTER SET ascii NOT NULL,
  state JSON NOT NULL,
  PRIMARY KEY (feedback_id,revision),
  UNIQUE KEY feedback_retry (owner_context,request_key),
  FOREIGN KEY (feedback_id) REFERENCES web_recommendation_feedback(feedback_id) ON DELETE CASCADE
) ENGINE=InnoDB;
