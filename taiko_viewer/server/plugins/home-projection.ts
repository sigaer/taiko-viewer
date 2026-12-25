import { listenScorePublications } from '../infrastructure/da2/connection';
import { pendingHomes } from '../infrastructure/da2/home-projection';
import { homeVersion } from '../services/home-projection/build';
import { projectedHome, projectionFailure } from '../services/home-projection/service';

export default defineNitroPlugin(app => {
  if (import.meta.prerender || process.env.TAIKO_DA2_MODE !== 'production' ||
      process.env.TAIKO_DA2_WRITE_TRIAL !== undefined) return;
  let closed = false;
  let dirty = false;
  let running: Promise<void> | undefined;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const retry = new Map<number, number>();
  async function drain() {
    dirty = false;
    const { model, day } = await homeVersion();
    const queue = await pendingHomes(model, day);
    for (const user of queue) {
      if (closed) return;
      if ((retry.get(user) ?? 0) > Date.now()) continue;
      const result = await projectedHome(user, 'worker').catch(projectionFailure);
      if (!result) retry.set(user, Date.now() + 60_000);
      else retry.delete(user);
      if (dirty) break;
    }
  }
  function wake() {
    if (closed) return;
    dirty = true;
    if (running || scheduled) return;
    scheduled = setTimeout(() => {
      scheduled = undefined;
      running = drain().catch(projectionFailure).then(() => {
        running = undefined;
        if (dirty) wake();
      });
    }, 250);
    scheduled.unref();
  }
  const stop = listenScorePublications(wake);
  const timer = setInterval(wake, 60_000);
  timer.unref();
  wake();
  app.hooks.hook('close', async () => {
    closed = true;
    clearTimeout(scheduled);
    clearInterval(timer);
    await Promise.all([running, stop()]);
  });
});
