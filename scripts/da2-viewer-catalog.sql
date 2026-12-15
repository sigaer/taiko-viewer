BEGIN;
CREATE TABLE admin.asset_change (
  run_id uuid NOT NULL, actor_id numeric NOT NULL CHECK (actor_id>0),
  reason text NOT NULL, target text NOT NULL, previous_bytes bytea,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE admin.asset_change OWNER TO da2_admin_owner;
ALTER TABLE admin.asset_change ENABLE ROW LEVEL SECURITY;
CREATE POLICY viewer_restore_point ON admin.asset_change FOR INSERT TO da2_admin_app
 WITH CHECK(session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT INSERT ON admin.asset_change TO da2_admin_app;

GRANT USAGE ON SCHEMA catalog TO da2_admin_app;
CREATE POLICY admin_catalog_read ON catalog.dataset FOR SELECT TO da2_admin_app
 USING(session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND name IN ('song_alias.json','song_data.json','song_data_raw.json','rating_structured_with_ids.json','taiko_goku_onis.json','constants_id_v2.csv'));
CREATE POLICY admin_catalog_publish ON catalog.dataset FOR UPDATE TO da2_admin_app
 USING(session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND name IN ('song_alias.json','song_data.json','song_data_raw.json'));
GRANT SELECT,UPDATE(original_bytes,byte_size,digest,row_count) ON catalog.dataset TO da2_admin_app;
CREATE POLICY admin_catalog_rows ON catalog.item TO da2_admin_app
 USING(session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND name IN ('song_alias.json','song_data.json','song_data_raw.json'));
GRANT SELECT,INSERT,DELETE ON catalog.item TO da2_admin_app;
CREATE POLICY admin_catalog_release ON catalog.release TO da2_admin_app
 USING(session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
CREATE POLICY admin_growth_revision ON catalog.growth_model TO da2_admin_app
 USING(session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT SELECT,UPDATE(revision,created_at) ON catalog.release TO da2_admin_app;
GRANT SELECT,UPDATE(model_revision) ON catalog.growth_model TO da2_admin_app;
-- Same byte order as taiko_bot.offline.fingerprint.growth_digest for the installed v2 model.
CREATE FUNCTION catalog.refresh_growth_model() RETURNS void
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r uuid:=da2_endpoint.authorized_run(); doc bytea; data bytea; label text;
BEGIN
 IF session_user NOT IN ('taiko_viewer','taiko_bot','taiko_worker') OR r IS NULL THEN RAISE EXCEPTION 'invalid catalog writer'; END IF;
 SELECT convert_to('taiko-growth-revision-v2','UTF8')||decode('00','hex')||
   convert_to(artifact_identity,'UTF8')||decode('00','hex') INTO STRICT data
   FROM catalog.growth_model WHERE run_id=r FOR UPDATE;
 FOREACH label IN ARRAY ARRAY['rating_structured_with_ids.json','song_data.json','song_alias.json'] LOOP
   SELECT original_bytes INTO STRICT doc FROM catalog.dataset WHERE run_id=r AND name=label;
   data:=data||convert_to('songs/'||label,'UTF8')||decode('00','hex')||doc;
 END LOOP;
 UPDATE catalog.growth_model SET model_revision=encode(sha256(data),'hex') WHERE run_id=r;
END
$$;
ALTER FUNCTION catalog.refresh_growth_model() OWNER TO da2_catalog_owner;
REVOKE ALL ON FUNCTION catalog.refresh_growth_model() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog.refresh_growth_model() TO da2_admin_app,da2_catalog_owner;
COMMIT;
