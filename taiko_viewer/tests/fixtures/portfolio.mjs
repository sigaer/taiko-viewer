import { readFileSync } from 'node:fs';
const root = new URL('../../server/services/recommendation-portfolio/contracts/r23/', import.meta.url);
export const botSnapshot = () => JSON.parse(readFileSync(new URL('snapshot.example.json', root), 'utf8'));
export const botDetail = card => ({
  ...JSON.parse(readFileSync(new URL(card.module + '.example.json', root), 'utf8')),
  card: structuredClone(card)
});
export const portfolioCatalog = () => Object.values(botSnapshot().modules).flat().map(card => ({
  id: Number(card.chartId.split(':')[1]), song_name: card.title, shelf_status: 0,
  ['level_' + card.chartId.split(':')[3]]: card.stars
}));
export function portfolioFixture() {
  const c = { binding: { id: 11, taiko_id: '7', source: 'wahlap' }, snapshot: botSnapshot(), catalog: portfolioCatalog(),
    calls: [], publication: { identity: '7', commitId: 'a'.repeat(32), sequence: 24 }, afterProvider: null, afterCatalog: null };
  c.deps = {
    binding: async userId => userId === 1 ? c.binding : userId === 2 ? { id: 22, taiko_id: '8', source: 'wahlap' } : null,
    withScores: async (_identity, task) => task(),
    publication: () => c.publication,
    catalog: async () => { const result = structuredClone(c.catalog); await c.afterCatalog?.(); return result; },
    provider: async (identity, action) => {
      c.calls.push({ identity, action });
      const card = action ? Object.values(c.snapshot.modules).flat().find(card => card.actionId === action.actionId) : null;
      const result = structuredClone(action ? botDetail(card) : c.snapshot);
      await c.afterProvider?.(action);
      return result;
    }
  };
  return c;
}
