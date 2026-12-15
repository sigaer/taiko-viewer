import { changeRelationship } from '../../infrastructure/da2/relationships.ts';
import { authorThreads } from '../../infrastructure/da2/discussion.ts';
import { notifications, unread, relationshipPage } from '../../infrastructure/da2/social.ts';
import {forum} from '../../infrastructure/da2/community.ts';
import type { H3Event } from "h3";
import { createError } from "h3";
import type {
  ForumMeSummary,
  ForumNotification,
  ForumPreferences,
  ForumRelationshipItem,
  ForumUserProfile
} from "~/types/forum";
import {getAccountProfile} from "~/server/utils/account/profile";
import {requireAccountUser} from "~/server/utils/account/auth";
import { createServerMessageTranslator, translateServerMessage } from "~/server/utils/server-messages";
import { type NotificationRow, clipText, countUnreadNotifications, getRelationshipState, getUserInteractionStats, getViewer, loadBadgeMap, loadThreadFavoriteSet, loadThreadLikeSet, sanitizeInt, sanitizeThreadCard, toIso } from "../../internal/forum/shared";

const renderNotificationText = (
  row: Pick<NotificationRow, "title" | "body" | "message_key" | "message_params_json">,
  locale: string
) => {
  if (!row.message_key) {
    return {
      title: row.title,
      body: row.body
    };
  }
  let params: Record<string, unknown> | undefined;
  try {
    params = row.message_params_json ? (JSON.parse(row.message_params_json) as Record<string, unknown>) : undefined;
  } catch {
    params = undefined;
  }
  return {
    title: translateServerMessage(locale, `${row.message_key}.title`, params, row.title),
    body: translateServerMessage(locale, `${row.message_key}.body`, params, row.body)
  };
};

export const getForumPreferences = async (event: H3Event): Promise<ForumPreferences> => {

  const user = await requireAccountUser(event);
  return forum.preferences(user.id);
};

export const updateForumPreferences = async (event: H3Event, payload: Record<string, unknown>) => {

  const user = await requireAccountUser(event);

  const recordHistoryEnabled =
    payload.recordHistoryEnabled === undefined ? true : Boolean(payload.recordHistoryEnabled);
  return {ok:true,preferences:await forum.preferences(user.id,recordHistoryEnabled)};
};

export const clearForumHistory = async (event: H3Event) => {

  const user = await requireAccountUser(event);

  await forum.clear(user.id);return {ok:true};
};

export const submitForumFeedback = async (event: H3Event, payload: Record<string, unknown>) => {

  const user = await requireAccountUser(event);

  const content = clipText(String(payload.content || "").trim(), 4000);
  if (!content) {
    throw createError({ statusCode: 400, statusMessage: "请输入反馈内容" });
  }
  const contact = clipText(String(payload.contact || "").trim(), 255);
  const appVersion = clipText(String(payload.appVersion || "").trim(), 64);
  const platform = clipText(String(payload.platform || "").trim(), 64);
  await forum.feedback(user.id,content,contact,appVersion,platform,payload.requestId);return {ok:true};
};

export const getForumMeSummary = async (event: H3Event): Promise<ForumMeSummary> => {

  const user = await requireAccountUser(event);
  const [accountProfile, stats, badgeMap, unreadCount, preferences] = await Promise.all([
    getAccountProfile(user.id),
    getUserInteractionStats(user.id),
    loadBadgeMap([user.id]),
    countUnreadNotifications(user.id),
    getForumPreferences(event)
  ]);
  return {
    user: accountProfile.user,
    forumBadge: badgeMap.get(user.id) || {
      id: user.id,
      username: accountProfile.user.username,
      avatarUrl: accountProfile.user.avatarUrl,
      role: "user",
      roleLabel: "鼓友",
      taikoIdMasked: accountProfile.currentBinding?.taikoId ? `${accountProfile.currentBinding.taikoId.slice(0, 3)}***${accountProfile.currentBinding.taikoId.slice(-2)}` : "未绑定",
      verifiedTitle: accountProfile.currentBinding?.verifiedTitle || null,
      verifiedTitleplateId: accountProfile.currentBinding?.verifiedTitleplateId || null
    },
    currentBinding: accountProfile.currentBinding,
    pendingBinding: accountProfile.pendingBinding,
    verificationStatus: accountProfile.verificationStatus,
    unreadNotificationCount: unreadCount,
    myDonUrl: accountProfile.currentBinding ? "/api/account/my-don" : null,
    stats,
    preferences
  };
};

export const getForumRelationshipList = async (
  event: H3Event,
  query: { scope?: unknown; page?: unknown; pageSize?: unknown }
) => {

  const user = await requireAccountUser(event);

  const scope = String(query.scope || "followers").trim();
  const page = Math.max(1, sanitizeInt(query.page, 1));
  const pageSize = Math.min(50, Math.max(1, sanitizeInt(query.pageSize, 20)));
  const offset = (page - 1) * pageSize;
  const { rows, countRows, mutualSet } = await (async () => {
    return relationshipPage(user.id, scope, pageSize, offset);
  })();
  const badgeMap = await loadBadgeMap(rows.map(row => row.user_id));
  return {
    total: sanitizeInt(countRows[0]?.total),
    page,
    pageSize,
    items: rows.map(
      (row) =>
        ({
          user: badgeMap.get(row.user_id) || {
            id: row.user_id,
            username: "未知鼓友",
            avatarUrl: "https://viewer.sakura-bot.cn/miku.png",
            role: "user",
            roleLabel: "鼓友",
            taikoIdMasked: "未绑定",
            verifiedTitle: null,
            verifiedTitleplateId: null
          },
          createdAt: toIso(row.created_at),
          mutualFollow: scope === "blocked" ? false : mutualSet.has(row.user_id)
        }) satisfies ForumRelationshipItem
    )
  };
};

