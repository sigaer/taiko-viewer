import { createError } from "h3";
import type { H3Event, MultiPartData } from "h3";
import { replaceAvatar } from "../../infrastructure/da2/account-auth.ts";
import { requireAccountUser } from "./auth";
import { getAccountTitlesMap } from "../account-titles";
import { captureBindingIdentity, assertBindingIdentity } from "../../internal/account/binding-identity.ts";
import { enrichAuthorizedCurrentTitle } from "../../services/account/profile-source.ts";
import {
  AVATAR_MAX_BYTES,
  DEFAULT_AVATAR,
  sanitizeBinding,
  getOssClient,
  readAvatarMultipart,
  requireConfiguredOss,
  sanitizePublicUser,
  toIso
} from "../../internal/account/shared";
import sharp from "sharp";

import { profileSnapshot } from '../../infrastructure/da2/profile.ts';
import { identity } from '../../infrastructure/da2/identity.ts';
import { withDomainScoreRead } from '../../services/taiko-domain/publication.ts';

export async function getAccountProfile(userId: number) {
  const snapshot = await profileSnapshot(userId);
  if (!snapshot) throw createError({ statusCode: 404, statusMessage: "用户不存在" });
  const { account, bindings: rows, pending, qq } = snapshot;
  const selected = rows.find(row => row.is_current === 1);
  const expected = selected && captureBindingIdentity(selected);
  const bindings = rows.map(sanitizeBinding);
  const current = bindings.find(binding => binding.isCurrent) || null;
  const prove = async () => {
    const fresh = await identity.binding(userId);
    if (expected) assertBindingIdentity(expected, fresh);
    else if (fresh || !await identity.exists(userId)) throw createError({ statusCode: 409, statusMessage: "profile-changed" });
  };
  const assemble = async () => {
    await prove();
    const currentBinding = current && !current.requiresReverification ? await enrichAuthorizedCurrentTitle(current) : current;
    const titles = await getAccountTitlesMap([userId]);
    await prove();
    return {
      user: { ...sanitizePublicUser(account), titles: titles.get(userId) || [] },
      bindings, currentBinding,
      pendingBinding: pending ? { verificationId: Number(pending.id), taikoId: pending.taiko_id, originalTitle: pending.original_title,
        originalTitleplateId: pending.original_titleplate_id, expiresAt: toIso(pending.expires_at) } : null,
      qqBinding: qq ? { qqNumber: qq.qq_number, status: qq.status,
        verifiedAt: qq.verified_at ? toIso(qq.verified_at) : null, createdAt: toIso(qq.created_at) } : null,
      verificationStatus: { emailVerified: Boolean(account.email_verified),
        taikoVerified: Boolean(current && !current.requiresReverification) }
    };
  };
  return current && !current.requiresReverification ? withDomainScoreRead(current.taikoId, assemble) : assemble();
}

export const uploadAvatarForUser = async (userId: number, file: MultiPartData) => {
  if (!file?.data?.length) {
    throw createError({ statusCode: 400, statusMessage: "未收到头像文件" });
  }
  if ((file.data as Buffer).byteLength > AVATAR_MAX_BYTES) {
    throw createError({ statusCode: 400, statusMessage: "头像文件过大，请控制在 4MB 以内" });
  }
  const mime = String(file.type || "").toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime)) {
    throw createError({ statusCode: 400, statusMessage: "仅支持 JPG、PNG、WEBP、GIF 图片" });
  }

  const buffer = await sharp(file.data as Buffer)
    .rotate()
    .resize(320, 320, { fit: "cover" })
    .webp({ quality: 84 })
    .toBuffer();

  const ossConfig = requireConfiguredOss();
  const client = getOssClient();
  const key = `${ossConfig.avatarPrefix.replace(/^\/+|\/+$/g, "")}/${userId}/${Date.now()}.webp`;
  await client.put(key, buffer, {
    headers: {
      "Content-Type": "image/webp"
    }
  });
  const url = `${ossConfig.publicBaseUrl.replace(/\/$/, "")}/${key}`;

  const oldKey = await replaceAvatar(userId, url, key);

  if (oldKey && oldKey !== key) {
    try {
      await client.delete(oldKey);
    } catch {
      // Ignore old avatar deletion failure.
    }
  }

  return { avatarUrl: url };
};

export const removeAvatarForUser = async (userId: number) => {
  const avatarKey = await replaceAvatar(userId, null, null);
  if (avatarKey) {
    try {
      await getOssClient().delete(avatarKey);
    } catch {
      // Ignore missing remote avatar.
    }
  }
  return { avatarUrl: DEFAULT_AVATAR };
};

export { readAvatarMultipart };

export const getProfileResponse = async (event: H3Event) => {
  const user = await requireAccountUser(event);
  return getAccountProfile(user.id);
};
