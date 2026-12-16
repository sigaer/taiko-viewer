import { createHash } from "node:crypto";
import { normalizeScoreSongIds } from "../../domain/catalog-identity.ts";
import { publishedIdentities } from "../da2/catalog.ts";
import { assertScoreIdentity, SCORE_READ_VERSION, type LegacyScorePayload, type ScoreReadPort } from "../../domain/score-read-contract.ts";
import { PublicationUnavailableError, type PublicationLease, type PublicationManifest, type PublicationReference } from "./client.ts";

type Input = {
  identity: string; now: () => string; assertActive: () => void;
  view: () => PublicationManifest | null;
  readObject: PublicationLease["readObject"];
  readDaily: PublicationLease["readDaily"];
  currentOnly?: PublicationReference;
  staged: Map<string, PublicationReference | null>;
  historyReplaced?: () => boolean;
};
const absent = () => Object.assign(new Error("Score object is absent"), { code: "ENOENT" });
const historyKey = (name: string) => {
  if (!/^data_[^/\\\0]+\.json$/.test(name)) throw new PublicationUnavailableError();
  return `history/${name}`;
};

/** The active PostgreSQL lease supplies both the manifest and object bytes. */
export function createPublicationScoreReader(input: Input): ScoreReadPort {
  assertScoreIdentity(input.identity);
  const check = (identity: string) => {
    input.assertActive();
    if (identity !== input.identity) throw new PublicationUnavailableError();
  };
  const referenceFor = (key: string) => input.staged.has(key) ? input.staged.get(key)
    : key==="current" && input.currentOnly ? input.currentOnly
    : key.startsWith("history/") && input.historyReplaced?.() ? undefined : input.view()?.files[key];
  const rawObject = async (key:string,reference: PublicationReference) => {
    try {
      if (!/^[a-f0-9]{64}$/.test(reference.sha256) || !Number.isSafeInteger(reference.bytes) ||
          reference.bytes < 0 || reference.bytes > 64 * 1024 * 1024) throw new PublicationUnavailableError();
      const raw = await input.readObject(key, reference, input.staged.has(key));
      input.assertActive();
      if (Buffer.byteLength(raw) !== reference.bytes || createHash("sha256").update(raw).digest("hex") !== reference.sha256) {
        throw new PublicationUnavailableError();
      }
      return raw;
    } catch { throw new PublicationUnavailableError(); }
  };
  const readRawCurrent = async (identity: string) => {
    check(identity);
    const reference = referenceFor("current");
    if (reference) return rawObject("current",reference);
    throw absent();
  };
  return {
    contractVersion: SCORE_READ_VERSION,
    readRawCurrent,
    async readCurrent(identity) {
      const raw = await readRawCurrent(identity);
      let current: LegacyScorePayload;
      try { current = JSON.parse(raw) as LegacyScorePayload; }
      catch (error) { if (input.view()) throw new PublicationUnavailableError(); throw error; }
      current = normalizeScoreSongIds(current, await publishedIdentities());
      return { contractVersion: SCORE_READ_VERSION, current,
        raw, revision: createHash("sha256").update(raw).digest("hex"), capturedAt: input.now() };
    },
    async currentExists(identity) {
      check(identity);
      return Boolean(referenceFor("current"));
    },
    async readDailyAbility(identity, window) {
      check(identity);
      const payload = await input.readDaily(window);
      check(identity);
      if(payload.version!==1 || payload.namespace!=='v1-top20' || !payload.days || typeof payload.days!=='object' ||
         Array.isArray(payload.days)) throw new PublicationUnavailableError();
      return payload;
    },
    async listHistory(identity) {
      check(identity);
      const view = input.view();
      const names = new Set(input.historyReplaced?.() || !view ? [] :
        Object.keys(view.files).filter(key => key.startsWith("history/")).map(key => key.slice(8)));
      for (const [key, reference] of input.staged) {
        if (!key.startsWith("history/")) continue;
        if (reference) names.add(key.slice(8)); else names.delete(key.slice(8));
      }
      return [...names];
    },
    async readHistory(identity, name) {
      check(identity);
      const key = historyKey(name), reference = referenceFor(key);
      if (reference) return rawObject(key,reference);
      throw absent();
    },
    async historyFileVersion(identity, name) {
      check(identity);
      const key = historyKey(name), reference = referenceFor(key);
      if (reference) return `${name}:${reference.sha256}:${reference.bytes}`;
      throw absent();
    },
    async historyDirectoryVersion(identity) {
      check(identity);
      const view = input.view();
      if (!view) throw absent();
      return `publication-v1:${view.sequence}:${view.commitId}`;
    }
  };
}
