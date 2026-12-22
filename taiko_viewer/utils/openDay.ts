// The catalogue writes unknown release days as a far-future date (12/1/2050); treat those as "no date".
const PLACEHOLDER_YEAR = 2050;

/** open_day "M/D/YYYY" → its parts; null when missing, malformed or a placeholder. */
export function openDayParts(value: unknown): { year: number; month: number; day: number } | null {
  const match = String(value ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match || Number(match[3]) >= PLACEHOLDER_YEAR) return null;
  return { year: Number(match[3]), month: Number(match[1]), day: Number(match[2]) };
}

/** open_day "M/D/YYYY" → "YYYY-MM-DD"; null when there is no real date. */
export function openDayIso(value: unknown): string | null {
  const parts = openDayParts(value);
  return parts && `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}
