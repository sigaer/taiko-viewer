import {transaction} from './connection.ts';
import {digest, parseRandomV2} from '../../services/content/randomV2Files.ts';
import {chartKey, fields, modes, type RandomChart} from '../../../types/random-v2-rating.ts';

const model = 'ourtaiko-v2-62a3a597';
// The simulation baseline is pinned by its manifest. Incremental rows and
// corrected note counts can change independently of a Viewer restart.
export function experimentRevision() {
  return transaction('catalog', async (sql, run) => {
    const [row] = await sql`SELECT r.revision AS digest, count(i.song_id) AS n, max(i.created_at)::text AS updated
      FROM catalog.release r LEFT JOIN da2_catalog.random_v2_increment i ON i.run_id=r.run_id AND i.model=${model}
      WHERE r.run_id=${run} GROUP BY r.revision`;
    return [run, row.digest, row.n, row.updated].join('/');
  });
}

export async function publishedExperiment(){
  const {row, additions}=await transaction('catalog',async(sql,run)=>{
    const [row]=await sql`SELECT manifest,summary,skipped FROM da2_catalog.random_v2 WHERE run_id=${run}`;
    const additions=await sql`SELECT a.song_id,a.difficulty,a.result,c.notes AS total_notes
      FROM da2_catalog.random_v2_increment a JOIN da2_slim.chart c
        ON c.song_id=a.song_id AND c.side='single'
        AND c.course=CASE a.difficulty WHEN 'hard' THEN 3 WHEN 'oni' THEN 4 WHEN 'edit' THEN 5 END
      WHERE a.run_id=${run} AND a.model=${model} ORDER BY a.song_id,a.difficulty`;
    return {row,additions};
  });
  if(!row || digest(row.manifest)!=='c8e62d34c5d18915d2767f60cd03a52443405d229d4938189c52db851291853e')
    throw Error('Unknown simulation');
  const experiment=await parseRandomV2(row.manifest.toString('utf8'),name=>{
    if(name==='summary.csv')return row.summary;
    if(name==='skipped.csv')return row.skipped;
    throw Error('Unknown output');
  });
  if(experiment.algorithmVersion!==model) throw Error('Unknown model');
  for(const entry of additions){
    const item=entry.result as RandomChart;
    const key=chartKey(Number(entry.song_id),entry.difficulty);
    // A corrected note count identifies a new score chart under an existing key.
    // Only an increment matching the current catalog can supersede that simulation.
    const baseline=experiment.index.get(key);
    if(item.songId!==Number(entry.song_id) || item.difficulty!==entry.difficulty ||
       !Number.isSafeInteger(item.totalNotes) || item.totalNotes!==Number(entry.total_notes) ||
       baseline?.totalNotes===item.totalNotes ||
       !modes.every(mode=>fields.every(field=>Number.isFinite(item[mode]?.[field]?.mean)))) continue;
    experiment.skipped.delete(key);
    experiment.index.set(key,item);
  }
  experiment.datasetVersion=digest(experiment.datasetVersion+JSON.stringify(additions));
  return experiment;
}
