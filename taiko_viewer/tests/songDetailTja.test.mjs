import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {catalogRelease} from './fixtures/catalogRelease.mjs';

test('song detail uses only verified published chart paths and survives missing files',{timeout:30000},async(t)=>{
 const root=await mkdtemp(resolve(process.env.QA_RUN_TMPDIR||tmpdir(),'song-detail-'));
 const cwd=process.cwd(),python=process.env.TAIKO_PYTHON_EXECUTABLE;
 const viewer=fileURLToPath(new URL('../',import.meta.url));
 try{
  assert.ok(python,'test requires an installed TAIKO_PYTHON_EXECUTABLE');
  process.chdir(viewer);
  for(const name of ['songs','tja'])await mkdir(resolve(root,name));
  const song={id:999931,song_name:'Synthetic Song',song_name_jp:'Synthetic Song',level_4:1,max_combo:[0,0,0,4,0],shelf_status:0};
  const missing={id:1545,song_name:'Kimi wa doko?',song_name_jp:'君はドコ？',subtitle:'GOLDEN BOMBER',level_1:3,level_2:5,level_3:6,level_4:9,max_combo:[112,189,334,563,'-'],bpm:'95.14-288',shelf_status:0};
  await writeFile(resolve(root,'songs/song_data.json'),JSON.stringify([song,missing]));
  await writeFile(resolve(root,'tja/synthetic.tja'),'TITLE:Synthetic Song\nBPM:120\nWAVE:synthetic.ogg\nOFFSET:0\nCOURSE:Oni\nLEVEL:1\n#START\n1111,\n#END\n');
  await writeFile(resolve(root,'tja/synthetic.ogg'),'synthetic audio bytes');
  // Reproduce a substring-only match against another song with all four courses.
  await writeFile(resolve(root,'tja/dodai.tja'),'TITLE:Do-Dai -New Audio/Chart-\nTITLEJA:Do-Dai\nBPM:171\nWAVE:dodai.ogg\nOFFSET:0\n'+['Oni','Hard','Normal','Easy'].map((course,i)=>`COURSE:${course}\nLEVEL:${[7,5,5,4][i]}\n#START\n1111,\n#END\n`).join(''));
  await writeFile(resolve(root,'tja/dodai.ogg'),'synthetic audio bytes');
  const index=JSON.parse(execFileSync(python,[
    resolve(viewer,'tests/fixtures/songTjaBundleIndex.py'),
    '--song-data',resolve(root,'songs/song_data.json'),'--tja-root',resolve(root,'tja')
  ],{encoding:'utf8'}));
  assert.equal(index.unresolved.find(row=>row.id===missing.id)?.reason,'unverified_title');
  song.tja_path=index.matches[song.id].rel_path;
  assert.equal(song.tja_path,'synthetic.tja');
  const release=catalogRelease(t,[song,missing]);
  release.ratings=[{id:song.id,level:4,score:1}];
  const assets={name:'test-assets',setup(builder){
    builder.onLoad({filter:/\/songTjaBundle\.ts$/},async({path})=>({
      contents:(await readFile(path,'utf8')).replace('/run/taiko-public/ese',resolve(root,'tja')),loader:'ts'
    }));
    builder.onLoad({filter:/\/da2\/publication-catalog\.ts$/},()=>({
      contents:'export const branchAudio=async()=>({songs:{}});'
    }));
  }};
  const output=await build({entryPoints:[resolve(viewer,'server/services/content/songs.ts')],bundle:true,
    platform:'node',format:'esm',write:false,plugins:[release.plugin,assets]});
  const compiled=resolve(root,'songs.mjs');await writeFile(compiled,output.outputFiles[0].text);
  const healthy=await import(pathToFileURL(compiled).href+'?healthy');
  const detail=await healthy.getSongDetailPayload(song.id);
  assert.equal(detail.song.id,song.id);assert.equal(detail.ratingEntries.length,1);
  assert.equal(detail.tjaBundleUrl,`/api/content/songs/${song.id}/tja-package`);
  const missingDetail=await healthy.getSongDetailPayload(missing.id);
  assert.equal(missingDetail.tjaBundleUrl,null,'a substring candidate must not expose another song as the TJA package');
  // An old heuristic cache is never authoritative. Losing the audio
  // after publication must only affect the download.
  await writeFile(resolve(root,'song-tja-index.json'),JSON.stringify({matches:index.matches}));
  await rm(resolve(root,'tja/synthetic.ogg'));
  const unavailable=await import(pathToFileURL(compiled).href+'?unavailable');
  const fallback=await unavailable.getSongDetailPayload(song.id);
  assert.equal(fallback.song.id,song.id);assert.equal(fallback.ratingEntries.length,1);assert.equal(fallback.tjaBundleUrl,null);
  const absent=await unavailable.getSongDetailPayload(999932);assert.equal(absent.song,null);
 }finally{
  process.chdir(cwd);
  await rm(root,{recursive:true,force:true});
 }
});
