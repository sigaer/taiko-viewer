import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { defineEventHandler } from 'h3';
import { feedbackHandler } from '../../server/services/recommendation-feedback/http.ts';
import { createFeedbackRequest } from '../../server/services/recommendation-feedback/service.ts';
import { listSavedBatches } from '../../server/services/recommendation-feedback/store.ts';

export async function browserFeedback({ router, path, requireUser, c, read }) {
  const socketPath = process.env.TAIKO_FEEDBACK_TEST_SOCKET;
  assert.ok(process.env.QA_RUN_TMPDIR && socketPath.startsWith(process.env.QA_RUN_TMPDIR + '/'));
  const db = mysql.createPool({ socketPath, user: 'root', database: 'feedback_test' });
  try {
    const [[actual]] = await db.query('SELECT DATABASE() AS name');
    assert.equal(actual.name, 'feedback_test');
    assert.equal(process.env.TAIKO_ALLOW_TEST_DB_MUTATION, '1');
    await db.execute("INSERT INTO web_taiko_bindings VALUES (1,1,'7','wahlap',NULL,1)");
    const snapshot = await read(1);
    const pub = {
      id: snapshot.sourcePublicationId,
      sequence: 24,
      source: 'native',
      observedAt: '2026-11-30T00:00:00Z',
      scoreCatalogRevision: 'chart-version',
      catalogRevision: snapshot.viewerCatalogRevision,
      records: new Map([[snapshot.modules.pb[0].chartId, { song_no: 1, level: 4, high_score: 900000 }]]),
      ability: null
    };
    const request = createFeedbackRequest({
      db: () => db,
      binding: c.deps.binding,
      withScores: c.deps.withScores,
      portfolio: read,
      observation: async () => pub
    });
    for (const kind of ['feedback', 'review'])
      router.get(path + '/:batchId/' + kind, feedbackHandler(kind, false, requireUser, request));
    for (const kind of ['feedback', 'attempt'])
      router.put(
        path + '/:batchId/actions/:actionId/' + kind,
        feedbackHandler(kind, true, requireUser, request)
      );
    router.get(
      path + '/history',
      defineEventHandler(async (e) => listSavedBatches(db, (await requireUser(e)).id, c.binding))
    );
    return { pub, db };
  } catch (error) {
    await db.end();
    throw error;
  }
}
