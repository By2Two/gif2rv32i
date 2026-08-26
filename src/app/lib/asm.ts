export interface AsmOptions {
  width: number;
  height: number;
  luiValue: number;
  diffOnly: boolean;
  loop: boolean;
  delayFactor: number;
  frameDelaysMs: number[];
}

export interface AsmResult {
  lines: string[];
  code: string;
  instructions: number;
  stores: number;
  lineOfPixel: Map<string, number>;
  frameLine: number[];
}

const BASE_REG = 'x5';
const FAR_REG = 'x6';
const COLOR_REG = 'x7';
const WAIT_REG = 'x9';

export function generateAsm(frames: Uint32Array[], o: AsmOptions): AsmResult {
  const lines: string[] = [];
  const lineOfPixel = new Map<string, number>();
  const frameLine: number[] = [];
  let instructions = 0;
  let stores = 0;

  const pixels = o.width * o.height;
  const splitByte = Math.floor(pixels / 2) * 4;
  const baseAddr = (o.luiValue >>> 0) * 0x1000;

  const push = (text: string) => lines.push(text);
  const emit = (text: string) => {
    instructions++;
    lines.push('        ' + text);
  };

  push(`# ==========================================================`);
  push(`#  GIF -> RISC-V  |  bitmap display ${o.width}x${o.height}`);
  push(`#  frames: ${frames.length}   |   1 pixel = 1 word 0x00RRGGBB`);
  push(`#  base: 0x${baseAddr.toString(16).toUpperCase().padStart(8, '0')}`);
  push(`#  ${BASE_REG} = base            ${FAR_REG} = base + ${splitByte}`);
  push(`#  ${COLOR_REG} = color          ${WAIT_REG} = wait counter`);
  push(`# ==========================================================`);
  push('');
  push('.data');
  push('.text');
  push('main:');
  emit(`lui     ${BASE_REG}, 0x${o.luiValue.toString(16).toUpperCase()}`);
  emit(`addi    ${FAR_REG}, ${BASE_REG}, ${splitByte}`);
  push('');
  push('render_loop:');

  let previous: Uint32Array | null = null;

  frames.forEach((frame, fi) => {
    const changed: number[] = [];
    for (let i = 0; i < frame.length; i++) {
      if (!o.diffOnly || !previous || previous[i] !== frame[i]) {
        changed.push(i);
      }
    }

    const byColor = new Map<number, number[]>();
    for (const i of changed) {
      const list = byColor.get(frame[i]);
      if (list) {
        list.push(i);
      } else {
        byColor.set(frame[i], [i]);
      }
    }
    const groups = [...byColor.entries()].sort((a, b) => b[1].length - a[1].length);

    frameLine.push(lines.length);
    push(
      `frame_${fi}:`.padEnd(34) +
        `# ${changed.length} pixels, ${groups.length} colors`
    );

    for (const [color, indexes] of groups) {
      emit(`li      ${COLOR_REG}, 0x${color.toString(16).padStart(8, '0').toUpperCase()}`);
      for (const i of indexes) {
        const byte = i * 4;
        const far = byte >= splitByte;
        const reg = far ? FAR_REG : BASE_REG;
        const off = far ? byte - splitByte : byte;
        const x = i % o.width;
        const y = Math.floor(i / o.width);
        lineOfPixel.set(`${fi}:${i}`, lines.length);
        const store = `sw      ${COLOR_REG}, ${off}(${reg})`;
        emit(`${store.padEnd(26)}# (${x},${y})`);
        stores++;
      }
    }

    const cs = Math.max(1, Math.round((o.frameDelaysMs[fi] ?? 100) / 10));
    const count = Math.max(1, Math.round(cs * o.delayFactor));
    push('');
    emit(`li      ${WAIT_REG}, ${count}`);
    push(`wait_${fi}:`);
    emit(`addi    ${WAIT_REG}, ${WAIT_REG}, -1`);
    emit(`bne     ${WAIT_REG}, x0, wait_${fi}`);
    push('');

    previous = frame;
  });

  if (o.loop) {
    emit('j       render_loop');
  } else {
    push('end:');
    emit('j       end');
  }

  return {
    lines,
    code: lines.join('\n') + '\n',
    instructions,
    stores,
    lineOfPixel,
    frameLine,
  };
}
