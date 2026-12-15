import { recoverSyncLog } from '../infrastructure/da2/sync';
import { holdBackgroundWork } from '../infrastructure/da2/acceptance';
import { createManualSourceRecoveryWorker } from "../infrastructure/taiko-publication/recovery-worker";
import { recoverOneManualSourceLifecycle } from "../services/account/source-lifecycle-recovery";

import { useOwnedQaStartupIsolation } from "../infrastructure/qa-startup-isolation";

export default defineNitroPlugin(nitroApp => {
  if (import.meta.prerender) return;
  // PG creates/removes accounts in a single transaction. Only an already
  // committed sync can still need its public log projected after restart.
  const pg = process.env.TAIKO_DA2_MODE === "production" && process.env.TAIKO_DA2_WRITE_TRIAL === undefined;
  if (!pg && holdBackgroundWork()) return;
  if (!pg) useOwnedQaStartupIsolation();
  const worker = createManualSourceRecoveryWorker(pg ? recoverSyncLog : recoverOneManualSourceLifecycle);
  const timer = setInterval(() => { void worker.run(); }, 60_000);
  timer.unref();
  nitroApp.hooks.hook("close", async () => { clearInterval(timer); await worker.close(); });
  void worker.run();
});
