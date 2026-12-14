CREATE TABLE community.forum_sections (
 run_id uuid,partition_key text NOT NULL,id numeric(20,0),slug text NOT NULL,name text NOT NULL,
 description text,icon text,accent_color text,sort_order integer NOT NULL,
 PRIMARY KEY(run_id,id),UNIQUE(run_id,slug),FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
CREATE TABLE community.forum_threads (
 run_id uuid,partition_key text NOT NULL,id numeric(20,0),section_id numeric(20,0) NOT NULL,status text NOT NULL,
 is_featured boolean NOT NULL,PRIMARY KEY(run_id,id),FOREIGN KEY(run_id,section_id) REFERENCES community.forum_sections,
 FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
CREATE TABLE community.forum_posts (
 run_id uuid,partition_key text NOT NULL,id numeric(20,0),thread_id numeric(20,0) NOT NULL,status text NOT NULL,
 PRIMARY KEY(run_id,id),FOREIGN KEY(run_id,thread_id) REFERENCES community.forum_threads,
 FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT ON community.migration_run,community.partition,community.forum_sections,community.forum_threads,community.forum_posts TO da2_community_app;
GRANT SELECT,INSERT ON community.forum_sections,community.forum_threads,community.forum_posts TO da2_community_loader;
