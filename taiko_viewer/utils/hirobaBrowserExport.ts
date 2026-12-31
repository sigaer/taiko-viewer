export const HIROBA_EXPORT_FORMAT = 'sakura-hiroba-scores';
export const HIROBA_EXPORT_MAX_BYTES = 10 * 1024 * 1024;
export type HirobaBrowserExport = {
  format: string; version: 1; taikoNo: string; exportedAt: string; complete: true;
  nickname?: string; title?: string; art?: {plate?: string; dan?: string | null};
  scope: { genres: number[]; levels: number[] }; expectedCharts: number;
  songs: Record<string, unknown>[];
};

/** File metadata is a consistency check, never an account-ownership proof. */
export function parseHirobaBrowserExport(value: unknown): HirobaBrowserExport | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as HirobaBrowserExport;
  if (!('format' in data)) return null;
  if (data.format !== HIROBA_EXPORT_FORMAT || data.version !== 1) throw Error('不支持的 Hiroba 导出文件版本');
  if (typeof data.taikoNo !== 'string' || !/^[0-9]{10,14}$/.test(data.taikoNo)) throw Error('导出文件缺少有效的太鼓番');
  if (data.complete !== true || !Array.isArray(data.songs) || data.expectedCharts !== data.songs.length
      || !Number.isSafeInteger(data.expectedCharts) || data.expectedCharts < 0 || data.expectedCharts > 20000)
    throw Error('成绩采集不完整，请在 Hiroba 重新导出');
  if (typeof data.exportedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*Z$/.test(data.exportedAt)
      || !Number.isFinite(Date.parse(data.exportedAt)) || Date.parse(data.exportedAt) > Date.now() + 300000)
    throw Error('导出时间无效，请检查设备时间并重新导出');
  const scope = data.scope;
  if (!scope || !Array.isArray(scope.genres) || scope.genres.some(value => !Number.isInteger(value))
      || [...scope.genres].sort().join(',') !== '1,2,3,4,5,6,7,8'
      || !Array.isArray(scope.levels) || !scope.levels.length || new Set(scope.levels).size !== scope.levels.length
      || scope.levels.some(level => !Number.isInteger(level) || level < 1 || level > 5))
    throw Error('导出范围无效，请重新导出');
  return data;
}

export function assertHirobaImportTarget(data: HirobaBrowserExport, taikoNo: string, source: string) {
  if (source !== 'hiroba') throw Error('请先切换到对应的 Hiroba 绑定账号');
  if (data.taikoNo !== taikoNo) throw Error(`导出太鼓番 ${data.taikoNo} 与当前账号 ${taikoNo} 不一致`);
}
