import * as tickets from '../infrastructure/da2/tickets.ts';
import { supportList } from '../infrastructure/da2/account-reads.ts';
import type { H3Event } from "h3";
import { createError } from "h3";
import type {
  SupportMessageAuthorRole,
  SupportReviewDashboard,
  SupportReviewTicketSummary,
  SupportStaffReplyResponse,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketCreateResponse,
  SupportTicketDetail,
  SupportTicketListResponse,
  SupportTicketMessage,
  SupportTicketUserSummary,
  SupportUserMessageResponse
} from "~/types/support";
import { requireAccountUser } from "~/server/utils/account/auth";
import {
  clipText,
  ensureNonEmpty,
  isSiteOperator,
  sendAccountMail,
  toIso
} from "../internal/account/shared";

export type SupportTicketRow = {
  id: number;
  user_id: number;
  title: string;
  category: SupportTicketCategory;
  content: string;
  contact: string | null;
  status: "open" | "closed";
  mail_status: "pending" | "sent" | "failed";
  mail_error: string | null;
  staff_last_read_at: Date | string | null;
  user_last_read_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  username?: string;
  email?: string;
};

export type SupportTicketMessageRow = {
  id: number;
  ticket_id: number;
  author_role: SupportMessageAuthorRole;
  author_user_id: number;
  content: string;
  mail_status: "pending" | "sent" | "failed" | "skipped";
  mail_error: string | null;
  created_at: Date | string;
  username?: string;
};

const SUPPORT_CATEGORIES = new Set<SupportTicketCategory>([
  "account",
  "sync",
  "forum",
  "data",
  "bug",
  "feature",
  "other"
]);

const SUPPORT_CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  account: "账号问题",
  sync: "同步问题",
  forum: "论坛社区",
  data: "数据内容",
  bug: "站点异常",
  feature: "功能建议",
  other: "其他"
};

const SUPPORT_INBOX_FALLBACK = "1106865024@qq.com";
const SUPPORT_SITE_BASE_FALLBACK = "https://forum.sakura-bot.cn";

const getSupportInbox = () => {
  const runtimeConfig = useRuntimeConfig();
  const inbox = String(runtimeConfig.supportInbox || process.env.TAIKO_SUPPORT_INBOX || "").trim();
  return inbox || SUPPORT_INBOX_FALLBACK;
};

const getSupportSiteBaseUrl = () => {
  const runtimeConfig = useRuntimeConfig();
  const base = String(runtimeConfig.public?.siteBaseUrl || process.env.TAIKO_PUBLIC_BASE_URL || "").trim();
  return (base || SUPPORT_SITE_BASE_FALLBACK).replace(/\/+$/, "");
};

const buildSupportReviewUrl = (ticketId: number) =>
  `${getSupportSiteBaseUrl()}/account/support/review?id=${ticketId}`;

const buildSupportPageUrl = () => `${getSupportSiteBaseUrl()}/support`;

export const requireSiteOperator = async (event: H3Event) => {
  const user = await requireAccountUser(event);
  if (!isSiteOperator(user)) {
    throw createError({ statusCode: 403, statusMessage: "无权访问工单审批台" });
  }
  return user;
};

const normalizeSupportContent = (value: unknown, limit: number) => {
  const normalized = String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (normalized.length <= limit) return normalized;
  return normalized.slice(0, limit).trim();
};

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const renderMultilineHtml = (value: string) => escapeHtml(value).replace(/\n/g, "<br>");

const normalizeCategory = (value: unknown): SupportTicketCategory => {
  const category = String(value || "").trim() as SupportTicketCategory;
  if (!SUPPORT_CATEGORIES.has(category)) {
    throw createError({ statusCode: 400, statusMessage: "工单分类无效" });
  }
  return category;
};

const normalizeSupportTicketInput = (payload: Record<string, unknown>) => {
  const title = clipText(String(payload.title || "").trim(), 120);
  const content = normalizeSupportContent(payload.content, 8000);
  const contact = clipText(String(payload.contact || "").trim(), 255);
  const category = normalizeCategory(payload.category);
  ensureNonEmpty(title, "请输入工单标题");
  ensureNonEmpty(content, "请输入工单内容");
  return {
    title,
    category,
    content,
    contact: contact || null
  };
};

const normalizeMessageInput = (payload: Record<string, unknown>) => {
  const content = normalizeSupportContent(payload.content, 8000);
  ensureNonEmpty(content, "请输入留言内容");
  return content;
};

