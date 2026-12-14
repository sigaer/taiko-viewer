CREATE TABLE annual.web_annual_summary_access (
 run_id uuid,partition_key text,user_id numeric(20,0),enabled boolean NOT NULL,
 feature text NOT NULL,note text,invite_id text,
 PRIMARY KEY(run_id,user_id),FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
CREATE TABLE annual.policy (
 run_id uuid PRIMARY KEY, partition_key text NOT NULL, mode text NOT NULL CHECK(mode IN ('public','invite')),
 pause_generation boolean NOT NULL,pause_rendering boolean NOT NULL,refresh_imports boolean NOT NULL,
 archive_fallback boolean NOT NULL, FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
GRANT SELECT ON annual.web_annual_summary_access,annual.policy,annual.migration_run,annual.partition TO da2_annual_app;
GRANT SELECT,INSERT ON annual.web_annual_summary_access,annual.policy TO da2_annual_loader;
