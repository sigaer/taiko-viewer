-- Source DATETIME is a local wall clock. Preserve document text and exact unsigned IDs.
CREATE TABLE community.forum_moderation_logs (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "thread_id" numeric(20,0) CHECK ("thread_id" >= 0 AND "thread_id" < 18446744073709551616) NOT NULL,
    "operator_user_id" numeric(20,0) CHECK ("operator_user_id" >= 0 AND "operator_user_id" < 18446744073709551616) NOT NULL,
    "action" varchar(32) NOT NULL,
    "reason" varchar(255),
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.forum_moderation_logs TO da2_community_loader;
ALTER TABLE community.forum_moderation_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.forum_moderation_logs TO da2_community_loader USING (true);

CREATE TABLE community.forum_notifications (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "actor_user_id" numeric(20,0) CHECK ("actor_user_id" >= 0 AND "actor_user_id" < 18446744073709551616),
    "type" varchar(16) NOT NULL,
    "title" varchar(120) NOT NULL,
    "body" varchar(255) NOT NULL,
    "message_key" varchar(64),
    "message_params_json" text,
    "thread_id" numeric(20,0) CHECK ("thread_id" >= 0 AND "thread_id" < 18446744073709551616),
    "post_id" numeric(20,0) CHECK ("post_id" >= 0 AND "post_id" < 18446744073709551616),
    "is_read" smallint NOT NULL,
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.forum_notifications TO da2_community_loader;
ALTER TABLE community.forum_notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.forum_notifications TO da2_community_loader USING (true);
GRANT SELECT ON community.forum_notifications TO da2_community_app;
CREATE POLICY active_run ON community.forum_notifications TO da2_community_app
 USING (run_id=current_setting('taiko.run_id')::uuid AND partition_key IN
   (SELECT partition_key FROM community.partition WHERE run_id=current_setting('taiko.run_id')::uuid AND status='verified'));

CREATE TABLE community.forum_post_likes (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "post_id" numeric(20,0) CHECK ("post_id" >= 0 AND "post_id" < 18446744073709551616) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"post_id","user_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.forum_post_likes TO da2_community_loader;
ALTER TABLE community.forum_post_likes ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.forum_post_likes TO da2_community_loader USING (true);
GRANT SELECT ON community.forum_post_likes TO da2_community_app;
CREATE POLICY active_run ON community.forum_post_likes TO da2_community_app
 USING (run_id=current_setting('taiko.run_id')::uuid AND partition_key IN
   (SELECT partition_key FROM community.partition WHERE run_id=current_setting('taiko.run_id')::uuid AND status='verified'));

CREATE TABLE community.forum_thread_favorites (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "thread_id" numeric(20,0) CHECK ("thread_id" >= 0 AND "thread_id" < 18446744073709551616) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"thread_id","user_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.forum_thread_favorites TO da2_community_loader;
ALTER TABLE community.forum_thread_favorites ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.forum_thread_favorites TO da2_community_loader USING (true);
GRANT SELECT ON community.forum_thread_favorites TO da2_community_app;
CREATE POLICY active_run ON community.forum_thread_favorites TO da2_community_app
 USING (run_id=current_setting('taiko.run_id')::uuid AND partition_key IN
   (SELECT partition_key FROM community.partition WHERE run_id=current_setting('taiko.run_id')::uuid AND status='verified'));

CREATE TABLE community.forum_thread_likes (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "thread_id" numeric(20,0) CHECK ("thread_id" >= 0 AND "thread_id" < 18446744073709551616) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"thread_id","user_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.forum_thread_likes TO da2_community_loader;
ALTER TABLE community.forum_thread_likes ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.forum_thread_likes TO da2_community_loader USING (true);
GRANT SELECT ON community.forum_thread_likes TO da2_community_app;
CREATE POLICY active_run ON community.forum_thread_likes TO da2_community_app
 USING (run_id=current_setting('taiko.run_id')::uuid AND partition_key IN
   (SELECT partition_key FROM community.partition WHERE run_id=current_setting('taiko.run_id')::uuid AND status='verified'));

CREATE TABLE community.forum_user_blocks (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "blocked_user_id" numeric(20,0) CHECK ("blocked_user_id" >= 0 AND "blocked_user_id" < 18446744073709551616) NOT NULL,
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"user_id","blocked_user_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.forum_user_blocks TO da2_community_loader;
ALTER TABLE community.forum_user_blocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.forum_user_blocks TO da2_community_loader USING (true);
GRANT SELECT ON community.forum_user_blocks TO da2_community_app;
CREATE POLICY active_run ON community.forum_user_blocks TO da2_community_app
 USING (run_id=current_setting('taiko.run_id')::uuid AND partition_key IN
   (SELECT partition_key FROM community.partition WHERE run_id=current_setting('taiko.run_id')::uuid AND status='verified'));

CREATE TABLE community.forum_user_follows (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "follower_user_id" numeric(20,0) CHECK ("follower_user_id" >= 0 AND "follower_user_id" < 18446744073709551616) NOT NULL,
    "followed_user_id" numeric(20,0) CHECK ("followed_user_id" >= 0 AND "followed_user_id" < 18446744073709551616) NOT NULL,
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"follower_user_id","followed_user_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.forum_user_follows TO da2_community_loader;
ALTER TABLE community.forum_user_follows ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.forum_user_follows TO da2_community_loader USING (true);
GRANT SELECT ON community.forum_user_follows TO da2_community_app;
CREATE POLICY active_run ON community.forum_user_follows TO da2_community_app
 USING (run_id=current_setting('taiko.run_id')::uuid AND partition_key IN
   (SELECT partition_key FROM community.partition WHERE run_id=current_setting('taiko.run_id')::uuid AND status='verified'));

CREATE TABLE community.web_support_ticket_messages (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "ticket_id" numeric(20,0) CHECK ("ticket_id" >= 0 AND "ticket_id" < 18446744073709551616) NOT NULL,
    "author_role" varchar(16) NOT NULL,
    "author_user_id" numeric(20,0) CHECK ("author_user_id" >= 0 AND "author_user_id" < 18446744073709551616) NOT NULL,
    "content" text NOT NULL,
    "mail_status" varchar(16) NOT NULL,
    "mail_error" varchar(255),
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.web_support_ticket_messages TO da2_community_loader;
ALTER TABLE community.web_support_ticket_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.web_support_ticket_messages TO da2_community_loader USING (true);

CREATE TABLE community.web_support_tickets (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "title" varchar(120) NOT NULL,
    "category" varchar(32) NOT NULL,
    "content" text NOT NULL,
    "contact" varchar(255),
    "status" varchar(16) NOT NULL,
    "mail_status" varchar(16) NOT NULL,
    "mail_error" varchar(255),
    "staff_last_read_at" timestamp,
    "user_last_read_at" timestamp,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES community.partition
);
GRANT SELECT,INSERT ON community.web_support_tickets TO da2_community_loader;
ALTER TABLE community.web_support_tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON community.web_support_tickets TO da2_community_loader USING (true);

GRANT UPDATE(is_read) ON community.forum_notifications TO da2_community_app;
CREATE INDEX notification_inbox ON community.forum_notifications(run_id,user_id,is_read,id DESC);
ALTER TABLE community.forum_sections ADD COLUMN "created_at" timestamp;
ALTER TABLE community.forum_sections ADD COLUMN "updated_at" timestamp;
ALTER TABLE community.forum_threads ADD COLUMN "author_user_id" numeric(20,0) CHECK ("author_user_id" >= 0 AND "author_user_id" < 18446744073709551616);
ALTER TABLE community.forum_threads ADD COLUMN "thread_type" varchar(16);
ALTER TABLE community.forum_threads ADD COLUMN "title" varchar(120);
ALTER TABLE community.forum_threads ADD COLUMN "summary" varchar(280);
ALTER TABLE community.forum_threads ADD COLUMN "content_blocks_json" text;
ALTER TABLE community.forum_threads ADD COLUMN "cover_image_url" varchar(1024);
ALTER TABLE community.forum_threads ADD COLUMN "tags_json" text;
ALTER TABLE community.forum_threads ADD COLUMN "song_id" int;
ALTER TABLE community.forum_threads ADD COLUMN "difficulty_type" int;
ALTER TABLE community.forum_threads ADD COLUMN "level" int;
ALTER TABLE community.forum_threads ADD COLUMN "is_pinned" smallint;
ALTER TABLE community.forum_threads ADD COLUMN "is_locked" smallint;
ALTER TABLE community.forum_threads ADD COLUMN "view_count" int;
ALTER TABLE community.forum_threads ADD COLUMN "like_count" int;
ALTER TABLE community.forum_threads ADD COLUMN "reply_count" int;
ALTER TABLE community.forum_threads ADD COLUMN "latest_post_at" timestamp;
ALTER TABLE community.forum_threads ADD COLUMN "created_at" timestamp;
ALTER TABLE community.forum_threads ADD COLUMN "updated_at" timestamp;
ALTER TABLE community.forum_posts ADD COLUMN "author_user_id" numeric(20,0) CHECK ("author_user_id" >= 0 AND "author_user_id" < 18446744073709551616);
ALTER TABLE community.forum_posts ADD COLUMN "parent_post_id" numeric(20,0) CHECK ("parent_post_id" >= 0 AND "parent_post_id" < 18446744073709551616);
ALTER TABLE community.forum_posts ADD COLUMN "root_post_id" numeric(20,0) CHECK ("root_post_id" >= 0 AND "root_post_id" < 18446744073709551616);
ALTER TABLE community.forum_posts ADD COLUMN "floor_no" int;
ALTER TABLE community.forum_posts ADD COLUMN "body_text" text;
ALTER TABLE community.forum_posts ADD COLUMN "content_blocks_json" text;
ALTER TABLE community.forum_posts ADD COLUMN "like_count" int;
ALTER TABLE community.forum_posts ADD COLUMN "created_at" timestamp;
ALTER TABLE community.forum_posts ADD COLUMN "updated_at" timestamp;
ALTER TABLE community.forum_user_profiles ADD COLUMN "role" varchar(16);
ALTER TABLE community.forum_user_profiles ADD COLUMN "signature" varchar(255);
ALTER TABLE community.forum_user_profiles ADD COLUMN "reputation" int;
ALTER TABLE community.forum_user_profiles ADD COLUMN "created_at" timestamp;
-- New legacy moderator fields must not inherit broad profile-write privileges.
REVOKE INSERT,UPDATE ON community.forum_user_profiles FROM da2_community_app;
GRANT INSERT(run_id,partition_key,user_id,record_history_enabled),
 UPDATE(record_history_enabled,updated_at) ON community.forum_user_profiles TO da2_community_app;
ALTER TABLE community.forum_notifications ADD CHECK (is_read IN (0,1));
