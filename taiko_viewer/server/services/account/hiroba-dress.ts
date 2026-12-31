// The official image is public. Never forward the viewer session or load a URL from an import.
const maximum = 192 * 1024;
export async function hirobaDress(id: string): Promise<Buffer | undefined> {
  if (!/^\d{10,14}$/.test(id)) return;
  try {
    const response = await fetch('https://img.taiko-p.jp/imgsrc.php?v=&kind=mydon&fn=mydon_' + id,
      { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(4000) });
    if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0] !== 'image/png'
        || Number(response.headers.get('content-length')) > maximum) {
      await response.body?.cancel();
      return;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      if ((size += value.length) > maximum) { await reader.cancel(); return; }
      chunks.push(value);
    }
    const png = Buffer.concat(chunks);
    if (size >= 33 && png.subarray(0,8).toString('hex') === '89504e470d0a1a0a'
        && png.readUInt32BE(16) === 290 && png.readUInt32BE(20) === 290) return png;
  } catch {
    // A missing or slow CDN must not block the rest of the player card.
  }
}
