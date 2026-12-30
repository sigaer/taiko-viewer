import {qaTempPrefix} from './qaPaths.mjs';
// Real account helpers and endpoints' service functions, real center bridge,
// temporary scores and synthetic bindings. Stage chart locks on the worker
// lease so failures before publish cannot expose a partial batch.
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
const viewer = fileURLToPath(new URL('../../', import.meta.url));
const repoRoot = process.env.TAIKO_PUBLICATION_TEST_REPO_ROOT || '/home/sigaer/git/Sakura_bot/taiko';
const identity = 'synthetic';
const key = '__accountScorePublicationFixture';
export async function accountPublicationFixture(task, options = {}) {
  const identity = options.identity || 'synthetic';
  const root = await mkdtemp(qaTempPrefix('account-score-publication-'));
  const priorConfig = globalThis.useRuntimeConfig;
  const priorFetch = globalThis.fetch;
  const state = { binding: { id: 1, user_id: 1, taiko_id: identity, source: options.source || 'wahlap' }, locks: new Set(), lockReads: 0, failLockReadAt: 0,
    inserts: 0, failInsertAt: 0, clock: '2026-10-11T09:00:00.123',
    config: { userdataDir: root, repoRoot, identity },
    catalog: [1, 2, 3].map(id => ({ id, song_name: `Synthetic ${id}`, level_4: 10 })) };
  globalThis[key] = state;
  globalThis.useRuntimeConfig = () => state.config;
  globalThis.fetch = async () => { throw new Error('Network forbidden in account publication QA'); };
  try {
    const entry = resolve(root, 'entry.ts');
    const shared = resolve(viewer, 'server/internal/account/shared.ts');
    const songs = resolve(viewer, 'server/utils/account/songs.ts');
    const scope = resolve(viewer, 'server/services/taiko-domain/publication.ts');
    const kinoko = resolve(viewer, 'server/internal/account/kinoko-history.ts');
    const merge = resolve(viewer, 'server/internal/account/kinoko-import.ts');
    await writeFile(entry, `export {readUserdata,writeUserdataWithHistory,withUserdataWriteLock} from ${JSON.stringify(shared)};\nexport {createAccountSong,updateAccountSong,importAccountSongs,setAccountSongLock} from ${JSON.stringify(songs)};\nexport {currentScoreScope,scorePublication,withDomainScoreRead,stageScoreText} from ${JSON.stringify(scope)};\nexport {writeKinokoHistorySnapshots} from ${JSON.stringify(kinoko)};\nexport {mergeKinokoScores} from ${JSON.stringify(merge)};\nexport {writeKinokoHistorySnapshots as legacyKinokoHistory} from 'frozen-kinoko-history';`);
    await build({ entryPoints: [entry], outfile: resolve(root, 'entry.mjs'), bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
      banner: { js: `const Date=class extends globalThis.Date {constructor(...args){super(...(args.length?args:[globalThis.${key}.clock]))}static now(){return new Date().getTime()}};` },
      plugins: [{ name: 'isolated-account-runtime', setup(b) {
        b.onResolve({ filter: /^frozen-kinoko-history$/ }, () => ({ path: 'legacy', namespace: 'legacy-kinoko' }));
        b.onLoad({ filter: /.*/, namespace: 'legacy-kinoko' }, () => ({ contents: execFileSync('git', ['show', 'd337527:taiko_viewer/server/internal/account/kinoko-history.ts'], { cwd: viewer, encoding: 'utf8', maxBuffer: 1024 * 1024 })
          .replace('  getRuntimePaths,', '').replace('import { createHash }',
            'import { getRuntimePaths } from "../../infrastructure/runtime-paths.ts";\nimport { createHash }'),
          loader: 'ts', resolveDir: dirname(kinoko) }));
        b.onResolve({ filter: /da2\/(?:identity|song-locks)\.ts$/ }, () => ({path:'identity',namespace:'test'}));
        b.onResolve({ filter: /infrastructure\/runtime-paths(?:\.ts)?$/ }, () => ({path:'paths',namespace:'test'}));
        b.onResolve({ filter: /da2\/catalog(?:\.ts)?$/ }, () => ({path:'catalog',namespace:'test'}));
        b.onResolve({ filter: /^\.\/client\.ts$/ }, args => args.importer.endsWith('/taiko-publication/scope.ts')
          ? {path:'client',namespace:'test'} : undefined);
        b.onLoad({ filter: /.*/, namespace:'test' }, ({path}) => {
          const client = resolve(viewer,'server/infrastructure/taiko-publication/client.ts');
          const modules = {
            identity: `import { withDomainScoreWrite } from ${JSON.stringify(scope)};
              const data=globalThis.${key};
              export const identity={binding:async()=>({...data.binding})};
              export async function readSongLocks(){
                if (++data.lockReads === data.failLockReadAt) throw Error("Synthetic lock lookup failure");
                return new Set(data.locks);
              }
              export async function setSongLock(user,binding,song,level,lock){
                return withDomainScoreWrite(binding.taiko_id,async()=>{
                  data.locks[lock?'add':'delete'](song+':'+level);
                  return {locked:lock};
                });
              }`,
            paths: `export const getRuntimePaths=()=>globalThis.${key}.config;`,
            catalog: `const songs=globalThis.${key}.catalog;
              const ratings=songs.map(({id})=>({id,level:4,combo:1000}));
              export const catalogDataset=async name=>({rows:name==='song_data.json'?songs:[{},...ratings]});
              export const publicChart=async()=>{throw Error("Unexpected public chart lookup")};
              export const publishedId=async id=>id;
              export const publishedIdentities=async()=>new Map();
              export const publishedSong=async id=>({song:songs.find(s=>s.id===id),ratingEntries:ratings});`,
            client: `import { withFileBridge as open } from ${JSON.stringify(resolve(viewer,'tests/fixtures/scoreFileBridge.mjs'))};
              export { PublicationUnavailableError } from ${JSON.stringify(client)};
              const data=globalThis.${key};
              export function withPublicationLease(options, task){
                return open(options,async lease=>{
                  const pending=[], publish=lease.publish;
                  lease.lockCharts=async charts=>{
                    for(const [song,level] of charts){
                      if(++data.inserts===data.failInsertAt) throw Error("Synthetic DB write failure");
                      pending.push(song+':'+level);
                    }
                  };
                  lease.publish=async args=>{
                    const receipt=await publish(args);
                    for(const key of pending)data.locks.add(key);
                    return receipt;
                  };
                  return task(lease);
                });
              }`
          };
          return {contents:modules[path], resolveDir:viewer};
        });
        b.onResolve({ filter: /^~\// }, args => ({ path: resolve(viewer, args.path.slice(2)) + '.ts' }));
        b.onResolve({ filter: /^[^./~]/ }, args => args.path.startsWith('node:') ? undefined : { path: import.meta.resolve(args.path), external: true });
      } }] });
    const service = await import(pathToFileURL(resolve(root, 'entry.mjs')).href);
    const initial = { profile: { userid: identity }, songs: [{ song_no: 1, level: 4, high_score: 800000, stage_cnt: 1 }, { song_no: 2, level: 4, high_score: 700000, stage_cnt: 1 }], achievement: {}, dojo: {} };
    await service.writeUserdataWithHistory(identity, initial, 'wahlap');
    await task(service, state, root);
  } finally {
    globalThis.useRuntimeConfig = priorConfig;
    globalThis.fetch = priorFetch;
    delete globalThis[key];
    await rm(root, { recursive: true, force: true });
  }
}
