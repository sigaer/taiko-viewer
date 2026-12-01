import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  withScoreRead,
  withScoreWrite,
  stageScoreText,
  scorePublication,
  currentScoreScope
} from '../server/infrastructure/taiko-publication/scope.ts';
import { publicationEvidence } from '../server/services/recommendation-feedback/score-evidence.ts';
import { observe } from '../server/services/recommendation-feedback/outcome.ts';
import { botDetail, botSnapshot } from './fixtures/portfolio.mjs';

test('two native Publications observed through the leased Viewer reader', async () => {
  assert.ok(process.env.QA_RUN_TMPDIR);
  const identity = '12345678',
    root = await mkdtemp(join(process.env.QA_RUN_TMPDIR, 'scores-'));
  const opts = { root, identity, repoRoot: root, now: () => new Date().toISOString() };
  const card = botSnapshot().modules.pb[0],
    detail = botDetail(card);
  const put = async (day: string, score: number) => {
    const meta = {
      full: true,
      merge_topology: [],
      schema_version: 2,
      source: 'wahlap',
      source_account: identity,
      synced_at: day + 'T12:00:00',
      ts: day.replaceAll('-', '') + '_120000_000000'
    };
    // Keys in the native source checksum are sorted recursively.
    const body = {
      _meta: meta,
      profile: { userid: identity },
      songs: [{ high_score: score, level: 4, song_no: 1 }]
    };
    const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    await withScoreWrite(opts, () =>
      stageScoreText(
        identity,
        'current',
        JSON.stringify({ ...body, _meta: { ...meta, content_sha256: hash } })
      )
    );
  };
  const read = () =>
    withScoreRead(opts, async () => {
      const p = scorePublication(identity)!;
      return publicationEvidence(
        await currentScoreScope(identity)!.reader.readRawCurrent(identity),
        identity,
        p.commitId,
        p.sequence,
        'catalog',
        'chart-version',
        null
      );
    });
  await put('2026-10-01', 900000);
  const first = await read();
  assert.ok(first.observedAt);
  detail.sourcePublicationId = first.id;
  const saved: any = {
    attemptStatus: 'UNREPORTED',
    frozen: {
      detail,
      sourceSequence: first.sequence,
      source: first.source,
      generatedAt: '2026-10-01T04:30:00Z',
      baselineAt: first.observedAt,
      scoreCatalogRevision: first.scoreCatalogRevision,
      viewerCatalogRevision: first.catalogRevision
    }
  };
  await put('2026-10-02', 920000);
  const second = await read();
  assert.equal(second.sequence, first.sequence + 1);
  assert.notEqual(second.id, first.id);
  const outcome = observe(saved, second);
  assert.equal(outcome.status, 'CHALLENGE_REACHED');
  assert.equal(outcome.facts.gain, 20000);
  assert.equal(saved.attemptStatus, 'UNREPORTED');
});
