import { importKinokoScoreHistory } from "~/server/utils/account/sync";
import { trackSync } from "~/server/services/account/sync-events";

export default defineEventHandler(event => trackSync(event, importKinokoScoreHistory));
