import { annual } from '../../../infrastructure/da2/annual.ts';
import { readAnnualPolicy } from './policy';
import type { H3Event } from "h3";
import { createError } from "h3";
import { accountStore } from "~/server/utils/account-db";
import { requireAccountUser } from "~/server/utils/account/auth";

export const hasAccountAnnualSummaryAccess = async (userId: number) => {

  const db = accountStore();
  if (!(await db.exists(userId))) return false;
  return (await readAnnualPolicy()).mode === "public" || await annual.access(userId);
};

export const requireAccountAnnualSummaryUser = async (event: H3Event) => {
  const user = await requireAccountUser(event);
  if (!(await hasAccountAnnualSummaryAccess(user.id))) {
    throw createError({ statusCode: 403, statusMessage: "2026 年度回顾暂未对外开放" });
  }
  return user;
};
