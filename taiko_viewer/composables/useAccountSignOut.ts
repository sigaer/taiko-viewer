// The account menu and profile share one sign-out request.
export function useAccountSignOut() {
  const apiFetch = useViewerApiFetch();
  const { t } = useI18n();
  const { clearAccountUser } = useAccountState();
  const localePath = useLocalePath();
  const signingOut = useState("account-signing-out", () => false);
  const signOut = async () => {
    if (signingOut.value) return;
    signingOut.value = true;
    try {
      await apiFetch("/api/account/auth/logout", { method: "POST" });
      clearAccountUser();
      await navigateTo(localePath("/account/login"));
    } catch {
      const { ElMessage } = await import("element-plus");
      ElMessage.error(t("rework.account.profile.signOutFailed"));
    } finally {
      signingOut.value = false;
    }
  };
  return { signingOut, signOut };
}
