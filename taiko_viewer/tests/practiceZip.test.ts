import assert from "node:assert/strict";
import test from "node:test";
import { bundleEtag, isCompressedAudio, zipStoredBundle } from "../server/utils/practiceZip.ts";
import { decodePracticeBundle } from "../utils/practiceBundle.ts";
import { openDayIso } from "../utils/openDay.ts";

const modified = new Date("2026-12-14T04:09:00Z");
const audio = Buffer.from(Array.from({ length: 5000 }, (_, index) => (index * 7919) % 251));
const bundle = () => zipStoredBundle(
  { name: "曲.tja", data: Buffer.from("TITLE:曲\nWAVE:曲.ogg\nCOURSE:Oni\n#START\n0,\n#END"), modified },
  { name: "曲.ogg", data: audio, modified }
);

test("stores audio untouched with its size in the local header, and the player can open it", async () => {
  const zip = await bundle();
  const at = zip.indexOf(Buffer.from("PK\x03\x04", "latin1"), 4);
  assert.equal(zip.readUInt16LE(at + 8), 0, "stored");
  assert.equal(zip.readUInt16LE(at + 6) & 8, 0, "no data descriptor");
  assert.equal(zip.readUInt32LE(at + 18), audio.length);
  const decoded = await decodePracticeBundle(new Uint8Array(zip), new AbortController().signal);
  assert.deepEqual(Buffer.from(await decoded.audioBlob.arrayBuffer()), audio);
  assert.deepEqual(await bundle(), zip, "same files give the same bytes");
});

test("the tag follows the files", () => {
  const part = { name: "a.ogg", size: 3, mtimeMs: 1000.4 };
  assert.equal(bundleEtag([part]), bundleEtag([{ ...part, mtimeMs: 1000.9 }]));
  assert.notEqual(bundleEtag([part]), bundleEtag([{ ...part, size: 4 }]));
  assert.equal(isCompressedAudio("a.OGG"), true);
  assert.equal(isCompressedAudio("a.wav"), false);
});

test("a placeholder release day is not a date", () => {
  assert.equal(openDayIso("12/1/2050"), null);
  assert.equal(openDayIso("3/7/2026"), "2026-03-07");
  assert.equal(openDayIso(undefined), null);
});
