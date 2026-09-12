import { GIFEncoder } from 'gifenc';

export function encodeGif(
  frames: Uint32Array[],
  width: number,
  height: number,
  delaysMs: number[],
  loop: boolean
): Uint8Array {
  const palette: number[][] = [];
  const paletteIndex = new Map<number, number>();
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i++) {
      const color = frame[i];
      if (!paletteIndex.has(color)) {
        paletteIndex.set(color, palette.length);
        palette.push([(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff]);
      }
    }
  }

  const gif = GIFEncoder();
  frames.forEach((frame, i) => {
    const indexed = new Uint8Array(frame.length);
    for (let p = 0; p < frame.length; p++) {
      indexed[p] = paletteIndex.get(frame[p]) ?? 0;
    }
    gif.writeFrame(indexed, width, height, {
      palette: i === 0 ? palette : undefined,
      delay: delaysMs[i] ?? 100,
      repeat: loop ? 0 : -1,
    });
  });
  gif.finish();
  return gif.bytes();
}
