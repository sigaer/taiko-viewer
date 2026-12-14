BEGIN;
DO $$
DECLARE d text; r uuid := '181e78fa-0701-49dc-9db5-6444ccbdb9d6';
BEGIN
 IF current_database()<>'da2_final_test' THEN RAISE EXCEPTION 'test only'; END IF;
 FOREACH d IN ARRAY ARRAY['identity','community','product','score','admin'] LOOP
   EXECUTE format('INSERT INTO %I.schema_history(version,checksum) VALUES(1,repeat(''a'',64))',d);
   EXECUTE format('INSERT INTO %I.migration_run(run_id,source_system,source_snapshot,mapping_version,schema_version) VALUES($1,''runtime'',$1,''business-1'',1)',d) USING r;
   EXECUTE format('INSERT INTO %I.partition(run_id,partition_key,expected_count,expected_hash,actual_hash,status) VALUES($1,''runtime'',0,''runtime'',''runtime'',''verified'')',d) USING r;
 END LOOP;
 INSERT INTO identity.web_user_accounts(run_id,partition_key,id,username,email,password_hash,email_verified,created_at,updated_at)
 SELECT r,'runtime',i,'usr'||i,i||'@example.invalid','invalid',1,now(),now() FROM generate_series(11,13) i;
 INSERT INTO identity.web_taiko_bindings(run_id,partition_key,id,user_id,taiko_id,source,is_current,mydon_showcase_layout,created_at,updated_at,verified_title)
 VALUES(r,'runtime',15,11,'99000000001','wahlap',1,'full',now(),now(),'QA');
 INSERT INTO product.web_developer_applications(run_id,id,user_id,status) VALUES(r,10,12,'approved');
END $$;
CREATE OR REPLACE FUNCTION da2_endpoint.authorized_run() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT current_setting('taiko.run_id')::uuid $$;
INSERT INTO product.web_developer_tokens(run_id,partition_key,id,user_id,application_id,token_hash,token_mask,status,issued_at,created_at,updated_at)
VALUES('181e78fa-0701-49dc-9db5-6444ccbdb9d6','runtime',16,12,10,repeat('a',64),'test','active',now(),now(),now());
COMMIT;
