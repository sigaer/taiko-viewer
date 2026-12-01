import {
  RATINGS,
  REASONS,
  ATTEMPTS,
  type FeedbackCommand,
  type FeedbackState
} from '../../../types/recommendation-feedback.ts';
import { portfolioFailure } from '../recommendation-portfolio/catalog.ts';

export const conflict = () => portfolioFailure(409, 'FEEDBACK_CONFLICT', 'changed');
export function parseCommand(kind: FeedbackCommand['kind'], body: any): FeedbackCommand {
  const invalid = () => {
    throw portfolioFailure(400, 'INVALID_FEEDBACK');
  };
  const fields =
    kind === 'feedback' ? ['feedbackStatus', 'reasonCodes'] : ['attemptStatus', 'trainingCompleted'];
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((k) => !['revision', 'idempotencyKey', 'context', ...fields].includes(k)) ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    typeof body.context !== 'string' ||
    !/^[a-f0-9]{64}$/.test(body.context) ||
    typeof body.idempotencyKey !== 'string' ||
    !/^[a-zA-Z0-9_-]{16,80}$/.test(body.idempotencyKey)
  )
    invalid();
  const base = { revision: body.revision, context: body.context, idempotencyKey: body.idempotencyKey };
  if (kind === 'attempt') {
    if (
      !ATTEMPTS.includes(body.attemptStatus) ||
      (body.trainingCompleted != null &&
        (typeof body.trainingCompleted !== 'boolean' || body.attemptStatus !== 'TRIED'))
    )
      invalid();
    return {
      ...base,
      kind,
      attemptStatus: body.attemptStatus,
      trainingCompleted: body.trainingCompleted ?? null
    };
  }
  const reasons = body.reasonCodes === undefined ? [] : body.reasonCodes;
  if (
    !RATINGS.includes(body.feedbackStatus) ||
    !Array.isArray(reasons) ||
    reasons.length > REASONS.length ||
    reasons.some((r) => !REASONS.includes(r)) ||
    new Set(reasons).size !== reasons.length ||
    (reasons.length && !['ADJUST', 'REJECT'].includes(body.feedbackStatus))
  )
    invalid();
  return {
    ...base,
    kind,
    feedbackStatus: body.feedbackStatus,
    reasonCodes: REASONS.filter((r) => reasons.includes(r))
  };
}

export function nextState(old: FeedbackState | undefined, cmd: FeedbackCommand, now: string): FeedbackState {
  if ((old?.revision ?? 0) !== cmd.revision) throw conflict();
  const state: FeedbackState = {
    feedbackStatus: 'PENDING',
    reasonCodes: [],
    attemptStatus: 'UNREPORTED',
    triedAt: null,
    trainingCompleted: null,
    ...old,
    revision: cmd.revision + 1,
    updatedAt: now
  };
  if (cmd.kind === 'feedback') {
    state.feedbackStatus = cmd.feedbackStatus;
    state.reasonCodes = cmd.reasonCodes;
  } else {
    state.attemptStatus = cmd.attemptStatus;
    state.triedAt = cmd.attemptStatus === 'TRIED' ? (old?.triedAt ?? now) : null;
    state.trainingCompleted = cmd.trainingCompleted;
  }
  return state;
}
