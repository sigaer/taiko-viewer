import { appendAudit,auditPage } from '../../infrastructure/da2/admin.ts';
import { safeJsonStringify } from "./shared";

export type AdminActionLogRecord = {
  id: number;
  actor_type: string;
  actor_id: string | null;
  actor_name: string | null;
  source: string;
  target_type: string;
  target_key: string;
  action: string;
  before_json: string | null;
  after_json: string | null;
  extra_json: string | null;
  created_at: string;
};

export type AdminActionLogInput = {
  actorType: string;
  actorId?: string | null;
  actorName?: string | null;
  source: string;
  targetType: string;
  targetKey: string;
  action: "read" | "create" | "update" | "delete" | "login";
  before?: unknown;
  after?: unknown;
  extra?: unknown;
};

const toPublicLogRow = (row: AdminActionLogRecord) => ({
  id: row.id,
  actorType: row.actor_type,
  actorId: row.actor_id || "",
  actorName: row.actor_name || "",
  source: row.source,
  targetType: row.target_type,
  targetKey: row.target_key,
  action: row.action,
  before: row.before_json ? JSON.parse(row.before_json) : null,
  after: row.after_json ? JSON.parse(row.after_json) : null,
  extra: row.extra_json ? JSON.parse(row.extra_json) : null,
  createdAt: String(row.created_at || "")
});

export const recordAdminAction = async (input: AdminActionLogInput) => {
  return appendAudit(input, safeJsonStringify);
};

/** External changes and published resources are already durable at this point. */
export async function recordCommittedAdminAction(input: AdminActionLogInput) {
  try { await recordAdminAction(input); }
  catch { console.warn("[admin] 操作已提交，审计记录写入失败", {source:input.source,target:input.targetType,action:input.action}); }
}

export const listAdminActionLogs = async (query: {
  page?: unknown;
  pageSize?: unknown;
  keyword?: unknown;
  source?: unknown;
  action?: unknown;
  targetType?: unknown;
  excludeActions?: string[];
}) => {
  const page = Math.max(1, Math.floor(Number(query.page || 1) || 1));
  const pageSize = Math.min(100, Math.max(10, Math.floor(Number(query.pageSize || 20) || 20)));
  const offset = (page - 1) * pageSize;
  const keyword = String(query.keyword || "").trim();
  const source = String(query.source || "").trim();
  const action = String(query.action || "").trim();
  const targetType = String(query.targetType || "").trim();
  const excludeActions = (query.excludeActions || []).map((item) => String(item).trim()).filter(Boolean);
  const {rows,total}=await auditPage({keyword,source,action,targetType,excludeActions,pageSize,offset});
  return {total,page,pageSize,items:rows.map(toPublicLogRow)};
};
