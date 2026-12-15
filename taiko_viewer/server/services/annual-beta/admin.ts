import type { H3Event } from 'h3';
import { createError } from 'h3';
import { requireTaikoAdminSession } from '~/server/utils/admin/auth';
import { isAnnualReportOperator } from '~/server/utils/admin/annual-report-access';

export { betaDashboard, betaParticipant } from '../../infrastructure/da2/annual-beta.ts';

export const requireBetaAdmin = async (event: H3Event) => {
  const session = await requireTaikoAdminSession(event);
  if (!isAnnualReportOperator(session.user.username)) throw createError({ statusCode: 403, statusMessage: '无年度报告管理权限' });
  return session;
};
