export type DailyActivityStats = {
  dauToday: number | null;
  dauYesterday: number | null;
  dauLoggedIn: number;
  dauAnonymous: number;
  wau7d: number;
  mau30d: number;
  suspectDevicesToday: number;
};

/** Dashboard summary fields; all null when the activity tables are missing. */
export const dauSummaryFields = (activity: DailyActivityStats | null) => ({
  dauToday: activity ? activity.dauToday : null,
  dauYesterday: activity ? activity.dauYesterday : null,
  dauLoggedIn: activity ? activity.dauLoggedIn : null,
  dauAnonymous: activity ? activity.dauAnonymous : null,
  wau7d: activity ? activity.wau7d : null,
  mau30d: activity ? activity.mau30d : null,
  suspectDevicesToday: activity ? activity.suspectDevicesToday : null
});
