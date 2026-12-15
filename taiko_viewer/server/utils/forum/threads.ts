import * as actions from '../../infrastructure/da2/forum-actions.ts';
import { moderate,publish } from '../../infrastructure/da2/community-write.ts';
import { threadPage, discussion } from '../../infrastructure/da2/discussion.ts';
import { postgresMode } from '../../infrastructure/da2/connection.ts';
import { sections } from '../../infrastructure/da2/community.ts';
import type { H3Event } from "h3";
import { createError } from "h3";
import { generateForumThreadTitle } from "./thread-title";
import { decideAuthorWrite, decideFloorDelete, FORUM_DELETED_STATUS, threadVisibleTo, type AuthorWriteDecision } from "./ownership";
import type { ResultSetHeader } from "mysql2/promise";
import type { ForumContentBlock, ForumPostFloor, ForumPostReply, ForumThreadDetail, ForumThreadSort, ForumThreadType } from "~/types/forum";
import { type DbRow, getAccountDb } from "~/server/utils/account-db";
import { requireAccountUser } from "~/server/utils/account/auth";
import {
  type PostRow,
  type SectionRow,
  type ThreadRow,
  buildSummaryFromBlocks,
  clipText,
  createMentionNotifications,
  createNotification,
  ensureForumProfile,
  ensureForumSchema,
  extractMentions,
  getSectionBySlug,
  getSongCatalog,
  getThreadRowById,
  getViewer,
  loadBadgeMap,
  loadBlockedUserSet,
  loadPostLikeSet,
  loadThreadFavoriteSet,
  loadThreadLikeSet,
  normalizeContentBlocks,
  normalizeReplyContentBlocks,
  normalizeSort,
  normalizeStoredReplyBlocks,
  normalizeTags,
  normalizeThreadType,
  parseJsonArray,
  recordThreadHistory,
  requireModerator,
  sanitizeInt,
  sanitizeSection,
  sanitizeThreadCard,
  toIso
} from "../../internal/forum/shared";

