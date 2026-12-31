export default defineNuxtRouteMiddleware(async () => {
  const localePath = useLocalePath();
  const { isAuthenticated } = useAdminAuthStatus();
  const authenticated = await isAuthenticated();
  if (authenticated) {
    return navigateTo(localePath("/admin/taiko/dashboard"));
  }
});
