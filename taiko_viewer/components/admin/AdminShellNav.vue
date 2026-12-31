<script setup lang="ts">
const adminText = useAdminText();
const route = useRoute();

const localePath = useLocalePath();
const navItems = computed(() => [
  { to: "/admin/taiko/dashboard", label: adminText('工作台'), short: adminText('台') },
  { to: "/admin/taiko/chart-ugc", label: adminText('UGC 审核'), short: "U" },
  { to: "/admin/taiko/songs", label: adminText('歌曲数据'), short: adminText('曲') },
  { to: "/admin/taiko/guides", label: adminText('谱面攻略'), short: adminText('谱') },
  { to: "/admin/taiko/aliases", label: adminText('别名管理'), short: adminText('别') },
  { to: "/admin/taiko/titles", label: adminText('称号条件'), short: adminText('条') },
  { to: "/admin/taiko/custom-titles", label: adminText('自定义称号'), short: adminText('称') },
  { to: "/admin/taiko/covers", label: adminText('封面管理'), short: adminText('封') },
  { to: "/admin/taiko/draw-guess", label: adminText('你画我猜'), short: adminText('猜') },
  { to: "/admin/taiko/audit", label: adminText('审计日志'), short: adminText('审') }
]);
</script>

<template>
  <nav class="admin-shell-nav">
    <NuxtLink
      v-for="item in navItems"
      :key="item.to"
      :to="localePath(item.to)"
      class="admin-shell-nav__item"
      :class="{ active: route.path.startsWith(localePath(item.to)) }"
    >
      <span class="admin-shell-nav__badge">{{ item.short }}</span>
      <span>{{ item.label }}</span>
    </NuxtLink>
  </nav>
</template>

<style scoped>
.admin-shell-nav {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 2px;
  width: 100%;
  align-self: start;
}

.admin-shell-nav__item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 38px;
  padding: 7px 10px;
  border-radius: 8px;
  color: var(--admin-sidebar-ink, rgba(234, 243, 242, 0.78));
  text-decoration: none;
  font-size: 14px;
  line-height: 1.35;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.admin-shell-nav__item:hover {
  background: rgba(234, 243, 242, 0.07);
  color: var(--admin-sidebar-ink-strong, #f2f8f7);
}

.admin-shell-nav__item:focus-visible {
  outline: 2px solid var(--admin-primary-soft, #d7ece9);
  outline-offset: -2px;
}

.admin-shell-nav__item.active {
  background: var(--admin-primary-soft, #d7ece9);
  color: var(--admin-primary, #006c76);
  font-weight: 700;
}

.admin-shell-nav__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: rgba(234, 243, 242, 0.08);
  font-size: 11px;
  font-weight: 700;
  flex: 0 0 auto;
}

.admin-shell-nav__item.active .admin-shell-nav__badge {
  background: var(--admin-primary, #006c76);
  color: #ffffff;
}

@media (max-width: 1024px) {
  .admin-shell-nav {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 4px;
  }

  .admin-shell-nav__item {
    width: auto;
    min-height: 32px;
    padding: 5px 10px;
    gap: 6px;
    font-size: 13px;
  }

  .admin-shell-nav__badge {
    display: none;
  }
}
</style>
