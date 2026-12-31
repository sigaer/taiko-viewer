import { createError } from "h3";
import { createCode, ensureNonEmpty, sendMailCode, sha256, toIso } from "../../internal/account/shared";
import { prepareQq, readQqBinding, removeQq, verifyQq } from "../../infrastructure/da2/qq-binding.ts";

export type QqBindingSummary = {
  qqNumber: string;
  status: "pending" | "active" | "removed";
  verifiedAt: string | null;
  createdAt: string;
};

export const getQqBinding = async (userId: number): Promise<QqBindingSummary | null> => {
  const row = await readQqBinding(userId);
  if (!row) return null;
  return {
    qqNumber: row.qq_number,
    status: row.status,
    verifiedAt: row.verified_at ? toIso(row.verified_at) : null,
    createdAt: toIso(row.created_at)
  };
};

export const startQqBinding = async (userId: number, qqNumberInput: unknown, locale = "zh") => {
  const qqNumber = String(qqNumberInput || "").trim();
  ensureNonEmpty(qqNumber, "请输入 QQ 号");
  if (!/^[1-9]\d{4,14}$/.test(qqNumber))
    throw createError({ statusCode: 400, statusMessage: "QQ 号格式不正确" });

  const code = createCode();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await prepareQq(userId, qqNumber, sha256(code), expiresAt, async () => {
    try {
      await sendMailCode(`${qqNumber}@qq.com`, code, "qq_bind", locale);
    } catch (error) {
      throw createError({ statusCode: 502, statusMessage: "验证码邮件发送失败，请稍后再试", cause: error });
    }
  });
  return {
    qqNumber,
    expiresAt: toIso(expiresAt),
    message: locale === "ja" ? `${qqNumber}@qq.com に認証コードを送信しました。10 分間有効です。` : `验证码已发送至 ${qqNumber}@qq.com，10 分钟内有效`
  };
};

export const confirmQqBinding = async (userId: number, codeInput: unknown, locale = "zh") => {
  const code = String(codeInput || "").trim();
  ensureNonEmpty(code, "请输入验证码");
  const row = await verifyQq(userId, sha256(code));
  if (!row) throw createError({ statusCode: 400, statusMessage: "验证码错误或已失效" });
  const qqNumber = row.qq_number;
  const migratedCount = Number(row.migrated_count);
  return {
    qqNumber, status: "active" as const, migratedCount, skippedCount: Number(row.skipped_count),
    message: locale === "ja"
      ? `QQ ${qqNumber} を連携しました。${migratedCount ? `${migratedCount} 件のアカウントを移行しました。` : ""}`
      : migratedCount
      ? `QQ ${qqNumber} 绑定成功，已迁移 ${migratedCount} 个游戏账号`
      : `QQ ${qqNumber} 绑定成功`
  };
};

export const removeQqBinding = async (userId: number, locale = "zh") => {
  const row = await removeQq(userId);
  if (!row) throw createError({ statusCode: 404, statusMessage: "没有找到 QQ 绑定记录" });
  return { qqNumber: row.qq_number, message: locale === "ja" ? `QQ ${row.qq_number} の連携を解除しました` : `QQ ${row.qq_number} 已解绑` };
};
