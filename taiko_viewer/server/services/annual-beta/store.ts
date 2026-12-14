import { postgresMode } from '../../infrastructure/da2/connection.ts';
import { beta } from '../../infrastructure/da2/beta.ts';
import { getAccountDb } from '../../utils/account-db.ts';

export const betaStore = () => (postgresMode() ? beta : getAccountDb());
