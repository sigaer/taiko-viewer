import {betaStore} from '~/server/services/annual-beta/store';
import { getCookie,deleteCookie,createError } from 'h3';
import { requireAccountUser } from '~/server/utils/account/auth';
import { redeemBetaInvite,BetaError } from '~/server/services/annual-beta/core';
import { assertBetaOrigin,betaRate,betaContext,recordBetaEventSafely } from '~/server/services/annual-beta/events';
export default defineEventHandler(async event=>{
 assertBetaOrigin(event);betaRate(event,'invite');const user=await requireAccountUser(event);const ctx=await betaContext(event,user.id);
 try{
  const result=await redeemBetaInvite(betaStore(),getCookie(event,'annual_beta_pending')||'',ctx.sessionId,user.id);
  deleteCookie(event,'annual_beta_pending',{path:'/'});
  if(result.reused)await recordBetaEventSafely({...ctx,inviteId:result.inviteId},'beta_invite_redeem_skipped',{reason:'already_entitled'},'redeem-skipped:'+user.id);
  else await recordBetaEventSafely({...ctx,inviteId:result.inviteId},'beta_invite_redeemed',{},'redeemed:'+user.id);
  return {ok:true,entitled:true,status:result.status,reused:result.reused};
 }catch(error){if(error instanceof BetaError)throw createError({statusCode:error.status,statusMessage:'邀请码兑换失败，请重新验证',data:{code:error.code}});throw error;}
});
