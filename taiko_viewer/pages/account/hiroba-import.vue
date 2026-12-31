<script setup lang="ts">
import { hirobaMessage } from '~/utils/hirobaMessages';
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { assertHirobaImportTarget, type HirobaBrowserExport } from '~/utils/hirobaBrowserExport';
import { receiveHirobaFromOpener, type ImportResult } from '~/utils/hirobaBrowserTransfer';

definePageMeta({ middleware: 'account-auth', contentLayout: 'reading', hidePageHeader: true, navKey: '/account/songs' });
const { locale, t } = useI18n();
const localePath = useLocalePath();
const apiFetch = useViewerApiFetch();
const guard = useAccountRequestGuard();
const phase = ref<'waiting' | 'importing' | 'success' | 'error'>('waiting');
const message = ref('');
const taikoNo = ref('');
const result = ref<ImportResult>();
const copy = computed(() => locale.value === 'ja' ? {
  title: 'Hiroba 成績を受信', waiting: 'Hiroba からの成績を待っています…', importing: '成績をインポートしています…',
  success: '成績をインポートしました', error: 'インポートできませんでした', keep: '完了するまで Hiroba のページを開いたままにしてください。',
  hint: 'ベスト成績をマージし、新たなロックは設定しません。', added: '追加', updated: '更新', same: '変更なし', locked: 'ロック保持', skipped: 'スキップ',
  scores: '成績を表示', tutorial: '設定・使い方', retry: 'Hiroba に戻って、もう一度送信してください。', noBinding: '先に対応する Hiroba アカウントに切り替えてください。'
} : {
  title: '接收 Hiroba 成绩', waiting: '等待 Hiroba 发送成绩…', importing: '正在导入成绩…',
  success: '成绩导入完成', error: '导入未完成', keep: '完成前请保持 Hiroba 页面打开。',
  hint: '合并最佳成绩，导入后不新增锁定。', added: '新增', updated: '更新', same: '无变化', locked: '保留锁定', skipped: '跳过',
  scores: '查看我的成绩', tutorial: '查看安装与使用教程', retry: '处理后回到 Hiroba，再次点击「发送并导入」。', noBinding: '请先在我的成绩切换到对应的 Hiroba 绑定账号。'
});
useHead(() => ({ title: copy.value.title, meta: [{ name: 'robots', content: 'noindex,nofollow' }] }));

let disconnect: (() => void) | undefined;
onBeforeUnmount(() => disconnect?.());
onMounted(() => {
  try {
    disconnect = receiveHirobaFromOpener(async (data: HirobaBrowserExport) => {
      const request = guard.capture();
      phase.value = 'importing';
      taikoNo.value = data.taikoNo;
      try {
        const profile = await apiFetch<{ currentBinding: { id: number; taikoId: string; source: string } | null }>('/api/account/bindings?summary=1', { retry: 0 });
        if (!guard.current(request)) throw Error(copy.value.noBinding);
        const binding = profile.currentBinding;
        if (!binding) throw Error(copy.value.noBinding);
        assertHirobaImportTarget(data, binding.taikoId, binding.source);
        const imported = await apiFetch<ImportResult>('/api/account/songs/import', {
          method: 'POST', body: data, retry: 0, headers: { 'x-viewer-binding-id': String(binding.id) }
        });
        if (!guard.current(request)) return { ok: false, message: copy.value.retry };
        result.value = imported;
        phase.value = 'success';
        return { ok: true, result: imported };
      } catch (error: any) {
        const reason = hirobaMessage(error?.data?.statusMessage || error?.message, locale.value, copy.value.error);
        if (guard.current(request)) { message.value = reason; phase.value = 'error'; }
        return { ok: false, message: reason };
      }
    });
  } catch (error) { phase.value = 'error'; message.value = hirobaMessage((error as Error).message, locale.value, copy.value.error); }
});
</script>

<template>
  <section class="hiroba-receive" aria-labelledby="hiroba-receive-title">
    <h1 id="hiroba-receive-title">{{ copy.title }}</h1>
    <p v-if="taikoNo" class="card-number">Hiroba · {{ taikoNo }}</p>
    <div class="receive-status" :class="phase" role="status" aria-live="polite">
      <strong>{{ copy[phase] }}</strong>
      <p v-if="phase === 'waiting'">{{ copy.keep }}</p>
      <p v-else-if="phase === 'error'">{{ message }}</p>
      <p v-else>{{ copy.hint }}</p>
    </div>
    <dl v-if="result" class="receive-counts">
      <div v-for="item in [ ['created', copy.added], ['updated', copy.updated], ['unchanged', copy.same], ['locked', copy.locked], ['skipped', copy.skipped] ]" :key="item[0]">
        <dt>{{ item[1] }}</dt><dd>{{ result[item[0] as keyof ImportResult] || 0 }}</dd>
      </div>
    </dl>
    <p v-if="phase === 'error'"><NuxtLink :to="{ path: localePath('/account/profile'), query: { source: 'hiroba' }, hash: '#account-bindings' }">{{ t('arcade.bind') }}</NuxtLink></p>
    <p v-if="phase === 'error'" class="retry-hint">{{ copy.retry }}</p>
    <NuxtLink class="rw-btn rw-btn--primary" :to="localePath('/account/songs')">{{ copy.scores }}</NuxtLink>
    <p v-if="phase === 'waiting' || phase === 'error'"><NuxtLink :to="localePath('/docs/hiroba-import')">{{ copy.tutorial }}</NuxtLink></p>
  </section>
</template>

<style scoped>
.hiroba-receive { max-width:580px; margin:32px auto; padding:24px; background:var(--viewer-surface); border:1px solid var(--viewer-border); border-radius:16px; }
h1 { margin:0 0 12px; font-size:24px; line-height:1.3; }
.card-number { font-variant-numeric:tabular-nums; color:var(--viewer-text-muted); }
.receive-status { padding:16px; margin:24px 0; background:var(--viewer-surface-subtle); border-left:4px solid var(--viewer-link); border-radius:6px; }
.receive-status.success { border-color:var(--viewer-success); }
.receive-status.error { border-color:var(--viewer-error); }
.receive-status p,.retry-hint { margin:8px 0 0; line-height:1.7; overflow-wrap:anywhere; color:var(--viewer-text-muted); }
.receive-counts { display:flex; flex-wrap:wrap; gap:20px; margin:0 0 24px; }
dt { font-size:13px; color:var(--viewer-text-muted); } dd { font-size:24px; font-weight:700; margin:4px 0 0; font-variant-numeric:tabular-nums; }
.retry-hint { margin-bottom:20px; }
@media(max-width:480px) { .hiroba-receive { margin:16px 0; padding:20px; } }
</style>
