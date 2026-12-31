<script setup lang="ts">
import { hirobaMessage } from '~/utils/hirobaMessages';
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { parseHirobaBrowserExport, HIROBA_EXPORT_MAX_BYTES } from '~/utils/hirobaBrowserExport';

const props = defineProps<{ modelValue: boolean; bindingId: number; taikoId?: string; bindingSource?: string }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean]; imported: [] }>();
const apiFetch = useViewerApiFetch();
const requestGuard = useAccountRequestGuard();
watch(() => props.modelValue, () => requestGuard.invalidate(), { flush: "sync" });
const { locale } = useI18n();
const text = ref("");
const importing = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const fileError = ref('');

const copy = computed(() => locale.value === "ja" ? {
  title: "成績をインポート", intro: "Hiroba のエクスポートファイル、または songscore.json を選択してください。",
  paste: "JSON データ", choose: "ファイルを選択", hint: "Hiroba / songscore.json（JSON）", count: "件の有効な記録",
  invalid: "JSON を確認してください", empty: "有効な scoreInfo がありません", cancel: "キャンセル", submit: "インポート",
  success: "成績をインポートしました", added: "追加", changed: "更新", same: "変更なし", skipped: "無効", duplicates: "重複", failed: "インポートに失敗しました"
  , install: "Hiroba エクスポートスクリプトをインストール", tutorial: "スマートフォンの設定・使い方", guide: "Hiroba で成績を読み込み「送信して取り込む」を押すと、直接インポートできます。JSON ファイルも選択できます。",
  browserHint: "自己ベストと累計回数をマージします。ロック済みの譜面は保持し、新たなロックは設定しません。", locked: "ロック保持",
  tooLarge: "ファイルは 10 MiB 以下にしてください", readFailed: "ファイルを読み込めませんでした", wrongTarget: "ファイルと現在の Hiroba アカウントが一致しません", emptyBrowser: "プレイ済みの譜面はありません。既存の成績は保持されます。"
} : {
  title: "导入成绩", intro: "选择 Hiroba 导出文件，或粘贴 songscore.json。",
  paste: "JSON 数据", choose: "选择文件", hint: "支持 Hiroba 导出及 songscore.json", count: "条有效记录",
  invalid: "请检查 JSON 格式", empty: "没有找到有效的 scoreInfo 记录", cancel: "取消", submit: "开始导入",
  success: "成绩导入完成", added: "新增", changed: "更新", same: "无变化", skipped: "无效", duplicates: "重复", failed: "导入失败"
  , install: "安装 Hiroba 成绩导出脚本", tutorial: "手机安装与使用教程", guide: "在 Hiroba 读取成绩后，点击「发送并导入」即可直接导入，也可以在这里选择 JSON 文件。",
  browserHint: "合并最佳成绩与累计次数，保留已锁定谱面，导入后不新增锁定。", locked: "保留锁定",
  tooLarge: "文件不能超过 10 MiB", readFailed: "文件读取失败，请重新选择", wrongTarget: "文件太鼓番与当前 Hiroba 账号不一致，请先切换账号", emptyBrowser: "文件中没有已游玩的谱面，已有成绩会保留。"
});

const visible = computed({ get: () => props.modelValue, set: (value) => emit("update:modelValue", value) });
const parsed = computed<{ value: any; count: number; error?: string; browser?: ReturnType<typeof parseHirobaBrowserExport> }>(() => {
  if (fileError.value) return { value: null, count: 0, error: fileError.value };
  if (!text.value.trim()) return { value: null, count: 0 };
  try {
    if (new Blob([text.value]).size > HIROBA_EXPORT_MAX_BYTES) return { value: null, count: 0, error: copy.value.tooLarge };
    const value = JSON.parse(text.value);
    const browser = parseHirobaBrowserExport(value);
    if (browser && (browser.taikoNo !== props.taikoId || props.bindingSource !== 'hiroba'))
      return { value: null, count: 0, browser, error: copy.value.wrongTarget };
    const root = value?.data && typeof value.data === "object" ? value.data : value;
    const rows = Array.isArray(root?.scoreInfo) ? root.scoreInfo : Array.isArray(root?.songs) ? root.songs : Array.isArray(value) ? value : [];
    return { value, browser, count: rows.filter((item: any) => Number.isInteger(Number(item?.song_no ?? item?.songNo)) && Number(item?.level) >= 1 && Number(item?.level) <= 5).length };
  } catch (error) { return { value: null, count: 0, error: hirobaMessage((error as Error).message, locale.value, copy.value.invalid) }; }
});

watch(() => props.modelValue, (open) => { if (open) { text.value = ""; fileError.value = ''; importing.value = false; } });

const readFile = (event: Event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const request = requestGuard.capture();
  fileError.value = '';
  if (file.size > HIROBA_EXPORT_MAX_BYTES) { text.value = ''; fileError.value = copy.value.tooLarge; (event.target as HTMLInputElement).value = ''; return; }
  const reader = new FileReader();
  reader.onload = () => { if (requestGuard.current(request)) text.value = String(reader.result || ""); };
  reader.onerror = () => { if (requestGuard.current(request)) { text.value = ''; fileError.value = copy.value.readFailed; } };
  reader.readAsText(file);
  (event.target as HTMLInputElement).value = "";
};