export const listForumSections = async () => {
  if (postgresMode()) return (await sections()).map(sanitizeSection);
  if (!postgresMode()) await ensureForumSchema();
  const db = getAccountDb();
  const [rows] = await db.execute<DbRow<SectionRow>[]>(
    `SELECT s.*,
        (SELECT COUNT(*) FROM forum_threads t WHERE t.section_id = s.id AND t.status = 'published') AS threadCount,
        (SELECT COUNT(*) FROM forum_posts p INNER JOIN forum_threads t ON t.id = p.thread_id
          WHERE t.section_id = s.id AND t.status = 'published' AND p.status = 'published') AS postCount,
        (SELECT COUNT(*) FROM forum_threads t WHERE t.section_id = s.id AND t.status = 'published' AND t.is_featured = 1) AS featuredThreadCount
     FROM forum_sections s
     ORDER BY s.sort_order ASC, s.id ASC`
  );
  return rows.map(sanitizeSection);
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
  if (!postgresMode()) await ensureForumSchema();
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
  if (postgresMode()) {
    const { rows, total } = await threadPage({
      section: String(query.sectionSlug || ""), kind, keyword, song: songId, difficulty: difficultyType,
      sort, viewer: viewer?.id, hidden: includeHidden, scope, limit: pageSize, offset
    });
    return threadCards(rows, total, page, pageSize, sort, viewer?.id);
  }
  const db = getAccountDb();
  const filters: string[] = [
    includeHidden ? "t.status IN ('published', 'hidden')" : "t.status = 'published'"
  ];
  const params: Array<string | number> = [];
  let joinSql = "";
  let scopedOrderSql = "";

  if (query.sectionSlug) {
    filters.push("s.slug = ?");
    params.push(String(query.sectionSlug));
  }
  if (kind) {
    filters.push("t.thread_type = ?");
    params.push(kind);
  }
  if (keyword) {
    filters.push("t.title LIKE ?");
    params.push(`%${keyword}%`);
  }
  if (songId > 0) {
    filters.push("t.song_id = ?");
    params.push(songId);
  }
  if (difficultyType > 0 && difficultyType <= 5) {
    filters.push("t.difficulty_type = ?");
    params.push(difficultyType);
  }
  if (scope) {
    if (!viewer) {
      throw createError({ statusCode: 401, statusMessage: "请先登录" });
    }
    if (scope === "mine") {
      filters.push("t.author_user_id = ?");
      params.push(viewer.id);
    } else if (scope === "replied") {
      joinSql =
        "INNER JOIN (SELECT thread_id, MAX(created_at) AS related_at FROM forum_posts WHERE author_user_id = ? AND status = 'published' GROUP BY thread_id) rp ON rp.thread_id = t.id";
      params.unshift(viewer.id);
      scopedOrderSql = "ORDER BY rp.related_at DESC, t.id DESC";
    } else if (scope === "favorites") {
      joinSql = "INNER JOIN forum_thread_favorites fav ON fav.thread_id = t.id AND fav.user_id = ?";
      params.unshift(viewer.id);
      scopedOrderSql = "ORDER BY fav.created_at DESC, t.id DESC";
    } else if (scope === "history") {
      joinSql = "INNER JOIN forum_thread_history hist ON hist.thread_id = t.id AND hist.user_id = ?";
      params.unshift(viewer.id);
      scopedOrderSql = "ORDER BY hist.viewed_at DESC, t.id DESC";
    }
  }
  if (sort === "hot") {
    filters.push("t.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)");
  }
  if (viewer) {
    filters.push("NOT EXISTS (SELECT 1 FROM forum_user_blocks b WHERE b.user_id = ? AND b.blocked_user_id = t.author_user_id)");
    params.push(viewer.id);
  }

  const whereSql = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  let orderSql = "ORDER BY t.is_pinned DESC, t.latest_post_at DESC, t.id DESC";
  if (scopedOrderSql) {
    orderSql = scopedOrderSql;
  } else if (sort === "featured") {
    orderSql = "ORDER BY t.is_pinned DESC, t.is_featured DESC, t.latest_post_at DESC, t.id DESC";
  } else if (sort === "hot") {
    orderSql =
      "ORDER BY t.is_pinned DESC, (t.reply_count * 4 + t.like_count * 2 + FLOOR(t.view_count / 20)) DESC, t.latest_post_at DESC, t.id DESC";
  }

  const [countRows] = await db.execute<DbRow<{ total: number }>[]>(
    `SELECT COUNT(*) AS total
     FROM (
       SELECT t.id
       FROM forum_threads t
       INNER JOIN forum_sections s ON s.id = t.section_id
       ${joinSql}
       ${whereSql}
       GROUP BY t.id
     ) AS counted_rows`,
    params
  );
  const [rows] = await db.execute<DbRow<ThreadRow>[]>(
    `SELECT t.*, s.slug AS section_slug, s.name AS section_name, s.icon AS section_icon, s.accent_color AS section_accent_color
     FROM forum_threads t
     INNER JOIN forum_sections s ON s.id = t.section_id
     ${joinSql}
     ${whereSql}
     ${orderSql}
     LIMIT ${pageSize} OFFSET ${offset}`,
    params
  );
  return threadCards(rows, countRows[0]?.total, page, pageSize, sort, viewer?.id);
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
  if (!postgresMode()) await ensureForumSchema();
  const threadId = sanitizeInt(threadIdInput, 0);
  if (threadId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "帖子 ID 无效" });
  }
  const viewer = await getViewer(event);
  if (postgresMode()) {
    const detail = await discussion(threadId, viewer?.id);
    if (!detail) throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
    const views = await actions.countView(threadId).catch(()=>console.warn("[forum] 浏览统计更新失败"));
    if (typeof views==="number") detail.row.view_count=views;
    if (viewer) await recordThreadHistory(viewer.id,threadId).catch(()=>console.warn("[forum] 浏览历史更新失败"));
    return renderThread(detail.row, detail.posts, viewer?.id);
  }
  const db = getAccountDb();
  const viewerProfile = viewer ? await ensureForumProfile(viewer.id) : null;
  const row = await getThreadRowById(threadId);
  if (!row) {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }
  if (!threadVisibleTo(row.status, viewerProfile?.role)) {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }

  await db.execute("UPDATE forum_threads SET view_count = view_count + 1 WHERE id = ?", [threadId]);
  row.view_count += 1;
  if (viewer) {
    await recordThreadHistory(viewer.id, threadId);
  }

  const [postRows] = await db.execute<DbRow<PostRow>[]>(
    `SELECT *
     FROM forum_posts
     WHERE thread_id = ? AND status = 'published'
     ORDER BY CASE WHEN parent_post_id IS NULL THEN floor_no ELSE 1000000 + id END ASC, created_at ASC, id ASC`,
    [threadId]
  );

  return renderThread(row, postRows, viewer?.id);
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
  if(!postgresMode()) await ensureForumSchema();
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
  const section = postgresMode() ? (await sections()).find(s=>s.slug===sectionSlug) : await getSectionBySlug(sectionSlug);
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
  if(postgresMode()){
    threadId=await publish(actorUserId,payload.requestId,{section:section.id,kind:threadType,title,summary,
      blocks:JSON.stringify(contentBlocks),cover:coverImageUrl,tags:JSON.stringify(tags),
      song:songBinding.songId,difficulty:songBinding.difficultyType,level:songBinding.level});
  } else {
  const db = getAccountDb();
  const [result] = await db.execute<ResultSetHeader>(
    `INSERT INTO forum_threads
      (section_id, author_user_id, thread_type, title, summary, content_blocks_json, cover_image_url, tags_json,
       song_id, difficulty_type, level, status, latest_post_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', NOW())`,
    [
      section.id,
      actorUserId,
      threadType,
      title,
      summary,
      JSON.stringify(contentBlocks),
      coverImageUrl || null,
      JSON.stringify(tags),
      songBinding.songId,
      songBinding.difficultyType,
      songBinding.level
    ]
  );
  threadId = result.insertId;
  }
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
  if (!postgresMode()) await ensureForumSchema();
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
  let floorNo = 0;
  let rootPostId: number | null = null;

  let createdPostId: number;
  if (postgresMode()) {
    const result=await actions.reply(user.id,threadId,parentPostId,bodyText,JSON.stringify(contentBlocks));
    createdPostId=result.id;
    if (result.author) parentPost={author_user_id:result.author};
  } else {
  const db = await getAccountDb().getConnection();
  let parent:PostRow|null=null;
  try {
    await db.beginTransaction();
    const [current] = await db.execute<DbRow<ThreadRow>[]>(
      "SELECT * FROM forum_threads WHERE id = ? FOR UPDATE", [threadId]
    );
    if (!current[0] || current[0].status !== "published") {
      throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
    }
    if (current[0].is_locked) {
      throw createError({ statusCode: 400, statusMessage: "该帖子已锁定，暂时无法回复" });
    }
    if (parentPostId > 0) {
      const [rows] = await db.execute<DbRow<PostRow>[]>(
        "SELECT * FROM forum_posts WHERE id = ? AND thread_id = ? AND status = 'published' LIMIT 1",
        [parentPostId, threadId]
      );
      parent = rows[0] || null;
      parentPost = parent;
      if (!parent) {
        throw createError({ statusCode: 404, statusMessage: "回复目标不存在" });
      }
      rootPostId = parent.root_post_id || parent.id;
    } else {
      const [rows] = await db.execute<DbRow<{ maxFloor: number | null }>[]>(
        "SELECT MAX(floor_no) AS maxFloor FROM forum_posts WHERE thread_id = ? AND parent_post_id IS NULL",
        [threadId]
      );
      floorNo = sanitizeInt(rows[0]?.maxFloor) + 1;
    }

    const [result] = await db.execute<ResultSetHeader>(
      `INSERT INTO forum_posts
        (thread_id, author_user_id, parent_post_id, root_post_id, floor_no, body_text, content_blocks_json, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'published')`,
      [threadId, user.id, parent ? parent.id : null, rootPostId, floorNo, bodyText, JSON.stringify(contentBlocks)]
    );
    createdPostId = result.insertId;
    await db.execute(
      `UPDATE forum_threads
       SET reply_count = reply_count + 1, latest_post_at = NOW(), updated_at = NOW()
       WHERE id = ?`,
      [threadId]
    );

    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }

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
  if (!postgresMode()) await ensureForumSchema();
  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const threadId = sanitizeInt(threadIdInput, 0);
  if (postgresMode()) return likeAndNotify(user,threadId,false);
  const thread = await getThreadRowById(threadId);
  if (!thread || thread.status !== "published") {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }
  const db = getAccountDb();
  const [rows] = await db.execute<DbRow<{ id: number }>[]>(
    "SELECT id FROM forum_thread_likes WHERE thread_id = ? AND user_id = ? LIMIT 1",
    [threadId, user.id]
  );
  let liked = false;
  if (rows.length) {
    await db.execute("DELETE FROM forum_thread_likes WHERE thread_id = ? AND user_id = ?", [threadId, user.id]);
    await db.execute("UPDATE forum_threads SET like_count = GREATEST(like_count - 1, 0) WHERE id = ?", [threadId]);
  } else {
    await db.execute("INSERT INTO forum_thread_likes (thread_id, user_id) VALUES (?, ?)", [threadId, user.id]);
    await db.execute("UPDATE forum_threads SET like_count = like_count + 1 WHERE id = ?", [threadId]);
    liked = true;
    if (thread.author_user_id !== user.id) {
      await createNotification({
        userId: thread.author_user_id,
        actorUserId: user.id,
        type: "like",
        title: `你的帖子收到赞：${thread.title}`,
        body: `${user.username} 赞了你的帖子《${clipText(thread.title, 20)}》`,
        messageKey: "forum.notificationMessages.likeThread",
        messageParams: {
          threadTitle: thread.title,
          actorUsername: user.username
        },
        threadId
      });
    }
  }
  const [countRows] = await db.execute<DbRow<{ like_count: number }>[]>(
    "SELECT like_count FROM forum_threads WHERE id = ?",
    [threadId]
  );
  return {
    liked,
    likeCount: sanitizeInt(countRows[0]?.like_count)
  };
};

