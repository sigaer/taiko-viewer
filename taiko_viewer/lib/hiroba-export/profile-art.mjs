// Only call the two same-origin image endpoints linked by the current card.
// Convert the visible pixels to PNG. No URLs, HTML, cookies or image metadata travel with the export.
async function readArt(path, signal) {
  const timeout = new AbortController();
  const cancel = () => timeout.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 5000);
  try {
    const response = await fetch(path, { credentials: 'same-origin', redirect: 'error', signal: timeout.signal });
    if (!response.ok || !/^image\/(png|jpeg|gif|webp)\b/i.test(response.headers.get('content-type') || '')) return;
    const blob = await response.blob();
    if (blob.size > 256 * 1024) return;
    const image = await createImageBitmap(blob);
    try {
      if (image.width < 16 || image.height < 8 || image.width > 1024 || image.height > 320) return;
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').drawImage(image, 0, 0);
      const png = canvas.toDataURL('image/png').split(',')[1];
      if (png && png.length <= 262144) return png;
    } finally { image.close(); }
  } catch {
    // Login expiry, missing images and unsupported decoders do not invalidate scores.
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export async function readProfileArt(user, signal) {
  const [plate, dan] = await Promise.all([
    user.hasPlate && readArt('/imgsrc_titleplate.php', signal),
    user.hasDan && readArt('/imgsrc_danlabel.php?taiko_no=' + user.taikoNo, signal)
  ]);
  return { ...(plate && {plate}), ...(dan && {dan}), ...(!user.hasDan && user.hasPlate && {dan:null}) };
}
