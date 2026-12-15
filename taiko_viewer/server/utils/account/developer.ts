import {applyDeveloper, decideDeveloper} from '../../infrastructure/da2/developer-applications.ts';
import { applications } from '../../infrastructure/da2/account-reads.ts';
import {sanitizeDeveloperScores} from '../../infrastructure/account/developer-score-dto';
import { readAuthorizedSourceUserdata } from "../../services/account/source-access.ts";
import { privateSourceResponse } from "../../infrastructure/account/private-source-response.ts";
import {isMergedSource} from '../../infrastructure/account/merged-source-id.ts';
import {readAuthorizedMergedSource} from '../../services/account/merged-source-read.ts';
import type { H3Event, MultiPartData } from "h3";
import { createError, isError } from "h3";
import { PublicationUnavailableError } from "../../infrastructure/taiko-publication/client.ts";
import { type DeveloperApplicationRow, ensureNonEmpty, isSiteOperator, sha256 } from "~/server/internal/account/shared";
import {
  type DeveloperApplicationPublic,
  generateDeveloperToken,
  getActiveDeveloperTokenRow,
  getDeveloperTokenRowByHash,
  maskDeveloperToken,
  normalizeDeveloperApplicationInput,
  normalizeReviewNote,
  readDeveloperApplicationMultipart,
  readDeveloperBearerToken,
  sendDeveloperApplicationNotification,
  sendDeveloperApprovedMail,
  sendDeveloperRejectedMail,
  toDeveloperApplicationPublic,
  toDeveloperTokenPublic,
  touchDeveloperToken,
  uploadDeveloperApplicationImages
} from "~/server/internal/account/developer";
import { requireAccountUser } from "./auth";

type DeveloperApplicationJoinedRow = DeveloperApplicationRow & {
  applicant_id: number | null;
  applicant_username: string | null;
  applicant_email: string | null;
  reviewer_id: number | null;
  reviewer_username: string | null;
  reviewer_email: string | null;
};

const getDeveloperApplicationRows = async (query: {
  userId?: number;
  status?: string;
  limit?: number;
}) => {
  return applications(query);
};

const getLatestDeveloperApplicationRow = async (userId: number) => {
  const rows = await getDeveloperApplicationRows({ userId, limit: 1 });
  return rows[0] || null;
};

const getDeveloperApplicationHistory = async (userId: number) => {
  const rows = await getDeveloperApplicationRows({ userId, limit: 10 });
  return rows.map((row) => toDeveloperApplicationPublic(row)).filter(Boolean) as DeveloperApplicationPublic[];
};

export const isDeveloperReviewer = isSiteOperator;

export const requireDeveloperReviewer = async (event: H3Event) => {
  const user = await requireAccountUser(event);
  if (!isDeveloperReviewer(user)) {
    throw createError({ statusCode: 403, statusMessage: "只有 sigaer 可以审批开发者权限申请" });
  }
  return user;
};

export const getDeveloperApplicationStatus = async (event: H3Event) => {
  const user = await requireAccountUser(event);
  const [currentApplication, history, tokenRow] = await Promise.all([
    getLatestDeveloperApplicationRow(user.id),
    getDeveloperApplicationHistory(user.id),
    getActiveDeveloperTokenRow(user.id)
  ]);
  return {
    canReview: isDeveloperReviewer(user),
    currentApplication: toDeveloperApplicationPublic(currentApplication),
    history,
    token: toDeveloperTokenPublic(tokenRow)
  };
};

const ensureDeveloperApplicationAllowed = async (userId: number) => {
  const latest = await getLatestDeveloperApplicationRow(userId);
  if (!latest) return;
  if (latest.status === "pending") {
    throw createError({ statusCode: 409, statusMessage: "你已有待审批的开发者申请，请等待处理结果" });
  }
  if (latest.status === "approved") {
    throw createError({ statusCode: 409, statusMessage: "你的开发者权限已通过，无需重复申请" });
  }
};

export const submitDeveloperApplication = async (
  event: H3Event,
  form?: { reason: string; replyEmail: string; images: MultiPartData[] }
) => {
  const user = await requireAccountUser(event);
  await ensureDeveloperApplicationAllowed(user.id);
  const payload = form || (await readDeveloperApplicationMultipart(event));
  const normalized = normalizeDeveloperApplicationInput(payload);
  const imageUrls = await uploadDeveloperApplicationImages(user.id, payload.images);
  let rows: DeveloperApplicationJoinedRow[];
  {
    const row = await applyDeveloper(user.id,normalized,imageUrls);
    rows = [{...row,applicant_id:user.id,applicant_username:user.username,applicant_email:user.email,
      reviewer_id:null,reviewer_username:null,reviewer_email:null}];
  }
  await sendDeveloperApplicationNotification({
    applicantUsername: user.username,
    applicantEmail: user.email,
    replyEmail: normalized.replyEmail,
    reason: normalized.reason,
    imageUrls,
    createdAt: rows[0]?.created_at ? String(rows[0].created_at) : new Date().toISOString()
  }).catch(()=>console.warn("[developer] 申请通知发送失败"));
  return {
    ok: true,
    application: toDeveloperApplicationPublic(rows[0] || null)
  };
};

