CREATE TABLE ugc.ugc_charts (
 run_id uuid,partition_key text NOT NULL,chart_id numeric(20,0),song_id integer NOT NULL,difficulty_code integer NOT NULL,
 source_key text NOT NULL,catalog_revision text NOT NULL,status text NOT NULL,
 PRIMARY KEY(run_id,chart_id),FOREIGN KEY(run_id,partition_key) REFERENCES ugc.partition
);
GRANT SELECT ON ugc.migration_run,ugc.partition,ugc.ugc_charts TO da2_ugc_app;
GRANT SELECT,INSERT ON ugc.ugc_charts TO da2_ugc_loader;
