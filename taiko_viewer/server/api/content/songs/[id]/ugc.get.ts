import { getPublicChartUgcSummary, resolveChart } from "~/server/services/ugc";
import { setAnonymousSWR } from "~/server/utils/cache-policy";

export default defineEventHandler(async (event) => {
  setAnonymousSWR(event, 5, 10);
  // Delisting ends contributions. Existing public votes and visible tips remain readable.
  const chart = await resolveChart(event.context.params?.id, getQuery(event).difficulty, { allowInactive: true });
  return getPublicChartUgcSummary(chart);
});
