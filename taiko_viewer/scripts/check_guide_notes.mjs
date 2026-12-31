// Read one Chinese guide tag payload or a JSON array of payloads from a file or stdin.
// This check is offline. It does not fetch data, update the cache or emit article text.
import { readFileSync } from 'node:fs';
import { guideNoteKey, mainNoteCount, parseGuideSource } from '../server/services/content/guideCopy.ts';
import { guideTerms, guideTags } from '../server/services/content/guideTerms.ts';
import notes from '../server/services/content/guideNotes.ja.json' with { type: 'json' };

const args = process.argv.slice(2);
const complete = args.includes('--complete');
const file = args.find(arg => !arg.startsWith('--'));
const data = JSON.parse(readFileSync(file || 0, 'utf8'));
const payloads = Array.isArray(data) ? data : [data];
const checked = new Set();
const charts = new Set();
const unknownTags = new Set();
const problems = [];
let withoutArticle = 0;
if (!payloads.length) throw new Error('Expected raw Chinese guide tag payloads');
for (const { difficulty, level, items } of payloads) {
  if (![difficulty, level].every(n => Number.isInteger(n) && n > 0) || !Array.isArray(items)) {
    throw new Error('Expected a guide tag response with difficulty, level and items');
  }
  for (const { id, tag, noteCount, feature } of items) {
    const count = mainNoteCount(noteCount);
    const chart = [difficulty, level, id, count].join('/');
    if (!count || !Number.isInteger(id) || id <= 0 || typeof feature !== 'string' || typeof tag !== 'string') {
      problems.push({ invalid: chart });
      continue;
    }
    if (charts.has(chart)) problems.push({ duplicate: chart });
    charts.add(chart);
    for (const key of guideTags(tag)) {
      if (!guideTerms(key, 'ja').hint || !guideTerms(key, 'zh').hint) unknownTags.add(key);
    }
    const { text } = parseGuideSource(feature);
    if (!text) {
      withoutArticle++;
      if (!guideTerms(tag, 'ja').hint) problems.push({ noHint: chart });
      continue;
    }
    const key = guideNoteKey(difficulty, level, id, noteCount, text);
    checked.add(key);
    if (!notes[key]) problems.push({ missing: key });
  }
}
if (complete) for (const key of Object.keys(notes)) {
  if (!checked.has(key)) problems.push({ obsolete: key });
}
console.log(JSON.stringify({
  charts: charts.size, articles: checked.size, withoutArticle, unknownTags: [...unknownTags], problems
}, null, 2));
if (problems.length || unknownTags.size) process.exitCode = 1;
