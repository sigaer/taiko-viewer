import {createError} from 'h3';
import {transaction, type Tx} from './connection.ts';
import {catalogDataset} from './catalog.ts';

type Name = 'song_data.json'|'song_alias.json';
type Actor = {id:number;username:string};
const revisions = new WeakMap<object,string>();
export async function editableDataset<T>(name:Name) {
  const {rows,digest} = name==='song_data.json' ? await catalogDataset<T>(name,16*1024*1024,10000)
    : await catalogDataset<T>(name,4*1024*1024,20000);
  const editable = structuredClone(rows);
  revisions.set(editable,digest);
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
}

export function publishDataset(name:Name,base:object,rows:{id:unknown}[],actor:Actor,reason:string) {
  return transaction('admin',async(sql,run)=>{
    await sql`SELECT revision FROM catalog.release WHERE run_id=${run} FOR UPDATE`;
    const [source]=await sql`SELECT digest FROM catalog.dataset WHERE run_id=${run} AND name=${name} FOR UPDATE`;
    if (!source || source.digest!==revisions.get(base))
      throw createError({statusCode:409,statusMessage:'曲库已更新，请刷新后重试'});
    if (name==='song_data.json') {
      // Keep the raw feed in the same ID order for the scheduled OurTaiko publisher.
      // A manual edit never replaces existing raw fields.
      const raw=await sql`SELECT song_id,attributes FROM catalog.item WHERE run_id=${run}
        AND name='song_data_raw.json' ORDER BY ordinal`;
      if (!raw.length) throw Error('Missing source catalog');
      if (raw.length!==rows.length || raw.some((r,i)=>r.song_id!==String(rows[i].id))) {
        const byId=new Map(raw.map(r=>[r.song_id,r.attributes]));
        await replace(sql,run,'song_data_raw.json',rows.map(r=>byId.get(String(r.id))??r),actor,reason);
      }
    }
    await replace(sql,run,name,rows,actor,reason);
    await sql`UPDATE catalog.release SET created_at=now(), revision=(
        SELECT 'sha256:'||encode(sha256(string_agg(convert_to(name,'UTF8')||decode('00'||digest,'hex'),
          ''::bytea ORDER BY name COLLATE "C")),'hex')
        FROM catalog.dataset WHERE run_id=${run} AND name IN ('song_data.json','song_data_raw.json',
          'rating_structured_with_ids.json','taiko_goku_onis.json','constants_id_v2.csv'))
      WHERE run_id=${run}`;
    await sql`SELECT catalog.refresh_growth_model()`;
  });
}

export function preserveCover(actor:Actor,songId:number,reason:string,bytes:Buffer|null) {
  return transaction('admin',async(sql,run)=>{
    await sql`INSERT INTO admin.asset_change(run_id,actor_id,reason,target,previous_bytes)
       VALUES(${run},${actor.id},${reason},${'cover/'+songId+'.png'},${bytes})`;
  });
}
