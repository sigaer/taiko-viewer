// A small bounded, expiring store for results that are pure functions of an
// immutable score publication. Entries are evicted oldest first and are dropped
// on expiry even when nobody asks again, so an idle server holds no account data.
export type PublicationRetention<T> = {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  readonly size: number;
};

export function createPublicationRetention<T>(options: { ttlMs: number; limit: number; now?: () => number; schedule?: (task: () => void, delayMs: number) => void }): PublicationRetention<T> {
  const now = options.now || Date.now;
  const schedule = options.schedule || ((task, delayMs) => { setTimeout(task, delayMs).unref?.(); });
  const entries = new Map<string, { value: T; expires: number }>();
  const expire = (key: string) => {
    const entry = entries.get(key);
    if (entry && entry.expires <= now()) entries.delete(key);
  };
  return {
    get(key) {
      expire(key);
      return entries.get(key)?.value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, { value, expires: now() + options.ttlMs });
      while (entries.size > options.limit) entries.delete(entries.keys().next().value!);
      schedule(() => expire(key), options.ttlMs + 1);
    },
    get size() { return entries.size; }
  };
}
