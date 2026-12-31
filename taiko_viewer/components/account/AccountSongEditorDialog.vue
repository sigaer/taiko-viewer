<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import type { SongCatalogItem } from "~/types/content";
import { getScoreRankOptions } from "~/utils/scoreRank";

type SongEditorMode = "edit" | "create";

type SongEditorRow = {
  songNo: number;
  level: number;
  title: string;
  titleJp: string;
  highScore: number;
  bestScoreRank: number;
  goodCnt: number;
  okCnt: number;
  ngCnt: number;
  poundCnt: number;
  stageCnt: number;
  clearCnt: number;
  fullComboCnt: number;
  dondafulComboCnt: number;
  comboCnt: number;
};

type CatalogSuggestion = {
  value: string;
  song: SongCatalogItem;
};

const props = defineProps<{
  modelValue: boolean;
  bindingId: number;
  taikoId: string;
  mode: SongEditorMode;
  songCatalog: SongCatalogItem[];
  initialSong?: SongEditorRow | null;
  isManual?: boolean;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
  saved: [];
}>();

const { t, locale } = useI18n();
const apiFetch = useViewerApiFetch();
const requestGuard = useAccountRequestGuard();
watch(() => props.modelValue, (open) => { requestGuard.invalidate(); if (open) saving.value = false; }, { flush: "sync" });
const saving = ref(false);
const catalogKeyword = ref("");
const form = reactive({
  sourceType: "catalog" as "catalog" | "custom",
  catalogSongNo: 0,
  songNo: 0,
  level: 4,
  title: "",
  titleJp: "",
  high_score: 0,
  best_score_rank: 0,
  good_cnt: 0,
  ok_cnt: 0,
  ng_cnt: 0,
  pound_cnt: 0,
  stage_cnt: 0,
  clear_cnt: 0,
  full_combo_cnt: 0,
  dondaful_combo_cnt: 0,
  combo_cnt: 0
});

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit("update:modelValue", value)
});

const isCreateMode = computed(() => props.mode === "create");
const isCustomMode = computed(() => isCreateMode.value && form.sourceType === "custom");
const scoreRankOptions = computed(() => getScoreRankOptions(locale.value));
const selectedCatalogSong = computed(() =>
  props.songCatalog.find((item) => Number(item.id) === Number(form.catalogSongNo)) || null
);

const copy = computed(() =>
  locale.value === "ja"
    ? {
        createTitle: "譜面記録を追加",
        editTitle: "譜面記録を編集",
        removed: "削除済み",
        available: "現行曲",
        lockNotice: "追加した記録は既定でロックされ、今後の同期や再取得で自動上書き・削除されません。",
        manualNotice: "この記録は中央の手動アカウントに保存され、Viewer と Bot の両方ですぐ確認できます。",
        fromCatalog: "楽曲一覧から選択",
        customSong: "未収録曲を手動入力",
        findSong: "楽曲を探す",
        searchPlaceholder: "曲名、日本語名、楽曲 ID で検索",
        availableSong: "現行曲",
        removedSong: "削除済み",
        catalogHint: "削除済み楽曲も検索できます。未収録曲は「未収録曲を手動入力」に切り替えてください。",
        songId: "楽曲 ID",
        title: "曲名",
        titlePlaceholder: "例：新曲テスト版",
        jpName: "日本語名",
        jpNamePlaceholder: "空欄可",
        difficulty: "難易度",
        score: "スコア",
        rating: "評価",
        good: "良",
        ok: "可",
        bad: "不可",
        drumroll: "連打数",
        maxCombo: "最大コンボ",
        playCount: "プレイ回数",
        clearCount: "クリア回数",
        fullComboCount: "フルコン回数",
        dondafulCount: "全良回数",
        cancel: "キャンセル",
        createAndLock: "追加してロック",
        createManual: "手動スコアを追加",
        save: "保存",
        invalidSongId: "有効な楽曲 ID を入力してください",
        needTitle: "未収録曲は曲名を 1 つ以上入力してください",
        chooseSong: "先に収録曲から 1 曲選択してください",
        createSuccess: "譜面記録を追加し、既定でロックしました",
        updateSuccess: "譜面記録を保存しました",
        saveFailed: "保存に失敗しました"
      }
    : {
        createTitle: "新增谱面记录",
        editTitle: "编辑谱面记录",
        removed: "未收录或待确认",
        available: "现有",
        lockNotice: "新增记录会默认写入锁定表，后续同步和抓取不会自动覆盖或删除该谱面。",
        manualNotice: "成绩会保存到中心手动账号，viewer 与 bot 两端可立即互相查看。",
        fromCatalog: "从歌曲目录选择",
        customSong: "手动录入未收录曲目",
        findSong: "查找歌曲",
        searchPlaceholder: "搜索曲名、日文名或歌曲 ID",
        availableSong: "现有曲目",
        removedSong: "未收录或待确认",
        catalogHint: "已下架歌曲也能直接搜索；未上线或未收录曲目请切换到“手动录入未收录曲目”。",
        songId: "歌曲 ID",
        title: "曲名",
        titlePlaceholder: "例如：新曲测试版",
        jpName: "日文名",
        jpNamePlaceholder: "可留空",
        difficulty: "难度",
        score: "分数",
        rating: "评价",
        good: "良",
        ok: "可",
        bad: "不可",
        drumroll: "连打数",
        maxCombo: "最大连击",
        playCount: "游玩次数",
        clearCount: "过关次数",
        fullComboCount: "全连次数",
        dondafulCount: "全良次数",
        cancel: "取消",
        createAndLock: "新增并锁定",
        createManual: "新增手动成绩",
        save: "保存",
        invalidSongId: "请填写有效的歌曲 ID",
        needTitle: "未收录曲目至少要填写一个曲名",
        chooseSong: "请先从目录中选择一首歌",
        createSuccess: "谱面记录已新增并默认锁定",
        updateSuccess: "谱面记录已保存",
        saveFailed: "保存失败"
      }
);

