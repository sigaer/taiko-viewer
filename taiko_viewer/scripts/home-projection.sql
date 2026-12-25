-- Additive Viewer migration. Run as the DA2 maintenance owner before release.
BEGIN;
SET LOCAL lock_timeout = '2s';
CREATE TABLE IF NOT EXISTS product.web_home_projection (
  run_id uuid NOT NULL, binding_id numeric NOT NULL, user_id numeric NOT NULL,
  stamp text NOT NULL, model text NOT NULL, day date NOT NULL,
  summary jsonb NOT NULL, checkpoint bytea NOT NULL,
  PRIMARY KEY (run_id, binding_id),
  FOREIGN KEY (run_id, binding_id) REFERENCES identity.web_taiko_bindings(run_id,id) ON DELETE CASCADE
);
ALTER TABLE product.web_home_projection OWNER TO da2_product_owner;
ALTER TABLE product.web_home_projection ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS home_scope ON product.web_home_projection;
CREATE POLICY home_scope ON product.web_home_projection FOR ALL TO da2_product_app
  USING (run_id=da2_endpoint.authorized_run() AND run_id=current_setting('taiko.run_id',true)::uuid);
GRANT SELECT, INSERT, UPDATE ON product.web_home_projection TO da2_product_app;

CREATE OR REPLACE FUNCTION identity.viewer_home_source(r uuid,u numeric,b numeric) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT t.taiko_id FROM identity.web_taiko_bindings t JOIN identity.partition p USING(run_id,partition_key)
 WHERE r=da2_endpoint.authorized_run() AND r=current_setting('taiko.run_id',true)::uuid
   AND t.run_id=r AND t.id=b AND t.user_id=u AND t.is_current=1 AND p.status='verified'
   AND NOT EXISTS(SELECT FROM identity.web_taiko_binding_revocations v WHERE v.run_id=r AND v.binding_id=b)
$$;
ALTER FUNCTION identity.viewer_home_source(uuid,numeric,numeric) OWNER TO da2_identity_owner;
REVOKE ALL ON FUNCTION identity.viewer_home_source(uuid,numeric,numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.viewer_home_source(uuid,numeric,numeric) TO da2_score_owner;

-- Same row-version inputs as slim.repository. History-only imports need not
-- move the current head. Never expand snapshot JSON to check freshness.
CREATE OR REPLACE FUNCTION score.viewer_home_stamp(r uuid,u numeric,b numeric) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT md5(concat_ws('/',s.id,s.last_snapshot_key,s.xmin,s.ctid,
   (SELECT md5(string_agg(concat_ws('/',snapshot_key,xmin,ctid),',' ORDER BY snapshot_key))
    FROM da2_slim.score_snapshot WHERE source_id=s.id)))
 FROM da2_slim.score_source s
 WHERE s.id=identity.viewer_home_source(r,u,b) AND s.extra->>'current_present'='true'
   AND s.extra->>'deleted' IS DISTINCT FROM 'true' AND s.extra->>'excluded' IS DISTINCT FROM 'true'
   AND NOT EXISTS(SELECT FROM score.taiko_source_lifecycle l WHERE l.run_id=r AND l.taiko_id=s.id)
$$;
ALTER FUNCTION score.viewer_home_stamp(uuid,numeric,numeric) OWNER TO da2_score_owner;
REVOKE ALL ON FUNCTION score.viewer_home_stamp(uuid,numeric,numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION score.viewer_home_stamp(uuid,numeric,numeric) TO da2_product_app;
COMMIT;
