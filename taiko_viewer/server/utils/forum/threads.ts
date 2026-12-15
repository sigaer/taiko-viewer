import * as actions from '../../infrastructure/da2/forum-actions.ts';
import { moderate,publish } from '../../infrastructure/da2/community-write.ts';
import { threadPage, discussion } from '../../infrastructure/da2/discussion.ts';
import { sections } from '../../infrastructure/da2/community.ts';
import type { H3Event } from "h3";
import { createError } from "h3";
import { generateForumThreadTitle } from "./thread-title";
import { decideAuthorWrite, FORUM_DELETED_STATUS, type AuthorWriteDecision } from "./ownership";
import type { ForumContentBlock, ForumPostFloor, ForumPostReply, ForumThreadDetail, ForumThreadSort } from "~/types/forum";
import { requireAccountUser } from "~/server/utils/account/auth";
import { type PostRow, type ThreadRow, buildSummaryFromBlocks, clipText, createMentionNotifications, createNotification, ensureForumProfile, extractMentions, getSongCatalog, getThreadRowById, getViewer, loadBadgeMap, loadBlockedUserSet, loadPostLikeSet, loadThreadFavoriteSet, loadThreadLikeSet, normalizeContentBlocks, normalizeReplyContentBlocks, normalizeSort, normalizeStoredReplyBlocks, normalizeTags, normalizeThreadType, parseJsonArray, recordThreadHistory, requireModerator, sanitizeInt, sanitizeSection, sanitizeThreadCard, toIso } from "../../internal/forum/shared";

export const listForumSections = async () => {
  return (await sections()).map(sanitizeSection);
};

export const listForumThreads = async (
  event: H3Event | null,
  query: {
    sectionSlug?: unknown;
    sort?: unknown;
    page?: unknown;
    pageSize?: unknown;
    keyword?: unknown;
    threadType?: unknown;
    songId?: unknown;
    difficultyType?: unknown;
    scope?: unknown;
    includeHidden?: unknown;
  }
) => {

  const viewer = event ? await getViewer(event) : null;
  const viewerProfile = viewer ? await ensureForumProfile(viewer.id) : null;
  const page = Math.max(1, sanitizeInt(query.page, 1));
  const pageSize = Math.min(30, Math.max(1, sanitizeInt(query.pageSize, 12)));
  const sort = normalizeSort(query.sort);
  const keyword = clipText(String(query.keyword || "").trim(), 80);
  const scope = String(query.scope || "").trim();
  const includeHidden =
    Boolean(query.includeHidden) &&
    ["moderator", "admin"].includes(viewerProfile?.role || "");
  const songId = sanitizeInt(query.songId, 0);
  const difficultyType = sanitizeInt(query.difficultyType, 0);
  const kind = ["strategy", "discussion", "achievement", "official", "guide"].includes(String(query.threadType))
    ? String(query.threadType) : "";
  const offset = (page - 1) * pageSize;
  if (scope && !viewer) throw createError({ statusCode: 401, statusMessage: "请先登录" });
  const { rows, total } = await threadPage({
    section: String(query.sectionSlug || ""), kind, keyword, song: songId, difficulty: difficultyType,
    sort, viewer: viewer?.id, hidden: includeHidden, scope, limit: pageSize, offset
  });
  return threadCards(rows, total, page, pageSize, sort, viewer?.id);
};

async function threadCards(rows: ThreadRow[], total: number, page: number, pageSize: number, sort: ForumThreadSort, viewerId?: number) {
  const badgeMap = await loadBadgeMap(rows.map((row) => row.author_user_id));
  const likedThreadIds = await loadThreadLikeSet(rows.map((row) => row.id), viewerId);
  const favoritedThreadIds = await loadThreadFavoriteSet(rows.map((row) => row.id), viewerId);
  return {
    total: sanitizeInt(total),
    page,
    pageSize,
    sort,
    items: await Promise.all(
      rows.map((row) => sanitizeThreadCard(row, badgeMap, likedThreadIds, favoritedThreadIds))
    )
  };
};

