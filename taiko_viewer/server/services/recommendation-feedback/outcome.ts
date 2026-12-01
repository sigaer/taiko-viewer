import { AXES, type Ability, type Axis, type SavedFeedback } from '../../../types/recommendation-feedback.ts';
import { count, type exactRecords } from './ability.ts';

export type Observation = {
  id: string;
  sequence: number;
  source: string | null;
  observedAt: string | null;
  catalogRevision: string;
  scoreCatalogRevision: string;
  records: ReturnType<typeof exactRecords>;
  ability: Ability | null;
};
type Facts = Partial<{
  score: number;
  gain: number;
  stable: boolean;
  challenge: boolean;
  badgeUp: boolean;
  targetBadge: boolean;
  beforeRank: number;
  rank: number;
  crossedLine: boolean;
  beforeCrown: string;
  crown: string;
  crownTarget: boolean;
  axes: Record<Axis, number>;
  dimension: Axis;
  dimensionDelta: number;
}>;
const crowns = ['none', 'clear', 'full_combo', 'dondaful_combo'];
export function observe(saved: SavedFeedback, pub: Observation | null) {
  const { frozen } = saved,
    { detail } = frozen,
    { card } = detail;
  const facts: Facts = {};
  const result = (status: string, valid = false, diagnostic: string | null = null) => ({
    status,
    valid,
    diagnostic,
    facts,
    sourcePublicationId: detail.sourcePublicationId,
    observedPublicationId: pub?.id ?? null,
    observedSequence: pub?.sequence ?? null,
    observedAt: pub?.observedAt ?? null
  });
  if (!pub || (pub.id === detail.sourcePublicationId && pub.sequence === frozen.sourceSequence))
    return result(saved.attemptStatus === 'TRIED' ? 'ATTEMPT_REPORTED' : 'NOT_EVALUABLE');
  if (pub.sequence <= frozen.sourceSequence || pub.id === detail.sourcePublicationId)
    return result('SOURCE_CHANGED', false, 'sequence');
  if (
    pub.catalogRevision !== frozen.viewerCatalogRevision ||
    pub.scoreCatalogRevision !== frozen.scoreCatalogRevision
  )
    return result('SOURCE_CHANGED', false, 'catalog');
  if (pub.source !== frozen.source) return result('SOURCE_CHANGED', false, 'lineage');
  if (
    !pub.source ||
    !pub.observedAt ||
    !frozen.baselineAt ||
    !(Date.parse(pub.observedAt) > Math.max(Date.parse(frozen.baselineAt), Date.parse(frozen.generatedAt)))
  )
    return result('INSUFFICIENT_DATA', false, 'observation_time_or_provenance');
  if (card.module === 'specialist') {
    const first = frozen.ability,
      last = pub.ability;
    const axis = detail.evidenceDetails.dimension as Axis;
    if (!first || !last || !AXES.includes(axis)) return result('INSUFFICIENT_DATA', false, 'v2_coverage');
    if (first.revision !== last.revision) return result('SOURCE_CHANGED', false, 'v2_model');
    facts.axes = Object.fromEntries(AXES.map((key) => [key, last.values[key] - first.values[key]])) as Record<
      Axis,
      number
    >;
    facts.dimension = axis;
    facts.dimensionDelta = facts.axes[axis];
    return result(facts.dimensionDelta > 0 ? 'PROGRESS_OBSERVED' : 'NO_PROGRESS_OBSERVED', true);
  }
  const row = pub.records.get(card.chartId);
  if (!row)
    return result(
      'INSUFFICIENT_DATA',
      false,
      pub.records.has(card.chartId) ? 'ambiguous_chart' : 'missing_chart'
    );
  const score = count(row.high_score);
  if (score !== null && card.currentScore !== null && score < card.currentScore)
    return result('SOURCE_CHANGED', false, 'regression');
  if (card.module === 'pb') {
    if (score === null || card.currentScore === null)
      return result('INSUFFICIENT_DATA', false, 'incomplete_fields');
    facts.score = score;
    facts.gain = score - card.currentScore;
    if (card.target !== null) facts.stable = score >= card.target;
    if (card.challenge !== null) facts.challenge = score >= card.challenge;
    return result(
      facts.challenge
        ? 'CHALLENGE_REACHED'
        : facts.stable
          ? 'TARGET_REACHED'
          : facts.gain > 0
            ? 'PROGRESS_OBSERVED'
            : 'NO_PROGRESS_OBSERVED',
      true
    );
  }
  if (card.module === 'flag') {
    const before = count(detail.evidenceDetails.observedRank),
      rank = count(row.best_score_rank);
    const target = count(detail.evidenceDetails.targetRank),
      line = count(detail.evidenceDetails.scoreline);
    if (rank !== null && rank <= 8 && before !== null && before <= 8) {
      if (rank < before) return result('SOURCE_CHANGED', false, 'regression');
      Object.assign(facts, { beforeRank: before, rank, badgeUp: rank > before });
      if (target !== null && target > 0 && target <= 8) facts.targetBadge = rank >= target;
    }
    if (score !== null && line !== null && card.currentScore !== null) {
      facts.crossedLine = card.currentScore < line && score >= line;
      facts.score = score;
    }
    if (facts.badgeUp === undefined && facts.crossedLine === undefined)
      return result('INSUFFICIENT_DATA', false, 'incomplete_fields');
    return result(
      facts.targetBadge
        ? 'TARGET_REACHED'
        : facts.badgeUp || facts.crossedLine
          ? 'PROGRESS_OBSERVED'
          : 'NO_PROGRESS_OBSERVED',
      true
    );
  }
  const before = crowns.indexOf(String(detail.facts.attained?.value)),
    target = crowns.indexOf(card.kind);
  const counters = [row.clear_cnt, row.full_combo_cnt, row.dondaful_combo_cnt].map(count);
  if (before < 0 || target < 1 || counters.some((n) => n === null))
    return result('INSUFFICIENT_DATA', false, 'incomplete_fields');
  const current = counters.findLastIndex((n) => n! > 0) + 1;
  if (current < before) return result('SOURCE_CHANGED', false, 'regression');
  Object.assign(facts, {
    beforeCrown: crowns[before],
    crown: crowns[current],
    crownTarget: current >= target
  });
  return result(
    facts.crownTarget ? 'TARGET_REACHED' : current > before ? 'PROGRESS_OBSERVED' : 'NO_PROGRESS_OBSERVED',
    true
  );
}
export type Outcome = ReturnType<typeof observe>;
