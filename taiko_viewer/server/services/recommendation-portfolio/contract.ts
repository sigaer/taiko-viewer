import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { createError } from 'h3';
import snapshotSchema from './contracts/recommendation-portfolio-snapshot-v1.schema.json' with { type: 'json' };
import detailSchema from './contracts/r23/recommendation-portfolio-action-v2.schema.json' with { type: 'json' };
import type { BotPortfolioSnapshot, BotPortfolioDetail } from '../../../types/recommendation-portfolio.ts';

const ajv = new Ajv2020({ strict: false, allErrors: false, coerceTypes: false, removeAdditional: false });
addFormats(ajv);
const snapshot = ajv.compile<BotPortfolioSnapshot>(snapshotSchema);
const detail = ajv.compile<BotPortfolioDetail>(detailSchema);
const invalid = () => createError({ statusCode: 502, statusMessage: 'portfolio-contract-invalid', data: { code: 'INVALID_PROVIDER_RESPONSE', state: 'unavailable' } });

export function decodeSnapshot(value: unknown): BotPortfolioSnapshot {
  if (!snapshot(value)) throw invalid();
  const ids = new Set<string>();
  for (const cards of Object.values(value.modules)) for (const card of cards) {
    if (ids.has(card.actionId)) throw invalid();
    ids.add(card.actionId);
  }
  return value;
}
export function decodeDetail(value: unknown): BotPortfolioDetail {
  if (!detail(value)) throw invalid();
  const { card, facts, evidenceDetails } = value;
  if (card.module === 'flag' && evidenceDetails.scoreline !== undefined && evidenceDetails.scoreline !== card.target) throw invalid();
  if (card.module === 'crown' && facts.nextCrown.status === 'available' && facts.nextCrown.value !== card.kind) throw invalid();
  if (card.module === 'specialist' && evidenceDetails.dimension !== undefined && card.kind !== 'train_' + evidenceDetails.dimension) throw invalid();
  const aggregate = value.facts.cohort?.value;
  if (typeof aggregate === 'object' && aggregate &&
      (aggregate.q25 > aggregate.q50 || aggregate.q50 > aggregate.q75 || aggregate.ess > aggregate.players + 1e-8)) throw invalid();
  return value;
}