export const getForumThreadDetail = async (event: H3Event, threadIdInput: unknown) => {

  const threadId = sanitizeInt(threadIdInput, 0);
  if (threadId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "帖子 ID 无效" });
  }
  const viewer = await getViewer(event);
  const detail = await discussion(threadId, viewer?.id);
  if (!detail) throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  const views = await actions.countView(threadId).catch(()=>console.warn("[forum] 浏览统计更新失败"));
  if (typeof views==="number") detail.row.view_count=views;
  if (viewer) await recordThreadHistory(viewer.id,threadId).catch(()=>console.warn("[forum] 浏览历史更新失败"));
  return renderThread(detail.row, detail.posts, viewer?.id);
};

async function renderThread(row: ThreadRow, postRows: PostRow[], viewerId?: number) {
  const threadId = row.id;
  const badgeMap = await loadBadgeMap([row.author_user_id, ...postRows.map((post) => post.author_user_id)]);
  const likedThreadIds = await loadThreadLikeSet([threadId], viewerId);
  const favoritedThreadIds = await loadThreadFavoriteSet([threadId], viewerId);
  const likedPostIds = await loadPostLikeSet(postRows.map((post) => post.id), viewerId);
  const blockedUserIds = await loadBlockedUserSet(viewerId);
  const thread = await sanitizeThreadCard(row, badgeMap, likedThreadIds, favoritedThreadIds);
  const repliesByRoot = new Map<number, ForumPostReply[]>();
  const floors: ForumPostFloor[] = [];

  for (const post of postRows) {
    const author = badgeMap.get(post.author_user_id) || {
      id: post.author_user_id,
      username: "未知鼓友",
      avatarUrl: "https://viewer.sakura-bot.cn/miku.png",
      role: "user",
      roleLabel: "鼓友",
      taikoIdMasked: "未绑定",
      verifiedTitle: null,
      verifiedTitleplateId: null
    };
    if (post.parent_post_id === null) {
      floors.push({
        id: post.id,
        floorNo: post.floor_no,
        bodyText: post.body_text,
        contentBlocks: normalizeStoredReplyBlocks(post.content_blocks_json, post.body_text),
        likeCount: sanitizeInt(post.like_count),
        createdAt: toIso(post.created_at),
        author,
        viewerHasLiked: likedPostIds.has(post.id),
        isBlockedAuthor: blockedUserIds.has(post.author_user_id),
        replies: []
      });
      continue;
    }
    const rootId = post.root_post_id || post.parent_post_id;
    const bucket = repliesByRoot.get(rootId) || [];
    bucket.push({
      id: post.id,
      parentPostId: post.parent_post_id,
      rootPostId: post.root_post_id,
      bodyText: post.body_text,
      contentBlocks: normalizeStoredReplyBlocks(post.content_blocks_json, post.body_text),
      likeCount: sanitizeInt(post.like_count),
      createdAt: toIso(post.created_at),
      author,
      viewerHasLiked: likedPostIds.has(post.id),
      isBlockedAuthor: blockedUserIds.has(post.author_user_id)
    });
    repliesByRoot.set(rootId, bucket);
  }

  for (const floor of floors) {
    floor.replies = repliesByRoot.get(floor.id) || [];
  }

  return {
    ...thread,
    contentBlocks: normalizeContentBlocks(parseJsonArray<ForumContentBlock>(row.content_blocks_json)),
    posts: floors
  } satisfies ForumThreadDetail;
};

