// Explicit administrative bootstrap; no runtime caller.
import type { Pool } from "mysql2/promise";
import { UGC_CREATE_TABLE_STATEMENTS } from "./ugc/schema.ts";
export const initializeUgcSchema = async (db: Pool) => {
  for (const statement of UGC_CREATE_TABLE_STATEMENTS) await db.execute(statement);
};
