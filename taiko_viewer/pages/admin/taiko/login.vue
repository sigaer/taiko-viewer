<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import type { AdminAuthPayload } from '~/types/admin';

const { locale } = useI18n();
const adminText = useAdminText();

const localePath = useLocalePath();

definePageMeta({
  layout: false,
  middleware: "admin-guest"
});

useHead({
  htmlAttrs: { lang: () => locale.value === "ja" ? "ja" : "zh-CN" },
  title: () => adminText('Taiko Admin 登录'),
  meta: [{ name: "robots", content: "noindex,nofollow" }]
});

const apiFetch = useAdminApiFetch();
const { acceptAdminAuthPayload } = useAdminState();
const submitting = ref(false);
const form = reactive({
  username: "",
  password: ""
});

const copy = computed(() => ({
  heading: adminText('Taiko 管理后台'),
  intro: adminText('使用已授权的 taiko 管理账号登录后台。'),
  username: adminText('管理员账号'),
  password: adminText('密码'),
  submit: adminText('登录后台'),
  hint: adminText('仅授权人员可访问。')
}));

const submit = async () => {
  if (submitting.value) return;
  submitting.value = true;
  try {
    const payload = await apiFetch<AdminAuthPayload>("/api/admin/auth/login", {
      method: "POST",
      retry: 0,
      body: form
    });
    if (!acceptAdminAuthPayload(payload)) throw new Error(adminText('管理员身份确认失败，请重试'));
    ElMessage.success(adminText('管理员登录成功'));
    await navigateTo(localePath("/admin/taiko/dashboard"));
  } catch (error: any) {
    ElMessage.error(error?.data?.statusMessage || error?.message || adminText('登录失败'));
  } finally {
    submitting.value = false;
  }
};
</script>

<template>
  <div class="admin-login-page">
    <section class="admin-login-hero">
      <h1>{{ copy.heading }}</h1>
      <p>{{ copy.intro }}</p>
    </section>

    <el-card class="admin-login-card">
      <div class="admin-login-card__head">
        <div class="login-heading"><h2>{{ copy.heading }}</h2><ReworkLanguageLink /></div>
        <p>{{ copy.hint }}</p>
      </div>
      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item :label="copy.username">
          <el-input v-model="form.username" autocomplete="username" />
        </el-form-item>
        <el-form-item :label="copy.password">
          <el-input v-model="form.password" type="password" show-password autocomplete="current-password" />
        </el-form-item>
        <el-button type="primary" class="admin-login-card__submit" :loading="submitting" @click="submit">
          {{ copy.submit }}
        </el-button>
      </el-form>
    </el-card>
  </div>
</template>

<style scoped>
.login-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.admin-login-page {
  min-height: 100vh;
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(360px, 460px);
  gap: 32px;
  padding: 40px;
  background: var(--viewer-bg);
}

.admin-login-hero {
  padding: 28px 18px;
  display: grid;
  align-content: center;
  gap: 18px;
}

.admin-login-hero__eyebrow {
  display: inline-flex;
  width: fit-content;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--viewer-surface-subtle);
  color: var(--viewer-text-muted);
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.admin-login-hero h1 {
  margin: 0;
  font-size: clamp(42px, 7vw, 72px);
  line-height: 0.94;
  color: var(--viewer-text);
}

.admin-login-hero p {
  margin: 0;
  max-width: 560px;
  color: var(--viewer-text-muted);
  font-size: 16px;
  line-height: 1.8;
}

.admin-login-card {
  align-self: center;
  border-radius: 28px;
  border: none;
  background: var(--viewer-surface);
  box-shadow: none;
  overflow: hidden;
}

.admin-login-card__head h2 {
  margin: 0 0 8px;
  color: var(--viewer-text);
  font-size: 28px;
}

.admin-login-card__head p {
  margin: 0 0 18px;
  color: var(--viewer-text-muted);
  line-height: 1.7;
}

.admin-login-card__submit {
  width: 100%;
  min-height: 46px;
  border-radius: 14px;
  margin-top: 8px;
}

@media (max-width: 960px) {
  .admin-login-page {
    grid-template-columns: 1fr;
    padding: 20px;
  }
}
</style>
