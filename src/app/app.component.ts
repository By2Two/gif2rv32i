import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  signal,
  viewChild,
} from '@angular/core';
import { DecodedGif, decodeGif } from './lib/gif-decoder';
import { isGifBuffer, decodeStaticImage } from './lib/static-image';
import { FitMode, pixelateFrame } from './lib/pixelate';
import { countColors, quantizeFrames } from './lib/quantize';
import { generateAsm } from './lib/asm';
import { encodeGif } from './lib/gif-encode';

interface Hover {
  x: number;
  y: number;
  index: number;
  color: number;
  line: number | null;
}

@Component({
  selector: 'app-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly board = viewChild<ElementRef<HTMLCanvasElement>>('board');
  readonly codeBox = viewChild<ElementRef<HTMLPreElement>>('codeBox');

  readonly fileName = signal<string>('');
  readonly error = signal<string>('');
  readonly gif = signal<DecodedGif | null>(null);
  readonly busy = signal(false);
  readonly dragging = signal(false);

  readonly width = signal(32);
  readonly height = signal(18);
  readonly fit = signal<FitMode>('cover');
  readonly maxColors = signal(16);
  readonly frameStep = signal(1);
  readonly maxFrames = signal(24);
  readonly brightness = signal(1);
  readonly contrast = signal(1);
  readonly saturation = signal(1.1);
  readonly background = signal(0x000000);

  readonly luiHex = signal('FF000');
  readonly diffOnly = signal(true);
  readonly loop = signal(true);
  readonly delayFactor = signal(300);

  readonly current = signal(0);
  readonly playing = signal(true);
  readonly hover = signal<Hover | null>(null);
  readonly copied = signal(false);
  readonly showDownload = signal(false);

  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly picked = computed(() => {
    const gif = this.gif();
    if (!gif) {
      return null;
    }
    const step = Math.max(1, this.frameStep());
    const limit = Math.max(1, this.maxFrames());
    const rgba: Uint8ClampedArray[] = [];
    const delays: number[] = [];
    for (let i = 0; i < gif.frames.length && rgba.length < limit; i += step) {
      rgba.push(gif.frames[i].rgba);
      let d = 0;
      for (let k = i; k < Math.min(i + step, gif.frames.length); k++) {
        d += gif.frames[k].delayMs;
      }
      delays.push(d);
    }
    return { rgba, delays, width: gif.width, height: gif.height };
  });

  readonly frames = computed<Uint32Array[] | null>(() => {
    const picked = this.picked();
    if (!picked) {
      return null;
    }
    const opts = {
      targetW: this.width(),
      targetH: this.height(),
      fit: this.fit(),
      background: this.background(),
      brightness: this.brightness(),
      contrast: this.contrast(),
      saturation: this.saturation(),
    };
    const raw = picked.rgba.map((f) =>
      pixelateFrame(f, picked.width, picked.height, opts)
    );
    return quantizeFrames(raw, this.maxColors());
  });

  readonly palette = computed(() => {
    const frames = this.frames();
    if (!frames) {
      return [];
    }
    const set = new Set<number>();
    for (const f of frames) {
      for (let i = 0; i < f.length; i++) {
        set.add(f[i]);
      }
    }
    return [...set].sort((a, b) => b - a);
  });

  readonly colorCount = computed(() => {
    const frames = this.frames();
    return frames ? countColors(frames) : 0;
  });

  readonly asm = computed(() => {
    const frames = this.frames();
    const picked = this.picked();
    if (!frames || !picked) {
      return null;
    }
    return generateAsm(frames, {
      width: this.width(),
      height: this.height(),
      luiValue: parseInt(this.luiHex() || '0', 16) || 0,
      diffOnly: this.diffOnly(),
      loop: this.loop(),
      delayFactor: this.delayFactor(),
      frameDelaysMs: picked.delays,
    });
  });

  readonly frameCount = computed(() => this.frames()?.length ?? 0);

  constructor() {
    effect(() => {
      const frames = this.frames();
      const index = this.current();
      const canvas = this.board()?.nativeElement;
      if (!canvas) {
        return;
      }
      const w = this.width();
      const h = this.height();
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      ctx.clearRect(0, 0, w, h);
      if (!frames?.length) {
        return;
      }
      const frame = frames[Math.min(index, frames.length - 1)];
      const img = ctx.createImageData(w, h);
      for (let i = 0; i < frame.length; i++) {
        img.data[i * 4] = (frame[i] >> 16) & 0xff;
        img.data[i * 4 + 1] = (frame[i] >> 8) & 0xff;
        img.data[i * 4 + 2] = frame[i] & 0xff;
        img.data[i * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    });

    effect(() => {
      const frames = this.frames();
      const delays = this.picked()?.delays ?? [];
      const playing = this.playing();
      const index = this.current();
      if (this.timer) {
        clearTimeout(this.timer);
      }
      if (!playing || !frames?.length) {
        return;
      }
      const wait = Math.max(30, delays[index] ?? 100);
      this.timer = setTimeout(() => {
        this.current.update((v) => (v + 1) % frames.length);
      }, wait);
    });
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.load(file);
    }
  }

  onPick(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) {
      this.load(file);
    }
  }

  async load(file: File) {
    this.busy.set(true);
    this.error.set('');
    this.fileName.set(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const gif = isGifBuffer(buffer)
        ? decodeGif(buffer)
        : await decodeStaticImage(buffer, file.type);
      this.gif.set(gif);
      this.current.set(0);
      this.maxFrames.set(Math.min(24, gif.frames.length));
    } catch (e) {
      this.gif.set(null);
      this.error.set(
        e instanceof Error ? e.message : 'Could not read that file.'
      );
    } finally {
      this.busy.set(false);
    }
  }

  onBoardMove(event: PointerEvent) {
    const frames = this.frames();
    if (!frames?.length) {
      return;
    }
    const rect = (event.target as HTMLElement).getBoundingClientRect();
    const w = this.width();
    const h = this.height();
    const x = Math.min(w - 1, Math.floor(((event.clientX - rect.left) / rect.width) * w));
    const y = Math.min(h - 1, Math.floor(((event.clientY - rect.top) / rect.height) * h));
    if (x < 0 || y < 0) {
      return;
    }
    const index = y * w + x;
    const frame = frames[Math.min(this.current(), frames.length - 1)];
    const line = this.asm()?.lineOfPixel.get(`${this.current()}:${index}`) ?? null;
    this.hover.set({ x, y, index, color: frame[index], line });
  }

  onBoardLeave() {
    this.hover.set(null);
  }

  onBoardClick() {
    const line = this.hover()?.line;
    if (line != null) {
      this.scrollToLine(line);
    }
  }

  jumpToFrame() {
    const line = this.asm()?.frameLine[this.current()];
    if (line != null) {
      this.scrollToLine(line);
    }
  }

  private scrollToLine(line: number) {
    const pre = this.codeBox()?.nativeElement;
    if (!pre) {
      return;
    }
    const lineHeight = parseFloat(getComputedStyle(pre).lineHeight) || 18;
    pre.scrollTo({ top: Math.max(0, line * lineHeight - pre.clientHeight / 2) });
  }

  offsetOf(index: number): string {
    const pixels = this.width() * this.height();
    const split = Math.floor(pixels / 2) * 4;
    const byte = index * 4;
    return byte >= split ? `${byte - split}(x6)` : `${byte}(x5)`;
  }

  hex(color: number): string {
    return '0x' + color.toString(16).padStart(8, '0').toUpperCase();
  }

  css(color: number): string {
    return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
  }

  async copyCode() {
    const code = this.asm()?.code;
    if (!code) {
      return;
    }
    await navigator.clipboard.writeText(code);
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1600);
  }

  openDownload() {
    this.showDownload.set(true);
  }

  closeDownload() {
    this.showDownload.set(false);
  }

  downloadAsm() {
    const code = this.asm()?.code;
    if (!code) {
      return;
    }
    const name = (this.fileName().replace(/\.[^.]+$/, '') || 'animation') + '.asm';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    this.closeDownload();
  }

  downloadImage() {
    const frames = this.frames();
    const picked = this.picked();
    if (!frames?.length || !picked) {
      return;
    }
    const bytes = encodeGif(frames, this.width(), this.height(), picked.delays, this.loop());
    const name = (this.fileName().replace(/\.[^.]+$/, '') || 'animation') + '.gif';
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/gif' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    this.closeDownload();
  }

  num(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }

  text(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  bool(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  setBackground(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.background.set(parseInt(value.replace('#', ''), 16) || 0);
  }

  get backgroundCss(): string {
    return this.css(this.background());
  }
}
