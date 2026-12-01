import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

assert.ok(process.env.QA_EVIDENCE_DIR, 'Use the bounded QA wrapper');
const web = resolve(dirname(fileURLToPath(import.meta.url)), '..'), repo = resolve(web, '..');
const baseline = '9461b2fd01ddfe96b1c15b6db3317e8435093e89';
// The V1 tool adapter has a behavioral regression test in recommendationGoalSql.test.mjs.
const files = [
  'server/api/account/recommendation.get.ts', 'server/api/account/recommendation/tool.get.ts',
  'server/api/account/recommendation/target.get.ts',
  'server/services/account/personal.ts', 'composables/useRecommendationTool.ts',
  'server/services/account/growth.ts', 'server/services/goals/snapshot.ts',
  'components/home/DailyProgress.vue', 'components/home/RecentGrowth.vue',
  'components/rework/today/Goal.vue', 'utils/homeGrowthFeedback.ts'
];
const digest = value => createHash('sha256').update(value).digest('hex');
const rows = [];
for (const path of files) {
  const original = execFileSync('git', ['show', `${baseline}:taiko_viewer/${path}`], { cwd: repo, maxBuffer: 1024 * 1024 });
  const current = await readFile(resolve(web, path));
  const before = digest(original), after = digest(current);
  assert.equal(after, before, 'Existing V1/Goal/Growth implementation changed: ' + path);
  rows.push({ path, before, after, unchanged: true });
}
await writeFile(resolve(process.env.QA_EVIDENCE_DIR, 'portfolio-legacy-parity.json'), JSON.stringify({ baseline, files: rows }, null, 2));
console.log(`Unchanged V1/Goal/Growth source: ${rows.length} files`);
