import { MANUAL_SOURCE_ID } from '../../internal/account/source-lifecycle.ts';

export const validHirobaSource = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9]{1,25}$/.test(value) && !MANUAL_SOURCE_ID.test(value);