export const getDeveloperReviewDashboard = async (event: H3Event) => {
  await requireDeveloperReviewer(event);
  const [pendingRows, historyRows] = await Promise.all([
    getDeveloperApplicationRows({ status: "pending", limit: 20 }),
    getDeveloperApplicationRows({ limit: 30 })
  ]);
  return {
    pending: pendingRows.map((row) => toDeveloperApplicationPublic(row)).filter(Boolean) as DeveloperApplicationPublic[],
    history: historyRows.map((row) => toDeveloperApplicationPublic(row)).filter(Boolean) as DeveloperApplicationPublic[]
  };
};

export const reviewDeveloperApplication = async (
  event: H3Event,
  payload: { applicationId?: unknown; action?: unknown; reviewNote?: unknown }
) => {
  const reviewer = await requireDeveloperReviewer(event);
  const applicationId = Number(payload.applicationId || 0);
  if (!Number.isInteger(applicationId) || applicationId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "申请记录无效" });
  }
  const action = String(payload.action || "").trim().toLowerCase();
  if (!["approve", "reject"].includes(action)) {
    throw createError({ statusCode: 400, statusMessage: "审批动作无效" });
  }
  const reviewNote = normalizeReviewNote(payload.reviewNote, action === "reject");
  const rows = await applications({id:applicationId,limit:1});
  const application = rows[0];
  if (!application) {
    throw createError({ statusCode: 404, statusMessage: "未找到该开发者申请" });
  }
  if (application.status !== "pending") {
    throw createError({ statusCode: 409, statusMessage: "该申请已处理，请刷新后重试" });
  }

  let issuedToken = "";
  let mailDelivered = true;
  let decision: DeveloperApplicationJoinedRow;
  if (action === "approve") {
    issuedToken = generateDeveloperToken();
    decision = {...await decideDeveloper(application,reviewer.id,reviewNote,{hash:sha256(issuedToken),mask:maskDeveloperToken(issuedToken)}),
      reviewer_id:reviewer.id,reviewer_username:reviewer.username,reviewer_email:reviewer.email};
    try {
      await sendDeveloperApprovedMail({
        email: application.reply_email,
        username: application.applicant_username || application.applicant_email || `用户 ${application.user_id}`,
        token: issuedToken,
        reviewNote
      });
    } catch (error) {
      console.error("[developer] 审批通过邮件发送失败", { applicationId });
      mailDelivered = false;
    }
  } else {
    decision = {...await decideDeveloper(application,reviewer.id,reviewNote,null),
      reviewer_id:reviewer.id,reviewer_username:reviewer.username,reviewer_email:reviewer.email};
    try {
      await sendDeveloperRejectedMail({
        email: application.reply_email,
        username: application.applicant_username || application.applicant_email || `用户 ${application.user_id}`,
        reviewNote
      });
    } catch (error) {
      console.error("[developer] 审批拒绝邮件发送失败", { applicationId });
      mailDelivered = false;
    }
  }

  return {
    ok: true,
    action,
    mailDelivered,
    issuedToken: issuedToken || null,
    application: toDeveloperApplicationPublic(decision)
  };
};

export const requireDeveloperToken = async (event: H3Event) => {
  const token = readDeveloperBearerToken(event);
  ensureNonEmpty(token, "缺少开发者 token");
  const row = await getDeveloperTokenRowByHash(token);
  if (!row) {
    throw createError({ statusCode: 401, statusMessage: "开发者 token 无效或已失效" });
  }
  await touchDeveloperToken(row.id);
  return row;
};

export const getDeveloperUserdataByUserid = async (event: H3Event, useridInput: unknown) => {
  try {
    const { enforceTaikoOpenQuota } = await import("~/server/utils/taiko-open");
    await enforceTaikoOpenQuota(event, "developer_userdata");
    const userid = String(useridInput || "").trim();
    ensureNonEmpty(userid, "缺少 userid");
    return await privateSourceResponse(event, 'current', async () => sanitizeDeveloperScores(await ( isMergedSource(userid)?readAuthorizedMergedSource(event,userid,'current'):readAuthorizedSourceUserdata(event, userid))));
  } catch (error) {
    if (isError(error) || error instanceof PublicationUnavailableError) throw error;
    throw new PublicationUnavailableError();
  }
};
