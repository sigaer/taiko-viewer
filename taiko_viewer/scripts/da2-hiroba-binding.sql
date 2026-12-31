-- Apply once after da2-account-bindings.sql. Existing challenges were issued by Wahlap.
-- A Viewer session can start a challenge, but only the Bot service can attest a
-- fresh, public observation of the exact card and the temporary Donder name.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
 IF current_database()='taiko_da2' AND (current_setting('cluster_name')<>'taiko-da2'
    OR inet_server_addr() IS NOT NULL OR session_user<>'taiko_db_admin')
    OR current_database()<>'taiko_da2' AND current_database() !~ '^da2_[a-z0-9_]+_test$'
 THEN RAISE EXCEPTION 'unexpected binding migration target'; END IF;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid='identity.confirm_viewer_binding(numeric,text,numeric,numeric,text,text,integer,text,text)'::regprocedure
   AND md5(prosrc)='54877330c069555a405271cfba7d20db' AND pg_get_userbyid(proowner)='da2_identity_owner')
 THEN RAISE EXCEPTION 'unexpected binding function revision'; END IF;
END $$;

ALTER TABLE identity.web_taiko_binding_verifications
 ADD COLUMN provider text NOT NULL DEFAULT 'wahlap',
 ADD COLUMN challenge_name text,
 ADD COLUMN observed_title varchar(255),
 ADD COLUMN observed_session text,
 ADD CONSTRAINT viewer_challenge_provider CHECK (
  (provider='wahlap' AND challenge_name IS NULL AND observed_title IS NULL AND observed_session IS NULL)
  OR (provider='hiroba' AND taiko_id ~ '^[0-9]{12}$' AND challenge_name IS NOT NULL
      AND challenge_name ~ '^[ぁ-ゖ]{5}$' AND ((observed_session IS NULL AND observed_title IS NULL)
      OR (observed_session IS NOT NULL AND observed_session ~ '^[a-f0-9]{64}$' AND observed_title IS NOT NULL)))
 ) NOT VALID;
GRANT SELECT(provider,challenge_name) ON identity.web_taiko_binding_verifications TO da2_identity_app;

CREATE FUNCTION identity.prepare_hiroba_binding(u numeric,t text,n text,ttl integer)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid:=da2_endpoint.authorized_run(); v numeric; target record;
BEGIN
 SELECT * INTO target FROM identity.viewer_binding_target(u,t);
 IF t !~ '^[0-9]{12}$' OR t = '000000000000' OR n IS NULL OR n !~ '^[ぁ-ゖ]{5}$'
    OR (target.binding_id IS NOT NULL AND target.provider IS DISTINCT FROM 'hiroba')
 THEN RAISE EXCEPTION 'unexpected provider' USING ERRCODE='TB413'; END IF;
 -- Keep the same owner locks, expiry and single pending challenge per account.
 v:=identity.prepare_viewer_binding(u,t,'',-1,ttl);
 UPDATE identity.web_taiko_binding_verifications SET provider='hiroba',challenge_name=n
  WHERE run_id=r AND user_id=u AND id=v;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing verification' USING ERRCODE='TB410'; END IF;
 RETURN v;
