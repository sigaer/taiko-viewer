import { createError, type H3Event } from "h3";
import { readPrivateSource } from "../../infrastructure/da2/source-read.ts";
import { currentScoreScope } from "../../infrastructure/taiko-publication/scope.ts";
import { recordPrivateSourceView } from "../../infrastructure/account/private-source-response.ts";
import { PublicationUnavailableError } from "../../infrastructure/taiko-publication/client.ts";

export async function readAuthorizedSourceUserdata(event: H3Event, sourceInput: unknown) {
  return readPrivateSource(event, sourceInput, "source_read", async () => {
    const source = String(sourceInput).trim();
    const scope = currentScoreScope(source)!;
    if (!await scope.reader.currentExists(source)) {
      throw createError({ statusCode: 404, statusMessage: "未找到该账号的成绩" });
    }
    const raw = await scope.reader.readRawCurrent(source);
    recordPrivateSourceView(event, scope.lease.view);
    try {
      const data = JSON.parse(raw);
      if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
    } catch {
      // A published document must be readable as one complete score object.
    }
    throw new PublicationUnavailableError();
  });
}