export const validateSongBinding = async (payload: { songId?: unknown; difficultyType?: unknown; level?: unknown }) => {
  const rawSongId = payload.songId;
  const hasSong = rawSongId !== undefined && rawSongId !== null && String(rawSongId).trim() !== "";
  const songId = sanitizeInt(payload.songId, 0);
  if (!hasSong) {
    return {
      songId: null,
      difficultyType: null,
      level: null
    };
  }
  if (songId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "关联曲目无效" });
  }
  const rawDifficulty = payload.difficultyType;
  const hasDifficulty = rawDifficulty !== undefined && rawDifficulty !== null && String(rawDifficulty).trim() !== "";
  const difficultyType = sanitizeInt(rawDifficulty, 0);
  const catalog = await getSongCatalog();
  const song = catalog.map.get(songId);
  if (!song) {
    throw createError({ statusCode: 400, statusMessage: "关联曲目不存在" });
  }
  if (!hasDifficulty) {
    return { songId, difficultyType: null, level: null };
  }
  if (difficultyType < 1 || difficultyType > 5) {
    throw createError({ statusCode: 400, statusMessage: "关联难度无效" });
  }
  const catalogLevel = song[`level_${difficultyType}` as keyof typeof song];
  if (catalogLevel === undefined || catalogLevel === null || String(catalogLevel).trim() === "" || String(catalogLevel).trim() === "-") {
    throw createError({ statusCode: 400, statusMessage: "该歌曲没有此难度谱面" });
  }
  const authoritativeLevel = Number(catalogLevel);
  if (!Number.isFinite(authoritativeLevel) || authoritativeLevel <= 0) {
    throw createError({ statusCode: 400, statusMessage: "该歌曲的难度等级无效" });
  }
  return {
    songId,
    difficultyType,
    level: Math.trunc(authoritativeLevel)
  };
};

export type ForumThreadTitlePolicy = "normal" | "integration";

// Explicit ordinary titles keep their 4-character minimum. Integration callers
// (annual reaction sync) may legitimately post a shorter sentence, so the
// relaxation lives here instead of loosening the shared public rule.
const FORUM_THREAD_TITLE_MIN_LENGTH: Record<ForumThreadTitlePolicy, number> = {
  normal: 4,
  integration: 1
};

export const createForumThreadCore = async (options: {
  actorUserId: number;
  actorUsername: string;
  payload: Record<string, unknown>;
  titlePolicy?: ForumThreadTitlePolicy;
  // Trusted public-entry option, never taken from the request payload.
  autoTitleLocale?: "zh" | "ja";
}) => {

  const { actorUserId, actorUsername, payload } = options;
  const titleMinLength = FORUM_THREAD_TITLE_MIN_LENGTH[options.titlePolicy || "normal"];
  const profile = await ensureForumProfile(actorUserId);
  const generated = options.autoTitleLocale !== undefined && !String(payload.title || "").trim();
  const normalizedBlocks = generated ? normalizeContentBlocks(payload.contentBlocks) : undefined;
  const title = generated
    ? generateForumThreadTitle(normalizedBlocks!, options.autoTitleLocale!)
    : clipText(String(payload.title || ""), 120);
  if (!title) {
    throw createError({ statusCode: 400, statusMessage: "请输入标题" });
  }
  if (!generated && title.length < titleMinLength) {
    throw createError({ statusCode: 400, statusMessage: `标题至少需要 ${titleMinLength} 个字符` });
  }
  const sectionSlug = String(payload.sectionSlug || "").trim();
  if (!sectionSlug) {
    throw createError({ statusCode: 400, statusMessage: "请选择版块" });
  }
  const section = (await sections()).find(s=>s.slug===sectionSlug);
  if (!section) {
    throw createError({ statusCode: 404, statusMessage: "版块不存在" });
  }
  const threadType = normalizeThreadType(payload.threadType);
  if (threadType === "official" && !["moderator", "admin"].includes(profile.role)) {
    throw createError({ statusCode: 403, statusMessage: "只有版主或站务可以发布公告帖" });
  }
  const contentBlocks = normalizedBlocks || normalizeContentBlocks(payload.contentBlocks);
  const paragraphTexts = contentBlocks
    .filter((block) => block.type === "paragraph")
    .map((block) => block.text);
  const summary = clipText(String(payload.summary || "").trim(), 280) || buildSummaryFromBlocks(contentBlocks);
  const tags = normalizeTags(payload.tags);
  const derivedCover = contentBlocks.find((block) => block.type === "image")?.imageUrl || "";
  const coverImageUrl = clipText(String(payload.coverImageUrl || derivedCover || "").trim(), 1024);
  const songBinding = await validateSongBinding(payload);
  let threadId:number;
  threadId=await publish(actorUserId,payload.requestId,{section:section.id,kind:threadType,title,summary,
    blocks:JSON.stringify(contentBlocks),cover:coverImageUrl,tags:JSON.stringify(tags),
    song:songBinding.songId,difficulty:songBinding.difficultyType,level:songBinding.level});
  await createMentionNotifications({
    actorUserId,
    usernames: extractMentions(paragraphTexts),
    title: `你在帖子中被提及：${title}`,
    bodyPrefix: `${actorUsername} 在新帖《${clipText(title, 24)}》中提到了你`,
    messageKey: "forum.notificationMessages.threadMention",
    messageParams: {
      threadTitle: title,
      actorUsername
    },
    threadId
  });
  return { threadId, title, sectionSlug, threadType };
};

