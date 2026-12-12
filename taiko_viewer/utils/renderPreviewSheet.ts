import { createTjaImageClient } from "./tjaImageClient";
import type { TjaImageInfo, TjaImageResult } from "../types/tja-image";

// Used once on first interaction when the stored image is absent or too short.
// Reuse the isolated TJA tool without downloading a ZIP or decoding any audio.
export async function renderPreviewSheet(songId: number, difficulty: number, side: string, signal: AbortSignal) {
  const response = await fetch(`/api/content/songs/${songId}/timeline?layout=source`, { signal });
  if (!response.ok) throw new Error("Missing chart source");
  const file = await response.blob();
  signal.throwIfAborted();
  const client = createTjaImageClient();
  const cancel = () => client.dispose();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const info = await client.request<TjaImageInfo>("inspect", { file, encoding: "auto" });
    const name = ["easy", "normal", "hard", "oni", "edit"][difficulty - 1];
    const course = info.courses.find(item => item.course === name && item.side === side);
    if (!course) throw new Error("Missing chart side");
    const { blob } = await client.request<TjaImageResult>("render", { index: course.index, title: info.title });
    const image = new Image();
    const url = URL.createObjectURL(blob);
    try {
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    client.dispose();
  }
}
