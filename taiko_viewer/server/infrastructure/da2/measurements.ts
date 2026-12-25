import type { GrowthMeasurement, GrowthMeasurementDimensions } from '../../../types/player-growth.ts';
import { withPlayer } from './player.ts';

type Point = Omit<GrowthMeasurement, 'id' | 'ownerId' | 'bindingId'>;

export function insertPoint(user: number, binding: number, point: Point) {
  return withPlayer(user, binding, false, async ({ sql, run }) => {
    // Binding lock covers concurrent backfills on the same Shanghai day.
    const result = await sql`INSERT INTO product.web_growth_measurements
       (run_id,partition_key,user_id,binding_id,score_revision,measurement_version,algorithm_version,
        model_revision,rating,dimensions,focus,sample_count,availability_state,captured_at)
       SELECT ${run},'runtime',${user},${binding},${point.scoreRevision},${point.measurementVersion},${point.algorithmVersion},
        ${point.modelRevision},${point.rating},${JSON.stringify(point.dimensions)}::text::jsonb,${point.focus},
        ${point.sampleCount},${point.availabilityState},${point.capturedAt}::timestamptz
       WHERE NOT EXISTS (SELECT FROM product.web_growth_measurements
         WHERE run_id=${run} AND binding_id=${binding} AND captured_at::date=${point.capturedAt}::timestamptz::date
          AND captured_at::date<current_date)
       ON CONFLICT (run_id,binding_id,score_revision) DO NOTHING`;
    return { created: result.count === 1 };
  });
}

export function points(user: number, binding: number, from: string, to: string, daily: boolean) {
  return withPlayer(user, binding, false, async ({ sql, run }) => {
    const rows = await sql`SELECT * FROM (SELECT m.*,row_number() OVER (PARTITION BY captured_at::date
        ORDER BY captured_at DESC,id DESC) AS daily_rank FROM product.web_growth_measurements m
      WHERE run_id=${run} AND binding_id=${binding} AND user_id=${user}
        AND captured_at>=${from} AND captured_at<${to}) ranked
      WHERE (${!daily} OR daily_rank=1) ORDER BY captured_at,id LIMIT ${daily ? 365 : null}`;
    return rows.map(
      (r): GrowthMeasurement => ({
        id: String(r.id),
        ownerId: String(user),
        bindingId: String(binding),
        capturedAt: r.captured_at.toISOString(),
        scoreRevision: r.score_revision,
        measurementVersion: r.measurement_version,
        algorithmVersion: r.algorithm_version,
        modelRevision: r.model_revision,
        rating: r.rating,
        dimensions: r.dimensions as GrowthMeasurementDimensions,
        focus: r.focus,
        sampleCount: r.sample_count,
        availabilityState: r.availability_state,
      }),
    );
  });
}

export function coverage(user: number, binding: number) {
  return withPlayer(user, binding, false, async ({ sql, run }) => {
    const [row] =
      await sql`SELECT min(captured_at) AS first,max(captured_at) AS last,count(DISTINCT captured_at::date)::int AS days
      FROM product.web_growth_measurements WHERE run_id=${run} AND binding_id=${binding} AND user_id=${user}`;
    return {
      measurementFrom: row.first?.toISOString() ?? null,
      measurementTo: row.last?.toISOString() ?? null,
      measurementDays: row.days,
    };
  });
}

// A frozen daily point may refer to earlier scores. Only an exact measurement
// from the active model and this binding can stand in for a fresh computation.
export function currentPoint(user: number, binding: number, revision: string, model: string, version: number, algorithm: string) {
  return withPlayer(user, binding, true, async ({ sql, run }) => {
    const [row] = await sql`SELECT rating, dimensions, sample_count FROM product.web_growth_measurements
      WHERE run_id=${run} AND binding_id=${binding} AND user_id=${user}
        AND score_revision=${revision} AND model_revision=${model}
        AND measurement_version=${version} AND algorithm_version=${algorithm}`;
    if (!row) return null;
    return { rating: row.rating, dimensions: row.dimensions as GrowthMeasurementDimensions, sampleCount: row.sample_count };
  });
}
