import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  FeedbackCommand,
  FeedbackState,
  FrozenFeedback,
  SavedFeedback
} from '../../../types/recommendation-feedback.ts';
import {
  captureBindingIdentity,
  assertBindingIdentity,
  type BindingIdentity
} from '../../internal/account/binding-identity.ts';
import { conflict, nextState } from './command.ts';
import { portfolioFailure } from '../recommendation-portfolio/catalog.ts';

// MySQL JSON can reorder object keys. Hash canonical keys and preserve array order.
export const digest = (data: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(data, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, value[key]])
            )
          : value
      )
    )
    .digest('hex');
export const ownerContext = (userId: number, binding: BindingIdentity) =>
  digest([userId, captureBindingIdentity(binding)]);
const json = <T>(value: T | string): T => (typeof value === 'string' ? JSON.parse(value) : value);
type Db = Pool | PoolConnection;

export async function savedActions(
  db: Db,
  user: number,
  binding: BindingIdentity,
  batch: string,
  action?: string
): Promise<SavedFeedback[]> {
  const values = [user, binding.id, ownerContext(user, binding), batch];
  if (action) values.push(action);
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT f.feedback_id,f.frozen,f.created_at,e.state
    FROM web_recommendation_feedback f JOIN web_recommendation_feedback_events e ON e.feedback_id=f.feedback_id
    AND e.revision=(SELECT MAX(last_event.revision) FROM web_recommendation_feedback_events last_event WHERE last_event.feedback_id=f.feedback_id)
    WHERE f.user_id=? AND f.binding_id=? AND f.owner_context=? AND f.batch_id=? ${action ? 'AND f.action_id=?' : ''}
    ORDER BY f.created_at,f.feedback_id`,
    values
  );
  return rows.map((r) => ({
    ...json<FeedbackState>(r.state),
    frozen: json<FrozenFeedback>(r.frozen),
    feedbackId: r.feedback_id,
    createdAt: r.created_at
  }));
}

export async function writeFeedback(
  db: Pool,
  user: number,
  binding: BindingIdentity,
  batch: string,
  action: string,
  cmd: FeedbackCommand,
  frozen?: FrozenFeedback
) {
  const scope = ownerContext(user, binding);
  if (cmd.context !== scope) throw conflict();
  const con = await db.getConnection();
  try {
    await con.beginTransaction();
    const [owners] = await con.execute<RowDataPacket[]>(
      'SELECT id FROM web_user_accounts WHERE id=? FOR UPDATE',
      [user]
    );
    if (!owners[0]) throw conflict();
    const [bindings] = await con.execute<(RowDataPacket & BindingIdentity)[]>(
      `SELECT id,taiko_id,source,manual_account_id
      FROM web_taiko_bindings WHERE user_id=? ORDER BY is_current DESC,id ASC LIMIT 1 FOR UPDATE`,
      [user]
    );
    assertBindingIdentity(binding, bindings[0]);
    const [old] = await savedActions(con, user, binding, batch, action);
    const requestDigest = digest(cmd);
    const [replay] = await con.execute<RowDataPacket[]>(
      'SELECT feedback_id,request_digest FROM web_recommendation_feedback_events WHERE owner_context=? AND request_key=?',
      [scope, cmd.idempotencyKey]
    );
    const previousRequest = replay[0];
    if (previousRequest) {
      if (
        !old ||
        previousRequest.feedback_id !== old.feedbackId ||
        previousRequest.request_digest !== requestDigest
      )
        throw conflict();
      await con.commit();
      return old;
    }
    const original = old?.frozen ?? frozen;
    if (
      !original ||
      original.detail.profileId !== String(binding.id) ||
      original.detail.batchId !== batch ||
      original.detail.card.actionId !== action
    )
      throw conflict();
    if (
      cmd.kind === 'attempt' &&
      cmd.trainingCompleted !== null &&
      original.detail.card.module !== 'specialist'
    )
      throw portfolioFailure(400, 'INVALID_TRAINING_REPORT');
    const now = new Date().toISOString();
    const previous = old && {
      revision: old.revision,
      feedbackStatus: old.feedbackStatus,
      reasonCodes: old.reasonCodes,
      attemptStatus: old.attemptStatus,
      triedAt: old.triedAt,
      trainingCompleted: old.trainingCompleted,
      updatedAt: old.updatedAt
    };
    const state = nextState(previous, cmd, now);
    const id = old?.feedbackId ?? randomUUID();
    if (!old)
      await con.execute(
        `INSERT INTO web_recommendation_feedback
      (feedback_id,user_id,binding_id,owner_context,batch_id,action_id,frozen,created_at) VALUES (?,?,?,?,?,?,?,?)`,
        [id, user, binding.id, scope, batch, action, JSON.stringify(original), now]
      );
    await con.execute(
      `INSERT INTO web_recommendation_feedback_events
      (feedback_id,revision,owner_context,request_key,request_digest,kind,state) VALUES (?,?,?,?,?,?,?)`,
      [id, state.revision, scope, cmd.idempotencyKey, requestDigest, cmd.kind, JSON.stringify(state)]
    );
    await con.commit();
    return { ...state, feedbackId: id, frozen: original, createdAt: old?.createdAt ?? now };
  } catch (error) {
    await con.rollback();
    throw error;
  } finally {
    con.release();
  }
}

export async function listSavedBatches(db: Pool, user: number, binding: BindingIdentity) {
  const [results] = await db.execute<RowDataPacket[]>(
    `SELECT batch_id,MAX(created_at) AS latest FROM web_recommendation_feedback
     WHERE user_id=? AND binding_id=? AND owner_context=? GROUP BY batch_id ORDER BY latest DESC,batch_id LIMIT 50`,
    [user, binding.id, ownerContext(user, binding)]
  );
  return results.map((r) => ({ batchId: String(r.batch_id), date: String(r.latest) }));
}