const toSupportTicket = (
  row: SupportTicketRow,
  extras: { hasUnread?: boolean; messageCount?: number } = {}
): SupportTicket => ({
  id: row.id,
  title: row.title,
  category: row.category,
  content: row.content,
  contact: row.contact,
  status: row.status,
  mailStatus: row.mail_status,
  hasUnread: extras.hasUnread,
  messageCount: extras.messageCount,
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at)
});

const toSupportTicketUser = (row: SupportTicketRow): SupportTicketUserSummary => ({
  id: row.user_id,
  username: String(row.username || ""),
  email: String(row.email || "")
});

const toSupportMessage = (row: SupportTicketMessageRow, options: { isInitial?: boolean } = {}): SupportTicketMessage => ({
  id: row.id,
  authorRole: row.author_role,
  authorUserId: row.author_user_id,
  authorUsername: row.username || undefined,
  content: row.content,
  mailStatus: row.mail_status,
  createdAt: toIso(row.created_at),
  isInitial: options.isInitial
});

const buildInitialMessage = (row: SupportTicketRow, username?: string): SupportTicketMessage => ({
  id: 0,
  authorRole: "user",
  authorUserId: row.user_id,
  authorUsername: username,
  content: row.content,
  mailStatus: "skipped",
  createdAt: toIso(row.created_at),
  isInitial: true
});

async function deliver(id:number,user:number,ticket:number|null,send:()=>Promise<unknown>) {
  let sent=false;
  try {
    await send();
    sent=true;
  } catch {
    console.warn("[support] 工单已保存，邮件未送达");
  }
  await tickets.recordDelivery(id,user,ticket,sent).catch(()=>console.warn("[support] 邮件状态更新失败"));
  return sent;
}

async function pgDetail(id: number, user: number, staff: boolean, mark = true): Promise<SupportTicketDetail> {
  const {row, messages} = await tickets.detail(id, user, staff, mark);
  const hasUnread = messages.some(m => m.author_role === 'staff' &&
    (!row.user_last_read_at || toIso(m.created_at) > toIso(row.user_last_read_at)));
  return {
    ...toSupportTicket(row, {hasUnread, messageCount: messages.length}),
    messages: [buildInitialMessage(row, row.username), ...messages.map(m => toSupportMessage(m))],
    user: staff ? toSupportTicketUser(row) : undefined
  };
}

const sendSupportTicketNotification = async (payload: {
  ticketId: number;
  title: string;
  category: SupportTicketCategory;
  content: string;
  contact: string | null;
  createdAt: string;
  user: SupportTicketUserSummary;
}) => {
  const categoryLabel = SUPPORT_CATEGORY_LABELS[payload.category];
  const reviewUrl = buildSupportReviewUrl(payload.ticketId);
  const text = [
    `Viewer 工单 #${payload.ticketId}`,
    `分类：${categoryLabel} (${payload.category})`,
    `标题：${payload.title}`,
    `提交人：${payload.user.username} <${payload.user.email}>`,
    `用户 ID：${payload.user.id}`,
    `联系信息：${payload.contact || "未填写"}`,
    `提交时间：${payload.createdAt}`,
    "",
    "工单内容：",
    payload.content,
    "",
    "请前往工单审批台回复，不要直接回复此邮件：",
    reviewUrl
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.65; color: #222;">
      <h2 style="margin: 0 0 16px;">Viewer 工单 #${payload.ticketId}</h2>
      <p><strong>分类：</strong>${escapeHtml(categoryLabel)} (${escapeHtml(payload.category)})</p>
      <p><strong>标题：</strong>${escapeHtml(payload.title)}</p>
      <p><strong>提交人：</strong>${escapeHtml(payload.user.username)} &lt;${escapeHtml(payload.user.email)}&gt;</p>
      <p><strong>用户 ID：</strong>${payload.user.id}</p>
      <p><strong>联系信息：</strong>${payload.contact ? escapeHtml(payload.contact) : "未填写"}</p>
      <p><strong>提交时间：</strong>${escapeHtml(payload.createdAt)}</p>
      <p><strong>工单内容：</strong></p>
      <div style="padding: 12px 14px; border-radius: 10px; background: #f7f7f9; white-space: normal;">${renderMultilineHtml(payload.content)}</div>
      <p style="margin-top: 18px;"><strong>请前往工单审批台回复，不要直接回复此邮件。</strong></p>
      <p><a href="${escapeHtml(reviewUrl)}">${escapeHtml(reviewUrl)}</a></p>
    </div>
  `.trim();

  await sendAccountMail({
    to: getSupportInbox(),
    subject: `[Viewer 工单 #${payload.ticketId}] ${categoryLabel} - ${payload.title}`,
    text,
    html
  });
};

