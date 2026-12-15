import '../../packages/sakura-taiko-contract/tests/api-v1.test.mjs';
// Run the documentation contract/example checks in the existing API CI job.
import './developerApiGuide.test.mjs';
import test from 'node:test';
import {catalogRelease} from './fixtures/catalogRelease.mjs';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {projectCatalog} from '@sakura-taiko/contract/catalog';
import {acquireDeveloperAnalysisSlot,activeDeveloperAnalyses,ANALYSIS_MAX_CONCURRENT,ANALYSIS_ADDRESS_SPACE_BYTES} from '../server/services/account/developer-analysis-limits.ts';
const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('batch one routes delegate to the intended service and removed aliases route is absent',async()=>{
 const [songs,rating,recommendations]=await Promise.all([
  read('../server/api/v1/taiko/catalog/songs.get.ts'),
  read('../server/api/developer/userdata/[userid]/rating.get.ts'),
  read('../server/api/developer/userdata/[userid]/recommendations.get.ts')
 ]);
 assert.match(songs,/publicRead\(event,\s*["']songs["']\)/);
 assert.match(rating,/getDeveloperAnalysisByUserid\(event,event\.context\.params\?\.userid,'rating'\)/);
 assert.match(recommendations,/getDeveloperAnalysisByUserid\(event,event\.context\.params\?\.userid,'recommendations'\)/);
 await assert.rejects(access(new URL('../server/api/v1/taiko/catalog/aliases.get.ts',import.meta.url)));
 await assert.rejects(access(new URL('../server/api/v1/taiko/catalog/charts.get.ts',import.meta.url)));
});

test('catalog adapter joins song names and aliases by ID using one fixture',async()=>{
 const [catalog,adapter,reader,fixtureSource]=await Promise.all([
  read('../server/services/developer-api-v1/catalog.ts'),
  read('../../packages/sakura-taiko-contract/src/catalog.mjs'),
  read('../server/services/developer-api-v1/read.ts'),
  read('../../packages/sakura-taiko-contract/fixtures/api-v1.json')
 ]);
 for(const value of ['song_data.json','song_alias.json','songDataSha256','songAliasSha256']) assert.ok(catalog.includes(value),value);
 for(const value of ['song_name','song_name_jp','aliases']) assert.ok(adapter.includes(value),value);
 assert.match(reader,/catalogSongsWithCharts\(c\)/);
 assert.ok(!reader.includes("kind==='aliases'"));
 const fixture=JSON.parse(fixtureSource);
 assert.deepEqual(projectCatalog(fixture.catalogInput,'synthetic-catalog-v1',fixture.aliasInput),fixture.catalogExpected);
});

test('Rating and recommendations reuse the existing authorized source read path',async()=>{
 const [service,access,source]=await Promise.all([
  read('../server/services/account/developer-analytics.ts'),
  read('../server/services/account/source-access.ts'),
  read('../server/infrastructure/da2/source-read.ts')
 ]);
 for(const value of ["computeChannel('developer', [id, kind])",'readAuthorizedSourceUserdata','readAuthorizedMergedSource','enforceTaikoOpenQuota','privateSourceResponse']) assert.ok(service.includes(value),value);
 assert.ok(access.includes('readPrivateSource(event, sourceInput, "source_read"'));
 assert.ok(source.includes('identity.taiko_source_service_grants'));
 assert.ok(source.includes('grant.scopes.includes(scope)'));
 assert.ok(source.includes('grant.sources.includes(source)'));
 assert.ok(!service.includes('proveGrant'));
});

test('analysis fails closed if score data changes during computation',async()=>{
 const service=await read('../server/services/account/developer-analytics.ts');
 assert.ok(service.includes("const revision=digest({songs:before.songs,meta:before._meta??null})"));
 assert.ok(service.includes("digest({songs:after.songs,meta:after._meta??null})!==revision"));
 assert.ok(service.includes('new PublicationUnavailableError()'));
});

test('public Song Contract 1.1 has no duplicate title alias',async()=>{
 const schema=JSON.parse(await read('../../packages/sakura-taiko-contract/schema/contract-v1.json'));
 assert.equal(schema.$id,'urn:sakura-taiko:contract:1.1');
 assert.deepEqual(Object.keys(schema.$defs.Song.properties),['songId','song_name','song_name_jp','aliases','catalogRevision','availability']);
 assert.equal(Object.hasOwn(schema.$defs.Song.properties,'title'),false);
 assert.equal(schema.$defs.ApiReadVersions.properties.contractVersion.enum[0],'1.1');
});

test('analysis subprocess admission is bounded and memory-limited',()=>{
 assert.equal(ANALYSIS_MAX_CONCURRENT,1);
 assert.ok(ANALYSIS_ADDRESS_SPACE_BYTES<=1024*1024*1024);
 assert.equal(activeDeveloperAnalyses(),0);
 const release=acquireDeveloperAnalysisSlot();
 assert.equal(activeDeveloperAnalyses(),1);
 assert.throws(()=>acquireDeveloperAnalysisSlot(),error=>error.statusCode===503);
 release();release();
 assert.equal(activeDeveloperAnalyses(),0);
 const next=acquireDeveloperAnalysisSlot();next();
});
test('My Taiko source check accepts a populated alias catalog but still rejects real song-source drift',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{pathToFileURL}=await import('node:url'),{createHash}=await import('node:crypto');
 const {build}=await import('esbuild');
 const dir=await mkdtemp(join(process.env.QA_RUN_TMPDIR||tmpdir(),'my-catalog-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const rows=[{id:100,song_name:'Fixture',level_4:9,shelf_status:0}],aliases=[{id:100,song_name_jp:'別名側の日本語名',aliases:['fixture alias']}];
 const release=catalogRelease(t,rows,aliases);
 const outfile=join(dir,'module.mjs');
 await build({
  stdin:{resolveDir:new URL('../',import.meta.url).pathname,contents:`
   export {catalog} from './server/services/developer-api-v1/catalog.ts';
   export {assertSongCatalogSource} from './server/services/my-taiko/catalog-consistency.ts';`},
  platform:'node',bundle:true,format:'esm',outfile,plugins:[release.plugin],
  banner:{js:"import {createRequire} from 'node:module';const require=createRequire(import.meta.url);"}
 });
 const {catalog,assertSongCatalogSource}=await import(pathToFileURL(outfile).href);
 const current=await catalog();
 assert.deepEqual(current.songs[0].aliases,['fixture alias']);assert.equal(current.songs[0].song_name_jp,'別名側の日本語名');
 assert.doesNotThrow(()=>assertSongCatalogSource(rows,current));
 assert.throws(()=>assertSongCatalogSource([{...rows[0],level_4:10}],current),error=>error.statusCode===409);
 release.aliases=[{...aliases[0],aliases:['changed alias']}];release.revision++;
 const changed=await catalog();assert.equal(changed.songRevision,current.songRevision);assert.notEqual(changed.aliasRevision,current.aliasRevision);assert.notEqual(changed.revision,current.revision);assert.doesNotThrow(()=>assertSongCatalogSource(rows,changed));
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');assert.notEqual(hash(projectCatalog(rows,current.revision)),hash({songs:current.songs,charts:current.charts}),'old comparison reproduces alias mismatch');
});
