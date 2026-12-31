import { accountRegion } from '../../../utils/arcadeRegion.ts';
import { hasLegacyScoreEvidence } from '@sakura-taiko/contract';
import { dailyHighlights, readLedger } from '~/utils/dailyProgress';
import { buildPlayerGrowthState, growthCalendarDay } from '~/utils/playerGrowth';
import { GROWTH_FACT_POLICY_REVISION, projectScoreFacts } from '~/utils/growthHistory';
import type { PlayerGrowthOverview } from '~/types/player-growth';
import { homeCheckpoint, saveHome, type HomeKey } from '../../infrastructure/da2/home-projection';
import { recentCursor } from '../../infrastructure/da2/growth-recent';
import { growthModel } from '../../infrastructure/da2/catalog';
import { assertBindingIdentity } from '../../internal/account/binding-identity';
import { getCurrentBindingRow } from '../../internal/account/shared';
import { getSongCatalog } from '../content/songs';
import { readGoalSnapshot } from '../goals/snapshot';
import { computeGrowth, buildTodayPlan } from '../account/growth';
import { withDomainScoreRead } from '../taiko-domain/publication';
import { chartBaselineRevisions, selectRecentObservationWindow } from '../growth-recent/boundary';
import { RECENT_SCORE_TYPES } from '../growth-recent/service';
import { GROWTH_ALGORITHM_VERSION } from '../growth-history/constants';
import { GROWTH_RECENT_ALGORITHM_VERSION } from '../growth-recent/store';
import { advanceHistory, encodeCheckpoint, reportState, type ReportState } from './checkpoint';

export type Binding = NonNullable<Awaited<ReturnType<typeof getCurrentBindingRow>>>;
export async function homeVersion() {
  const { modelRevision, catalogRevision } = await growthModel();
  const model = JSON.stringify([2, GROWTH_FACT_POLICY_REVISION, GROWTH_ALGORITHM_VERSION, GROWTH_RECENT_ALGORITHM_VERSION, modelRevision, catalogRevision]);
  return { model, modelRevision, day: growthCalendarDay(new Date()) };
}
export type BuildKey = HomeKey & { modelRevision: string; stamp: string };

export function projectRecent(user: number, binding: Binding, state: ReportState, cursor: Awaited<ReturnType<typeof recentCursor>>) {
  const window = selectRecentObservationWindow(binding.source === 'manual' ? [] : state.observations, cursor, chartBaselineRevisions(state));
  const revisions = new Set(window.selected.flatMap(o => o.contentRevision ? [o.revision, o.contentRevision] : [o.revision]));
  const days = window.selected.flatMap(o => o.eventDays);
  const facts = days.length ? projectScoreFacts(user, binding.id, readLedger(state.ledger, state.attendance, days, song => song.song_name!))
      .filter(f => RECENT_SCORE_TYPES.has(f.type) && !!f.evidence.sourceRevision && revisions.has(f.evidence.sourceRevision)) : [];
  return { current: window.current, recovered: window.recovered, required: window.acknowledgeRequired,
    token: cursor?.token ?? null, algorithm: cursor?.algorithmVersion ?? null, revisions: [...revisions], facts };
}

async function build(key: BuildKey, binding: Binding) {
  const started = performance.now();
  const { user, day, stamp, modelRevision } = key;
  const source = binding.taiko_id;
  return withDomainScoreRead(source, async () => {
    assertBindingIdentity(binding, await getCurrentBindingRow(user));
    const [snapshot, catalog, data, cursor] = await Promise.all([
      readGoalSnapshot(source), getSongCatalog(), homeCheckpoint(key), recentCursor(user, binding.id)
    ]);
    const songs = snapshot.current.songs || [];
    const titles = new Map(catalog.map(song => [Number(song.id), song.song_name]));
    const title = (song: typeof songs[number]) => titles.get(Number(song.song_no)) || song.song_name || '#' + song.song_no;
    const [computed, { state, filesRead }] = await Promise.all([
      computeGrowth(source, songs.length ? 'SNAPSHOT_LIMITED' : 'INSUFFICIENT', modelRevision, accountRegion(binding.source)).result,
      advanceHistory(source, title, data)
    ]);
    const mode = state.ledger.full ? 'FULL_HISTORY' : songs.length ? 'SNAPSHOT_LIMITED' : 'INSUFFICIENT';
    const { dimensions, sampleCount, overallRating } = computed.playerState;
    const playerState = buildPlayerGrowthState(dimensions, sampleCount, mode, overallRating);
    const overview = {
      profileId: String(binding.id), scoreRevision: snapshot.revision, sourceGeneratedAt: snapshot.capturedAt,
      playerState, todayPlan: buildTodayPlan(snapshot, catalog, computed, binding.source, playerState),
      dailyProgress: dailyHighlights(readLedger(state.ledger, songs, [day], title)[0]!),
      dataStatus: { mode, timezone: 'Asia/Shanghai' }
    } satisfies PlayerGrowthOverview;
    const report = reportState(state, songs, title);
    const summary = {
      hasScores: songs.some(hasLegacyScoreEvidence), planRegion: accountRegion(binding.source), overview, dimensions,
      recent: projectRecent(user, binding, report, cursor)
    };
    const checkpoint = await encodeCheckpoint(report);
    const final = await homeVersion();
    if (final.model !== key.model || final.day !== day || !await saveHome(key, stamp, summary, checkpoint)) return null;
    console.info('[home] built', { filesRead, total: state.snapshots.length, bytes: checkpoint.length, ms: Math.round(performance.now()-started) });
    return summary;
  });
}

export type Projection = NonNullable<Awaited<ReturnType<typeof build>>>;
const building = new Map<string, ReturnType<typeof build>>();
export function buildOnce(key: BuildKey, binding: Binding) {
  const id = JSON.stringify(key);
  const pending = building.get(id);
  if (pending) return pending;
  const task = build(key, binding).finally(() => building.delete(id));
  building.set(id, task);
  return task;
}
