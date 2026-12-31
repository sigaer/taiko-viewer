/** Old releases persisted search keywords as IDs. Keep their account metadata
 * available for recovery, but never pass a nickname to score storage/workers. */
export const requiresBindingReverification = (binding: {
  source: string | null; taiko_id: string; manual_account_id?: string | null;
} | null) => Boolean(binding && binding.source === "wahlap" && !binding.manual_account_id &&
  !/^[0-9]{1,25}$/.test(binding.taiko_id));

/** Same evidence that developer grants and the OurTaiko rating require: a title stored by the ownership
 * challenge, or a live manual account. Bindings migrated from a QQ account have neither until the player
 * verifies them. They still sync, so this must not be used to block score access. */
export const isBindingVerified = (binding: {
  source: string | null; taiko_id: string; manual_account_id?: string | null; verified_title: string | null;
}) => binding.source === "manual"
  ? binding.manual_account_id === binding.taiko_id
  : !binding.manual_account_id && binding.verified_title !== null && /^[0-9]{1,25}$/.test(binding.taiko_id);
