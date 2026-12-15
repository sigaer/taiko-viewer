#!/usr/bin/env node
// Offline only. Read the original immutable documents once, using the same v4
// validation as the Viewer, and attach them to the runtime's existing PG index.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFile, realpath } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const [rootArg, schemaPath, command, ...args] = process.argv.slice(2);
if (!command) throw Error("Usage: node import_annual_archive.mjs CACHE_ROOT V4_SCHEMA psql [connection arguments]");
const root = await realpath(rootArg);
const schema = JSON.parse(await readFile(schemaPath, "utf8"));
const ajv = new Ajv2020({ strict: false, allowUnionTypes: true });
addFormats(ajv);
const summaryValid = ajv.compile(schema);
const eventsValid = ajv.compile({ type:"array", items:{ $ref:"#/$defs/annualObservationEvent" }, $defs:schema.$defs });
const options = [...args, "-X", "-qAt", "-v", "ON_ERROR_STOP=1"];
const index = execFileSync(command, [...options,"-c",
  "SELECT json_build_array(run_id,id,summary_path,events_path,event_count) FROM annual.web_annual_summaries JOIN annual.migration_run USING(run_id) WHERE source_system='runtime'"],
  { encoding: "utf8" }).trim().split("\n").filter(Boolean).map(line=>JSON.parse(line));
const tally = {indexed:index.length, summary:0, events:0, images:0, missing:0, invalid:0};
async function original(path) {
  const p = await realpath(path).catch(e=>{if (e.code!=="ENOENT") throw e;return null;});
  if (!p) return;
  if (!p.startsWith(root+sep)) throw Error("Unexpected archive location");
  return readFile(p);
}
const encode = bytes => bytes?.toString("base64") || "";
const db = spawn(command, options, {stdio:["pipe","inherit","inherit"]});
const end = once(db,"close");
async function send(row) {
  if (!db.stdin.write(row+"\n")) await once(db.stdin,"drain");
}
await send(`BEGIN;
CREATE TEMP TABLE imported(run_id uuid,id text,summary text,events text,png text) ON COMMIT DROP;
COPY imported FROM STDIN WITH (FORMAT csv);`);
for (const [run,id,path,eventsPath,count] of index) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || dirname(path)!==dirname(eventsPath) ||
      !path.endsWith("/"+id+"/summary.json") || !eventsPath.endsWith("/"+id+"/events.json")) {
    tally.invalid++;continue;
  }
  const summary=await original(path), events=await original(eventsPath);
  const image=await original(resolve(dirname(path),"my-don.png"));
  if (!summary && !events && !image) {tally.missing++;continue;}
  let body, list;
  try {
    const parsed=JSON.parse(summary);
    if (parsed.summaryId===id && summaryValid(parsed)) body=gzipSync(summary,{level:1});
  } catch { /* A damaged summary need not invalidate the other documents. */ }
  try {
    const parsed=JSON.parse(events);
    if (parsed.length===Number(count) && eventsValid(parsed)) list=gzipSync(events,{level:1});
  } catch { /* Kept separate from summary validation as in the Viewer. */ }
  if (!body || !list) tally.invalid++;
  if (body) tally.summary++;
  if (list) tally.events++;
  if (image) tally.images++;
  await send([run,id,encode(body),encode(list),encode(image)].join(","));
}
await send("\\.");
await send(`INSERT INTO annual.archive_content(run_id,summary_id,summary_gzip,events_gzip,my_don_png)
 SELECT run_id,id,decode(summary,'base64'),decode(events,'base64'),decode(png,'base64') FROM imported
 ON CONFLICT (run_id,summary_id) DO NOTHING;`);
const ratings=await original(resolve(root,"ratings/distribution.json"));
if (ratings && Array.isArray(JSON.parse(ratings).ratings)) {
  await send(`INSERT INTO annual.archive_distribution(run_id,distribution)
    SELECT run_id,convert_from(decode('${encode(ratings)}','base64'),'UTF8')::jsonb->'distribution'
    FROM annual.migration_run WHERE source_system='runtime' ON CONFLICT (run_id) DO NOTHING;`);
}
db.stdin.end("COMMIT;\n");
if ((await end)[0]!==0) throw Error("PG archive import failed");
console.log(JSON.stringify(tally));
