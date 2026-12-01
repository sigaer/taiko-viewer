import { PORTFOLIO_MODULES } from '../../../types/recommendation-portfolio.ts';
import { RATINGS, REASONS, ATTEMPTS, type SavedFeedback } from '../../../types/recommendation-feedback.ts';
import type { Outcome } from './outcome.ts';

export type Reviewed = { saved: SavedFeedback; outcome: Outcome };
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const median = (a: number[]) => {
  const sorted = [...a].sort((x, y) => x - y);
  return (sorted[Math.floor((a.length - 1) / 2)]! + sorted[Math.floor(a.length / 2)]!) / 2;
};
export function researchReview(rows: Reviewed[], asOf: string) {
  const modules = PORTFOLIO_MODULES.map((module) => {
    const sample = rows.filter((r) => r.saved.frozen.detail.card.module === module);
    const window = {
      from: sample.map((r) => r.saved.frozen.generatedAt.slice(0, 10)).sort()[0] ?? null,
      through: asOf.slice(0, 10)
    };
    const metric = (
      source: string,
      values: (number | undefined)[],
      reduce: (v: number[]) => number = mean,
      empty: number | null = null
    ) => {
      const known = values.filter((x): x is number => x !== undefined);
      return {
        value: known.length ? reduce(known) : empty,
        samples: values.length,
        valid: known.length,
        missing: values.length - known.length,
        source,
        window
      };
    };
    const distribution = (
      keys: readonly string[],
      match: (r: Reviewed, key: string) => boolean,
      source: string
    ) =>
      Object.fromEntries(
        keys.map((key) => [
          key,
          metric(
            source,
            sample.map((r) => Number(match(r, key))),
            (v) => v.reduce((a, b) => a + b, 0),
            0
          )
        ])
      );
    const reported = sample.filter((r) => r.saved.attemptStatus === 'TRIED');
    const reviewed = sample.filter((r) => r.saved.feedbackStatus !== 'PENDING');
    const objective = (extract: (facts: Outcome['facts']) => boolean | number | undefined, reduce = mean) =>
      metric(
        'Viewer Publication',
        sample.map((r) => {
          const value = r.outcome.valid ? extract(r.outcome.facts) : undefined;
          return value === undefined ? undefined : Number(value);
        }),
        reduce
      );
    return {
      module,
      sample: sample.length,
      validObservations: sample.filter((r) => r.outcome.valid).length,
      feedback: distribution(RATINGS, (r, k) => r.saved.feedbackStatus === k, 'Viewer feedback'),
      reasons: distribution(
        REASONS,
        (r, k) => r.saved.reasonCodes.some((code) => code === k),
        'Viewer feedback'
      ),
      attempts: distribution(ATTEMPTS, (r, k) => r.saved.attemptStatus === k, 'Viewer attempt'),
      reviewed: reviewed.length,
      reviewedAcceptanceRate: metric(
        'Viewer feedback',
        reviewed.map((r) => Number(r.saved.feedbackStatus === 'ACCEPT'))
      ),
      attemptedWithObservation: metric(
        'Viewer attempt + Publication',
        reported.map((r) =>
          r.outcome.valid &&
          r.saved.triedAt &&
          r.outcome.observedAt &&
          Date.parse(r.outcome.observedAt) > Date.parse(r.saved.triedAt)
            ? 1
            : undefined
        ),
        (v) => v.length,
        0
      ),
      coverage: metric(
        'Viewer Publication',
        sample.map((r) => Number(r.outcome.valid))
      ),
      outcomes: distribution(
        [
          'NOT_EVALUABLE',
          'ATTEMPT_REPORTED',
          'INSUFFICIENT_DATA',
          'SOURCE_CHANGED',
          'NO_PROGRESS_OBSERVED',
          'PROGRESS_OBSERVED',
          'TARGET_REACHED',
          'CHALLENGE_REACHED'
        ],
        (r, k) => r.outcome.status === k,
        'Viewer feedback + Publication'
      ),
      diagnostics: distribution(
        [
          'sequence',
          'catalog',
          'lineage',
          'observation_time_or_provenance',
          'v2_coverage',
          'v2_model',
          'ambiguous_chart',
          'missing_chart',
          'regression',
          'incomplete_fields'
        ],
        (r, k) => r.outcome.diagnostic === k,
        'Viewer Publication'
      ),
      effects:
        module === 'pb'
          ? {
              meanGain: objective((f) => f.gain),
              medianGain: objective((f) => f.gain, median),
              stableRate: objective((f) => f.stable),
              challengeRate: objective((f) => f.challenge)
            }
          : module === 'flag'
            ? {
                badgeUpRate: objective((f) => f.badgeUp),
                targetBadgeRate: objective((f) => f.targetBadge),
                crossedLineRate: objective((f) => f.crossedLine)
              }
            : module === 'crown'
              ? { crownTargetRate: objective((f) => f.crownTarget) }
              : {
                  trainingCompletionRate: metric(
                    'Viewer attempt',
                    sample.map((r) =>
                      r.saved.trainingCompleted === null ? undefined : Number(r.saved.trainingCompleted)
                    )
                  ),
                  dimensionChanges: Object.fromEntries(
                    ['stamina', 'speed', 'burst', 'accuracy_power', 'rhythm', 'complex'].map((key) => [
                      key,
                      objective((f) => (f.dimension === key ? f.dimensionDelta : undefined))
                    ])
                  )
                }
    };
  });
  return {
    contract: 'RecommendationFeedbackReview',
    version: 1,
    population: 'voluntarily recorded actions',
    interpretation: 'observational',
    modules
  };
}
