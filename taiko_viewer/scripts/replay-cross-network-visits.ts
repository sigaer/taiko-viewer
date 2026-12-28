// Run under the Viewer service identity with its normal DA2 environment.
// Stream outside the transaction. Only the exact replayed log window is eligible.
import { fileURLToPath } from 'node:url';
import { closePostgres, transaction } from '../server/infrastructure/da2/connection.ts';
import { readTrafficState } from '../server/infrastructure/da2/traffic.ts';
import { classifyVisits } from '../server/infrastructure/da2/visit-classification.ts';
import { crossNetworkDetector } from '../server/services/user-activity/cross-network.ts';
import { parseAccessLine } from '../server/utils/admin/traffic-rules.ts';
import { activityDayKey } from '../server/services/user-activity/daily-activity.ts';
import { readLogLines, isDayKey } from './visit-suspect-reclassify.ts';
import { viewerPageRoutes } from './viewer-page-routes.ts';

const [log, from, to, flag, ...rest] = process.argv.slice(2);
if (!log || !isDayKey(from) || !isDayKey(to) || to < from || rest.length ||
    (flag !== undefined && flag !== '--apply')) throw Error('Expected LOG FROM TO [--apply]');
const apply = flag === '--apply';
if (apply && process.env.TAIKO_ALLOW_VISIT_RECLASSIFY_PRODUCTION !== '1') throw Error('Missing write opt-in');
const routes = viewerPageRoutes(fileURLToPath(new URL('../pages', import.meta.url))).map(p => new RegExp(p));
try {
  const salt = await transaction('admin', async (sql, run) => (await readTrafficState(sql, run))?.salt);
  if (!salt) throw Error('Missing traffic state');
  const detector = crossNetworkDetector(salt, routes);
  for await (const line of readLogLines(log)) {
    if (line.length > 65536 || !line.includes('Chrome/')) continue;
    const r = parseAccessLine(line);
    if (!r) continue;
    const day = activityDayKey(new Date(r.time));
    if (day >= from && day <= to) detector.add(r);
  }
  const counts = await transaction('admin', async (sql, run) => {
    if ((await readTrafficState(sql, run))?.salt !== salt) throw Error('Traffic state changed');
    const rows = await classifyVisits(sql, run, detector.hits, apply);
    const days: Record<string, number> = {};
    for (const {day} of rows) days[day] = (days[day] ?? 0) + 1;
    return days;
  });
  console.log(JSON.stringify({apply, from, to, matchedBeacons: detector.hits.length, counts}));
} finally {
  await closePostgres();
}
