import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

// The expected counts come from a separately sealed export. No player or credential inputs.
test(
  'published catalog, developer projection and V2 CSV without legacy caches',
  {
    skip: !process.env.DA2_EXPECT_V2_SHA256,
  },
  async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'da2-catalog-'));
    const file = resolve(dir, 'reader.mjs');
    let api;
    try {
      await build({
        stdin: {
          resolveDir: process.cwd(),
          contents: `
        export { getSongCatalog, getRatingEntries } from './server/services/content/songs.ts';
        export { catalog } from './server/services/developer-api-v1/catalog.ts';
        export { getV2ConstantsCsvDataset } from './server/services/content/v2Constants.ts';
        export { closePostgres } from './server/infrastructure/da2/connection.ts';`,
        },
        platform: 'node',
        bundle: true,
        format: 'esm',
        alias: { '~': process.cwd() },
        outfile: file,
        banner: {
          js: "import { createRequire } from 'node:module'; const require=createRequire(import.meta.url);",
        },
        external: ['~/assets/data/v2_console_constants.json'],
        logLevel: 'error',
      });
      api = await import(file);
      const songs = await api.getSongCatalog();
      const rating = await api.getRatingEntries();
      const developer = await api.catalog();
      assert.equal(songs.length, Number(process.env.DA2_EXPECT_SONGS));
      assert.equal(rating.length, Number(process.env.DA2_EXPECT_RATINGS));
      assert.ok(developer.charts.length && developer.songs.length);
      const csv = await api.getV2ConstantsCsvDataset();
      const digest = createHash('sha256').update(csv.body).digest('hex');
      console.log(
        JSON.stringify({
          songs: songs.length,
          ratings: rating.length,
          developerSongs: developer.songs.length,
          developerCharts: developer.charts.length,
          csvBytes: Buffer.byteLength(csv.body),
          digest,
        }),
      );
      assert.equal(digest, process.env.DA2_EXPECT_V2_SHA256);
    } finally {
      await api?.closePostgres();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
