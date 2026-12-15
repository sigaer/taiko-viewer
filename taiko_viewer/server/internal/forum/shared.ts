import {mentionedUsers,notify} from '../../infrastructure/da2/forum-actions.ts';
import {discussion} from '../../infrastructure/da2/discussion.ts';
import { forumProfile, blockedAuthors } from '../../infrastructure/da2/discussion.ts';
import { badges, marks, unread, interactionStats, relationship } from '../../infrastructure/da2/social.ts';
import {forum} from '../../infrastructure/da2/community.ts';
import type { H3Event } from "h3";
import { createError } from "h3";
import { createOssClient, getOssRuntimeConfig } from "../../infrastructure/oss.ts";
import sharp from "sharp";
import type { ForumContentBlock, ForumNotificationType, ForumRole, ForumSection, ForumThreadCard, ForumThreadSort, ForumThreadType, ForumUserBadge } from "~/types/forum";
import { getIndexedSongCatalog as getSongCatalog } from "~/server/services/content/songs";
import { getSongCoverUrl } from "~/server/services/content/covers";
import {
  FORUM_NOTIFICATION_TYPES,
  FORUM_ROLES,
  FORUM_THREAD_SORTS,
  FORUM_THREAD_TYPES
} from "~/types/forum";
import { getAccountTitlesMap } from "~/server/utils/account-titles";
import { getAccountUserFromEvent, requireAccountUser } from "~/server/utils/account/auth";
import { ensureForumSchema } from "~/server/utils/forum-db";
import { FORUM_IMAGE_MAX_BYTES } from "~/utils/forum";

export { ensureForumSchema };

export const IMAGE_MAX_BYTES = FORUM_IMAGE_MAX_BYTES;
export const DEFAULT_AVATAR = "https://viewer.sakura-bot.cn/miku.png";
export const DEFAULT_TAGS = ["全良", "段位", "攻略", "金冠", "活动"];
export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif"
] as const;
export const ALLOWED_IMAGE_FORMATS = new Set(["jpeg", "png", "webp", "gif"]);

export type ForumProfileRow = {
  user_id: number;
  role: ForumRole;
  record_history_enabled?: number;
};

export type BindingRow = {
  user_id: number;
  taiko_id: string | null;
  verified_title: string | null;
  verified_titleplate_id: number | null;
};

export type SectionRow = {
  id: number;
  slug: string;
  name: string;
  description: string;
  icon: string;
  accent_color: string;
  sort_order: number;
  threadCount?: number;
  postCount?: number;
  featuredThreadCount?: number;
};

export type ThreadRow = {
  id: number;
  section_id: number;
  author_user_id: number;
  thread_type: ForumThreadType;
  title: string;
  summary: string;
  content_blocks_json: string;
  cover_image_url: string | null;
  tags_json: string | null;
  song_id: number | null;
  difficulty_type: number | null;
  level: number | null;
  /** "deleted": removed by its author (forum/ownership.ts); never listed, 404 for everyone */
  status: "published" | "hidden" | "deleted";
  is_pinned: number;
  is_featured: number;
  is_locked: number;
  view_count: number;
  like_count: number;
  reply_count: number;
  latest_post_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
  section_slug: string;
  section_name: string;
  section_icon: string;
  section_accent_color: string;
};

export type PostRow = {
  id: number;
  thread_id: number;
  author_user_id: number;
  parent_post_id: number | null;
  root_post_id: number | null;
  floor_no: number;
  body_text: string;
  content_blocks_json: string | null;
  like_count: number;
  status: "published" | "hidden" | "deleted";
  created_at: Date | string;
};

export type NotificationRow = {
  id: number;
  user_id: number;
  actor_user_id: number | null;
  type: ForumNotificationType;
  title: string;
  body: string;
  message_key: string | null;
  message_params_json: string | null;
  thread_id: number | null;
  post_id: number | null;
  is_read: number;
  created_at: Date | string;
};

export const toIso = (value: Date | string | number | null | undefined) => {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString();
};

export const sanitizeInt = (value: unknown, fallback = 0) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.trunc(parsed);
};