END $$;
ALTER FUNCTION identity.prepare_hiroba_binding(numeric,text,text,integer) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.prepare_hiroba_binding(numeric,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.prepare_hiroba_binding(numeric,text,text,integer) TO da2_identity_app;

CREATE FUNCTION identity.observe_hiroba_binding(u numeric,h text,t text,v numeric,n text,observed text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid:=da2_endpoint.authorized_run(); expected text;
BEGIN
 IF session_user<>'taiko_bot' OR r IS NULL OR r IS DISTINCT FROM current_setting('taiko.run_id')::uuid
   OR u IS NULL OR h IS NULL OR h !~ '^[a-f0-9]{64}$' OR t IS NULL OR t !~ '^[0-9]{12}$'
 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(h,0));
 IF NOT EXISTS(SELECT FROM identity.live_session WHERE run_id=r AND user_id=u AND session_hash=h)
 THEN RETURN false; END IF;
 SELECT challenge_name INTO expected FROM identity.web_taiko_binding_verifications
 WHERE run_id=r AND user_id=u AND id=v AND taiko_id=t AND provider='hiroba'
  AND expires_at>clock_timestamp() AT TIME ZONE 'Asia/Shanghai' FOR UPDATE;
 IF NOT FOUND OR expected IS NULL THEN RETURN false; END IF;
 -- Preflight checks the session and challenge before an external request.
 IF n IS NULL AND observed IS NULL THEN RETURN true; END IF;
 IF n IS DISTINCT FROM expected OR observed IS NULL OR char_length(observed)>255 THEN RETURN false; END IF;
 UPDATE identity.web_taiko_binding_verifications SET observed_title=observed, observed_session=h
 WHERE run_id=r AND user_id=u AND id=v;
 RETURN FOUND;
END $$;
ALTER FUNCTION identity.observe_hiroba_binding(numeric,text,text,numeric,text,text) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.observe_hiroba_binding(numeric,text,text,numeric,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.observe_hiroba_binding(numeric,text,text,numeric,text,text) TO da2_principal_app;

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
   OR target.binding_id IS DISTINCT FROM prior
   OR (target.binding_id IS NOT NULL AND target.provider IS DISTINCT FROM pending.provider)
   OR coalesce(provider,'wahlap') IS DISTINCT FROM pending.provider
   OR title IS NULL OR plate IS NULL
   OR (pending.provider='wahlap' AND pending.original_title=title AND pending.original_titleplate_id=plate)
   OR (pending.provider='hiroba' AND (plate<>0 OR pending.observed_title IS DISTINCT FROM title
       OR NOT EXISTS(SELECT FROM identity.live_session WHERE run_id=r AND user_id=u
                     AND session_hash=pending.observed_session)))
   OR challenge !~ '^[0-9a-f]{64}$' OR verified !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'changed challenge' USING ERRCODE='TB410'; END IF;
 b:=target.binding_id;
 IF b IS NULL THEN
   IF (SELECT count(*) FROM identity.web_taiko_bindings WHERE run_id=r AND user_id=u)>=128
   THEN RAISE EXCEPTION 'binding limit' USING ERRCODE='TB412'; END IF;
   INSERT INTO identity.web_taiko_bindings(run_id,partition_key,id,user_id,taiko_id,source,is_current,
     verified_title,verified_titleplate_id,mydon_showcase_layout,created_at,updated_at)
   VALUES(r,'runtime',nextval('identity.taiko_binding_id_seq'),u,t,pending.provider,0,title,plate,'nickname',localtimestamp,localtimestamp)
   RETURNING id INTO b;
 END IF;
 UPDATE identity.web_taiko_bindings SET is_current=0,updated_at=localtimestamp WHERE run_id=r AND user_id=u AND is_current=1 AND id<>b;
 UPDATE identity.web_taiko_bindings SET verified_title=title,verified_titleplate_id=plate,is_current=1,updated_at=localtimestamp
   WHERE run_id=r AND user_id=u AND id=b;
 DELETE FROM identity.web_taiko_binding_verifications WHERE run_id=r AND id=v AND user_id=u;
 INSERT INTO identity.web_taiko_binding_confirmations(run_id,partition_key,operation_id,verification_id,user_id,
  binding_id,taiko_id,source,challenge_hash,verified_hash,created_at)
 VALUES(r,'runtime',replace(gen_random_uuid()::text,'-',''),v,u,b,t,pending.provider,challenge,verified,localtimestamp);
END $$;
ALTER FUNCTION identity.confirm_viewer_binding(numeric,text,numeric,numeric,text,text,integer,text,text) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.confirm_viewer_binding(numeric,text,numeric,numeric,text,text,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.confirm_viewer_binding(numeric,text,numeric,numeric,text,text,integer,text,text) TO da2_identity_app;
COMMIT;
