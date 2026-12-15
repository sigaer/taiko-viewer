BEGIN;
-- The existing RLS policies constrain these tables to the caller's accepted run.
DO $$
DECLARE tab text; seq text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['forum_posts','forum_notifications','forum_thread_likes','forum_post_likes','forum_thread_favorites'] LOOP
   seq:=tab||'_id_seq';
   EXECUTE format('CREATE SEQUENCE community.%I',seq);
   EXECUTE format('ALTER SEQUENCE community.%I OWNER TO da2_community_owner',seq);
   EXECUTE format('SELECT setval(%L, coalesce(max(id),0)::bigint+1,false) FROM community.%I','community.'||seq,tab);
   EXECUTE format('GRANT USAGE ON SEQUENCE community.%I TO da2_community_app',seq);
 END LOOP;
END $$;
GRANT INSERT ON community.forum_notifications,community.forum_posts TO da2_community_app;
GRANT INSERT,DELETE ON community.forum_thread_likes,community.forum_post_likes,community.forum_thread_favorites TO da2_community_app;
GRANT UPDATE(status,body_text,content_blocks_json,like_count,updated_at) ON community.forum_posts TO da2_community_app;
GRANT UPDATE(title,summary,cover_image_url,tags_json,content_blocks_json,view_count,reply_count,like_count,latest_post_at)
 ON community.forum_threads TO da2_community_app;
COMMIT;
