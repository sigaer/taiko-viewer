-- Apply after viewer_account.sql and viewer_binding.sql.
BEGIN;
CREATE SEQUENCE IF NOT EXISTS identity.binding_verification_id_seq;
ALTER SEQUENCE identity.binding_verification_id_seq OWNER TO da2_identity_owner;
SELECT setval('identity.binding_verification_id_seq',greatest(
 (SELECT last_value FROM identity.binding_verification_id_seq),
 (SELECT coalesce(max(id),0) FROM identity.web_taiko_binding_verifications),
 (SELECT coalesce(max(verification_id),0) FROM identity.web_taiko_binding_confirmations))::bigint);
-- Never recycle a retired ID. IDs in historical receipts can exceed the last active binding.
SELECT setval('identity.taiko_binding_id_seq',greatest(
 (SELECT last_value FROM identity.taiko_binding_id_seq),
 (SELECT coalesce(max(id),0) FROM identity.web_taiko_bindings),
 (SELECT coalesce(max(binding_id),0) FROM identity.web_taiko_binding_confirmations),
 (SELECT coalesce(max(binding_id),0) FROM identity.web_taiko_binding_revocations))::bigint);
GRANT USAGE ON SCHEMA product,score TO da2_identity_owner;
GRANT SELECT (run_id,taiko_id) ON score.taiko_source_lifecycle TO da2_identity_owner;

