import {createError} from 'h3';
import {transaction, type Tx} from './connection.ts';
import {catalogDataset} from './catalog.ts';

type Name = 'song_data.json'|'song_alias.json';
type Actor = {id:number;username:string};
const revisions = new WeakMap<object,string>();
const releaseRevisions = new WeakMap<object,string>();
export async function editableDataset<T>(name:Name) {
  const {rows,digest,releaseRevision} = name==='song_data.json' ? await catalogDataset<T>(name,16*1024*1024,10000)
    : await catalogDataset<T>(name,4*1024*1024,20000);
  const editable = structuredClone(rows);
  revisions.set(editable,digest);
  if (releaseRevision) releaseRevisions.set(editable,releaseRevision);
  return editable;
}

async function replace(sql:Tx,run:string,name:Name|'song_data_raw.json',rows:unknown[],actor:Actor,reason:string) {
  await sql`INSERT INTO admin.asset_change(run_id,actor_id,reason,target,previous_bytes)
    SELECT run_id,${actor.id},${reason},name,original_bytes FROM catalog.dataset WHERE run_id=${run} AND name=${name}`;
  const bytes=Buffer.from(JSON.stringify(rows,null,2)+'\n');
  await sql`UPDATE catalog.dataset SET original_bytes=${bytes},row_count=${rows.length},
    digest=encode(sha256(${bytes}::bytea),'hex'),byte_size=${bytes.length} WHERE run_id=${run} AND name=${name}`;
  await sql`DELETE FROM catalog.item WHERE run_id=${run} AND name=${name}`;
  await sql`INSERT INTO catalog.item(run_id,name,ordinal,song_id,attributes)
    SELECT ${run},${name},n-1,s->>'id',s FROM catalog.dataset d
    CROSS JOIN LATERAL jsonb_array_elements(convert_from(d.original_bytes,'UTF8')::jsonb) WITH ORDINALITY AS item(s,n)
    WHERE d.run_id=${run} AND d.name=${name}`;
  if (name === 'song_alias.json') {
    await sql`INSERT INTO da2_catalog.shared_dataset
      (name,digest,byte_size,row_count,original_bytes,updated_at)
      SELECT name,digest,byte_size,row_count,original_bytes,now()
        FROM catalog.dataset WHERE run_id=${run} AND name=${name}
      ON CONFLICT (name) DO UPDATE SET
        digest=EXCLUDED.digest,byte_size=EXCLUDED.byte_size,row_count=EXCLUDED.row_count,
        original_bytes=EXCLUDED.original_bytes,updated_at=now()`;
    await sql`DELETE FROM da2_catalog.shared_item WHERE name=${name}`;
    await sql`INSERT INTO da2_catalog.shared_item
      (name,ordinal,external_key,song_id,level,attributes)
      SELECT name,ordinal,external_key,song_id,level,attributes
        FROM catalog.item WHERE run_id=${run} AND name=${name} ORDER BY ordinal`;
  }
}

export function publishDataset(name:Name,base:object,rows:{id:unknown}[],actor:Actor,reason:string) {
  return transaction('admin',async(sql,run)=>{
    if (name==='song_data.json') {
      const [release]=await sql`SELECT revision FROM catalog.release WHERE run_id=${run} FOR UPDATE`;
      if (!release) throw createError({statusCode:409,statusMessage:'曲库已更新，请刷新后重试'});
      if (releaseRevisions.get(base)!==String(release.revision))
        throw createError({statusCode:409,statusMessage:'曲库已更新，请刷新后重试'});
      const previous=Buffer.from(JSON.stringify(base,null,2)+'\n');
      await sql`INSERT INTO admin.asset_change(run_id,actor_id,reason,target,previous_bytes)
        VALUES (${run},${actor.id},${reason},'song_data.json',${previous})`;
      await sql`SELECT catalog.publish_admin_songs(${String(release.revision)}, ${JSON.stringify(rows)}::jsonb)`;
      return;
    }
    await sql`SELECT revision FROM catalog.release WHERE run_id=${run} FOR UPDATE`;
    const [source]=await sql`SELECT digest FROM catalog.dataset WHERE run_id=${run} AND name=${name} FOR UPDATE`;
    if (!source || source.digest!==revisions.get(base))
      throw createError({statusCode:409,statusMessage:'曲库已更新，请刷新后重试'});
    await replace(sql,run,name,rows,actor,reason);
    await sql`UPDATE catalog.release SET created_at=now(), revision=(
        SELECT 'sha256:'||encode(sha256(string_agg(convert_to(name,'UTF8')||decode('00'||digest,'hex'),
          ''::bytea ORDER BY name COLLATE "C")),'hex')
        FROM catalog.dataset WHERE run_id=${run} AND name IN ('song_data.json','song_data_raw.json',
          'rating_structured_with_ids.json','taiko_goku_onis.json','constants_id_v2.csv'))
      WHERE run_id=${run}`;
    await sql`SELECT catalog.refresh_growth_model_slim((SELECT revision FROM catalog.release WHERE run_id=${run}))`;
  });
}

export function preserveCover(actor:Actor,songId:number,reason:string,bytes:Buffer|null) {
  return transaction('admin',async(sql,run)=>{
    await sql`INSERT INTO admin.asset_change(run_id,actor_id,reason,target,previous_bytes)
       VALUES(${run},${actor.id},${reason},${'cover/'+songId+'.png'},${bytes})`;
  });
}
