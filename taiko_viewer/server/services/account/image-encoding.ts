// Workers render lossless PNG. On a phone the download is the longest wait
// after rendering, so account images are sent as JPEG.
export const toJpeg = async (pngBuffer: Buffer) => {
  const sharp = (await import("sharp")).default;
  return sharp(pngBuffer).jpeg({ quality: 85 }).toBuffer();
};