const dialogTitle = computed(() => (isCreateMode.value ? copy.value.createTitle : copy.value.editTitle));

const catalogStatus = (song: SongCatalogItem) => song.region_status
  ? t("arcade.status." + song.region_status)
  : Number(song.shelf_status || 0) === 1 ? copy.value.removed : copy.value.available;
const buildCatalogLabel = (song: SongCatalogItem) => {
  const status = catalogStatus(song);
  const jp = song.song_name_jp && song.song_name_jp !== song.song_name ? ` / ${song.song_name_jp}` : "";
  if (locale.value === "ja" && jp) return [song.song_name_jp, "ID " + song.id, status].join(" · ");
  return `${song.song_name}${jp} · ID ${song.id} · ${status}`;
};

const availableLevelOptions = computed(() => {
  const levels = [1, 2, 3, 4, 5].map(value => ({ value, label: t(`difficulty.${value}`) }));
  const song = selectedCatalogSong.value;
  if (!isCreateMode.value || isCustomMode.value || !song) return levels;
  return levels.flatMap(({ value, label }) => {
    const star = Number(song[`level_${value}` as keyof SongCatalogItem]);
    return Number.isInteger(star) && star >= 1 && star <= 10 ? [{ value, label: `${label} ★${star}` }] : [];
  });
});

const syncLevelSelection = () => {
  if (availableLevelOptions.value.some((item) => item.value === form.level)) return;
  form.level = availableLevelOptions.value[0]?.value || 4;
};

const resetForm = () => {
  form.sourceType = "catalog";
  form.catalogSongNo = 0;
  form.songNo = 0;
  form.level = 4;
  form.title = "";
  form.titleJp = "";
  form.high_score = 0;
  form.best_score_rank = 0;
  form.good_cnt = 0;
  form.ok_cnt = 0;
  form.ng_cnt = 0;
  form.pound_cnt = 0;
  form.stage_cnt = 0;
  form.clear_cnt = 0;
  form.full_combo_cnt = 0;
  form.dondaful_combo_cnt = 0;
  form.combo_cnt = 0;
  catalogKeyword.value = "";

  if (props.mode === "edit" && props.initialSong) {
    form.songNo = props.initialSong.songNo;
    form.level = props.initialSong.level;
    form.title = props.initialSong.title;
    form.titleJp = props.initialSong.titleJp;
    form.high_score = props.initialSong.highScore;
    form.best_score_rank = props.initialSong.bestScoreRank;
    form.good_cnt = props.initialSong.goodCnt;
    form.ok_cnt = props.initialSong.okCnt;
    form.ng_cnt = props.initialSong.ngCnt;
    form.pound_cnt = props.initialSong.poundCnt;
    form.stage_cnt = props.initialSong.stageCnt;
    form.clear_cnt = props.initialSong.clearCnt;
    form.full_combo_cnt = props.initialSong.fullComboCnt;
    form.dondaful_combo_cnt = props.initialSong.dondafulComboCnt;
    form.combo_cnt = props.initialSong.comboCnt;
  }
};

watch(
  () => [props.modelValue, props.mode, props.initialSong?.songNo, props.initialSong?.level],
  () => {
    if (props.modelValue) {
      resetForm();
    }
  },
  { immediate: true }
);

watch(
  () => form.catalogSongNo,
  () => {
    if (!isCreateMode.value || isCustomMode.value) return;
    const song = selectedCatalogSong.value;
    if (!song) return;
    catalogKeyword.value = buildCatalogLabel(song);
    syncLevelSelection();
  }
);

