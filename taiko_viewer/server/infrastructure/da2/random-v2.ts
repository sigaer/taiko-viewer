import {transaction} from './connection.ts';
import {digest, parseRandomV2} from '../../services/content/randomV2Files.ts';

export async function publishedExperiment(){
  const row=await transaction('catalog',async(sql,run)=>{
    const [data]=await sql`SELECT r.manifest,r.summary,r.skipped,r.constants_digest,r.paths_digest,d.digest
      FROM catalog.random_v2 r JOIN catalog.dataset d USING(run_id)
      WHERE r.run_id=${run} AND d.name='song_data.json'`;
    return data;
  });
  if(!row || digest(row.manifest)!=='c8e62d34c5d18915d2767f60cd03a52443405d229d4938189c52db851291853e')
    throw Error('Unknown simulation');
  const experiment=await parseRandomV2(row.manifest.toString('utf8'),name=>{
    if(name==='summary.csv')return row.summary;
    if(name==='skipped.csv')return row.skipped;
    throw Error('Unknown output');
  });
  return {experiment,hashes:[row.digest,row.constants_digest,row.paths_digest]};
}
