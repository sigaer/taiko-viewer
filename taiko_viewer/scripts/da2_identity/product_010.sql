ALTER TABLE product.web_developer_api_clients ADD COLUMN display_name varchar(80), ADD COLUMN created_at timestamp(3);
ALTER TABLE product.web_developer_applications ADD COLUMN reply_email varchar(255), ADD COLUMN reason text,
 ADD COLUMN image_urls_json text, ADD COLUMN review_note text, ADD COLUMN reviewed_by_user_id numeric(20,0),
 ADD COLUMN reviewed_at timestamp, ADD COLUMN created_at timestamp, ADD COLUMN updated_at timestamp;
ALTER TABLE product.web_growth_measurements ADD COLUMN created_at timestamp(3);
ALTER TABLE product.web_player_goals ADD COLUMN active_binding_id numeric(20,0);
ALTER TABLE product.web_taiko_open_api_daily_usage ADD COLUMN id numeric(20,0),
 ADD COLUMN created_at timestamp, ADD COLUMN updated_at timestamp, ADD UNIQUE(run_id,id);
GRANT SELECT,INSERT ON product.web_user_daily_activity, product.web_taiko_open_api_daily_usage TO da2_product_loader;
GRANT SELECT ON product.web_developer_api_clients,product.web_developer_applications TO da2_product_loader;