const sendSupportFollowUpNotification = async (payload: {
  ticketId: number;
  title: string;
  content: string;
  user: SupportTicketUserSummary;
  createdAt: string;
}) => {
  const reviewUrl = buildSupportReviewUrl(payload.ticketId);
  const text = [
    `Viewer 工单 #${payload.ticketId} 收到新的用户留言`,
    `标题：${payload.title}`,
    `用户：${payload.user.username} <${payload.user.email}>`,
    `留言时间：${payload.createdAt}`,
    "",
    "留言内容：",
    payload.content,
    "",
    "请前往工单审批台处理：",
    reviewUrl
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.65; color: #222;">
      <h2 style="margin: 0 0 16px;">工单 #${payload.ticketId} 收到新的用户留言</h2>
      <p><strong>标题：</strong>${escapeHtml(payload.title)}</p>
      <p><strong>用户：</strong>${escapeHtml(payload.user.username)} &lt;${escapeHtml(payload.user.email)}&gt;</p>
      <p><strong>留言时间：</strong>${escapeHtml(payload.createdAt)}</p>
      <p><strong>留言内容：</strong></p>
      <div style="padding: 12px 14px; border-radius: 10px; background: #f7f7f9;">${renderMultilineHtml(payload.content)}</div>
      <p style="margin-top: 18px;"><strong>请前往工单审批台处理，不要直接回复此邮件。</strong></p>
      <p><a href="${escapeHtml(reviewUrl)}">${escapeHtml(reviewUrl)}</a></p>
    </div>
  `.trim();

  await sendAccountMail({
    to: getSupportInbox(),
    subject: `[Viewer 工单 #${payload.ticketId}] 用户追加留言 - ${payload.title}`,
    text,
    html
  });
};

const sendSupportReplyToUser = async (payload: {
  ticketId: number;
  title: string;
  content: string;
  username: string;
  email: string;
  closed: boolean;
}) => {
  const supportUrl = buildSupportPageUrl();
  const statusNote = payload.closed ? "此工单已标记为处理完成。" : "如需继续沟通，可在工单支持页追加留言。";
  const text = [
    `${payload.username}，你的 Viewer 工单 #${payload.ticketId} 收到站务回复。`,
    `标题：${payload.title}`,
    "",
    "站务回复：",
    payload.content,
    "",
    statusNote,
    `工单支持页：${supportUrl}`
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.65; color: #222;">
      <p>${escapeHtml(payload.username)}，你的 Viewer 工单 #${payload.ticketId} 收到站务回复。</p>
      <p><strong>标题：</strong>${escapeHtml(payload.title)}</p>
      <p><strong>站务回复：</strong></p>
      <div style="padding: 12px 14px; border-radius: 10px; background: #f7f7f9;">${renderMultilineHtml(payload.content)}</div>
      <p style="margin-top: 16px;">${escapeHtml(statusNote)}</p>
      <p><a href="${escapeHtml(supportUrl)}">${escapeHtml(supportUrl)}</a></p>
    </div>
  `.trim();

  await sendAccountMail({
    to: payload.email,
    subject: `[Viewer 工单 #${payload.ticketId}] 站务回复：${payload.title}`,
    text,
    html
  });
};

const computeStaffUnread = (row: SupportTicketRow) => {
  if (row.status !== "open") return false;
  if (!row.staff_last_read_at) return true;
  return toIso(row.updated_at) > toIso(row.staff_last_read_at);
};

export const listSupportTickets = async (event: H3Event): Promise<SupportTicketListResponse> => {

  const user = await requireAccountUser(event);
  const rows = await supportList(user.id);
  return { items: rows.map(row => toSupportTicket(row, row)) };
};

export const getSupportTicketDetail = async (event: H3Event, ticketIdInput: unknown): Promise<SupportTicketDetail> => {

  const user = await requireAccountUser(event);
  const ticketId = Number(ticketIdInput);
  if (!Number.isFinite(ticketId) || ticketId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "工单编号无效" });
  }

  return pgDetail(ticketId, user.id, false);
};

