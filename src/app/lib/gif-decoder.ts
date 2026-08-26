export interface DecodedFrame {
  rgba: Uint8ClampedArray;
  delayMs: number;
}

export interface DecodedGif {
  width: number;
  height: number;
  frames: DecodedFrame[];
}

interface Gce {
  disposal: number;
  transparentIndex: number;
  delayCs: number;
}

export function decodeGif(buffer: ArrayBuffer): DecodedGif {
  const bytes = new Uint8Array(buffer);
  let p = 0;

  const u8 = () => bytes[p++];
  const u16 = () => {
    const v = bytes[p] | (bytes[p + 1] << 8);
    p += 2;
    return v;
  };

  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2]);
  if (sig !== 'GIF') {
    throw new Error('File is not a GIF.');
  }
  p = 6;

  const width = u16();
  const height = u16();
  const packed = u8();
  u8();
  u8();

  let globalTable: Uint8Array | null = null;
  if (packed & 0x80) {
    const size = 2 << (packed & 0x07);
    globalTable = bytes.subarray(p, p + size * 3);
    p += size * 3;
  }

  const frames: DecodedFrame[] = [];
  const canvas = new Uint8ClampedArray(width * height * 4);
  let saved: Uint8ClampedArray | null = null;
  let gce: Gce = { disposal: 0, transparentIndex: -1, delayCs: 0 };

  const readSubBlocks = (): Uint8Array => {
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const len = u8();
      if (!len) {
        break;
      }
      parts.push(bytes.subarray(p, p + len));
      total += len;
      p += len;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const part of parts) {
      out.set(part, o);
      o += part.length;
    }
    return out;
  };

  loop: while (p < bytes.length) {
    const block = u8();

    if (block === 0x3b) {
      break;
    }

    if (block === 0x21) {
      const label = u8();
      if (label === 0xf9) {
        u8();
        const flags = u8();
        const delayCs = u16();
        const transparentIndex = u8();
        u8();
        gce = {
          disposal: (flags >> 2) & 0x07,
          transparentIndex: flags & 0x01 ? transparentIndex : -1,
          delayCs,
        };
      } else {
        readSubBlocks();
      }
      continue;
    }

    if (block !== 0x2c) {
      if (p >= bytes.length) {
        break loop;
      }
      continue;
    }

    const left = u16();
    const top = u16();
    const fw = u16();
    const fh = u16();
    const fPacked = u8();

    let table = globalTable;
    if (fPacked & 0x80) {
      const size = 2 << (fPacked & 0x07);
      table = bytes.subarray(p, p + size * 3);
      p += size * 3;
    }
    if (!table) {
      throw new Error('GIF has no color palette.');
    }

    const interlaced = (fPacked & 0x40) !== 0;
    const minCodeSize = u8();
    const data = readSubBlocks();
    const indices = lzwDecode(minCodeSize, data, fw * fh);

    if (gce.disposal === 3) {
      saved = canvas.slice();
    }

    for (let row = 0; row < fh; row++) {
      const srcRow = interlaced ? deinterlaceRow(row, fh) : row;
      const y = top + srcRow;
      if (y < 0 || y >= height) {
        continue;
      }
      for (let col = 0; col < fw; col++) {
        const x = left + col;
        if (x < 0 || x >= width) {
          continue;
        }
        const idx = indices[row * fw + col];
        if (idx === gce.transparentIndex) {
          continue;
        }
        const s = idx * 3;
        const d = (y * width + x) * 4;
        canvas[d] = table[s];
        canvas[d + 1] = table[s + 1];
        canvas[d + 2] = table[s + 2];
        canvas[d + 3] = 255;
      }
    }

    frames.push({
      rgba: canvas.slice(),
      delayMs: (gce.delayCs || 10) * 10,
    });

    if (gce.disposal === 2) {
      for (let row = 0; row < fh; row++) {
        const y = top + row;
        if (y < 0 || y >= height) {
          continue;
        }
        for (let col = 0; col < fw; col++) {
          const x = left + col;
          if (x < 0 || x >= width) {
            continue;
          }
          const d = (y * width + x) * 4;
          canvas[d] = 0;
          canvas[d + 1] = 0;
          canvas[d + 2] = 0;
          canvas[d + 3] = 0;
        }
      }
    } else if (gce.disposal === 3 && saved) {
      canvas.set(saved);
    }

    gce = { disposal: 0, transparentIndex: -1, delayCs: 0 };
  }

  if (!frames.length) {
    throw new Error('No frames found in the GIF.');
  }
  return { width, height, frames };
}

function deinterlaceRow(row: number, height: number): number {
  const p1 = Math.ceil(height / 8);
  const p2 = p1 + Math.ceil((height - 4) / 8);
  const p3 = p2 + Math.ceil((height - 2) / 4);
  if (row < p1) {
    return row * 8;
  }
  if (row < p2) {
    return (row - p1) * 8 + 4;
  }
  if (row < p3) {
    return (row - p2) * 4 + 2;
  }
  return (row - p3) * 2 + 1;
}

function lzwDecode(minCodeSize: number, data: Uint8Array, pixelCount: number): Uint8Array {
  const out = new Uint8Array(pixelCount);
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;

  let dict: number[][] = [];
  let codeSize = minCodeSize + 1;

  const reset = () => {
    dict = [];
    for (let i = 0; i < clearCode; i++) {
      dict.push([i]);
    }
    dict.push([]);
    dict.push([]);
    codeSize = minCodeSize + 1;
  };
  reset();

  let bitPos = 0;
  let outPos = 0;
  let prev: number[] | null = null;
  const totalBits = data.length * 8;

  const readCode = (): number => {
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      if (bitPos >= totalBits) {
        return eoiCode;
      }
      const bit = (data[bitPos >> 3] >> (bitPos & 7)) & 1;
      code |= bit << i;
      bitPos++;
    }
    return code;
  };

  while (outPos < pixelCount) {
    const code = readCode();
    if (code === eoiCode) {
      break;
    }
    if (code === clearCode) {
      reset();
      prev = null;
      continue;
    }

    let entry: number[];
    if (code < dict.length) {
      entry = dict[code];
      if (prev) {
        dict.push(prev.concat(entry[0]));
      }
    } else {
      if (!prev) {
        break;
      }
      entry = prev.concat(prev[0]);
      dict.push(entry);
    }

    for (let i = 0; i < entry.length && outPos < pixelCount; i++) {
      out[outPos++] = entry[i];
    }
    prev = entry;

    if (dict.length === 1 << codeSize && codeSize < 12) {
      codeSize++;
    }
  }

  return out;
}
