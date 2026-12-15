BEGIN;
CREATE TABLE admin.guide_tag_cache (
  run_id uuid NOT NULL, cache_key text NOT NULL, fetched_at timestamptz NOT NULL,
  payload jsonb NOT NULL CHECK(payload ? 'items' AND jsonb_typeof(payload->'items')='array'),
  PRIMARY KEY (run_id,cache_key)
);
ALTER TABLE admin.guide_tag_cache OWNER TO da2_admin_owner;
ALTER TABLE admin.guide_tag_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY viewer_guide_cache ON admin.guide_tag_cache TO da2_admin_app
  USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run())
  WITH CHECK (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT SELECT,INSERT,UPDATE(fetched_at,payload) ON admin.guide_tag_cache TO da2_admin_app;
COMMIT;
