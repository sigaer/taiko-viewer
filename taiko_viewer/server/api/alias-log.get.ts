import { readAliasHistory } from "../utils/admin/aliases.ts";

const positiveInteger = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export default defineEventHandler(async (event) => {
  setHeader(event, "Cache-Control", "no-store");
  const query = getQuery(event);
  const paginated = query.page !== undefined || query.pageSize !== undefined;
  const logs = await readAliasHistory();
  if (!paginated) {
    return { success: true, data: logs, total: logs.length };
  }

  const page = positiveInteger(query.page, 1);
  const pageSize = Math.min(100, positiveInteger(query.pageSize, 20));
  const keyword = String(query.keyword || "").trim().toLocaleLowerCase();
  const filtered = keyword
    ? logs.filter((entry) => [
        entry.song_id,
        entry.song_title,
        entry.alias,
        entry.user_id,
        entry.user_nickname,
        entry.group_id,
        entry.group_name,
        entry.action
      ].some((value) => String(value ?? "").toLocaleLowerCase().includes(keyword)))
    : logs;
  const offset = (page - 1) * pageSize;
  return {
    success: true,
    data: filtered.slice(offset, offset + pageSize),
    total: filtered.length,
    page,
    pageSize
  };
});
