// Same-origin tabs share a session. No identifiers or account data leave the page.
const changes = ["session", "bindings", "scores"] as const;
type Change = typeof changes[number];

export default defineNuxtPlugin(() => {
  const binding = useState("account-binding-generation", () => 0);
  const score = useState("account-score-generation", () => 0);
  const home = useState("account-home-generation", () => 0);
  const resolved = useState<number | null>("home-state-resolved-user-id", () => null);
  const otherTab = useState("account-other-tab", () => 0);
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("viewer-account");
  const { accountUser, resolveAccountUser } = useAccountAuthStatus();
  const seen = { session: performance.timeOrigin, bindings: performance.timeOrigin, scores: performance.timeOrigin };
  const pending = new Set<Change>();
  let ready = false;

  const receive = (kind: Change) => {
    if (!ready) { pending.add(kind); return; }
    seen[kind] = Date.now();
    if (kind === "session") {
      const previous = accountUser.value?.id;
      void resolveAccountUser(true).then((current) => {
        // Re-run route middleware and discard all private cached data on a user change.
        if (previous !== current?.id) window.location.reload();
      });
      return;
    }
    resolved.value = null;
    if (kind === "bindings") binding.value++;
    else home.value++;
    score.value++;
    otherTab.value++;
  };
  const key = (kind: Change) => "viewer-account:" + kind;

  // A switch can commit after SSR but before this tab subscribes, or while
  // the document is in the back/forward cache. Re-read only if it changed.
  const catchUp = () => {
    for (const kind of changes) {
      try {
        if (Number(localStorage.getItem(key(kind))) > seen[kind]) pending.add(kind);
      } catch { /* BroadcastChannel still works with blocked storage. */ }
    }
    if (!ready) return;
    for (const kind of pending) receive(kind);
    pending.clear();
  };
  // Page setup can still be suspended at app:mounted. Wait for its watchers.
  onNuxtReady(() => {
    ready = true;
    catchUp();
    // OIDC returns by full-page redirect instead of a local login response.
    try {
      if (sessionStorage.getItem("viewer-oidc-login")) {
        sessionStorage.removeItem("viewer-oidc-login");
        notifyAccountChange("session");
      }
    } catch { /* Session storage is optional. */ }
  });
  const restore = (event: PageTransitionEvent) => { if (event.persisted) catchUp(); };
  window.addEventListener("pageshow", restore);
  if (channel) {
    channel.onmessage = ({ data }) => {
      if (changes.includes(data)) receive(data);
    };
  } else {
    window.addEventListener("storage", catchUp);
  }
  if (import.meta.hot) import.meta.hot.dispose(() => {
    channel?.close();
    window.removeEventListener("storage", catchUp);
    window.removeEventListener("pageshow", restore);
  });
  function notifyAccountChange(kind: Change) {
    seen[kind] = Date.now();
    try { localStorage.setItem(key(kind), String(seen[kind])); } catch { /* Optional. */ }
    channel?.postMessage(kind);
  }
  return { provide: { notifyAccountChange } };
});