export const toggleForumFollow = async (
  event: H3Event,
  targetUserIdInput: unknown,
  payload: Record<string, unknown>
) => {

  const user = await requireAccountUser(event);

  const targetUserId = sanitizeInt(targetUserIdInput, 0);
  if (targetUserId <= 0 || targetUserId === user.id) {
    throw createError({ statusCode: 400, statusMessage: "关注目标无效" });
  }
  return changeRelationship(user.id, targetUserId, 'follow', payload.enabled === undefined || Boolean(payload.enabled));
};

export const toggleForumBlock = async (
  event: H3Event,
  targetUserIdInput: unknown,
  payload: Record<string, unknown>
) => {

  const user = await requireAccountUser(event);

  const targetUserId = sanitizeInt(targetUserIdInput, 0);
  if (targetUserId <= 0 || targetUserId === user.id) {
    throw createError({ statusCode: 400, statusMessage: "拉黑目标无效" });
  }
  return changeRelationship(user.id, targetUserId, 'block', payload.enabled === undefined || Boolean(payload.enabled));
};

export const getForumUserProfile = async (event: H3Event, targetUserIdInput: unknown): Promise<ForumUserProfile> => {

  const viewer = await getViewer(event);
  const targetUserId = sanitizeInt(targetUserIdInput, 0);
  if (targetUserId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "用户 ID 无效" });
  }

  const badgeMap = await loadBadgeMap([targetUserId]);
  const relationship = await getRelationshipState(viewer?.id, targetUserId);
  if (!badgeMap.has(targetUserId)) throw createError({statusCode:404,statusMessage:"用户不存在"});
  const [statRows] = [[await getUserInteractionStats(targetUserId)]];
  let latestThreads: ForumUserProfile["latestThreads"] = [];
  if (!relationship.isBlocked) {
    const [threadRows] = [await authorThreads(targetUserId)];
    const likedThreadIds = await loadThreadLikeSet(threadRows.map((row) => row.id), viewer?.id);
    const favoritedThreadIds = await loadThreadFavoriteSet(threadRows.map((row) => row.id), viewer?.id);
    latestThreads = await Promise.all(
      threadRows.map((row) => sanitizeThreadCard(row, badgeMap, likedThreadIds, favoritedThreadIds))
    );
  }
  return {
    user: badgeMap.get(targetUserId) || {
      id: targetUserId,
      username: "未知鼓友",
      avatarUrl: "https://viewer.sakura-bot.cn/miku.png",
      role: "user",
      roleLabel: "鼓友",
      taikoIdMasked: "未绑定",
      verifiedTitle: null,
      verifiedTitleplateId: null
    },
    relationship,
    stats: {
      threadCount: sanitizeInt(statRows[0]?.threadCount),
      followerCount: sanitizeInt(statRows[0]?.followerCount),
      followingCount: sanitizeInt(statRows[0]?.followingCount)
    },
    latestThreads
  };
};

export const getForumUnreadNotificationCount = async (event: H3Event) => {

  const user = await requireAccountUser(event);
  return { unreadCount: await countUnreadNotifications(user.id) };
};

export const getForumNotifications = async (
  event: H3Event,
  query: { page?: unknown; pageSize?: unknown }
) => {

  const { locale } = createServerMessageTranslator(event);
  const user = await requireAccountUser(event);

  const page = Math.max(1, sanitizeInt(query.page, 1));
  const pageSize = Math.min(50, Math.max(1, sanitizeInt(query.pageSize, 20)));
  const offset = (page - 1) * pageSize;
  const { total, rows } = await notifications(user.id, pageSize, offset);
  const badgeMap = await loadBadgeMap(rows.map((row) => row.actor_user_id || 0));
  return {
    total,
    unreadCount: await countUnreadNotifications(user.id),
    page,
    pageSize,
    items: rows.map(
      (row) => {
        const rendered = renderNotificationText(row, locale);
        return {
          id: row.id,
          type: row.type,
          title: rendered.title,
          body: rendered.body,
          isRead: Boolean(row.is_read),
          createdAt: toIso(row.created_at),
          threadId: row.thread_id,
          postId: row.post_id,
          actor: row.actor_user_id ? badgeMap.get(row.actor_user_id) || null : null
        } satisfies ForumNotification;
      }
    )
  };
};

export const markForumNotificationsRead = async (event: H3Event, payload: Record<string, unknown>) => {

  const user = await requireAccountUser(event);

  const ids = Array.isArray(payload.ids)
    ? Array.from(
        new Set(
          payload.ids
            .map((item) => sanitizeInt(item, 0))
            .filter((item) => item > 0)
        )
      )
    : [];
  return { ok: true, unreadCount: await unread(user.id, ids) };
};