watch(
  () => [form.sourceType, availableLevelOptions.value.map((item) => item.value).join(",")],
  () => {
    if (!props.modelValue || !isCreateMode.value) return;
    syncLevelSelection();
  }
);

const queryCatalogSongs = (queryString: string, callback: (items: CatalogSuggestion[]) => void) => {
  const keyword = queryString.trim().toLowerCase();
  const options = props.songCatalog
    .filter((song) => {
      if (!keyword) return true;
      return (
        String(song.id).includes(keyword) ||
        String(song.song_name || "").toLowerCase().includes(keyword) ||
        String(song.song_name_jp || "").toLowerCase().includes(keyword)
      );
    })
    .sort((left, right) => {
      const leftStatus = Number(left.shelf_status || 0);
      const rightStatus = Number(right.shelf_status || 0);
      if (leftStatus !== rightStatus) return leftStatus - rightStatus;
      return Number(right.id || 0) - Number(left.id || 0);
    })
    .slice(0, 30)
    .map((song) => ({
      value: buildCatalogLabel(song),
      song
    }));
  callback(options);
};

const handleCatalogSelect = (item: Record<string, any>) => {
  const song = item.song as SongCatalogItem | undefined;
  if (!song) return;
  form.catalogSongNo = Number(song.id);
  catalogKeyword.value = buildCatalogLabel(song);
};

const buildRequestBody = () => {
  const body = {
    songNo: isCreateMode.value ? (isCustomMode.value ? form.songNo : form.catalogSongNo) : form.songNo,
    level: form.level,
    title: undefined as string | undefined,
    titleJp: undefined as string | undefined,
    values: {
      high_score: form.high_score,
      best_score_rank: form.best_score_rank,
      good_cnt: form.good_cnt,
      ok_cnt: form.ok_cnt,
      ng_cnt: form.ng_cnt,
      pound_cnt: form.pound_cnt,
      stage_cnt: form.stage_cnt,
      clear_cnt: form.clear_cnt,
      full_combo_cnt: form.full_combo_cnt,
      dondaful_combo_cnt: form.dondaful_combo_cnt,
      combo_cnt: form.combo_cnt
    }
  };

  if (isCreateMode.value && isCustomMode.value) {
    body.title = form.title.trim();
    body.titleJp = form.titleJp.trim() || undefined;
  }
  return body;
};

const submit = async () => {
  if (saving.value) return;
  if (isCreateMode.value) {
    if (isCustomMode.value) {
      if (!Number.isInteger(form.songNo) || form.songNo <= 0) {
        ElMessage.error(copy.value.invalidSongId);
        return;
      }
      if (!form.title.trim()) {
        ElMessage.error(copy.value.needTitle);
        return;
      }
    } else if (!selectedCatalogSong.value) {
      ElMessage.error(copy.value.chooseSong);
      return;
    } else if (!availableLevelOptions.value.some(item => item.value === form.level)) {
      ElMessage.error(t("arcade.noCourse"));
      return;
    }
  }

  const request = requestGuard.capture();
  saving.value = true;
  const completeSave = () => {
    if (!requestGuard.current(request)) return;
    saving.value = false;
    ElMessage.success(isCreateMode.value ? copy.value.createSuccess : copy.value.updateSuccess);
    visible.value = false;
    emit("saved");
  };
  try {
    const body = buildRequestBody();
    await apiFetch(
      props.isManual
        ? "/api/account/manual"
        : isCreateMode.value
          ? "/api/account/songs/create"
          : "/api/account/songs/update",
      {
      method: "POST",
      headers: { "x-viewer-binding-id": String(props.bindingId) },
      body: props.isManual ? { action: "score-upsert", taikoId: props.taikoId, ...body } : body,
      // ofetch has parsed a successful response here, before our API wrapper
      // broadcasts its own manual-write invalidation. Finish this view's
      // callback while the captured identity is still valid; external changes
      // have already invalidated the guard and cannot complete this view.
      onResponse: props.isManual ? ({ response }) => { if (response.ok) completeSave(); } : undefined
      }
    );
    if (!props.isManual) completeSave();
  } catch (error: any) {
    if (requestGuard.current(request)) ElMessage.error(error?.data?.statusMessage || error?.message || copy.value.saveFailed);
  } finally {
    if (requestGuard.current(request)) saving.value = false;
  }
};
</script>

