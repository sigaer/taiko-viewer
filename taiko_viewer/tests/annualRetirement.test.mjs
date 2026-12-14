import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retiredAnnualPath } from '../utils/annualRetirement.ts';

test('closed for both locales, SPA links, APIs and generators', () => {
  for (const url of ['/annual', '/ja/annual/share/abc', '/ja/account/version-summary/',
    '/account/annual-share-card/id', '/account/annual-poster/id', '/api/annual/shares/t',
    '/api/account/annual-summaries/annual_2026/build', '/api/annual-beta/status',
    '/api/internal/annual-posters/123', '/api/taiko/internal/annual-card',
    '/api/admin/annual-summaries/build', '/api//admin/annual-beta/manage', '/%61nnual?from=poster'])
    assert.equal(retiredAnnualPath(url, 'POST'), true, url);
});
test('archive, revocation and unrelated functions stay under their own authorization', () => {
  for (const url of ['/api/admin/annual-summaries', '/api/account/profile', '/ja/grade/2025/1',
    '/api/account/sync', '/forum', '/annualized']) assert.equal(retiredAnnualPath(url), false, url);
  assert.equal(retiredAnnualPath('/api/account/annual-shares/id', 'DELETE'), false);
});
