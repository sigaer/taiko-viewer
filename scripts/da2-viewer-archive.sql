BEGIN;

-- The retired campaign does not admit new builds. These are immutable snapshots
-- belonging to summaries already imported by the native Viewer loader.
CREATE TABLE annual.archive_content (
  run_id uuid NOT NULL, summary_id varchar NOT NULL,
  summary_gzip bytea, events_gzip bytea, my_don_png bytea,
  PRIMARY KEY(run_id,summary_id),
  FOREIGN KEY(run_id,summary_id) REFERENCES annual.web_annual_summaries(run_id,id) ON DELETE CASCADE
);
CREATE TABLE annual.archive_distribution (
  run_id uuid PRIMARY KEY REFERENCES annual.migration_run(run_id),
  distribution jsonb NOT NULL
);
ALTER TABLE annual.archive_content OWNER TO da2_annual_owner;
ALTER TABLE annual.archive_distribution OWNER TO da2_annual_owner;
ALTER TABLE annual.archive_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE annual.archive_distribution ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE archive_table text;
BEGIN
 FOREACH archive_table IN ARRAY ARRAY['archive_content','archive_distribution','web_annual_summaries',
       'web_annual_summary_jobs','web_annual_poster_reactions','web_annual_shares','web_annual_posters'] LOOP
  EXECUTE format('CREATE POLICY archive_read ON annual.%I FOR SELECT TO da2_annual_app
    USING (session_user=''taiko_viewer'' AND run_id=da2_endpoint.authorized_run())', archive_table);
 END LOOP;
END $$;
GRANT SELECT ON annual.archive_content,annual.archive_distribution TO da2_annual_app;
GRANT SELECT (run_id,id,user_id,binding_id,version_key,schema_version,data_mode,generated_at,created_at)
 ON annual.web_annual_summaries TO da2_annual_app;
GRANT SELECT (run_id,id,user_id,binding_id,job_type,status,version_key,summary_id,poster_id,
  parameters_json,error_code,error_message,progress_stage,progress_percent,progress_detail,
  started_at,completed_at,created_at,updated_at)
 ON annual.web_annual_summary_jobs TO da2_annual_app;
GRANT SELECT (run_id,id,user_id,status),UPDATE(status,revoked_at,updated_at)
 ON annual.web_annual_shares TO da2_annual_app;
GRANT SELECT (run_id,share_id,user_id),DELETE ON annual.web_annual_posters TO da2_annual_app;
GRANT SELECT (run_id,id),UPDATE(status,updated_at) ON annual.web_annual_poster_reactions TO da2_annual_app;
GRANT DELETE ON annual.web_annual_summaries TO da2_annual_app;

CREATE POLICY archive_owner_revoke ON annual.web_annual_shares FOR UPDATE TO da2_annual_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND user_id::text=current_setting('taiko.archive_owner',true))
 WITH CHECK (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND user_id::text=current_setting('taiko.archive_owner',true) AND status='revoked');
CREATE POLICY archive_owner_posters ON annual.web_annual_posters FOR DELETE TO da2_annual_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND user_id::text=current_setting('taiko.archive_owner',true)
   AND share_id=current_setting('taiko.archive_share',true));
CREATE POLICY archive_remove ON annual.web_annual_summaries FOR DELETE TO da2_annual_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND id=current_setting('taiko.archive_summary',true)
   AND current_setting('taiko.archive_operator',true) IN ('ichika','maru'));
CREATE POLICY archive_moderate ON annual.web_annual_poster_reactions FOR UPDATE TO da2_annual_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND id=current_setting('taiko.archive_reaction',true) AND current_setting('taiko.archive_admin',true)<>'')
 WITH CHECK (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run()
   AND id=current_setting('taiko.archive_reaction',true) AND status IN ('published','hidden'));
COMMIT;