export const addSupportTicketMessage = async (
  event: H3Event,
  ticketIdInput: unknown,
  payload: Record<string, unknown>
): Promise<SupportUserMessageResponse> => {

  const user = await requireAccountUser(event);
  const ticketId = Number(ticketIdInput);
  if (!Number.isFinite(ticketId) || ticketId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "工单编号无效" });
  }

  const content=normalizeMessageInput(payload);
  const {messageId,created}=await tickets.postMessage(user.id,ticketId,false,content,false,payload.requestId);
  const ticket=await pgDetail(ticketId,user.id,false,false);
  const message=ticket.messages.find(m=>m.id===messageId);
  const mailDelivered=created ? await deliver(messageId,user.id,ticketId,()=>sendSupportFollowUpNotification({
    ticketId,title:ticket.title,content,user:{id:user.id,username:user.username,email:user.email},
    createdAt:new Date().toISOString()
  })) : message?.mailStatus==='sent';
  if (message && created) message.mailStatus=mailDelivered?'sent':'failed';
  return {ok:true,ticket,mailDelivered};
};

export const createSupportTicket = async (
  event: H3Event,
  payload: Record<string, unknown>
): Promise<SupportTicketCreateResponse> => {

  const user = await requireAccountUser(event);
  const normalized = normalizeSupportTicketInput(payload);
  const {id,created}=await tickets.createTicket(user.id,normalized,payload.requestId);
  const {row}=await tickets.detail(id,user.id,false,false);
  const mailDelivered=created ? await deliver(id,user.id,null,()=>sendSupportTicketNotification({
    ticketId:id,...normalized,createdAt:toIso(row.created_at),
    user:{id:user.id,username:user.username,email:user.email}
  })) : row.mail_status==='sent';
  if (created) row.mail_status=mailDelivered?'sent':'failed';
  return {ok:true,ticket:toSupportTicket(row,{messageCount:0,hasUnread:false}),mailDelivered};
};

const toReviewSummary = (row: SupportTicketRow): SupportReviewTicketSummary => ({
  ...toSupportTicket(row, { messageCount: undefined }),
  hasUnread: computeStaffUnread(row),
  user: toSupportTicketUser(row)
});

export const getSupportReviewDashboard = async (event: H3Event): Promise<SupportReviewDashboard> => {

  await requireSiteOperator(event);
  return {
    pending:(await tickets.review('open')).map(toReviewSummary),
    history:(await tickets.review('closed')).map(toReviewSummary)
  };
};

export const getSupportReviewTicketDetail = async (
  event: H3Event,
  ticketIdInput: unknown
): Promise<SupportTicketDetail> => {

  const operator = await requireSiteOperator(event);
  const ticketId = Number(ticketIdInput);
  if (!Number.isFinite(ticketId) || ticketId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "工单编号无效" });
  }

  return pgDetail(ticketId, operator.id, true);
};

export const replySupportTicketAsStaff = async (
  event: H3Event,
  ticketIdInput: unknown,
  payload: Record<string, unknown>
): Promise<SupportStaffReplyResponse> => {

  const staff = await requireSiteOperator(event);
  const ticketId = Number(ticketIdInput);
  if (!Number.isFinite(ticketId) || ticketId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "工单编号无效" });
  }

  const content=normalizeMessageInput(payload),closed=Boolean(payload.close);
  const {messageId,created}=await tickets.postMessage(staff.id,ticketId,true,content,closed,payload.requestId);
  const ticket=await pgDetail(ticketId,staff.id,true);
  const message=ticket.messages.find(m=>m.id===messageId);
  const mailDelivered=created ? await deliver(messageId,staff.id,ticketId,()=>sendSupportReplyToUser({
    ticketId,title:ticket.title,content,username:ticket.user!.username,email:ticket.user!.email,closed
  })) : message?.mailStatus==='sent';
  if (message && created) message.mailStatus=mailDelivered?'sent':'failed';
  return {ok:true,ticket,mailDelivered};
};

export const closeSupportTicketAsStaff = async (
  event: H3Event,
  ticketIdInput: unknown
): Promise<{ ok: true; ticket: SupportTicketDetail }> => {

  const operator = await requireSiteOperator(event);
  const ticketId = Number(ticketIdInput);
  if (!Number.isFinite(ticketId) || ticketId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "工单编号无效" });
  }

  await tickets.postMessage(operator.id,ticketId,true,'',true,undefined);
  return {ok:true,ticket:await pgDetail(ticketId,operator.id,true)};
};