export const createForumThread = async (event: H3Event, payload: Record<string, unknown>) => {
  const user = await requireAccountUser(event);
  const created = await createForumThreadCore({
    actorUserId: user.id,
    actorUsername: user.username,
    autoTitleLocale: payload.locale === "ja" ? "ja" : "zh",
    payload
  });
  return await getForumThreadDetail(event, created.threadId);
};

export const createForumReply = async (event: H3Event, threadIdInput: unknown, payload: Record<string, unknown>) => {

  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const threadId = sanitizeInt(threadIdInput, 0);
  const thread = await getThreadRowById(threadId);
  if (!thread || thread.status !== "published") {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }
  if (thread.is_locked) {
    throw createError({ statusCode: 400, statusMessage: "该帖子已锁定，暂时无法回复" });
  }

  const contentBlocks = normalizeReplyContentBlocks(payload);
  const bodyText = contentBlocks
    .filter((block) => block.type === "paragraph")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
  const replySnippet = bodyText || "发来了一条图片回复";
  const parentPostId = sanitizeInt(payload.parentPostId, 0);
  let parentPost: Pick<PostRow,"author_user_id"> | null = null;

  let createdPostId: number;
  {
    const result=await actions.reply(user.id,threadId,parentPostId,bodyText,JSON.stringify(contentBlocks));
    createdPostId=result.id;
    if (result.author) parentPost={author_user_id:result.author};
  }
  if (parentPost) {
    if (parentPost.author_user_id !== user.id) {
      await createNotification({
        userId: parentPost.author_user_id,
        actorUserId: user.id,
        type: "reply",
        title: `你收到一条楼中楼回复：${thread.title}`,
        body: `${user.username} 在《${clipText(thread.title, 20)}》中回复了你：${replySnippet}`,
        messageKey: "forum.notificationMessages.replyToReply",
        messageParams: {
          threadTitle: thread.title,
          actorUsername: user.username,
          replySnippet
        },
        threadId,
        postId: createdPostId
      });
    }
  } else if (thread.author_user_id !== user.id) {
    await createNotification({
      userId: thread.author_user_id,
      actorUserId: user.id,
      type: "reply",
      title: `你的主题收到新回复：${thread.title}`,
      body: `${user.username} 回复了你的帖子《${clipText(thread.title, 20)}》：${replySnippet}`,
      messageKey: "forum.notificationMessages.replyToThread",
      messageParams: {
        threadTitle: thread.title,
        actorUsername: user.username,
        replySnippet
      },
      threadId,
      postId: createdPostId
    });
  }

  await createMentionNotifications({
    actorUserId: user.id,
    usernames: extractMentions(bodyText ? [bodyText] : []),
    title: `你在回复中被提及：${thread.title}`,
    bodyPrefix: `${user.username} 在《${clipText(thread.title, 20)}》的回复中提到了你`,
    messageKey: "forum.notificationMessages.replyMention",
    messageParams: {
      threadTitle: thread.title,
      actorUsername: user.username
    },
    threadId,
    postId: createdPostId
  });

  return await getForumThreadDetail(event, threadId);
};

