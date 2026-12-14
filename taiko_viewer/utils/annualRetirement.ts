// The single reporting window annual_2026 was advertised as 虹2025.
export const annualRetired = true;

export function retiredAnnualPath(path: string, method = 'GET') {
  if (!annualRetired) return false;
  let key = path.split(/[?#]/, 1)[0];
  try { key = decodeURIComponent(key); } catch { /* invalid paths are rejected by the router */ }
  key = key.toLowerCase().replace(/\/{2,}/g, '/').replace(/^\/(?:ja|zh)\//, '/').replace(/\/+$/, '');
  // Existing authenticated revocation and administrative archive reads remain available.
  if (method === 'DELETE' && /^\/api\/account\/annual-shares\/[^/]+$/.test(key)) return false;
  return /^\/(?:annual|account\/(?:version-summary|annual-poster|annual-share-card))(?:\/|$)/.test(key)
    || /^\/api\/(?:(?:account|internal)\/annual-[^/]+|annual(?:-beta)?|taiko\/internal\/annual-card)(?:\/|$)/.test(key)
    || /^\/api\/admin\/annual-summaries\/build$/.test(key)
    || (method !== 'GET' && method !== 'HEAD' && /^\/api\/admin\/annual-beta(?:\/|$)/.test(key));
}
