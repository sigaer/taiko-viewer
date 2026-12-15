import { recoverSyncLog } from "../infrastructure/da2/sync";
import { requireTarget } from "../infrastructure/da2/connection";
import { createSyncRecoveryWorker } from "../infrastructure/taiko-publication/recovery-worker";

export default defineNitroPlugin(nitroApp => {
  if (import.meta.prerender || process.env.TAIKO_DA2_MODE !== "production" ||
      process.env.TAIKO_DA2_WRITE_TRIAL !== undefined) return;
  requireTarget();
  // Manual lifecycle commits atomically. A completed sync can still need its public receipt.
  const worker = createSyncRecoveryWorker(recoverSyncLog);
  const timer = setInterval(() => { void worker.run(); }, 60_000);
  timer.unref();
  nitroApp.hooks.hook("close", async () => { clearInterval(timer); await worker.close(); });
  void worker.run();
});
