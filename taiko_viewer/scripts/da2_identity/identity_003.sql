-- Test repository. Runtime actions are separate from immutable import evidence.
CREATE TABLE identity.session_revocation (
 run_id uuid NOT NULL, session_hash text NOT NULL, revoked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(run_id,session_hash)
);
CREATE TABLE identity.oidc_consumption (
 run_id uuid,model text,id text, consumed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(run_id,model,id),
 FOREIGN KEY(run_id,model,id) REFERENCES identity.web_oidc_provider_objects(run_id,model,id)
);
CREATE VIEW identity.live_session AS
 SELECT s.run_id,s.user_id,encode(sha256(convert_to(s.session_token,'UTF8')),'hex') session_hash
 FROM identity.web_user_sessions s JOIN identity.partition p USING(run_id,partition_key)
 JOIN identity.web_user_accounts a ON a.run_id=s.run_id AND a.id=s.user_id
 JOIN identity.partition u ON u.run_id=a.run_id AND u.partition_key=a.partition_key
 WHERE p.status='verified' AND u.status='verified'
 AND s.expires_at > statement_timestamp() AT TIME ZONE 'Asia/Shanghai'
 AND NOT EXISTS (SELECT FROM identity.session_revocation r
   WHERE r.run_id=s.run_id AND r.session_hash=encode(sha256(convert_to(s.session_token,'UTF8')),'hex'));
CREATE VIEW identity.live_code AS
 SELECT o.run_id,o.id,o.subject,o.session_hash FROM identity.web_oidc_provider_objects o
 JOIN identity.partition p USING(run_id,partition_key)
 JOIN identity.live_session s ON s.run_id=o.run_id AND s.user_id::text=o.subject AND s.session_hash=o.session_hash
 WHERE p.status='verified' AND o.model='AuthorizationCode' AND o.consumed IS NULL
 AND o.expires_at > extract(epoch FROM statement_timestamp())
 AND NOT EXISTS (SELECT FROM identity.oidc_consumption c
    WHERE (c.run_id,c.model,c.id)=(o.run_id,o.model,o.id));
GRANT SELECT ON identity.live_session,identity.live_code TO da2_identity_app;
GRANT INSERT ON identity.session_revocation,identity.oidc_consumption TO da2_identity_app;
