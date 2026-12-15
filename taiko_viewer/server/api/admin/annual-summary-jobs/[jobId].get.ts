import { createError, getQuery, getRouterParam } from "h3";
import { getArchiveJob } from "~/server/services/account/annual-summary/archive";
import { requireTaikoAdminSession } from "~/server/utils/admin/auth";
import { isAnnualReportOperator } from "~/server/utils/admin/annual-report-access";

export default defineEventHandler(async (event) => {
  const session = await requireTaikoAdminSession(event);
  if (!isAnnualReportOperator(session.user.username)) throw createError({ statusCode: 403, statusMessage: "无年度报告管理权限" });
  return getArchiveJob(String(getRouterParam(event, "jobId") || ""), getQuery(event).locale);
});
