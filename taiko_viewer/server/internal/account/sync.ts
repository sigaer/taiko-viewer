import { lastSyncLog, insertLog, localTargets, latestSyncTime } from "../../infrastructure/da2/sync.ts";
import { type SyncLogRow, SYNC_COOLDOWN_MS, toIso } from "./shared";

export type SyncTargetConfig = {
  id: string;
  label: string;
  description: string;
};

export type PublicSyncTarget = Pick<SyncTargetConfig, "id" | "label" | "description">;

export type SyncDispatchResult = {
  targetId: string;
  label: string;
  ok: boolean;
  statusCode: number;
  message: string;
  receivedBytes: number;
  decompressedBytes: number;
  songCount: number | null;
};

export type PublicSyncLog = {
  id: number;
  taikoId: string;
  status: string;
  targetIds: string[];
  results: SyncDispatchResult[];
  originalBytes: number;
  compressedBytes: number;
  createdAt: string;
  updatedAt: string;
};

export const loadSyncTargets = localTargets;

export const toPublicSyncTargets = (targets: SyncTargetConfig[]): PublicSyncTarget[] =>
  targets.map(({ id, label, description }) => ({ id, label, description }));

export const serializeSyncResults = (value: unknown): SyncDispatchResult[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const entry = item as Record<string, unknown>;
      return {
        targetId: String(entry.targetId || "").trim(),
        label: String(entry.label || "").trim(),
        ok: Boolean(entry.ok),
        statusCode: Number(entry.statusCode || 0) || 0,
        message: String(entry.message || "").trim(),
        receivedBytes: Number(entry.receivedBytes || 0) || 0,
        decompressedBytes: Number(entry.decompressedBytes || 0) || 0,
        songCount: entry.songCount === null || entry.songCount === undefined ? null : Number(entry.songCount || 0)
      } satisfies SyncDispatchResult;
    })
    .filter(Boolean) as SyncDispatchResult[];
};

export const toPublicSyncLog = (row: SyncLogRow | null | undefined): PublicSyncLog | null => {
  if (!row) return null;
  const targetIds = (() => {
    try {
      const parsed = JSON.parse(String(row.target_ids_json || "[]"));
      return Array.isArray(parsed) ? parsed.map((item) => String(item || "").trim()).filter(Boolean) : [];
    } catch {
      return [];
    }
  })();
  const results = (() => {
    try {
      return serializeSyncResults(JSON.parse(String(row.result_json || "[]")));
    } catch {
      return [] as SyncDispatchResult[];
    }
  })();
  return {
    id: row.id,
    taikoId: row.taiko_id,
    status: String(row.status || "unknown"),
    targetIds,
    results,
    originalBytes: Number(row.original_bytes || 0) || 0,
    compressedBytes: Number(row.compressed_bytes || 0) || 0,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
};

export const getLastSyncLogRow = lastSyncLog;

export const getSyncCooldownState = async (userId: number) => {
  const lastCreatedAt = await latestSyncTime(userId);
  const remainingMs = lastCreatedAt + SYNC_COOLDOWN_MS - Date.now();
  if (remainingMs <= 0) {
    return {
      remainingSeconds: 0,
      availableAt: ""
    };
  }
  return {
    remainingSeconds: Math.ceil(remainingMs / 1000),
    availableAt: toIso(lastCreatedAt + SYNC_COOLDOWN_MS)
  };
};

export const insertSyncLog = (payload: {
  userId: number;
  taikoId: string;
  status: string;
  targetIds: string[];
  results: SyncDispatchResult[];
  originalBytes: number;
  compressedBytes: number;
}) => {
  return insertLog(payload);
};
