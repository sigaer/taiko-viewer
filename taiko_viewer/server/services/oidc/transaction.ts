type FailureCode = "invalid_transaction" | "session_changed" | "email_required" | "email_conflict" | "identity_conflict" | "provider_unavailable" | "existing_viewer_required";
export class OidcFailure extends Error {
  constructor(readonly code: FailureCode) { super(code); }
}
export type Transaction = {
  state_hash: string; browser_hash: string; provider_id: string; config_hash: string;
  nonce: string; verifier: string; purpose: "login" | "link"; target_user_id: number | null;
  recovery_subject: Buffer | string | null; recovery_external_id: string | null;
  session_hash: string | null; return_path: string; locale: string;
};
