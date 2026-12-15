import type { AnnualJobParameters, AnnualJobRow } from "./types";

const parseJobParameters = (value: string | null): AnnualJobParameters => {
  try {
    return value ? (JSON.parse(value) as AnnualJobParameters) : {};
  } catch {
    return {};
  }
};

export const serializeAnnualJob = (row: AnnualJobRow) => ({
  id: row.id,
  type: row.job_type,
  status: row.status,
  versionKey: row.version_key,
  summaryId: row.summary_id,
  posterId: row.poster_id,
  parameters: parseJobParameters(row.parameters_json),
  error: ["failed", "expired", "cancelled"].includes(row.status)
    ? { code: row.error_code || "BUILD_FAILED", message: row.error_message || "处理失败" }
    : null,
  progressStage: row.progress_stage || row.status,
  progressPercent: Number(row.progress_percent || 0),
  progressDetail: row.progress_detail || null,
  startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
  completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString()
});
