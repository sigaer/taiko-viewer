// Same-origin tabs share a session. Only send invalidation signals, never account data.
export default defineNuxtPlugin(() => {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("viewer-account");
  const binding = useState("account-binding-generation", () => 0);
  const score = useState("account-score-generation", () => 0);
  const home = useState("account-home-generation", () => 0);
  const resolved = useState<number | null>("home-state-resolved-user-id", () => null);
  const otherTab = useState("account-other-tab", () => 0);
  channel.onmessage = ({ data }) => {
    if (data !== "bindings" && data !== "scores") return;
    resolved.value = null;
    if (data === "bindings") binding.value++;
    else home.value++;
    score.value++;
    otherTab.value++;
  };
  if (import.meta.hot) import.meta.hot.dispose(() => channel.close());
  return { provide: { notifyAccountChange: (kind: "bindings" | "scores") => channel.postMessage(kind) } };
});
