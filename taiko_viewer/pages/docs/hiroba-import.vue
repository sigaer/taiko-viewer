<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';

definePageMeta({ contentLayout: 'reading', hidePageHeader: true, navKey: '/account/songs' });
const { locale, t } = useI18n();
const localePath = useLocalePath();
const platform = ref<'android' | 'iphone' | 'desktop'>('android');
onMounted(() => {
  const ua = navigator.userAgent;
  platform.value = /iPhone|iPad|iPod/i.test(ua) ? 'iphone' : /Android/i.test(ua) ? 'android' : 'desktop';
});
const copy = computed(() => locale.value === 'ja' ? {
  title: 'Hiroba 成績のインポート', lead: 'Hiroba の成績、名前、称号、段位プレートを読み込み、Viewer に直接送信できます。', device: '使用する端末',
  browser: 'ブラウザーを準備', install: 'スクリプトをインストール', login: '両方のサイトにログイン', send: '読み込んで送信',
  android: 'Android 版 Firefox に Tampermonkey 拡張機能を追加します。',
  iphone: 'Userscripts をインストールし、Safari の拡張機能設定で有効にします。Hiroba へのアクセスを許可してください。',
  desktop: 'パソコンのブラウザーに Tampermonkey などのユーザースクリプト拡張機能を追加します。',
  installNormal: '下のリンクを同じブラウザーで開き、拡張機能のインストール画面で確認します。',
  installIphone: 'Safari で下のリンクを開き、Safari の拡張機能メニューから Userscripts を開いてインストールします。コードが表示されるだけの場合も、このメニューから操作してください。',
  installButton: 'Hiroba スクリプトをインストール／更新',
  loginText: '同じブラウザーで Viewer と Hiroba にログインします。Viewer では、送信する太鼓番の Hiroba アカウントに切り替えてください。',
  viewer: 'Viewer の成績を開く', hiroba: 'Hiroba を開く',
  sendText: 'Hiroba のパネルで「成績を読み込む」を押し、完了したら「送信して取り込む」を押します。新しい Viewer タブで結果を確認できます。',
  keep: '完了まで両方のタブを開いたままにしてください。Viewer のログイン画面が出たら、同じタブでログインすると続行します。',
  merge: '高いスコアと未送信の譜面は保持されます。新たなロックは設定せず、既存のロックは保持します。',
  help: 'うまくいかないとき', problems: [
    ['パネルが表示されない', '拡張機能とスクリプトを有効にし、Hiroba のサイト権限を確認して再読み込みします。インストールしたブラウザーで開いてください。'],
    ['Viewer が開かない・受信待ちのまま', '新しいタブを開く許可を確認し、Hiroba に戻って再送信します。タブを閉じたり再読み込みした場合は、必要に応じて再度成績を読み込んでください。'],
    ['太鼓番が一致しない・送信できない', 'Viewer の現在の Hiroba アカウントを確認します。送信が使えない場合は「JSON を保存」で保存し、Viewer の「成績をインポート」からファイルを選択できます。']
  ], firefox: 'Firefox 公式手順', userscripts: 'Userscripts 公式手順'
} : {
  title: 'Hiroba 成绩导入', lead: '读取成绩、昵称、称号和段位牌，一键发送到 Viewer。', device: '你的设备',
  browser: '准备浏览器', install: '安装脚本', login: '登录两个网站', send: '读取并发送',
  android: '在安卓 Firefox 的扩展管理中添加 Tampermonkey。',
  iphone: '安装 Userscripts，在 Safari 的扩展管理中启用，并允许它访问 Hiroba。',
  desktop: '在电脑浏览器中安装 Tampermonkey 等用户脚本扩展。',
  installNormal: '用同一个浏览器打开下面的脚本链接，在扩展弹出的安装页面确认安装。',
  installIphone: '用 Safari 打开下面的脚本链接，再从 Safari 的扩展菜单打开 Userscripts，确认安装。只看到代码时，也从这个菜单操作。',
  installButton: '安装／更新 Hiroba 脚本',
  loginText: '在同一个浏览器里登录 Viewer 和 Hiroba。Viewer 的当前绑定需切换为要发送成绩的 Hiroba 太鼓番。',
  viewer: '打开 Viewer 我的成绩', hiroba: '打开 Hiroba',
  sendText: '在 Hiroba 页面面板点击「读取成绩」，完成后点击「发送并导入」。新打开的 Viewer 标签页会显示导入结果。',
  keep: '完成前保持两个标签页打开。若出现 Viewer 登录页面，在该标签页登录后会继续接收。',
  merge: '保留较高成绩与未导入的谱面，不新增锁定，已有锁定继续保留。',
  help: '遇到问题', problems: [
    ['没有出现脚本面板', '确认扩展和脚本已启用，允许访问 Hiroba，然后刷新页面。请使用安装了扩展的浏览器打开。'],
    ['Viewer 打不开或一直等待接收', '允许打开新标签页，回到 Hiroba 再次发送。若关闭或刷新过 Hiroba 标签页，需要重新读取成绩。'],
    ['太鼓番不一致或无法发送', '先检查 Viewer 当前的 Hiroba 绑定。仍无法发送时，可点击「下载 JSON」，再到 Viewer「导入成绩」选择文件。']
  ], firefox: 'Firefox 官方安装说明', userscripts: 'Userscripts 官方使用说明'
});
useViewerSeo(() => ({ title: copy.value.title, description: copy.value.lead, path: '/docs/hiroba-import' }));
</script>

