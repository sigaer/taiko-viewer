import { regionalLevel } from '../../../utils/arcadeRegion.ts';
import { playerPresentation, type Presentation } from "../../internal/account/presentation.ts";
import { createError } from 'h3';
import { withPersonalScoreRead } from './personal';
import { resolveRecommendDim, toJpeg } from './charts';
import { transaction } from '../../infrastructure/da2/connection.ts';
import { computeChannel } from '../../infrastructure/da2/compute-channel.ts';
import { getSongCatalog } from '../content';
import { readGoalSnapshot } from '../goals/snapshot';
import { recommendationInputRevision, signRecommendation } from '../goals/recommendation';
import { goalBaseline, goalChartAvailable, goalOptions } from '../../../utils/playerGoal';
import type { RecommendationToolPayload } from '../../../types/recommendation-tool';

export const getRecommendationTool = (userId:number, options:{n?:number;dim?:string;image?:boolean}, preferences?:Presentation) => withPersonalScoreRead(userId, async binding => {
  const view = playerPresentation(binding.source, preferences);
  const limit = Math.trunc(Math.min(50, Math.max(1, Number(options.n) || 20)));
  const resolved = resolveRecommendDim(options.dim || '');
  if (!resolved) throw createError({statusCode:400,statusMessage:'unsupported-dimension'});
  const [snapshot,catalog] = await Promise.all([readGoalSnapshot(binding.taiko_id,true),getSongCatalog()]);
  const inputs = await recommendationInputRevision(catalog);
  // Projection and export receive the very same rows, in their original order.

  let result;
  try {
    const data = await computeChannel('recommendation-tool', [binding.taiko_id, String(limit), resolved.dimKey, resolved.dimLabel, options.image ? '1' : '0'], undefined, view);
    result = JSON.parse(data.toString());
    if (!Array.isArray(result.items)) throw new Error('Invalid projection');
  } catch { throw createError({statusCode:502,statusMessage:'recommendation-unavailable'}); }
  if (inputs !== await recommendationInputRevision(await getSongCatalog())) throw createError({statusCode:409,statusMessage:'recommendation-changed'});
  const locks = await transaction('product', (sql, run) => sql`
        SELECT song_no, level FROM jsonb_to_recordset(${sql.json(result.items.map(
          (row: {songId:number;level:number}) => ({song_no:row.songId, level:row.level})
        ))}::jsonb) AS charts(song_no int, level int)
        WHERE score.song_locked(${run}, ${binding.taiko_id}, song_no, level)`);
  const generatedAt = new Date().toISOString();
  const items = result.items.map((item:RecommendationToolPayload['items'][number], index:number) => {
    const song = catalog.find(s => Number(s.id) === item.songId);
    const baseline = goalBaseline(snapshot.current.songs?.find(r=>Number(r.song_no)===item.songId&&Number(r.level)===item.level),snapshot.revision,snapshot.capturedAt,snapshot.provenance?'complete':'unknown');
    const canCreateGoal = !!snapshot.provenance && baseline.recordPresent && !locks.some(r=>Number(r.song_no)===item.songId&&Number(r.level)===item.level) && goalOptions(baseline,binding.source,goalChartAvailable(song,item.level,binding.source,view.region)).length>0;
    const star = Number(song && regionalLevel(song, item.level, view.region));
    return {...item,title:view.locale === "ja" && song?.song_name_jp || item.title,starLevel:Number.isFinite(star)&&star>0?star:null,canCreateGoal,recommendationToken:signRecommendation({region:view.region,userId,profileId:String(binding.id),account:binding.taiko_id,source:binding.source,songId:item.songId,difficultyType:item.level,basis:result.basis,rank:index+1,revision:snapshot.revision,inputs,generatedAt,expires:Date.now()+10*60_000})};
  });
  return {model:result.model,basis:result.basis,profileId:String(binding.id),scoreRevision:snapshot.revision,generatedAt,items,image:result.image?'data:image/jpeg;base64,'+(await toJpeg(Buffer.from(result.image,'base64'))).toString('base64'):null} as RecommendationToolPayload;
});
