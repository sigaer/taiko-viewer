import { dashboardStats } from '../../infrastructure/da2/dashboard.ts';
import { listAdminActionLogs } from "./audit";
import { getViewerTrafficStore } from "./traffic-runtime";

import { dashboardRollupTime } from "./dashboard-time";
import { dauSummaryFields } from "~/server/services/user-activity/activity-stats";

const DASHBOARD_CACHE_TTL_MS = 60 * 1000;

let dashboardCache: { expiresAt: number; data: Awaited<ReturnType<typeof buildDashboardPayload>> } | null =
  null;

const sumRecentHours = (
  items: Array<{ bucket: string; [key: string]: unknown }>,
  field: string,
  hours = 24
) => {
  const cutoff = Date.now() - hours * 60 * 60 * 1000;
  return items.reduce((sum, item) => {
    const bucketTime = new Date(String(item.bucket || "")).getTime();
    if (Number.isNaN(bucketTime) || bucketTime < cutoff) {
      return sum;
    }
    return sum + Number(item[field] || 0);
  }, 0);
};

const buildDashboardPayload = async () => {
  const [traffic, recentAuditRows, stats] = await Promise.all([
    getViewerTrafficStore().snapshot(),
    listAdminActionLogs({page:1,pageSize:10,excludeActions:["read"]}),
    dashboardStats()
  ]);
  const { userCounts,
    newUserRows,
    newBindingRows,
    botHourly,
    botHourlyQq,
    botHourlyOnebot,
    backupRows,
    topCommands,
    uploadStats,
    taikoCommandStatsSince,
    activity } = stats;

  const dailyKeyList = Array.from(
    new Set([
      ...newUserRows[0].map((row) => row.day_key),
      ...newBindingRows[0].map((row) => row.day_key),
      ...uploadStats.dailyUploads.map((row) => row.day),
      ...traffic.daily.map((row) => row.day),
      ...(activity ? activity.days : [])
    ])
  ).sort((a, b) => a.localeCompare(b));

  const newUsersMap = new Map(newUserRows[0].map((row) => [row.day_key, Number(row.total || 0)]));
  const newBindingsMap = new Map(newBindingRows[0].map((row) => [row.day_key, Number(row.total || 0)]));
  const uploadMap = new Map(uploadStats.dailyUploads.map((row) => [row.day, row.count]));
  const uploaderMap = new Map(uploadStats.dailyUploads.map((row) => [row.day, row.uploaders]));
  const accessDailyMap = new Map(traffic.daily.map((row) => [row.day, row]));

  const accessHourlySeries = traffic.hourly;
  const botHourlySeries = botHourly.map((row) => ({
    ...dashboardRollupTime(row.bucket_start, "bot"),
    count: Number(row.metric_count || 0)
  }));
  const botHourlyQqSeries = botHourlyQq.map((row) => ({
    bucket: dashboardRollupTime(row.bucket_start, "bot").bucket,
    count: Number(row.metric_count || 0)
  }));
  const botHourlyOnebotSeries = botHourlyOnebot.map((row) => ({
    bucket: dashboardRollupTime(row.bucket_start, "bot").bucket,
    count: Number(row.metric_count || 0)
  }));
  const dailySeries = dailyKeyList.map((day) => ({
    day,
    newUsers: Number(newUsersMap.get(day) || 0),
    newBindings: Number(newBindingsMap.get(day) || 0),
    uploads: Number(uploadMap.get(day) || 0),
    uploaders: Number(uploaderMap.get(day) || 0),
    // null = not tracked yet on that day (before the stats start), not zero.
    activeUsers: activity ? activity.activeOn(day) : null,
    pv: Number(accessDailyMap.get(day)?.pv || 0),
    uv: Number(accessDailyMap.get(day)?.uv || 0),
    homePv: Number(accessDailyMap.get(day)?.homePv || 0)
  }));

  const pagePv24h = traffic.pagePv24h;
  const pageUv24h = traffic.pageUv24h;
  const homePv24h = traffic.homePv24h;
  const botCommands24h = !botHourly.length ? null : sumRecentHours(botHourlySeries, "count", 24);
  const botCommands24hByPlatform = {
    qqOfficial: sumRecentHours(botHourlyQqSeries, "count", 24),
    onebotV11: sumRecentHours(botHourlyOnebotSeries, "count", 24)
  };

  return {
    summary: {
      ...userCounts,
      totalUploads: uploadStats.totalUploads,
      uploads24h: uploadStats.uploads24h,
      pagePv24h,
      pageUv24h,
      homePv24h,
      botCommands24h,
      botCommands24hByPlatform,
      recentNewUsers: dailySeries.slice(-7).reduce((sum, item) => sum + item.newUsers, 0),
      uploaders24h: uploadStats.uploaders24h,
      ...dauSummaryFields(activity)
    },
    trends: {
      accessHourly: accessHourlySeries,
      botHourly: botHourlySeries,
      daily: dailySeries
    },
    topCommands,
    taikoCommandStatsSince,
    dauSince: activity?.since || null,
    trafficQuality: traffic.quality,
    backups: backupRows,
    recentAudits: recentAuditRows.items
  };
};

let dashboardPending: Promise<Awaited<ReturnType<typeof buildDashboardPayload>>> | null = null;
export const getAdminDashboardPayload = async () => {
  if (dashboardCache && dashboardCache.expiresAt > Date.now()) {
    return dashboardCache.data;
  }
  dashboardPending ||= buildDashboardPayload().finally(() => { dashboardPending = null; });
  const data = await dashboardPending;
  dashboardCache = {
    expiresAt: Date.now() + DASHBOARD_CACHE_TTL_MS,
    data
  };
  return data;
};