export const toggleForumPostLike = async (event: H3Event, postIdInput: unknown) => {
  if (!postgresMode()) await ensureForumSchema();
  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const postId = sanitizeInt(postIdInput, 0);
  if (postgresMode()) return likeAndNotify(user,postId,true);
  const db = getAccountDb();
  const [postRows] = await db.execute<DbRow<PostRow & { thread_title: string }>[]>(
    `SELECT p.*, t.title AS thread_title
     FROM forum_posts p
     INNER JOIN forum_threads t ON t.id = p.thread_id
     WHERE p.id = ? AND p.status = 'published' AND t.status = 'published'
     LIMIT 1`,
    [postId]
  );
  const post = postRows[0];
  if (!post) {
    throw createError({ statusCode: 404, statusMessage: "回复不存在" });
  }
  const [likeRows] = await db.execute<DbRow<{ id: number }>[]>(
    "SELECT id FROM forum_post_likes WHERE post_id = ? AND user_id = ? LIMIT 1",
    [postId, user.id]
  );
  let liked = false;
  if (likeRows.length) {
    await db.execute("DELETE FROM forum_post_likes WHERE post_id = ? AND user_id = ?", [postId, user.id]);
    await db.execute("UPDATE forum_posts SET like_count = GREATEST(like_count - 1, 0) WHERE id = ?", [postId]);
  } else {
    await db.execute("INSERT INTO forum_post_likes (post_id, user_id) VALUES (?, ?)", [postId, user.id]);
    await db.execute("UPDATE forum_posts SET like_count = like_count + 1 WHERE id = ?", [postId]);
    liked = true;
    if (post.author_user_id !== user.id) {
      await createNotification({
        userId: post.author_user_id,
        actorUserId: user.id,
        type: "like",
        title: `你的回复收到赞：${post.thread_title}`,
        body: `${user.username} 赞了你在《${clipText(post.thread_title, 20)}》中的回复`,
        messageKey: "forum.notificationMessages.likeReply",
        messageParams: {
          threadTitle: post.thread_title,
          actorUsername: user.username
        },
        threadId: post.thread_id,
        postId
      });
    }
  }
  const [countRows] = await db.execute<DbRow<{ like_count: number }>[]>(
    "SELECT like_count FROM forum_posts WHERE id = ?",
    [postId]
  );
  return {
    liked,
    likeCount: sanitizeInt(countRows[0]?.like_count)
  };
};

