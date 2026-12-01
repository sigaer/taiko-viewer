import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { createError } from 'h3';
import snapshotSchema from './contracts/recommendation-portfolio-snapshot-v1.schema.json' with { type: 'json' };
import detailSchema from './contracts/recommendation-portfolio-action-v1.schema.json' with { type: 'json' };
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
  return value;
}
