interface Box {
  entries: Array<[number, number]>;
  ranges: [number, number, number];
}

export function quantizeFrames(frames: Uint32Array[], maxColors: number): Uint32Array[] {
  const counts = new Map<number, number>();
  for (const f of frames) {
    for (let i = 0; i < f.length; i++) {
      counts.set(f[i], (counts.get(f[i]) ?? 0) + 1);
    }
  }

  if (counts.size <= maxColors || maxColors < 2) {
    return frames;
  }

  let boxes: Box[] = [makeBox([...counts.entries()])];

  while (boxes.length < maxColors) {
    let target = -1;
    let best = -1;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].entries.length < 2) {
        continue;
      }
      const score = Math.max(...boxes[i].ranges);
      if (score > best) {
        best = score;
        target = i;
      }
    }
    if (target < 0 || best <= 0) {
      break;
    }

    const box = boxes[target];
    const ch = box.ranges.indexOf(Math.max(...box.ranges));
    const shift = [16, 8, 0][ch];
    box.entries.sort((a, b) => ((a[0] >> shift) & 0xff) - ((b[0] >> shift) & 0xff));

    const total = box.entries.reduce((s, e) => s + e[1], 0);
    let acc = 0;
    let cut = 0;
    for (; cut < box.entries.length - 1; cut++) {
      acc += box.entries[cut][1];
      if (acc >= total / 2) {
        break;
      }
    }

    boxes.splice(
      target,
      1,
      makeBox(box.entries.slice(0, cut + 1)),
      makeBox(box.entries.slice(cut + 1))
    );
  }

  const map = new Map<number, number>();
  for (const box of boxes) {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (const [color, count] of box.entries) {
      r += ((color >> 16) & 0xff) * count;
      g += ((color >> 8) & 0xff) * count;
      b += (color & 0xff) * count;
      n += count;
    }
    const avg =
      (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n);
    for (const [color] of box.entries) {
      map.set(color, avg);
    }
  }

  return frames.map((f) => {
    const out = new Uint32Array(f.length);
    for (let i = 0; i < f.length; i++) {
      out[i] = map.get(f[i]) ?? f[i];
    }
    return out;
  });
}

function makeBox(entries: Array<[number, number]>): Box {
  let rMin = 255;
  let rMax = 0;
  let gMin = 255;
  let gMax = 0;
  let bMin = 255;
  let bMax = 0;
  for (const [color] of entries) {
    const r = (color >> 16) & 0xff;
    const g = (color >> 8) & 0xff;
    const b = color & 0xff;
    if (r < rMin) {
      rMin = r;
    }
    if (r > rMax) {
      rMax = r;
    }
    if (g < gMin) {
      gMin = g;
    }
    if (g > gMax) {
      gMax = g;
    }
    if (b < bMin) {
      bMin = b;
    }
    if (b > bMax) {
      bMax = b;
    }
  }
  return { entries, ranges: [rMax - rMin, gMax - gMin, bMax - bMin] };
}

export function countColors(frames: Uint32Array[]): number {
  const set = new Set<number>();
  for (const f of frames) {
    for (let i = 0; i < f.length; i++) {
      set.add(f[i]);
    }
  }
  return set.size;
}