async function likeAndNotify(user:{id:number;username:string},id:number,post:boolean) {
  const {liked,likeCount,title,threadId,author}=await actions.like(user.id,id,post);
  if (liked && author!==user.id) await createNotification({
    userId:author,actorUserId:user.id,type:"like",
    title:post?`你的回复收到赞：${title}`:`你的帖子收到赞：${title}`,
    body:post?`${user.username} 赞了你在《${clipText(title,20)}》中的回复`:`${user.username} 赞了你的帖子《${clipText(title,20)}》`,
    messageKey:post?"forum.notificationMessages.likeReply":"forum.notificationMessages.likeThread",
    messageParams:{threadTitle:title,actorUsername:user.username},threadId,postId:post?id:null
  });
  return {liked,likeCount};
}

export const toggleForumThreadLike = async (event: H3Event, threadIdInput: unknown) => {

  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const threadId = sanitizeInt(threadIdInput, 0);
  return likeAndNotify(user,threadId,false);
};

export const toggleForumPostLike = async (event: H3Event, postIdInput: unknown) => {

  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const postId = sanitizeInt(postIdInput, 0);
  return likeAndNotify(user,postId,true);
};

export const toggleForumThreadFavorite = async (
  event: H3Event,
  threadIdInput: unknown,
  enabledInput?: unknown
) => {

  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const threadId = sanitizeInt(threadIdInput, 0);
  return actions.favorite(user.id,threadId,enabledInput);
};

export const moderateForumThread = async (event: H3Event, payload: Record<string, unknown>) => {

  const { user } = await requireModerator(event);
  const threadId = sanitizeInt(payload.threadId, 0);
  const action = String(payload.action || "").trim();
  const enabled = payload.enabled === undefined ? true : Boolean(payload.enabled);
  const reason = clipText(String(payload.reason || "").trim(), 255);
  const thread = await getThreadRowById(threadId,user.id);
  // An author-deleted thread is gone; moderation never brings it back.
  if (!thread || thread.status === FORUM_DELETED_STATUS) {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }

  const actionMap: Record<string, { sql: string; label: string }> = {
    pin: { sql: "is_pinned = ?", label: enabled ? "置顶" : "取消置顶" },
    feature: { sql: "is_featured = ?", label: enabled ? "加精" : "取消加精" },
    lock: { sql: "is_locked = ?", label: enabled ? "锁帖" : "解除锁帖" },
    hide: { sql: "status = ?", label: enabled ? "隐藏" : "恢复显示" }
  };
  const target = actionMap[action];
  if (!target) {
    throw createError({ statusCode: 400, statusMessage: "不支持的管理动作" });
  }
  await moderate(user.id,payload.requestId,'community',threadId,action,enabled,reason);
  if (thread.author_user_id !== user.id) {
    await createNotification({
      userId: thread.author_user_id,
      actorUserId: user.id,
      type: "system",
      title: `你的帖子状态已变更：${thread.title}`,
      body: `帖子《${clipText(thread.title, 20)}》已被${target.label}${reason ? `，原因：${reason}` : ""}`,
      messageKey: "forum.notificationMessages.moderation",
      messageParams: {
        threadTitle: thread.title,
        actionLabel: target.label,
        reason
      },
      threadId
    });
  }
  return { ok: true };
};

// ---- Author edit / delete of one's own thread and reply ----------------------------------------------------------
// Same auth (requireAccountUser + forum profile), sanitising (normalizeContentBlocks / normalizeReplyContentBlocks,
// clipText, normalizeTags) and response shapes as the create paths: edits return the thread detail like
// threads.post / replies.post, a thread deletion returns { ok: true } like moderation/action. The forum write paths
// have no rate limiter today, so none is added here either. Ownership: ./ownership.ts; the UPDATE repeats the
// conditions (author, published, unlocked) so nothing changes between the check and the write.

const assertAuthorWrite = (decision: AuthorWriteDecision) => {
  if (!decision.ok) throw createError({ statusCode: decision.statusCode, statusMessage: decision.statusMessage });
};

