import mysql from "mysql2/promise";
import { ACTIVITY_DAILY_SQL } from "../server/services/user-activity/activity-stats.ts";
import { TRAFFIC_SOURCE } from "../server/utils/admin/traffic-rules.ts";
import { candidateIpKeys, chunk, createBeaconCollector, isDayKey, readLogLines } from "./visit-suspect-reclassify.ts";

// Retroactively marks anonymous web_daily_visitors rows as suspect when the visit
// beacon came from a UA the current beacon rule rejects (crawlers that executed JS).
// Dry-run by default; prints counts only (no addresses, keys or full UAs).
// Usage: node --experimental-strip-types scripts/reclassify_visit_suspects.ts \
//   --log <access.log[.gz]> [--log ...] --from YYYY-MM-DD --to YYYY-MM-DD [--apply] [--production]
const args = process.argv.slice(2);
const logs: string[] = [];
let from = "";
let to = "";
let apply = false;
let production = false;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--apply") apply = true;
  else if (arg === "--production") production = true;
  else if (["--log", "--from", "--to"].includes(arg)) {
    const value = args[++i];
    if (!value || value.startsWith("--")) throw Error(`Missing value for ${arg}`);
    if (arg === "--log") logs.push(value);
    else if (arg === "--from") from = value;
    else to = value;
  } else throw Error("Unknown reclassification argument");
}
if (!logs.length) throw Error("At least one --log is required");
if (!isDayKey(from) || !isDayKey(to) || from > to) throw Error("Valid --from and --to (YYYY-MM-DD) required");
for (const key of ["TAIKO_DB_HOST", "TAIKO_DB_USER", "TAIKO_DB_NAME"]) if (!process.env[key]) throw Error("Explicit DB configuration required");
if (production) {
  const expected = process.env.TAIKO_ACTIVITY_EXPECTED_DATABASE;
  if (!expected || expected.endsWith("_test") || expected !== process.env.TAIKO_DB_NAME)
    throw Error("Explicit, non-test production DB expectation required");
  if (apply && process.env.TAIKO_ALLOW_VISIT_RECLASSIFY_PRODUCTION !== "1")
    throw Error("Explicit production reclassification opt-in required");
} else if (apply && process.env.TAIKO_ALLOW_TEST_DB_MUTATION !== "1") {
  throw Error("Explicit test mutation opt-in required");
}

// Read the logs before connecting, so a bad path never opens a DB session.
const collector = createBeaconCollector({ from, to });
for (const path of logs) for await (const line of readLogLines(path)) collector.add(line);

const db = await mysql.createConnection({
  host: process.env.TAIKO_DB_HOST,
  port: Number(process.env.TAIKO_DB_PORT || 3306),
  user: process.env.TAIKO_DB_USER,
  password: process.env.TAIKO_DB_PASSWORD,
  database: process.env.TAIKO_DB_NAME
});
try {
  const [[identity]] = await db.query<any[]>("SELECT DATABASE() AS name");
  if (!identity?.name) throw Error("No active database");
  if (production) {
    if (identity.name !== process.env.TAIKO_ACTIVITY_EXPECTED_DATABASE || identity.name.endsWith("_test"))
      throw Error("Actual production database identity does not match expected database");
  } else if (!identity.name.endsWith("_test")) {
    throw Error("Actual isolated _test database required");
  }
  // Same salt as POST /api/metrics/visit.
  const [saltRows] = await db.query<any[]>("SELECT state_json FROM web_admin_ingest_state WHERE source_key = ? LIMIT 1", [TRAFFIC_SOURCE]);
  const salt = saltRows[0] ? String(JSON.parse(String(saltRows[0].state_json || "{}")).salt || "") : "";
  if (!salt) throw Error("Traffic salt not found");

  const readDau = async () => {
    const [rows] = await db.query<any[]>(ACTIVITY_DAILY_SQL, [from, from]);
    return new Map(rows.map((row) => [String(row.day_key), { total: Number(row.total || 0), loggedIn: Number(row.logged_in || 0) }]));
  };
  const countRows = async (day: string, keys: string[], where: string) => {
    let total = 0;
    for (const batch of chunk(keys)) {
      const [[row]] = await db.query<any[]>(
        `SELECT COUNT(*) AS total FROM web_daily_visitors WHERE day = ? AND ip_key IN (${batch.map(() => "?").join(",")}) AND ${where}`,
        [day, ...batch]
      );
      total += Number(row?.total || 0);
    }
    return total;
  };

  const before = await readDau();
  const days = [...collector.days.keys()].sort();
  const report: Record<string, unknown>[] = [];
  for (const day of days) {
    const { keys, crawlerAddresses, sharedAddresses } = candidateIpKeys(salt, collector.days.get(day)!);
    const matching = await countRows(day, keys, "user_id IS NULL AND is_suspect = 0");
    const alreadySuspect = await countRows(day, keys, "user_id IS NULL AND is_suspect = 1");
    const loggedInUntouched = await countRows(day, keys, "user_id IS NOT NULL");
    let marked = 0;
    if (apply) {
      for (const batch of chunk(keys)) {
        const [result] = await db.execute<any>(
          `UPDATE web_daily_visitors SET is_suspect = 1
           WHERE day = ? AND ip_key IN (${batch.map(() => "?").join(",")}) AND user_id IS NULL AND is_suspect = 0`,
          [day, ...batch]
        );
        marked += Number(result?.affectedRows || 0);
      }
    }
    const dau = before.get(day) || { total: 0, loggedIn: 0 };
    report.push({
      day,
      crawlerBeacons: collector.days.get(day)!.crawlerBeacons,
      crawlerAddresses,
      sharedAddressesSkipped: sharedAddresses,
      [apply ? "marked" : "wouldMark"]: apply ? marked : matching,
      alreadySuspect,
      loggedInUntouched,
      dauBefore: dau.total,
      anonymousBefore: dau.total - dau.loggedIn
    });
  }
  // Each anonymous row is a distinct 'd' identity, so the dry-run projection is exact.
  const after = apply ? await readDau() : null;
  for (const row of report) {
    const day = String(row.day);
    const projected = Number(row.dauBefore) - Number(row.wouldMark || 0);
    row.dauAfter = after ? Number(after.get(day)?.total || 0) : projected;
  }
  console.log(JSON.stringify({
    mode: production ? "production" : "test",
    database: identity.name,
    action: apply ? "apply" : "dry-run",
    range: { from, to },
    linesRead: collector.lines,
    beaconsInRange: collector.beacons,
    rejectedUaFamilies: Object.fromEntries(collector.topFamilies()),
    days: report
  }, null, 2));
} finally {
  await db.end();
}