export const clipText = (value: string, limit: number) => {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, limit - 1)}…`;
};

export const detectImageFormat = async (buffer: Buffer) => {
  try {
    const metadata = await sharp(buffer, { animated: true }).metadata();
    return String(metadata.format || "").toLowerCase();
  } catch {
    return "";
  }
};

export const ensureNonEmpty = (value: string, message: string) => {
  if (!value) {
    throw createError({ statusCode: 400, statusMessage: message });
  }
};

export const requireConfiguredOss = () => {
  const config = getOssRuntimeConfig();
  if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.accessKeySecret) {
    throw createError({
      statusCode: 500,
      statusMessage: "OSS 未配置，暂时无法上传论坛图片"
    });
  }
  return config;
};

export const getOssClient = () => createOssClient(requireConfiguredOss());

export const getDifficultyLabel = (difficultyType: number | null | undefined) => {
  switch (Number(difficultyType || 0)) {
    case 1:
      return "简单";
    case 2:
      return "普通";
    case 3:
      return "困难";
    case 4:
      return "魔王";
    case 5:
      return "里谱";
    default:
      return "未绑定谱面";
  }
};

export const getRoleLabel = (role: ForumRole) => {
  switch (role) {
    case "admin":
      return "站务";
    case "moderator":
      return "版主";
    default:
      return "鼓友";
  }
};

export const maskTaikoId = (value: string | null | undefined) => {
  const raw = String(value || "").trim();
  if (!raw) return "未绑定";
  if (raw.length <= 5) return `${raw[0] || "*"}***`;
  return `${raw.slice(0, 3)}***${raw.slice(-2)}`;
};

export const parseJsonArray = <T>(value: string | null | undefined, fallback: T[] = []) => {
  if (!value) return fallback;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
};

export const buildSummaryFromBlocks = (blocks: ForumContentBlock[]) => {
  const firstParagraph = blocks.find((block): block is Extract<ForumContentBlock, {type: "paragraph"}> => block.type === "paragraph" && Boolean(block.text.trim()));
  return clipText(firstParagraph?.text || "这是一篇新的太鼓讨论帖。", 120);
};

export const sanitizeBlocks = (input: unknown, maxBlocks: number) => {
  if (!Array.isArray(input) || !input.length) {
    return [];
  }
  const blocks: ForumContentBlock[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    if (record.type === "paragraph") {
      const text = String(record.text || "").trim();
      if (!text) continue;
      blocks.push({
        type: "paragraph",
        text: clipText(text, 4000)
      });
      continue;
    }
    if (record.type === "image") {
      const imageUrl = String(record.imageUrl || "").trim();
      if (!imageUrl) continue;
      blocks.push({
        type: "image",
        imageUrl,
        alt: clipText(String(record.alt || ""), 120),
        caption: clipText(String(record.caption || ""), 160)
      });
    }
  }
  return blocks.slice(0, maxBlocks);
};

export const normalizeContentBlocks = (input: unknown) => {
  const blocks = sanitizeBlocks(input, 50);
  if (!blocks.length) {
    throw createError({ statusCode: 400, statusMessage: "帖子正文不能为空" });
  }
  return blocks;
};

export const normalizeReplyContentBlocks = (payload: Record<string, unknown>) => {
  const bodyText = clipText(String(payload.bodyText || "").trim(), 1000);
  const imageBlocks = sanitizeBlocks(payload.contentBlocks, 5).filter((block) => block.type === "image");
  const blocks: ForumContentBlock[] = [];
  if (bodyText) {
    blocks.push({
      type: "paragraph",
      text: bodyText
    });
  }
  blocks.push(...imageBlocks.slice(0, 4));
  if (!blocks.length) {
    throw createError({ statusCode: 400, statusMessage: "回复内容不能为空" });
  }
  if (imageBlocks.length > 4) {
    throw createError({
      statusCode: 400,
      statusMessage: "单条回复最多上传 4 张图片"
    });
  }
  return blocks;
};

export const getReplyBodyText = (blocks: ForumContentBlock[]) =>
  blocks
    .filter(
      (block): block is Extract<ForumContentBlock, { type: "paragraph" }> => block.type === "paragraph"
    )
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n")
    .trim();

export const getReplyNotificationSnippet = (blocks: ForumContentBlock[]) => {
  const bodyText = getReplyBodyText(blocks);
  return bodyText || "发来了一条图片回复";
};

export const normalizeStoredReplyBlocks = (value: string | null | undefined, bodyText: string) => {
  const parsed = sanitizeBlocks(parseJsonArray<ForumContentBlock>(value), 5);
  if (parsed.length) {
    return parsed;
  }
  if (!bodyText.trim()) {
    return [];
  }
  return [
    {
      type: "paragraph",
      text: clipText(bodyText, 1000)
    }
  ] satisfies ForumContentBlock[];
};

export const normalizeTags = (input: unknown) => {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of input) {
    const tag = clipText(String(item || "").trim(), 16);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= 6) break;
  }
  return tags;
};

export const normalizeThreadType = (value: unknown): ForumThreadType => {
  const type = String(value || "").trim() as ForumThreadType;
  if (!FORUM_THREAD_TYPES.includes(type)) {
    throw createError({ statusCode: 400, statusMessage: "帖子类型无效" });
  }
  return type;
};

export const normalizeSort = (value: unknown): ForumThreadSort => {
  const sort = String(value || "latest").trim() as ForumThreadSort;
  return FORUM_THREAD_SORTS.includes(sort) ? sort : "latest";
};

export { getSongCatalog };

export const extractMentions = (texts: string[]) => {
  const seen = new Set<string>();
  const mentions: string[] = [];
  const source = texts.join("\n");
  const regex = /@([A-Za-z0-9_\-\u4e00-\u9fa5]{1,64})/g;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(source))) {
    const username = match[1];
    if (seen.has(username)) continue;
    seen.add(username);
    mentions.push(username);
  }
  return mentions;
};

export const ensureForumProfile = async (userId: number) => {
  return forumProfile(userId);
};

export const getViewer = async (event: H3Event) => {
  const account = await getAccountUserFromEvent(event);
  if (!account) return null;
  await ensureForumProfile(account.id);
  return account;
};

export const loadBlockedUserSet = async (userId?: number | null) => {
  const result = new Set<number>();
  if (!userId) return result;
  return blockedAuthors(userId);
};

export const loadThreadFavoriteSet = async (threadIds: number[], viewerUserId?: number | null) => {
  const result = new Set<number>();
  if (!viewerUserId || !threadIds.length) return result;
  return marks('favorite', viewerUserId, threadIds);
};

export const loadBadgeMap = async (userIds: number[]) => {

  const deduped = Array.from(new Set(userIds.filter((id) => Number.isFinite(id) && id > 0)));
  const fallback = new Map<number, ForumUserBadge>();
  if (!deduped.length) return fallback;

  const rows = await badges(deduped);
  const titles = await getAccountTitlesMap(deduped);
  for (const row of rows) {
    const role = FORUM_ROLES.includes((row.role || "user") as ForumRole)
      ? (row.role as ForumRole)
      : "user";
    fallback.set(row.id, {
      id: row.id,
      username: row.username,
      avatarUrl: row.avatar_url || DEFAULT_AVATAR,
      role,
      roleLabel: getRoleLabel(role),
      taikoIdMasked: maskTaikoId(row.taiko_id),
      verifiedTitle: row.verified_title,
      verifiedTitleplateId: row.verified_titleplate_id,
      titles: titles.get(row.id) || []
    });
  }
  return fallback;
};

export const sanitizeSection = (row: SectionRow): ForumSection => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  description: row.description,
  icon: row.icon,
  accentColor: row.accent_color,
  sortOrder: row.sort_order,
  threadCount: sanitizeInt(row.threadCount),
  postCount: sanitizeInt(row.postCount),
  featuredThreadCount: sanitizeInt(row.featuredThreadCount)
});

export const toSongSummary = async (row: { songId: number | null; difficultyType: number | null; level: number | null }) => {
  if (!row.songId) return null;
  const catalog = await getSongCatalog();
  const song = catalog.map.get(Number(row.songId));
  if (!song) return null;
  return {
    id: Number(song.id),
    title: song.song_name || `ID ${song.id}`,
    titleJp: song.song_name_jp || "",
    coverUrl: getSongCoverUrl(Number(song.id)),
    category: song.category || "",
    difficultyType: row.difficultyType ?? null,
    difficultyLabel: getDifficultyLabel(row.difficultyType),
    level: row.level ?? null
  };
};

export const sanitizeThreadCard = async (
  row: ThreadRow,
  badgeMap: Map<number, ForumUserBadge>,
  likedThreadIds: Set<number>,
  favoritedThreadIds: Set<number>
): Promise<ForumThreadCard> => ({
  id: row.id,
  section: {
    id: row.section_id,
    slug: row.section_slug,
    name: row.section_name,
    icon: row.section_icon,
    accentColor: row.section_accent_color
  },
  author: badgeMap.get(row.author_user_id) || {
    id: row.author_user_id,
    username: "未知鼓友",
    avatarUrl: DEFAULT_AVATAR,
    role: "user",
    roleLabel: "鼓友",
    taikoIdMasked: "未绑定",
    verifiedTitle: null,
    verifiedTitleplateId: null
  },
  threadType: row.thread_type,
  title: row.title,
  summary: row.summary,
  coverImageUrl: row.cover_image_url || "",
  tags: parseJsonArray<string>(row.tags_json),
  song: await toSongSummary({
    songId: row.song_id,
    difficultyType: row.difficulty_type,
    level: row.level
  }),
  // deleted rows never reach a card (every read filters them out)
  status: row.status === "hidden" ? "hidden" : "published",
  isPinned: Boolean(row.is_pinned),
  isFeatured: Boolean(row.is_featured),
  isLocked: Boolean(row.is_locked),
  likeCount: sanitizeInt(row.like_count),
  replyCount: sanitizeInt(row.reply_count),
  viewCount: sanitizeInt(row.view_count),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
  latestPostAt: toIso(row.latest_post_at),
  viewerHasLiked: likedThreadIds.has(row.id),
  viewerHasFavorited: favoritedThreadIds.has(row.id)
});

export const loadThreadLikeSet = async (threadIds: number[], viewerUserId?: number | null) => {
  const result = new Set<number>();
  if (!viewerUserId || !threadIds.length) return result;
  return marks('thread', viewerUserId, threadIds);
};

export const loadPostLikeSet = async (postIds: number[], viewerUserId?: number | null) => {
  const result = new Set<number>();
  if (!viewerUserId || !postIds.length) return result;
  return marks('post', viewerUserId, postIds);
};

export const getThreadRowById = async (threadId: number, viewerId?: number) => {
  return threadId>0 ? (await discussion(threadId,viewerId))?.row??null : null;
};

export const countUnreadNotifications = async (userId: number) => {
  return unread(userId);
};

export const recordThreadHistory = async (userId: number, threadId: number) => {
  return forum.view(userId,threadId);
};

export const getUserInteractionStats = async (userId: number) => {
  return interactionStats(userId);
};

export const getRelationshipState = async (viewerUserId: number | null | undefined, targetUserId: number) => {
  if (!viewerUserId) {
    return {
      isSelf: false,
      isFollowing: false,
      isFollowedBy: false,
      isBlocked: false,
      isBlockedBy: false
    };
  }
  if (viewerUserId === targetUserId) {
    return {
      isSelf: true,
      isFollowing: false,
      isFollowedBy: false,
      isBlocked: false,
      isBlockedBy: false
    };
  }
  return relationship(viewerUserId, targetUserId);
};

export const createNotification = async (payload: {
  userId: number;
  actorUserId?: number | null;
  type: ForumNotificationType;
  title: string;
  body: string;
  messageKey?: string | null;
  messageParams?: Record<string, unknown> | null;
  threadId?: number | null;
  postId?: number | null;
}) => {
  if (!FORUM_NOTIFICATION_TYPES.includes(payload.type)) return;
  return notify({...payload,body:clipText(payload.body,255)})
    .catch(()=>console.warn("[forum] 通知暂时无法写入"));
};

export const createMentionNotifications = async (payload: {
  actorUserId: number;
  usernames: string[];
  title: string;
  bodyPrefix: string;
  messageKey?: string | null;
  messageParams?: Record<string, unknown> | null;
  threadId: number;
  postId?: number | null;
}) => {
  if (!payload.usernames.length) return;
  const rows = await mentionedUsers(payload.usernames).catch(()=>{ console.warn("[forum] 提及对象读取失败"); return []; });
  for (const row of rows) {
    if (row.id === payload.actorUserId) continue;
    await createNotification({
      userId: row.id,
      actorUserId: payload.actorUserId,
      type: "mention",
      title: payload.title,
      body: `${payload.bodyPrefix} @${row.username}`,
      messageKey: payload.messageKey || null,
      messageParams: {
        ...(payload.messageParams || {}),
        mentionedUsername: row.username
      },
      threadId: payload.threadId,
      postId: payload.postId || null
    });
  }
};

export const requireModerator = async (event: H3Event) => {
  const user = await requireAccountUser(event);
  const profile = await ensureForumProfile(user.id);
  if (!["moderator", "admin"].includes(profile.role)) {
    throw createError({ statusCode: 403, statusMessage: "需要版主或站务权限" });
  }
  return { user, profile };
};