export const toggleForumThreadFavorite = async (
  event: H3Event,
  threadIdInput: unknown,
  enabledInput?: unknown
) => {
  if (!postgresMode()) await ensureForumSchema();
  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const threadId = sanitizeInt(threadIdInput, 0);
  if (postgresMode()) return actions.favorite(user.id,threadId,enabledInput);
  const thread = await getThreadRowById(threadId);
  if (!thread || thread.status !== "published") {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }
  const db = getAccountDb();
  const [rows] = await db.execute<DbRow<{ id: number }>[]>(
    "SELECT id FROM forum_thread_favorites WHERE thread_id = ? AND user_id = ? LIMIT 1",
    [threadId, user.id]
  );
  const currentlyFavorited = rows.length > 0;
  const desiredState = enabledInput === undefined ? null : Boolean(enabledInput);
  let favorited = currentlyFavorited;
  if (currentlyFavorited && desiredState !== true) {
    await db.execute("DELETE FROM forum_thread_favorites WHERE thread_id = ? AND user_id = ?", [threadId, user.id]);
    favorited = false;
  } else if (!currentlyFavorited && desiredState !== false) {
    await db.execute("INSERT INTO forum_thread_favorites (thread_id, user_id) VALUES (?, ?)", [threadId, user.id]);
    favorited = true;
  }
  const [countRows] = await db.execute<DbRow<{ total: number }>[]>(
    "SELECT COUNT(*) AS total FROM forum_thread_favorites WHERE thread_id = ?",
    [threadId]
  );
  return {
    favorited,
    favoriteCount: sanitizeInt(countRows[0]?.total)
  };
};

