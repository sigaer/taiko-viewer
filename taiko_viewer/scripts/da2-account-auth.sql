-- Apply after the account and Taiko binding ID sequences have been installed.
BEGIN;
CREATE SEQUENCE IF NOT EXISTS identity.email_code_id_seq;
CREATE SEQUENCE IF NOT EXISTS identity.qq_binding_id_seq;
ALTER SEQUENCE identity.email_code_id_seq OWNER TO da2_identity_owner;
ALTER SEQUENCE identity.qq_binding_id_seq OWNER TO da2_identity_owner;
SELECT setval('identity.email_code_id_seq', greatest(
    (SELECT last_value FROM identity.email_code_id_seq),
    (SELECT coalesce(max(id), 0) FROM identity.web_email_verifications),
    (SELECT coalesce(max(id), 0) FROM identity.web_password_resets))::bigint);
SELECT setval('identity.qq_binding_id_seq', greatest(
    (SELECT last_value FROM identity.qq_binding_id_seq),
    (SELECT coalesce(max(id), 0) FROM identity.web_user_qq_bindings))::bigint);
GRANT USAGE ON SEQUENCE identity.email_code_id_seq, identity.qq_binding_id_seq TO da2_identity_app;
GRANT INSERT, UPDATE(password_hash, avatar_key, avatar_url, updated_at)
    ON identity.web_user_accounts TO da2_identity_app;

-- Both code tables were imported with no grants to the application.
DO $$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['web_email_verifications','web_password_resets'] LOOP
    EXECUTE format('ALTER TABLE identity.%I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('DROP POLICY IF EXISTS viewer_code ON identity.%I',rel);
    EXECUTE format('CREATE POLICY viewer_code ON identity.%I TO da2_identity_app
      USING (session_user=''taiko_viewer'' AND run_id=da2_endpoint.authorized_run())
      WITH CHECK (session_user=''taiko_viewer'' AND run_id=da2_endpoint.authorized_run())',rel);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE(consumed_at) ON identity.%I TO da2_identity_app',rel);
  END LOOP;
END $$;

GRANT SELECT(id, updated_at, verify_code_expires_at, verify_attempts), INSERT,
      UPDATE(user_id,qq_number,status,verify_code_hash,verify_code_expires_at,verify_attempts,verified_at,updated_at), DELETE
  ON identity.web_user_qq_bindings TO da2_identity_app;
DROP POLICY IF EXISTS qq_prepare ON identity.web_user_qq_bindings;
CREATE POLICY qq_prepare ON identity.web_user_qq_bindings AS RESTRICTIVE FOR INSERT TO da2_identity_app
  WITH CHECK (session_user='taiko_viewer' AND status='pending' AND verified_at IS NULL);
DROP POLICY IF EXISTS qq_change ON identity.web_user_qq_bindings;
CREATE POLICY qq_change ON identity.web_user_qq_bindings AS RESTRICTIVE FOR UPDATE TO da2_identity_app
  USING (session_user='taiko_viewer')
  WITH CHECK (status IN ('pending','removed'));
DROP POLICY IF EXISTS qq_reuse ON identity.web_user_qq_bindings;
CREATE POLICY qq_reuse ON identity.web_user_qq_bindings AS RESTRICTIVE FOR DELETE TO da2_identity_app
  USING (session_user='taiko_viewer' AND status='removed');

-- Only this identity-owned function can read the principal rows matched by a
-- verified QQ mailbox. The Viewer role cannot read the Bot binding table.
GRANT USAGE ON SCHEMA principal TO da2_identity_owner;
GRANT SELECT(run_id,qq,id,source,is_current,slot_index,row_id) ON principal.bind TO da2_identity_owner;
CREATE OR REPLACE FUNCTION identity.confirm_qq_binding(u numeric, proof text)
RETURNS TABLE(qq_number text, migrated_count integer, skipped_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  r uuid := da2_endpoint.authorized_run();
  pending identity.web_user_qq_bindings%ROWTYPE;
  legacy record;
  current_exists boolean;
  make_current boolean;
BEGIN
  IF session_user <> 'taiko_viewer' OR r IS NULL OR r IS DISTINCT FROM current_setting('taiko.run_id')::uuid
    OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid confirmation scope';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(r::text||'/binding/'||u,0));
  SELECT q.* INTO pending FROM identity.web_user_qq_bindings q
    WHERE q.run_id=r AND q.user_id=u AND q.status='pending' AND q.verify_code_expires_at>localtimestamp
    AND q.verify_attempts<5 FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF pending.verify_code_hash IS DISTINCT FROM proof THEN
    UPDATE identity.web_user_qq_bindings q SET verify_attempts=q.verify_attempts+1, updated_at=localtimestamp
      WHERE q.run_id=r AND q.id=pending.id;
    RETURN;
  END IF;
  UPDATE identity.web_user_qq_bindings q SET status='active', verify_code_hash=NULL,
    verify_code_expires_at=NULL, verify_attempts=0, verified_at=localtimestamp, updated_at=localtimestamp
    WHERE q.run_id=r AND q.id=pending.id;
  qq_number := pending.qq_number;
  migrated_count := 0;
  skipped_count := 0;
  SELECT EXISTS(SELECT FROM identity.web_taiko_bindings b WHERE b.run_id=r AND b.user_id=u AND b.is_current=1)
    INTO current_exists;
  FOR legacy IN SELECT trim(b.id) AS id,b.source,b.is_current FROM principal.bind b
    WHERE b.run_id=r AND b.qq IN (pending.qq_number, 'onebot_v11:'||pending.qq_number)
      AND b.source<>'manual' AND trim(b.id)<>''
    ORDER BY b.is_current DESC,b.slot_index,b.row_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(r::text||'/source/'||legacy.id,0));
    IF (SELECT count(*) FROM identity.web_taiko_bindings WHERE run_id=r AND user_id=u)>=128 THEN
      skipped_count := skipped_count+1;
      CONTINUE;
    END IF;
    make_current := NOT current_exists AND legacy.is_current=1;
    INSERT INTO identity.web_taiko_bindings(run_id,partition_key,id,user_id,taiko_id,source,is_current,
      mydon_showcase_layout,created_at,updated_at)
    VALUES (r,'runtime',nextval('identity.taiko_binding_id_seq'),u,legacy.id,
        CASE WHEN legacy.source='hiroba' THEN 'hiroba' ELSE 'wahlap' END,
        make_current::int,'nickname',localtimestamp,localtimestamp)
    ON CONFLICT(run_id,taiko_id) DO NOTHING;
    IF FOUND THEN
      migrated_count := migrated_count+1;
      current_exists := current_exists OR make_current;
    ELSIF EXISTS(SELECT FROM identity.web_taiko_bindings b
        WHERE b.run_id=r AND b.taiko_id=legacy.id AND b.user_id<>u) THEN
      skipped_count := skipped_count+1;
    END IF;
  END LOOP;
  IF migrated_count>0 AND NOT current_exists THEN
    UPDATE identity.web_taiko_bindings b SET is_current=1,updated_at=localtimestamp
      WHERE b.run_id=r AND b.user_id=u AND b.id=(SELECT min(id) FROM identity.web_taiko_bindings
        WHERE run_id=r AND user_id=u);
  END IF;
  RETURN NEXT;
END $$;
ALTER FUNCTION identity.confirm_qq_binding(numeric,text) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.confirm_qq_binding(numeric,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.confirm_qq_binding(numeric,text) TO da2_identity_app;
COMMIT;