const canSubmit = computed(() => {
  const { value, error, count, browser } = parsed.value;
  return Boolean(value && !error && (count || (browser?.expectedCharts === 0 && (browser.title || browser.nickname))));
});

const submit = async () => {
  if (!canSubmit.value || importing.value) return;
  const request = requestGuard.capture();
  importing.value = true;
  try {
    const result = await apiFetch<{ created: number; updated: number; unchanged: number; skipped: number; duplicates: number; locked?: number }>("/api/account/songs/import", {
      method: "POST", body: parsed.value.value, headers: { "x-viewer-binding-id": String(props.bindingId) }
    });
    if (!requestGuard.current(request)) return;
    const labels = copy.value;
    const details = [
      labels.added + " " + result.created, labels.changed + " " + result.updated,
      labels.same + " " + (result.unchanged || 0)
    ];
    if (result.duplicates) details.push(labels.duplicates + " " + result.duplicates);
    if (result.skipped) details.push(labels.skipped + " " + result.skipped);
    if (result.locked) details.push(labels.locked + " " + result.locked);
    const message = labels.success + "（" + details.join("，") + "）";
    if (result.skipped) ElMessage.warning(message);
    else ElMessage.success(message);
    visible.value = false;
    emit("imported");
  } catch (error: any) {
    if (requestGuard.current(request)) ElMessage.error(error?.data?.statusMessage || error?.message || copy.value.failed);
  } finally { if (requestGuard.current(request)) importing.value = false; }
};
</script>

<template>
  <el-dialog v-model="visible" :title="copy.title" width="min(680px, calc(100vw - 28px))" class="score-import-dialog">
    <div v-if="bindingSource === 'hiroba'" class="hiroba-import-help">
      <a href="/userscripts/hiroba-export.user.js" target="_blank" rel="noopener noreferrer">{{ copy.install }}</a>
      <p>{{ copy.guide }}</p>
      <a :href="locale === 'ja' ? '/ja/docs/hiroba-import' : '/docs/hiroba-import'" target="_blank" rel="noopener noreferrer">{{ copy.tutorial }}</a>
    </div>
    <p class="import-intro">{{ copy.intro }}</p>
    <div v-if="parsed.browser" class="hiroba-import-preview" aria-live="polite">
      <strong>Hiroba · {{ parsed.browser.taikoNo }}</strong>
      <span>{{ new Date(parsed.browser.exportedAt).toLocaleString(locale === 'ja' ? 'ja-JP' : 'zh-CN') }} · L{{ parsed.browser.scope.levels.join(' / L') }}</span>
      <p>{{ copy.browserHint }}</p>
    </div>
    <label class="import-label" for="score-import-json">{{ copy.paste }}</label>
    <el-input id="score-import-json" v-model="text" type="textarea" :rows="10" autocomplete="off" spellcheck="false" @update:model-value="fileError = ''" />
    <div class="import-actions">
      <input ref="fileInput" class="sr-only" type="file" accept=".json,application/json" @change="readFile" />
      <el-button plain @click="fileInput?.click()">{{ copy.choose }}</el-button>
      <span class="import-hint">{{ copy.hint }}</span>
      <span v-if="parsed.error" class="import-error" role="alert">{{ parsed.error }}</span>
      <span v-else-if="text.trim() && !parsed.count" class="import-error" role="alert">{{ parsed.browser ? copy.emptyBrowser : copy.empty }}</span>
      <span v-else-if="parsed.count" class="import-count" aria-live="polite">{{ parsed.count }} {{ copy.count }}</span>
    </div>
    <template #footer>
      <el-button @click="visible = false">{{ copy.cancel }}</el-button>
      <el-button type="primary" :loading="importing" :disabled="!canSubmit" @click="submit">{{ copy.submit }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.hiroba-import-help,.hiroba-import-preview { border:1px solid var(--viewer-border, #d8dce3); border-radius:8px; padding:12px; margin-bottom:14px; }
.hiroba-import-help a { color:var(--viewer-primary, #176398); font-weight:650; }
.hiroba-import-help p,.hiroba-import-preview p { margin:6px 0 0; font-size:13px; line-height:1.6; color:var(--viewer-text-muted); }
.hiroba-import-preview { display:grid; gap:4px; }
.hiroba-import-preview span { font-size:12px; color:var(--viewer-text-muted); }
.import-intro { margin: 0 0 14px; color:var(--viewer-text-muted); line-height: 1.65; }
.import-label { display: block; margin-bottom: 7px; color:var(--viewer-text); font-size: 13px; font-weight: 750; }
.import-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 12px; min-height: 32px; }
.import-hint { color:var(--viewer-text-muted); font-size: 12px; }
.import-count { color:var(--viewer-success); font-size: 13px; font-weight: 700; }
.import-error { color:var(--viewer-error); font-size: 13px; font-weight: 650; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
</style>
