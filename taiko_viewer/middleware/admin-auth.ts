export default defineNuxtRouteMiddleware(async (to) => {
  const localePath = useLocalePath();
  const { isAuthenticated } = useAdminAuthStatus();
  const authenticated = await isAuthenticated();
  if (!authenticated) {
    return navigateTo(localePath("/admin/taiko/login"));
  }
  if (/^\/(?:ja\/)?admin\/taiko\/(?:annual-beta|annual-summaries)(?:\/|$)/.test(to.path)) {
    return navigateTo(localePath('/admin/taiko/dashboard'), { replace: true });
  }
});
