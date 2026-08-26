export type FitMode = 'cover' | 'contain' | 'stretch';

export interface PixelateOptions {
  targetW: number;
  targetH: number;
  fit: FitMode;
  background: number;
  brightness: number;
  contrast: number;
  saturation: number;
}

export function pixelateFrame(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  o: PixelateOptions
): Uint32Array {
  const { targetW, targetH, fit } = o;
  const out = new Uint32Array(targetW * targetH).fill(o.background);

  const targetRatio = targetW / targetH;
  const srcRatio = srcW / srcH;

  let cropX = 0;
  let cropY = 0;
  let cropW = srcW;
  let cropH = srcH;
  let dstX = 0;
  let dstY = 0;
  let dstW = targetW;
  let dstH = targetH;

  if (fit === 'cover') {
    if (srcRatio > targetRatio) {
      cropW = srcH * targetRatio;
      cropX = (srcW - cropW) / 2;
    } else {
      cropH = srcW / targetRatio;
      cropY = (srcH - cropH) / 2;
    }
  } else if (fit === 'contain') {
    if (srcRatio > targetRatio) {
      dstH = Math.max(1, Math.round(targetW / srcRatio));
      dstY = Math.floor((targetH - dstH) / 2);
    } else {
      dstW = Math.max(1, Math.round(targetH * srcRatio));
      dstX = Math.floor((targetW - dstW) / 2);
    }
  }

  for (let y = 0; y < dstH; y++) {
    const y0 = cropY + (y * cropH) / dstH;
    const y1 = cropY + ((y + 1) * cropH) / dstH;
    for (let x = 0; x < dstW; x++) {
      const x0 = cropX + (x * cropW) / dstW;
      const x1 = cropX + ((x + 1) * cropW) / dstW;
      const sample = averageArea(rgba, srcW, srcH, x0, y0, x1, y1);
      const c = sample.coverage < 0.5 ? o.background : sample.color;
      out[(y + dstY) * targetW + (x + dstX)] = adjust(c, o);
    }
  }

  return out;
}

interface AreaSample {
  color: number;
  coverage: number;
}

function averageArea(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): AreaSample {
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(srcW, Math.max(ix0 + 1, Math.ceil(x1)));
  const iy1 = Math.min(srcH, Math.max(iy0 + 1, Math.ceil(y1)));

  let r = 0;
  let g = 0;
  let b = 0;
  let aSum = 0;
  let n = 0;

  for (let y = iy0; y < iy1; y++) {
    for (let x = ix0; x < ix1; x++) {
      const i = (y * srcW + x) * 4;
      const a = rgba[i + 3] / 255;
      r += rgba[i] * a;
      g += rgba[i + 1] * a;
      b += rgba[i + 2] * a;
      aSum += a;
      n++;
    }
  }

  if (!n || aSum <= 0) {
    return { color: 0, coverage: 0 };
  }
  return {
    color: (clamp(r / aSum) << 16) | (clamp(g / aSum) << 8) | clamp(b / aSum),
    coverage: aSum / n,
  };
}

function adjust(color: number, o: PixelateOptions): number {
  if (o.brightness === 1 && o.contrast === 1 && o.saturation === 1) {
    return color;
  }
  let r = (color >> 16) & 0xff;
  let g = (color >> 8) & 0xff;
  let b = color & 0xff;

  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  r = lum + (r - lum) * o.saturation;
  g = lum + (g - lum) * o.saturation;
  b = lum + (b - lum) * o.saturation;

  r = (r - 128) * o.contrast + 128;
  g = (g - 128) * o.contrast + 128;
  b = (b - 128) * o.contrast + 128;

  r *= o.brightness;
  g *= o.brightness;
  b *= o.brightness;

  return (clamp(r) << 16) | (clamp(g) << 8) | clamp(b);
}

function clamp(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}
