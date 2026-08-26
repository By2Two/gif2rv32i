import { DecodedGif } from './gif-decoder';

export function isGifBuffer(buffer: ArrayBuffer): boolean {
  const b = new Uint8Array(buffer, 0, Math.min(3, buffer.byteLength));
  return b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
}

export async function decodeStaticImage(buffer: ArrayBuffer, mime: string): Promise<DecodedGif> {
  const blob = new Blob([buffer], { type: mime || 'image/png' });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('Could not read that image.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not read that image.');
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    width: canvas.width,
    height: canvas.height,
    frames: [{ rgba: new Uint8ClampedArray(data.buffer), delayMs: 100 }],
  };
}