export const moderateForumThread = async (event: H3Event, payload: Record<string, unknown>) => {
  if(!postgresMode()) await ensureForumSchema();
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
  if (postgresMode()) {
    await moderate(user.id,payload.requestId,'community',threadId,action,enabled,reason);
  } else {
    const db = getAccountDb();
    const value = action === "hide" ? (enabled ? "hidden" : "published") : enabled ? 1 : 0;
    const [result] = await db.execute<ResultSetHeader>(
      `UPDATE forum_threads SET ${target.sql}, updated_at = NOW() WHERE id = ? AND status IN ('published', 'hidden')`,
      [value, threadId]
    );
    if (!result.affectedRows) throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
    await db.execute(
      "INSERT INTO forum_moderation_logs (thread_id, operator_user_id, action, reason) VALUES (?, ?, ?, ?)",
      [threadId, user.id, `${action}:${enabled ? "on" : "off"}`, reason || null]
    );
  }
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
  if (!postgresMode()) await ensureForumSchema();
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
  if (!postgresMode()) await ensureForumSchema();
  const user = await requireAccountUser(event);
  await ensureForumProfile(user.id);
  const postId = sanitizeInt(postIdInput, 0);
  let post: AuthorPostRow | null = null;
  if (postId>0 && postgresMode()) post=await actions.authorPost(postId) as AuthorPostRow|null;
  else if (postId > 0) {
    const [rows] = await getAccountDb().execute<DbRow<AuthorPostRow>[]>(
      `SELECT p.*, t.status AS thread_status, t.is_locked AS thread_is_locked
       FROM forum_posts p
       INNER JOIN forum_threads t ON t.id = p.thread_id
       WHERE p.id = ?
       LIMIT 1`,
      [postId]
    );
    post = rows[0] || null;
  }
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
  if (postgresMode()) {
    await actions.editThread(user.id,threadId,{title,summary,blocks:JSON.stringify(contentBlocks),cover:coverImageUrl,tags:JSON.stringify(tags)});
    return getForumThreadDetail(event,threadId);
  }
  const [result] = await getAccountDb().execute<ResultSetHeader>(
    `UPDATE forum_threads
     SET title = ?, summary = ?, content_blocks_json = ?, cover_image_url = ?, tags_json = ?, updated_at = NOW()
     WHERE id = ? AND author_user_id = ? AND status = 'published' AND is_locked = 0`,
    [title, summary, JSON.stringify(contentBlocks), coverImageUrl || null, JSON.stringify(tags), threadId, user.id]
  );
  if (!result.affectedRows) {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }
  return await getForumThreadDetail(event, threadId);
};