<template>
  <el-dialog v-model="visible" width="min(760px, 100%)" :title="dialogTitle">
    <div v-if="isCreateMode" class="create-head">
      <el-alert
        :title="props.isManual ? copy.manualNotice : copy.lockNotice"
        type="info"
        :closable="false"
        show-icon
      />
      <el-radio-group v-model="form.sourceType" class="source-toggle">
        <el-radio-button label="catalog">{{ copy.fromCatalog }}</el-radio-button>
        <el-radio-button label="custom">{{ copy.customSong }}</el-radio-button>
      </el-radio-group>
    </div>

    <div v-if="isCreateMode && !isCustomMode" class="catalog-picker">
      <el-form-item :label="copy.findSong">
        <el-autocomplete
          v-model="catalogKeyword"
          class="catalog-autocomplete"
          clearable
          :placeholder="copy.searchPlaceholder"
          :fetch-suggestions="queryCatalogSongs"
          @select="handleCatalogSelect"
        />
      </el-form-item>
      <div v-if="selectedCatalogSong" class="catalog-summary">
        <strong>{{ locale === 'ja' ? selectedCatalogSong.song_name_jp || selectedCatalogSong.song_name : selectedCatalogSong.song_name }}</strong>
        <span>{{ (locale === 'ja' ? selectedCatalogSong.song_name : selectedCatalogSong.song_name_jp) || `ID ${selectedCatalogSong.id}` }}</span>
        <span v-if="!availableLevelOptions.length" role="status">{{ t('arcade.noCourse') }}</span>
        <el-tag size="small" :type="Number(selectedCatalogSong.shelf_status || 0) === 1 ? 'warning' : 'success'" effect="light">
          {{ catalogStatus(selectedCatalogSong) }}
        </el-tag>
      </div>
      <p class="catalog-hint">{{ copy.catalogHint }}</p>
    </div>

    <div v-if="isCreateMode && isCustomMode" class="custom-grid">
      <el-form-item :label="copy.songId">
        <el-input-number v-model="form.songNo" :min="1" :step="1" />
      </el-form-item>
      <el-form-item :label="copy.title">
        <el-input v-model="form.title" :placeholder="copy.titlePlaceholder" />
      </el-form-item>
      <el-form-item :label="copy.jpName">
        <el-input v-model="form.titleJp" :placeholder="copy.jpNamePlaceholder" />
      </el-form-item>
    </div>

    <div v-if="!isCreateMode" class="dialog-head">
      <strong>{{ form.title }}</strong>
      <span>ID {{ form.songNo }} / {{ form.level }}</span>
    </div>

    <div class="edit-grid">
      <el-form-item :label="copy.difficulty">
        <el-select v-model="form.level" :disabled="!isCreateMode || !availableLevelOptions.length">
          <el-option v-for="option in availableLevelOptions" :key="option.value" :label="option.label" :value="option.value" />
        </el-select>
      </el-form-item>
      <el-form-item :label="copy.score">
        <el-input-number v-model="form.high_score" :min="0" :step="100" />
      </el-form-item>
      <el-form-item :label="copy.rating">
        <el-select v-model="form.best_score_rank">
          <el-option
            v-for="option in scoreRankOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </el-form-item>
      <el-form-item :label="copy.good">
        <el-input-number v-model="form.good_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.ok">
        <el-input-number v-model="form.ok_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.bad">
        <el-input-number v-model="form.ng_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.drumroll">
        <el-input-number v-model="form.pound_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.maxCombo">
        <el-input-number v-model="form.combo_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.playCount">
        <el-input-number v-model="form.stage_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.clearCount">
        <el-input-number v-model="form.clear_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.fullComboCount">
        <el-input-number v-model="form.full_combo_cnt" :min="0" />
      </el-form-item>
      <el-form-item :label="copy.dondafulCount">
        <el-input-number v-model="form.dondaful_combo_cnt" :min="0" />
      </el-form-item>
    </div>

    <template #footer>
      <el-button @click="visible = false">{{ copy.cancel }}</el-button>
      <el-button type="primary" :loading="saving" :disabled="!availableLevelOptions.length" @click="submit">
        {{ isCreateMode ? (props.isManual ? copy.createManual : copy.createAndLock) : copy.save }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.create-head {
  display: grid;
  gap: 14px;
  margin-bottom: 14px;
}

.source-toggle {
  justify-content: flex-start;
}

.catalog-picker,
.custom-grid,
.dialog-head {
  margin-bottom: 14px;
}

.dialog-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
}

.catalog-autocomplete {
  width: 100%;
}

.catalog-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 4px;
}

.catalog-summary span,
.catalog-hint,
.dialog-head span {
  color:var(--viewer-text-muted);
}

.catalog-hint {
  margin: 8px 0 0;
  line-height: 1.6;
  font-size: 13px;
}

.custom-grid,
.edit-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 18px;
}

@media (max-width: 860px) {
  .custom-grid,
  .edit-grid {
    grid-template-columns: 1fr;
  }
}
</style>
