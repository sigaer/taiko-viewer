ALTER TABLE ugc.ugc_charts ADD COLUMN created_at timestamp, ADD COLUMN updated_at timestamp;
ALTER TABLE ugc.ugc_tags ADD COLUMN created_at timestamp, ADD COLUMN updated_at timestamp;
ALTER TABLE ugc.chart_tag_votes ADD COLUMN updated_at timestamp;