<template>
  <article class="hiroba-guide">
    <header><h1>{{ copy.title }}</h1><p>{{ copy.lead }}</p></header>
    <div class="guide-bind">
      <p>{{ t('arcade.firstVisit') }}</p>
      <NuxtLink class="rw-btn rw-btn--primary" :to="{ path: localePath('/account/profile'), query: { source: 'hiroba' }, hash: '#account-bindings' }">{{ t('arcade.bind') }}</NuxtLink>
      <NuxtLink class="rw-link" :to="localePath('/account/sync')">{{ t('arcade.sync') }}</NuxtLink>
    </div>
    <ol class="guide-steps">
      <li>
        <h2>{{ copy.browser }}</h2>
        <fieldset class="platform-choice">
          <legend>{{ copy.device }}</legend>
          <button v-for="option in ([['android', 'Android'], ['iphone', 'iPhone / iPad'], ['desktop', 'PC']] as const)"
            :key="option[0]" type="button" :aria-pressed="platform === option[0]" @click="platform = option[0]">{{ option[1] }}</button>
        </fieldset>
        <div aria-live="polite">
          <p>{{ copy[platform] }}</p>
          <a v-if="platform === 'android'" href="https://addons.mozilla.org/firefox/addon/tampermonkey/" target="_blank" rel="noopener noreferrer">Tampermonkey</a>
          <a v-else-if="platform === 'iphone'" href="https://apps.apple.com/app/userscripts/id1463298887" target="_blank" rel="noopener noreferrer">Userscripts · App Store</a>
          <a v-else href="https://www.tampermonkey.net/" target="_blank" rel="noopener noreferrer">Tampermonkey</a>
        </div>
      </li>
      <li>
        <h2>{{ copy.install }}</h2><p>{{ platform === 'iphone' ? copy.installIphone : copy.installNormal }}</p>
        <a class="rw-btn rw-btn--primary" href="/userscripts/hiroba-export.user.js" target="_blank" rel="noopener noreferrer">{{ copy.installButton }}</a>
      </li>
      <li>
        <h2>{{ copy.login }}</h2><p>{{ copy.loginText }}</p>
        <div class="guide-links"><NuxtLink :to="localePath('/account/songs')">{{ copy.viewer }}</NuxtLink>
          <a href="https://donderhiroba.jp/mypage_top.php" target="_blank" rel="noopener noreferrer">{{ copy.hiroba }}</a></div>
      </li>
      <li><h2>{{ copy.send }}</h2><p>{{ copy.sendText }}</p><p class="keep-tabs">{{ copy.keep }}</p></li>
    </ol>
    <p class="merge-note">{{ copy.merge }}</p>
    <section class="guide-help" aria-labelledby="hiroba-guide-help"><h2 id="hiroba-guide-help">{{ copy.help }}</h2>
      <details v-for="problem in copy.problems" :key="problem[0]"><summary>{{ problem[0] }}</summary><p>{{ problem[1] }}</p></details>
    </section>
    <footer>
      <a href="https://support.mozilla.org/kb/find-and-install-add-ons-firefox-android" target="_blank" rel="noopener noreferrer">{{ copy.firefox }}</a>
      <a href="https://github.com/quoid/userscripts#ios-ipados" target="_blank" rel="noopener noreferrer">{{ copy.userscripts }}</a>
    </footer>
  </article>
