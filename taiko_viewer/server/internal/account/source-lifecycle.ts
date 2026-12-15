import { PublicationUnavailableError } from "../../infrastructure/taiko-publication/client";

export const MANUAL_SOURCE_ID = /^98[0-9]{16}$/;

// Do not surface driver diagnostics or private row contents to a client.
export function sourceLifecycleFailure(error: unknown) {
  if (error instanceof Error && !("sql" in error || "sqlState" in error || "sqlMessage" in error || "code" in error)) return error;
  return new PublicationUnavailableError();
}
