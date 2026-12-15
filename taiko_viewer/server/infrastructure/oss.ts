export const getOssRuntimeConfig = () => {
  const runtimeConfig = useRuntimeConfig();
  return {
    endpoint: String(runtimeConfig.ossEndpoint || process.env.OSS_ENDPOINT || ""),
    region: String(runtimeConfig.ossRegion || process.env.OSS_REGION || ""),
    bucket: String(runtimeConfig.ossBucket || process.env.OSS_BUCKET || "sigaer"),
    accessKeyId: String(runtimeConfig.ossAccessKeyId || process.env.OSS_ACCESS_KEY_ID || ""),
    accessKeySecret: String(runtimeConfig.ossAccessKeySecret || process.env.OSS_ACCESS_KEY_SECRET || ""),
    publicBaseUrl: String(runtimeConfig.ossPublicBaseUrl || process.env.OSS_PUBLIC_BASE_URL || "https://static.sakura-bot.cn"),
    avatarPrefix: String(runtimeConfig.ossAvatarPrefix || process.env.OSS_AVATAR_PREFIX || "viewer/account-avatars")
  };
};

export const createOssClient = async (config: ReturnType<typeof getOssRuntimeConfig>) => {
  const { default: OSS } = await import("ali-oss");
  return new OSS({
    endpoint: config.endpoint,
    region: config.region || undefined,
    bucket: config.bucket,
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    secure: true
  });
};
