import {readBotPortfolio} from '../server/services/recommendation-portfolio/provider.ts';
import assert from 'node:assert/strict';
import {closePostgres,transaction} from '../server/infrastructure/da2/connection.ts';
import {identity} from '../server/infrastructure/da2/identity.ts';
import {computeChannel} from '../server/infrastructure/da2/compute-channel.ts';
import {withPublicationLease} from '../server/infrastructure/taiko-publication/client.ts';

const png=data=>data.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
const cases={
  dani:['progress',id=>[id,'dani','1','2026','初段'],png],
  named:['progress',id=>[id,'named','1','SS'],png],
  constant:['progress',id=>[id,'constant','1','pass','10.0'],png],
  rating:['recommendation',id=>['rating',id],data=>Number.isFinite(JSON.parse(data).overallRating)],
  growth:['growth',id=>['growth','--user',id,'--data-mode','FULL_HISTORY','--limit','3'],data=>!!JSON.parse(data).playerState],
  ordinary:['recommendation',id=>['ordinary',id,'--basis','rating','--limit','3'],data=>Array.isArray(JSON.parse(data).items)],
  star:['progress',id=>[id,'star','1','9'],png],
};
async function main(){
  assert.equal(process.env.TAIKO_DA2_SERVICE,'viewer');
  assert.equal(process.env.TAIKO_DA2_MODE,'production');
  const user=await transaction('identity',async(sql,run)=>{
    const [row]=await sql`SELECT user_id FROM identity.web_taiko_bindings
      WHERE run_id=${run} AND is_current=1 AND source='wahlap' AND verified_title IS NOT NULL
      ORDER BY updated_at DESC,id DESC LIMIT 1 OFFSET ${Number(process.env.DA2_BINDING_OFFSET || 0)}`;
    return Number(row.user_id);
  });
  const binding=await identity.binding(user);
  assert.ok(binding?.taiko_id);
  await withPublicationLease({root:'/nonexistent',repoRoot:'/nonexistent',identity:binding.taiko_id,mode:'read',lifetimeSeconds:300},
    async lease=>{
      assert.ok(lease.alive()&&(lease.currentOnly||lease.view?.files.current));
      for(const key of process.argv.slice(2)){
        try {
          if (key==='portfolio') {
            const current=await readBotPortfolio(binding.taiko_id);
            assert.ok(lease.view?.commitId && current.sourcePublicationId===lease.view.commitId);
            assert.equal(current.sourceSequence,lease.view.sequence);
            const [card]=Object.values(current.modules).flat();
            const detail=await readBotPortfolio(binding.taiko_id,{batchId:current.batchId,actionId:card.actionId});
            assert.equal(detail.batchId,current.batchId);
            assert.equal(detail.fingerprint,current.fingerprint);
            assert.equal(detail.schemaVersion,2);
          } else {
            const [kind,args,valid]=cases[key];
            const data=await computeChannel(kind,args(binding.taiko_id));
            assert.ok(valid(data));
          }
          assert.ok(lease.alive());
          assert.equal((await identity.binding(user))?.id,binding.id);
          console.log(key,'PASS');
        }catch(e){console.log(key,'FAIL',e.name,e.code||e.state||'');process.exitCode=1;}
      }
    });
}
try{await main();}catch(e){console.error('lease FAIL',e.name,e.code||e.state||'');process.exitCode=1;}
finally{await closePostgres();}