</template>

<style scoped>
.hiroba-guide { width:100%; min-width:0; max-width:720px; overflow-wrap:anywhere; margin:20px auto 40px; color:var(--viewer-text); }
.hiroba-guide .rw-btn {
  max-width: 100%;
  padding-block: 8px;
  text-align: center;
  white-space: normal;
  line-height: 1.4;
  text-wrap: balance;
}
header { margin-bottom:28px; } h1 { margin:0 0 12px; font-size:clamp(26px,5vw,34px); line-height:1.25; text-wrap:balance; }
h2 { margin:0 0 10px; font-size:19px; line-height:1.4; } p { margin:8px 0 12px; line-height:1.75; overflow-wrap:anywhere; }
header p,footer,.merge-note { color:var(--viewer-text-muted); }
.guide-bind { display:flex; flex-wrap:wrap; align-items:center; gap:10px 20px; margin-bottom:24px; }
.guide-bind p { width:100%; margin:0; }
.guide-steps { margin:0; padding:0; list-style:none; counter-reset:steps; }
.guide-steps>li { counter-increment:steps; position:relative; padding:24px 22px 24px 66px; margin-bottom:12px; border:1px solid var(--viewer-border); border-radius:12px; background:var(--viewer-surface); }
.guide-steps>li::before { content:counter(steps); position:absolute; top:22px; left:22px; font-size:24px; font-weight:750; color:var(--viewer-link); font-variant-numeric:tabular-nums; }
a { color:var(--viewer-link); text-underline-offset:3px; } a:focus-visible,button:focus-visible,summary:focus-visible { outline:3px solid var(--viewer-link); outline-offset:3px; }
.platform-choice { min-inline-size:0; border:0; padding:0; margin:12px 0; display:flex; flex-wrap:wrap; gap:6px; } legend { font-size:13px; color:var(--viewer-text-muted); margin-bottom:6px; }
.platform-choice button { min-height:44px; padding:8px 12px; background:var(--viewer-surface); color:var(--viewer-text); border:1px solid var(--viewer-border); border-radius:6px; cursor:pointer; font:inherit; }
.platform-choice button[aria-pressed=true] { color:var(--viewer-link); border-color:var(--viewer-link); background:var(--viewer-surface-subtle); font-weight:650; }
.guide-links,footer { display:flex; flex-wrap:wrap; gap:12px 20px; }.keep-tabs { border-left:3px solid var(--viewer-link); padding-left:12px; }
.merge-note { padding:4px 0 12px; font-size:14px; }.guide-help { margin-top:12px; } details { border-bottom:1px solid var(--viewer-border); padding:14px 0; } summary { cursor:pointer; line-height:1.6; } details p { color:var(--viewer-text-muted); }
footer { margin-top:24px; font-size:13px; }
@media(max-width:480px) { .guide-steps>li { padding:20px 16px 20px 48px; } .guide-steps>li::before { left:16px; top:18px; font-size:22px; } }
</style>
