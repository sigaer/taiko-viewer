-- Preserve the retired campaign's entitlement for authenticated revocation.
-- No generation, rendering, import refresh, archive fallback or public serving.
INSERT INTO annual.policy(run_id,partition_key,mode,pause_generation,pause_rendering,refresh_imports,archive_fallback)
 SELECT run_id,'runtime','public',true,true,false,false
 FROM annual.migration_run WHERE source_system='runtime'
 ON CONFLICT (run_id) DO NOTHING;
