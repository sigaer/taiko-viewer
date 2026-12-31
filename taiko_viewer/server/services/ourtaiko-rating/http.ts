import { getHeader, getRequestProtocol, setHeader, setResponseStatus, type H3Event } from "h3";
import { ratingAccess } from "../../infrastructure/da2/ourtaiko-rating.ts";
import { authenticate, admit } from "../../infrastructure/da2/ourtaiko-service.ts";
import { oidcProvider } from "../oidc/config.ts";
import { ratingModel, RatingError, statuses } from "./contract.ts";
import { readRating } from "./scores.ts";

const budgetMs = 7_000;

async function readSubject(event: H3Event) {
  const invalid = () => new RatingError("REQUEST_INVALID");
  if (event.path.includes("?") || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(getHeader(event, "content-type") ?? "")
    || Number(getHeader(event, "content-length")) > 1024) throw invalid();
  const req = event.node.req;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 1024) {
      req.resume();
      throw invalid();
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  // Require exactly one string pair, including before JSON.parse collapses duplicate keys.
  if (!/^\s*\{\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/.test(raw)) throw invalid();
  let body;
  try { body = JSON.parse(raw); } catch { throw invalid(); }
  if (typeof body.id !== "string" || !/^[a-f0-9]{32}$/.test(body.id)) throw invalid();
  return body.id as string;
}

async function query(event: H3Event, signal: AbortSignal) {
  if (getHeader(event, "origin") !== undefined) throw new RatingError("ORIGIN_INVALID");
  if (event.method !== "POST" || getRequestProtocol(event) !== "https") throw new RatingError("REQUEST_INVALID");
  const proof = await authenticate(getHeader(event, "x-service-id"), getHeader(event, "x-service-key"));
  signal.throwIfAborted();
  const id = await readSubject(event);
  signal.throwIfAborted();
  const delay = await admit(proof, id);
  if (delay > 0) throw new RatingError("RATE_LIMITED", delay);
  const provider = oidcProvider("ourtaiko");
  const initial = await ratingAccess(provider, proof, id);
  const recheck = async () => {
    signal.throwIfAborted();
    const current = await ratingAccess(provider, proof, id);
    if (current.revision !== initial.revision || current.binding !== initial.binding ||
        current.taikoId !== initial.taikoId || current.source !== initial.source)
      throw new RatingError("UNAVAILABLE");
  };
  signal.throwIfAborted();
  const { rating, sampleCount, scoresUpdatedAt } = await readRating(initial.taikoId, signal, recheck);
  await recheck();
  return { id, rating, model: ratingModel, sampleCount, source: initial.source, scoresUpdatedAt };
}

export async function partnerRating(event: H3Event) {
  setHeader(event, "Cache-Control", "no-store");
  setHeader(event, "Content-Type", "application/json; charset=utf-8");
  const controller = new AbortController();
  const deadline = performance.now() + budgetMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new RatingError("UNAVAILABLE"));
      }, budgetMs);
    });
    const data = await Promise.race([query(event, controller.signal), timeout]);
    if (performance.now() >= deadline) throw new RatingError("UNAVAILABLE");
    return { code: "OK", message: "", data };
  } catch (error) {
    const failure = error instanceof RatingError ? error : new RatingError("UNAVAILABLE");
    setResponseStatus(event, statuses[failure.code]);
    if (failure.code === "RATE_LIMITED" || failure.code === "UNAVAILABLE")
      setHeader(event, "Retry-After", failure.retryAfter ?? 5);
    return { code: failure.code, message: "", data: null };
  } finally {
    clearTimeout(timer);
  }
}
