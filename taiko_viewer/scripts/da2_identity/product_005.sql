CREATE TABLE product.web_developer_api_clients(
 run_id uuid REFERENCES product.migration_run,client_id text,application_id numeric(20,0) NOT NULL,
 owner_user_id numeric(20,0) NOT NULL,status text NOT NULL,
 PRIMARY KEY(run_id,client_id), UNIQUE(run_id,application_id)
);
CREATE TABLE product.web_developer_applications(
 run_id uuid REFERENCES product.migration_run,id numeric(20,0),user_id numeric(20,0) NOT NULL,status text NOT NULL,
 PRIMARY KEY(run_id,id)
);
CREATE TABLE product.web_taiko_open_api_daily_usage(
 run_id uuid REFERENCES product.migration_run,ip_address text,api_name text,day_key date,
 request_count integer NOT NULL CHECK(request_count>=0),PRIMARY KEY(run_id,ip_address,api_name,day_key)
);
GRANT SELECT ON product.web_developer_api_clients,product.web_developer_applications TO da2_product_app;
GRANT INSERT ON product.web_developer_api_clients,product.web_developer_applications TO da2_product_loader;
GRANT SELECT,INSERT,UPDATE ON product.web_taiko_open_api_daily_usage TO da2_product_app;
