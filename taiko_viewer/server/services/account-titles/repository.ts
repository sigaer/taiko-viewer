import type { AccountTitle } from "../../../types/account-title.ts";

export const ANNUAL_BETA_TITLE: Readonly<AccountTitle> = Object.freeze({
  key: "annual-beta-pioneer",
  name: "虹光先行者",
  style: "rainbow"
});

/** Account ownership, independent of current game binding or annual access. */
export function groupAccountTitles(rows: { user_id: number | string; title_key: string }[]) {
  const result = new Map<number, AccountTitle[]>();
  for (const row of rows) {
    if (row.title_key !== ANNUAL_BETA_TITLE.key) continue;
    const titles = result.get(Number(row.user_id)) || [];
    titles.push({ ...ANNUAL_BETA_TITLE });
    result.set(Number(row.user_id), titles);
  }
  return result;
}