-- Domain cleanup is callable only by the binding owner inside a Viewer transaction.
-- Never give the Viewer role write access to another domain's tables.
CREATE OR REPLACE FUNCTION product.clear_viewer_binding(r uuid,b numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF session_user<>'taiko_viewer' OR r IS DISTINCT FROM current_setting('taiko.run_id')::uuid
 THEN RAISE EXCEPTION 'viewer transaction required'; END IF;
 DELETE FROM product.web_player_goals WHERE run_id=r AND binding_id=b;
 DELETE FROM product.web_growth_measurements WHERE run_id=r AND binding_id=b;
 DELETE FROM product.web_growth_recent_cursors WHERE run_id=r AND binding_id=b;
END $$;
ALTER FUNCTION product.clear_viewer_binding(uuid,numeric) OWNER TO da2_product_owner;
REVOKE ALL ON FUNCTION product.clear_viewer_binding(uuid,numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION product.clear_viewer_binding(uuid,numeric) TO da2_identity_owner;

CREATE OR REPLACE FUNCTION score.clear_viewer_locks(r uuid,u numeric,t text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF session_user<>'taiko_viewer' OR r IS DISTINCT FROM current_setting('taiko.run_id')::uuid
 THEN RAISE EXCEPTION 'viewer transaction required'; END IF;
 DELETE FROM score.web_song_locks WHERE run_id=r AND user_id=u AND taiko_id=t;
END $$;
ALTER FUNCTION score.clear_viewer_locks(uuid,numeric,text) OWNER TO da2_score_owner;
REVOKE ALL ON FUNCTION score.clear_viewer_locks(uuid,numeric,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION score.clear_viewer_locks(uuid,numeric,text) TO da2_identity_owner;

-- Called before external lookup and again under the same owner/source locks
-- used by binding writes. Manual birth and lifecycle reservations survive detach.
CREATE OR REPLACE FUNCTION identity.viewer_binding_target(u numeric,t text)
RETURNS TABLE (binding_id numeric, provider text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid:=da2_endpoint.authorized_run(); target identity.web_taiko_bindings%ROWTYPE;
BEGIN
 IF session_user<>'taiko_viewer' OR r IS NULL OR r IS DISTINCT FROM current_setting('taiko.run_id')::uuid
    OR u IS NULL OR t IS NULL OR t !~ '^[0-9]{1,25}$'
 THEN RAISE EXCEPTION 'invalid viewer binding'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(r::text||'/binding/'||u,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(r::text||'/source/'||t,0));
 PERFORM id FROM identity.web_user_accounts WHERE run_id=r AND id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing owner' USING ERRCODE='TB404'; END IF;
 IF t ~ '^98[0-9]{16}$'
    OR EXISTS(SELECT FROM identity.taiko_manual_accounts WHERE run_id=r AND taiko_id=t)
    OR EXISTS(SELECT FROM identity.taiko_manual_creations WHERE run_id=r AND taiko_id=t)
    OR EXISTS(SELECT FROM score.taiko_source_lifecycle WHERE run_id=r AND taiko_id=t)
 THEN RAISE EXCEPTION 'manual source' USING ERRCODE='TB401'; END IF;
 SELECT * INTO target FROM identity.web_taiko_bindings WHERE run_id=r AND taiko_id=t FOR UPDATE;
 IF FOUND THEN
   IF target.user_id<>u THEN RAISE EXCEPTION 'unowned' USING ERRCODE='TB409'; END IF;
   IF target.manual_account_id IS NOT NULL OR coalesce(target.source,'') NOT IN ('wahlap','hiroba')
   THEN RAISE EXCEPTION 'manual source' USING ERRCODE='TB401'; END IF;
   IF EXISTS (SELECT FROM identity.web_taiko_binding_revocations WHERE run_id=r AND identity.web_taiko_binding_revocations.binding_id=target.id)
   THEN RAISE EXCEPTION 'retired' USING ERRCODE='TB410'; END IF;
 END IF;
 RETURN QUERY SELECT target.id, target.source::text;
END $$;
ALTER FUNCTION identity.viewer_binding_target(numeric,text) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.viewer_binding_target(numeric,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.viewer_binding_target(numeric,text) TO da2_identity_app;

CREATE OR REPLACE FUNCTION identity.prepare_viewer_binding(u numeric,t text,title text,plate integer,ttl integer)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid:=da2_endpoint.authorized_run(); verification numeric;
BEGIN
 PERFORM * FROM identity.viewer_binding_target(u,t);
 IF ttl IS NULL OR ttl<=0 OR ttl>3600000 OR title IS NULL OR plate IS NULL
 THEN RAISE EXCEPTION 'invalid challenge'; END IF;
 DELETE FROM identity.web_taiko_binding_verifications WHERE run_id=r AND user_id=u;
 INSERT INTO identity.web_taiko_binding_verifications(run_id,partition_key,id,user_id,taiko_id,original_title,
  original_titleplate_id,expires_at,created_at) VALUES (r,'runtime',nextval('identity.binding_verification_id_seq'),
  u,t,title,plate,date_trunc('second',localtimestamp+ttl*interval '1 millisecond'),localtimestamp)
 RETURNING id INTO verification;
 RETURN verification;
END $$;
ALTER FUNCTION identity.prepare_viewer_binding(numeric,text,text,integer,integer) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.prepare_viewer_binding(numeric,text,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.prepare_viewer_binding(numeric,text,text,integer,integer) TO da2_identity_app;

-- Compare the original snapshot with the fresh external observation. A replaced
-- challenge, changed owner, expired code or unchanged title cannot create a grant.
CREATE OR REPLACE FUNCTION identity.confirm_viewer_binding(u numeric,t text,v numeric,prior numeric,provider text,
 title text,plate integer,challenge text,verified text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid:=da2_endpoint.authorized_run(); target record; pending identity.web_taiko_binding_verifications%ROWTYPE;
        b numeric;
BEGIN
 SELECT * INTO target FROM identity.viewer_binding_target(u,t);
 SELECT * INTO pending FROM identity.web_taiko_binding_verifications WHERE run_id=r AND user_id=u FOR UPDATE;
 IF pending.id IS DISTINCT FROM v OR pending.taiko_id IS DISTINCT FROM t
   OR pending.expires_at<=clock_timestamp() AT TIME ZONE 'Asia/Shanghai'
   OR target.binding_id IS DISTINCT FROM prior OR target.provider IS DISTINCT FROM provider
   OR title IS NULL OR plate IS NULL OR (pending.original_title=title AND pending.original_titleplate_id=plate)
   OR challenge !~ '^[0-9a-f]{64}$' OR verified !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'changed challenge' USING ERRCODE='TB410'; END IF;
 b:=target.binding_id;
 IF b IS NULL THEN
   IF (SELECT count(*) FROM identity.web_taiko_bindings WHERE run_id=r AND user_id=u)>=128
   THEN RAISE EXCEPTION 'binding limit' USING ERRCODE='TB412'; END IF;
   INSERT INTO identity.web_taiko_bindings(run_id,partition_key,id,user_id,taiko_id,source,is_current,
     verified_title,verified_titleplate_id,mydon_showcase_layout,created_at,updated_at)
   VALUES(r,'runtime',nextval('identity.taiko_binding_id_seq'),u,t,'wahlap',0,title,plate,'nickname',localtimestamp,localtimestamp)
   RETURNING id INTO b;
 END IF;
 UPDATE identity.web_taiko_bindings SET is_current=0,updated_at=localtimestamp WHERE run_id=r AND user_id=u AND is_current=1 AND id<>b;
 UPDATE identity.web_taiko_bindings SET verified_title=title,verified_titleplate_id=plate,is_current=1,updated_at=localtimestamp
   WHERE run_id=r AND user_id=u AND id=b;
 DELETE FROM identity.web_taiko_binding_verifications WHERE run_id=r AND id=v AND user_id=u;
 INSERT INTO identity.web_taiko_binding_confirmations(run_id,partition_key,operation_id,verification_id,user_id,
  binding_id,taiko_id,source,challenge_hash,verified_hash,created_at)
 VALUES(r,'runtime',replace(gen_random_uuid()::text,'-',''),v,u,b,t,coalesce(provider,'wahlap'),challenge,verified,localtimestamp);
END $$;
ALTER FUNCTION identity.confirm_viewer_binding(numeric,text,numeric,numeric,text,text,integer,text,text) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.confirm_viewer_binding(numeric,text,numeric,numeric,text,text,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.confirm_viewer_binding(numeric,text,numeric,numeric,text,text,integer,text,text) TO da2_identity_app;
ALTER TABLE identity.web_taiko_binding_confirmations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS viewer_receipt ON identity.web_taiko_binding_confirmations;
CREATE POLICY viewer_receipt ON identity.web_taiko_binding_confirmations FOR SELECT TO da2_identity_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT SELECT(id) ON identity.web_taiko_binding_verifications TO da2_identity_app;
GRANT SELECT ON identity.web_taiko_binding_confirmations TO da2_identity_app;

CREATE OR REPLACE FUNCTION identity.remove_viewer_binding(u numeric,b numeric,confirmed boolean)
RETURNS TABLE (removed text,remaining integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid:=da2_endpoint.authorized_run(); target identity.web_taiko_bindings%ROWTYPE; next_id numeric;
BEGIN
 IF session_user<>'taiko_viewer' OR r IS NULL OR r IS DISTINCT FROM current_setting('taiko.run_id')::uuid
 THEN RAISE EXCEPTION 'viewer transaction required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(r::text||'/binding/'||u,0));
 PERFORM id FROM identity.web_user_accounts WHERE run_id=r AND id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing user' USING ERRCODE='TB404'; END IF;
 SELECT * INTO target FROM identity.web_taiko_bindings WHERE run_id=r AND user_id=u AND id=b FOR UPDATE;
 IF NOT FOUND THEN
   RETURN QUERY SELECT x.taiko_id::text,x.remaining_count::integer FROM identity.web_taiko_binding_revocations x
    WHERE x.run_id=r AND x.user_id=u AND x.binding_id=b ORDER BY x.created_at DESC,x.operation_id DESC LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'not bound' USING ERRCODE='TB404'; END IF;
   RETURN;
 END IF;
 IF target.source='manual' OR target.manual_account_id IS NOT NULL
 THEN RAISE EXCEPTION 'manual account' USING ERRCODE='TB402'; END IF;
 SELECT count(*)::integer,min(id) INTO remaining,next_id FROM identity.web_taiko_bindings
 WHERE run_id=r AND user_id=u AND id<>b;
 IF remaining=0 AND confirmed IS NOT TRUE THEN RAISE EXCEPTION 'last binding' USING ERRCODE='TB411'; END IF;
 PERFORM product.clear_viewer_binding(r,b);
 PERFORM score.clear_viewer_locks(r,u,target.taiko_id);
 DELETE FROM identity.web_taiko_binding_mydon_showcase_titles WHERE run_id=r AND binding_id=b;
 DELETE FROM identity.web_taiko_bindings WHERE run_id=r AND id=b AND user_id=u;
 IF target.is_current=1 AND next_id IS NOT NULL THEN
   UPDATE identity.web_taiko_bindings SET is_current=1,updated_at=localtimestamp WHERE run_id=r AND user_id=u AND id=next_id;
 END IF;
 removed:=target.taiko_id;
 INSERT INTO identity.web_taiko_binding_revocations(run_id,partition_key,operation_id,user_id,binding_id,taiko_id,
  source,remaining_count,created_at)
 VALUES(r,'runtime',replace(gen_random_uuid()::text,'-',''),u,b,target.taiko_id,target.source,remaining,localtimestamp);
 RETURN NEXT;
END $$;
ALTER FUNCTION identity.remove_viewer_binding(numeric,numeric,boolean) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.remove_viewer_binding(numeric,numeric,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.remove_viewer_binding(numeric,numeric,boolean) TO da2_identity_app;
COMMIT;