export const deleteForumThreadByAuthor = async (event: H3Event, threadIdInput: unknown) => {
  const { user, threadId } = await loadAuthorThread(event, threadIdInput);
  if (postgresMode()) {
    await actions.editThread(user.id,threadId);
    return {ok:true};
  }
  const [result] = await getAccountDb().execute<ResultSetHeader>(
    `UPDATE forum_threads SET status = ?, updated_at = NOW()
     WHERE id = ? AND author_user_id = ? AND status = 'published' AND is_locked = 0`,
    [FORUM_DELETED_STATUS, threadId, user.id]
  );
  if (!result.affectedRows) {
    throw createError({ statusCode: 404, statusMessage: "帖子不存在" });
  }
  return { ok: true };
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
  if (postgresMode()) {
    await actions.editPost(user.id,postId,post.thread_id,{body:bodyText,blocks:JSON.stringify(contentBlocks)});
    return getForumThreadDetail(event,post.thread_id);
  }
  const [result] = await getAccountDb().execute<ResultSetHeader>(
    `UPDATE forum_posts p
     INNER JOIN forum_threads t ON t.id = p.thread_id
     SET p.body_text = ?, p.content_blocks_json = ?
     WHERE p.id = ? AND p.author_user_id = ? AND p.status = 'published' AND t.status = 'published' AND t.is_locked = 0`,
    [bodyText, JSON.stringify(contentBlocks), postId, user.id]
  );
  if (!result.affectedRows) {
    throw createError({ statusCode: 404, statusMessage: "回复不存在" });
  }
  return await getForumThreadDetail(event, post.thread_id);
};

export const deleteForumPostByAuthor = async (event: H3Event, postIdInput: unknown) => {
  const { user, postId, post } = await loadAuthorPost(event, postIdInput);
  if (postgresMode()) {
    await actions.editPost(user.id,postId,post.thread_id);
    return getForumThreadDetail(event,post.thread_id);
  }
  const db = await getAccountDb().getConnection();
  try {
    await db.beginTransaction();
    // All reply insertions take this lock before checking their parent, so a floor cannot disappear under a reply.
    await db.execute("SELECT id FROM forum_threads WHERE id = ? FOR UPDATE", [post.thread_id]);
    const isFloor = post.parent_post_id === null;
    let liveChildren = 0;
    if (isFloor) {
      const [rows] = await db.execute<DbRow<{ total: number }>[]>(
        "SELECT COUNT(*) AS total FROM forum_posts WHERE (root_post_id = ? OR parent_post_id = ?) AND id <> ? AND status = 'published'",
        [postId, postId, postId]
      );
      liveChildren = sanitizeInt(rows[0]?.total);
    }
    assertAuthorWrite(decideFloorDelete(isFloor, liveChildren));
    const [result] = await db.execute<ResultSetHeader>(
      `UPDATE forum_posts p
       INNER JOIN forum_threads t ON t.id = p.thread_id
       SET p.status = ?
       WHERE p.id = ? AND p.author_user_id = ? AND p.status = 'published' AND t.status = 'published' AND t.is_locked = 0`,
      [FORUM_DELETED_STATUS, postId, user.id]
    );
    if (!result.affectedRows) {
      throw createError({ statusCode: 404, statusMessage: "回复不存在" });
    }
    await db.execute(
      "UPDATE forum_threads SET reply_count = GREATEST(reply_count - 1, 0), updated_at = NOW() WHERE id = ?",
      [post.thread_id]
    );
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
  return await getForumThreadDetail(event, post.thread_id);
};