const loadAuthorThread = async (event: H3Event, threadIdInput: unknown) => {

  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const threadId = sanitizeInt(threadIdInput, 0);
  const thread = threadId > 0 ? await getThreadRowById(threadId) : null;
  assertAuthorWrite(
    decideAuthorWrite(
      thread ? { authorUserId: Number(thread.author_user_id), status: thread.status, isLocked: Boolean(thread.is_locked) } : null,
      user.id,
      "thread"
    )
  );
  return { user, threadId, thread: thread! };
};

type AuthorPostRow = PostRow & { thread_status: string; thread_is_locked: number };

const loadAuthorPost = async (event: H3Event, postIdInput: unknown) => {

  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const postId = sanitizeInt(postIdInput, 0);
  const post = postId > 0 ? await actions.authorPost(postId) as AuthorPostRow | null : null;
  assertAuthorWrite(
    decideAuthorWrite(
      post
        ? {
            authorUserId: Number(post.author_user_id),
            status: post.status,
            threadStatus: post.thread_status,
            isLocked: Boolean(post.thread_is_locked)
          }
        : null,
      user.id,
      "post"
    )
  );
  return { user, postId, post: post! };
};

export const updateForumThreadByAuthor = async (event: H3Event, threadIdInput: unknown, payload: Record<string, unknown>) => {
  const { user, threadId, thread } = await loadAuthorThread(event, threadIdInput);
  const contentBlocks = normalizeContentBlocks(payload.contentBlocks);
  // As on create: an empty title is generated from the body; an explicit title keeps the 4-character minimum,
  // except when it is the thread's current title (an older short title can be kept while the body is edited).
  const generated = !String(payload.title || "").trim();
  const title = generated
    ? generateForumThreadTitle(contentBlocks, payload.locale === "ja" ? "ja" : "zh")
    : clipText(String(payload.title || ""), 120);
  if (!title) {
    throw createError({ statusCode: 400, statusMessage: "请输入标题" });
  }
  const minLength = FORUM_THREAD_TITLE_MIN_LENGTH.normal;
  if (!generated && title !== thread.title && title.length < minLength) {
    throw createError({ statusCode: 400, statusMessage: `标题至少需要 ${minLength} 个字符` });
  }
  const summary = clipText(String(payload.summary || "").trim(), 280) || buildSummaryFromBlocks(contentBlocks);
  const tags = normalizeTags(payload.tags);
  const derivedCover = contentBlocks.find((block) => block.type === "image")?.imageUrl || "";
  const coverImageUrl = clipText(String(payload.coverImageUrl || derivedCover || "").trim(), 1024);
  await actions.editThread(user.id,threadId,{title,summary,blocks:JSON.stringify(contentBlocks),cover:coverImageUrl,tags:JSON.stringify(tags)});
  return getForumThreadDetail(event,threadId);
};

export const deleteForumThreadByAuthor = async (event: H3Event, threadIdInput: unknown) => {
  const { user, threadId } = await loadAuthorThread(event, threadIdInput);
  await actions.editThread(user.id,threadId);
  return {ok:true};
};

export const updateForumPostByAuthor = async (event: H3Event, postIdInput: unknown, payload: Record<string, unknown>) => {
  const { user, postId, post } = await loadAuthorPost(event, postIdInput);
  const contentBlocks = normalizeReplyContentBlocks(payload);
  const bodyText = contentBlocks
    .filter((block) => block.type === "paragraph")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
  await actions.editPost(user.id,postId,post.thread_id,{body:bodyText,blocks:JSON.stringify(contentBlocks)});
  return getForumThreadDetail(event,post.thread_id);
};

export const deleteForumPostByAuthor = async (event: H3Event, postIdInput: unknown) => {
  const { user, postId, post } = await loadAuthorPost(event, postIdInput);
  await actions.editPost(user.id,postId,post.thread_id);
  return getForumThreadDetail(event,post.thread_id);
};
