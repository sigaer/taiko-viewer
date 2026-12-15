import { createError } from 'h3';
import { gunzipSync } from 'node:zlib';
import { archive, archivePlayers } from '../../../infrastructure/da2/annual-archive.ts';
import { identity } from '../../../infrastructure/da2/identity.ts';
import { getMyDonImageBuffer } from '~/server/utils/account/my-don';
import { ANNUAL_ALGORITHM_VERSION, ANNUAL_MAX_EVENT_PAGE_SIZE, ANNUAL_SCHEMA_VERSION, getAnnualVersion } from './constants';
import { canReadAnnualSummary } from './build-recovery';
import { annualCorrectionsAreCurrent } from './manual-corrections';
import { enrichAnnualSummary } from './presentation';
import { serializeAnnualJob } from './repository';
import { normalizeAnnualLocale, toAdminAnnualEvent } from './security';
import type { AnnualObservationEvent, AnnualSummaryV4 } from './types';

const notFound = () => createError({statusCode:404,statusMessage:'年度总结不存在'});

// Archive documents were validated against the original schema on import.
// Retain the original ownership, version, period and correction checks on read.
async function readableSummary(id:string) {
  const row=await archive.read(id,'summary_gzip');
  if (!row) throw notFound();
  if (!row.bytes || row.schemaVersion!==ANNUAL_SCHEMA_VERSION) return null;
  const summary=JSON.parse(gunzipSync(row.bytes).toString('utf8')) as AnnualSummaryV4;
  if (summary.summaryId!==id || !canReadAnnualSummary(summary,ANNUAL_ALGORITHM_VERSION)) return null;
  const period=getAnnualVersion();
  if (summary.version.startDate!==period.startDate || summary.version.endDate!==period.endDate ||
      summary.version.effectiveEndDate!==period.effectiveEndDate || summary.version.timezone!==period.timezone) return null;
  const owner=await archive.owner(row.userId,row.bindingId);
  if (!owner) return null;
  const player=(await archivePlayers(row.run))[owner];
  if (!annualCorrectionsAreCurrent(summary.provenance?.algorithmVersion,summary.generatedAt,player?.[1]??0)) return null;
  return {summary,distribution:row.distribution};
}

async function localized(id:string,locale:unknown) {
  const found=await readableSummary(id);
  if (!found) return null;
  const result=await enrichAnnualSummary(found.summary,normalizeAnnualLocale(locale));
  const rank=result.sections.ratingRank;
  if (rank?.status==='exact' && found.distribution && Number((rank.data as {rating?:unknown})?.rating)>0) {
    rank.data={...(rank.data as object),distribution:found.distribution};
  }
  return {...result,profileCard:{...result.profileCard,myDonUrl:'/api/admin/annual-summaries/'+encodeURIComponent(id)+'/my-don'}};
}

export async function getArchiveTargets(input:unknown) {
  const target=String(input||'').trim().toLowerCase();
  if (!target) throw createError({statusCode:400,statusMessage:'请输入用户 ID、昵称或用户名'});
  const [bindings,{run,summaries}]=await Promise.all([archive.bindings(),archive.latest()]);
  const players=await archivePlayers(run);
  const owners=new Map(bindings.map(row=>[row.taiko_id,row]));
  return Object.entries(players).flatMap(([taikoId,[nickname]])=>{
    const row=owners.get(taikoId);
    if (![taikoId,row?.username,nickname].join(' ').toLowerCase().includes(target)) return [];
    const item=row && summaries.get(row.user_id+'/'+row.id);
    return [{taikoId,nickname,username:row?.username||'',hasViewerAccount:Boolean(row),
      bindingId:row ? Number(row.id) : null,userId:row ? Number(row.user_id) : null,
      summaryId:item?.id||null,summaryGeneratedAt:item?.generated?.toISOString()||null}];
  });
}

export async function getArchiveSummary(id:string,locale?:unknown) {
  const summary=await localized(id,locale);
  if (!summary) throw createError({statusCode:410,statusMessage:'年度总结文件不可用'});
  return summary;
}

export async function getArchiveState(userId:number) {
  const binding=await identity.binding(userId);
  if (!binding) throw createError({statusCode:400,statusMessage:'请先绑定鼓众 ID'});
  const [latest,job]=await Promise.all([archive.latest(),archive.job({userId,bindingId:Number(binding.id)})]);
  const item=latest.summaries.get(userId+'/'+binding.id);
  const summary=item ? (await readableSummary(item.id))?.summary : null;
  return {state:summary?'ready':'missing',currentBinding:{id:Number(binding.id),taikoId:binding.taiko_id},
    summaryId:summary?.summaryId||null,algorithmVersion:summary?.provenance.algorithmVersion||null,
    buildJob:job ? serializeAnnualJob(job):null};
}

export async function getArchiveJob(id:string,locale?:unknown) {
  const job=await archive.job({id});
  if (!job) throw createError({statusCode:404,statusMessage:'任务不存在'});
  const response:Record<string,unknown>={job:serializeAnnualJob(job)};
  if (job.status==='completed' && job.summary_id) {
    try {
      const summary=await localized(job.summary_id,locale);
      if (summary) response.summary=summary;
    } catch (error) {
      // Completed jobs outlive deleted reports.
      if ((error as {statusCode?:number}).statusCode!==404) throw error;
    }
  }
  return response;
}

export async function getArchiveImage(id:string) {
  const row=await archive.read(id,'my_don_png');
  if (!row) throw notFound();
  if (row.bytes) return row.bytes;
  return getMyDonImageBuffer(row.userId);
}

export async function getArchiveEvents(id:string,query:{page?:unknown;pageSize?:unknown;type?:unknown}) {
  const row=await archive.read(id,'events_gzip');
  if (!row) throw notFound();
  if (!row.bytes) throw createError({statusCode:410,statusMessage:'事件缓存已失效'});
  const events=JSON.parse(gunzipSync(row.bytes).toString('utf8')) as AnnualObservationEvent[];
  const type=String(query.type||'').trim();
  const filtered=type?events.filter(event=>event.type===type):events;
  const pageSize=Math.max(1,Math.min(ANNUAL_MAX_EVENT_PAGE_SIZE,Math.floor(Number(query.pageSize)||50)));
  const page=Math.max(1,Math.floor(Number(query.page)||1));
  const offset=(page-1)*pageSize;
  return {summaryId:id,schemaVersion:row.schemaVersion,mode:row.mode,total:filtered.length,
    page,pageSize,events:filtered.slice(offset,offset+pageSize).map(toAdminAnnualEvent)};
}
