import { deflateSync } from 'node:zlib';
import {
  createTimeToX,
  deOverlapVerticalTags,
  getTimeframeSecondsSafe,
  resolvePatternAnnotations,
} from './chartOverlayUtils.ts';
import type { Candle, PatternHistoryEntry, PatternOverlayLine } from './types.ts';

// Precompute CRC32 lookup table for valid PNG chunks
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Buffer {
  const len = data.length;
  const out = Buffer.allocUnsafe(len + 12);
  out.writeUInt32BE(len, 0);
  out.write(type, 4, 4, 'ascii');
  if (len > 0) {
    Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(out, 8);
  }
  const crc = crc32(out.subarray(4, 8 + len));
  out.writeUInt32BE(crc, 8 + len);
  return out;
}

function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.allocUnsafe(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0 (None)
    const srcOffset = y * width * 4;
    raw.set(rgba.subarray(srcOffset, srcOffset + width * 4), rowStart + 1);
  }
  const compressed = deflateSync(raw, { level: 6 });

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', new Uint8Array(0)),
  ]);
}

// Compact 5x7 crisp bitmap pixel font (each char has 7 rows of 5 bits)
const FONT_5X7: Record<string, string[]> = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  a: ['00000', '00000', '01110', '00001', '01111', '10001', '01111'],
  b: ['10000', '10000', '11110', '10001', '10001', '10001', '11110'],
  c: ['00000', '00000', '01110', '10000', '10000', '10001', '01110'],
  d: ['00001', '00001', '01111', '10001', '10001', '10001', '01111'],
  e: ['00000', '00000', '01110', '10001', '11111', '10000', '01110'],
  f: ['00110', '01001', '01000', '11100', '01000', '01000', '01000'],
  g: ['00000', '01111', '10001', '10001', '01111', '00001', '01110'],
  h: ['10000', '10000', '11110', '10001', '10001', '10001', '10001'],
  i: ['00100', '00000', '01100', '00100', '00100', '00100', '01110'],
  j: ['00010', '00000', '00110', '00010', '00010', '10010', '01100'],
  k: ['10000', '10000', '10010', '10100', '11000', '10100', '10010'],
  l: ['01100', '00100', '00100', '00100', '00100', '00100', '01110'],
  m: ['00000', '00000', '11010', '10101', '10101', '10001', '10001'],
  n: ['00000', '00000', '11110', '10001', '10001', '10001', '10001'],
  o: ['00000', '00000', '01110', '10001', '10001', '10001', '01110'],
  p: ['00000', '11110', '10001', '10001', '11110', '10000', '10000'],
  q: ['00000', '01111', '10001', '10001', '01111', '00001', '00001'],
  r: ['00000', '00000', '10110', '11001', '10000', '10000', '10000'],
  s: ['00000', '00000', '01111', '10000', '01110', '00001', '11110'],
  t: ['01000', '01000', '11100', '01000', '01000', '01001', '00110'],
  u: ['00000', '00000', '10001', '10001', '10001', '10011', '01101'],
  v: ['00000', '00000', '10001', '10001', '10001', '01010', '00100'],
  w: ['00000', '00000', '10001', '10001', '10101', '11011', '10001'],
  x: ['00000', '00000', '10001', '01010', '00100', '01010', '10001'],
  y: ['00000', '10001', '10001', '01111', '00001', '10001', '01110'],
  z: ['00000', '00000', '11111', '00010', '00100', '01000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '[': ['01110', '01000', '01000', '01000', '01000', '01000', '01110'],
  ']': ['01110', '00010', '00010', '00010', '00010', '00010', '01110'],
  '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  '|': ['00100', '00100', '00100', '00100', '00100', '00100', '00100'],
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
};

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

class CanvasRaster {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
  private clip: { x0: number; y0: number; x1: number; y1: number } | null = null;

  constructor(w: number, h: number, bgHex: string) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
    const [r, g, b] = hexToRgb(bgHex);
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      this.data[idx] = r;
      this.data[idx + 1] = g;
      this.data[idx + 2] = b;
      this.data[idx + 3] = 255;
    }
  }

  setClip(x0: number, y0: number, x1: number, y1: number): void {
    this.clip = { x0, y0, x1, y1 };
  }

  clearClip(): void {
    this.clip = null;
  }

  blendPixel(x: number, y: number, rgb: RGB, alpha = 1): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.w || iy < 0 || iy >= this.h) return;
    if (this.clip && (ix < this.clip.x0 || ix > this.clip.x1 || iy < this.clip.y0 || iy > this.clip.y1)) return;
    const idx = (iy * this.w + ix) * 4;
    if (alpha >= 0.999) {
      this.data[idx] = rgb[0];
      this.data[idx + 1] = rgb[1];
      this.data[idx + 2] = rgb[2];
      this.data[idx + 3] = 255;
    } else if (alpha > 0) {
      const inv = 1 - alpha;
      this.data[idx] = Math.round(this.data[idx] * inv + rgb[0] * alpha);
      this.data[idx + 1] = Math.round(this.data[idx + 1] * inv + rgb[1] * alpha);
      this.data[idx + 2] = Math.round(this.data[idx + 2] * inv + rgb[2] * alpha);
      this.data[idx + 3] = 255;
    }
  }

  fillRect(x: number, y: number, w: number, h: number, hex: string, alpha = 1): void {
    const rgb = hexToRgb(hex);
    const xStart = Math.max(0, Math.round(x));
    const yStart = Math.max(0, Math.round(y));
    const xEnd = Math.min(this.w, Math.round(x + w));
    const yEnd = Math.min(this.h, Math.round(y + h));
    for (let py = yStart; py < yEnd; py++) {
      for (let px = xStart; px < xEnd; px++) {
        this.blendPixel(px, py, rgb, alpha);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, hex: string, alpha = 1): void {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = Math.round(x + w - 1);
    const y1 = Math.round(y + h - 1);
    this.drawLine(x0, y0, x1, y0, hex, 1, alpha);
    this.drawLine(x1, y0, x1, y1, hex, 1, alpha);
    this.drawLine(x1, y1, x0, y1, hex, 1, alpha);
    this.drawLine(x0, y1, x0, y0, hex, 1, alpha);
  }

  fillCircle(cx: number, cy: number, radius: number, hex: string, alpha = 1): void {
    const rgb = hexToRgb(hex);
    const rCeil = Math.ceil(radius + 1);
    const r2 = radius * radius;
    for (let dy = -rCeil; dy <= rCeil; dy++) {
      for (let dx = -rCeil; dx <= rCeil; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) {
          this.blendPixel(cx + dx, cy + dy, rgb, alpha);
        }
      }
    }
  }

  fillPolygon(pts: { x: number; y: number }[], hex: string, alpha: number): void {
    if (pts.length < 3) return;
    const rgb = hexToRgb(hex);
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.h - 1, Math.ceil(maxY));
    for (let y = y0; y <= y1; y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
          const x = a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y);
          xs.push(x);
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const sx = Math.max(0, Math.ceil(xs[i]));
        const ex = Math.min(this.w - 1, Math.floor(xs[i + 1]));
        for (let x = sx; x <= ex; x++) {
          this.blendPixel(x, y, rgb, alpha);
        }
      }
    }
  }

  drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    hex: string,
    thickness = 1,
    alpha = 1,
    dashOn = 0,
    dashOff = 0
  ): void {
    const rgb = hexToRgb(hex);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    const steps = Math.max(1, Math.ceil(len * 1.5));
    const rad = Math.max(0, (thickness - 1) / 2);
    const cycle = dashOn > 0 && dashOff > 0 ? dashOn + dashOff : 0;

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const dist = t * len;
      if (cycle > 0 && dist % cycle > dashOn) continue;
      const px = x1 + dx * t;
      const py = y1 + dy * t;
      if (rad <= 0.4) {
        this.blendPixel(px, py, rgb, alpha);
      } else {
        const rCeil = Math.ceil(rad);
        for (let oy = -rCeil; oy <= rCeil; oy++) {
          for (let ox = -rCeil; ox <= rCeil; ox++) {
            if (ox * ox + oy * oy <= rad * rad + 0.35) {
              this.blendPixel(px + ox, py + oy, rgb, alpha);
            }
          }
        }
      }
    }
  }

  drawText(x: number, y: number, text: string, hex: string, scale = 1, alpha = 1): void {
    const rgb = hexToRgb(hex);
    const clean = text.replace(/[^\x20-\x7E]/g, ' ');
    let cursorX = Math.round(x);
    const baseY = Math.round(y);
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const glyph = FONT_5X7[ch] ?? FONT_5X7[ch.toUpperCase()] ?? FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const line = glyph[row];
        for (let col = 0; col < 5; col++) {
          if (line[col] === '1') {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                this.blendPixel(cursorX + col * scale + sx, baseY + row * scale + sy, rgb, alpha);
              }
            }
          }
        }
      }
      cursorX += 6 * scale;
    }
  }

  measureText(text: string, scale = 1): number {
    return Math.max(0, text.length * 6 * scale - scale);
  }
}

function strokeStyleForKind(kind: PatternOverlayLine['kind']): {
  color: string;
  width: number;
  dashOn: number;
  dashOff: number;
} {
  switch (kind) {
    case 'RESISTANCE':
      return { color: '#38BDF8', width: 2, dashOn: 6, dashOff: 4 };
    case 'SUPPORT':
      return { color: '#F59E0B', width: 2, dashOn: 6, dashOff: 4 };
    case 'PROJECTION':
      return { color: '#34D399', width: 2, dashOn: 7, dashOff: 4 };
    case 'TARGET_LINE':
      return { color: '#10B981', width: 2, dashOn: 4, dashOff: 4 };
    case 'PATTERN':
    default:
      return { color: '#A78BFA', width: 2.4, dashOn: 0, dashOff: 0 };
  }
}

function formatUtcWibShort(ms: number): string {
  try {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    const wib = new Date(d.getTime() + 7 * 3600 * 1000);
    return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())} ${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}:${pad(wib.getUTCSeconds())} WIB`;
  } catch {
    return new Date(ms).toISOString().slice(0, 19);
  }
}

/**
 * Renders a crisp dark-theme PNG candlestick + pattern overlay snapshot matching POLA4D-BTCMT5 charts.
 */
export function renderPatternChartPng(entry: PatternHistoryEntry): Buffer {
  const width = 920;
  const height = 460;
  const headerH = 54;
  const footerH = 26;
  const padLeft = 16;
  const padRight = 92;
  const padTop = headerH + 14;
  const padBottom = footerH + 16;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const canvas = new CanvasRaster(width, height, '#090D14');

  // Header panel
  canvas.fillRect(0, 0, width, headerH, '#111827', 1);
  canvas.drawLine(0, headerH, width, headerH, '#1E293B', 1, 1);

  const isBuy = entry.direction === 'BUY';
  const dirColor = isBuy ? '#10B981' : '#EF4444';
  const phaseColor = entry.phase === 'TRIGGERED' ? '#10B981' : '#F59E0B';
  const phaseText = entry.phase === 'TRIGGERED' ? 'TERPICU' : 'TERBENTUK (BELUM PENUH)';

  // Top-left title
  const titleText = `POLA4D-BTCMT5 | ${entry.symbol} ${entry.timeframe.toUpperCase()} | ${entry.patternName}`;
  canvas.drawText(16, 11, titleText.slice(0, 68), '#F8FAFC', 2, 1);

  // Sub-line under header title
  const subHeader = `${entry.videoRef} | Skor ${entry.confidenceScore}/100 | Market $${entry.marketPrice.toFixed(2)} | Spread $${entry.spreadUsd.toFixed(2)}`;
  canvas.drawText(16, 34, subHeader, '#94A3B8', 1, 1);

  // Top-right phase & direction badges
  const dirTag = entry.direction;
  const dirW = canvas.measureText(dirTag, 1) + 14;
  const phaseW = canvas.measureText(phaseText, 1) + 14;
  const badgeY = 12;
  const dirX = width - 16 - dirW;
  const phaseX = dirX - 8 - phaseW;

  canvas.fillRect(phaseX, badgeY, phaseW, 17, '#0B0F17', 1);
  canvas.strokeRect(phaseX, badgeY, phaseW, 17, phaseColor, 0.85);
  canvas.drawText(phaseX + 7, badgeY + 5, phaseText, phaseColor, 1, 1);

  canvas.fillRect(dirX, badgeY, dirW, 17, '#0B0F17', 1);
  canvas.strokeRect(dirX, badgeY, dirW, 17, dirColor, 0.9);
  canvas.drawText(dirX + 7, badgeY + 5, dirTag, dirColor, 1, 1);

  const candles: Candle[] = entry.candles.length > 0
    ? entry.candles
    : [{
        time: Math.floor(entry.detectedAt / 1000),
        open: entry.marketPrice,
        high: entry.marketPrice + 10,
        low: entry.marketPrice - 10,
        close: entry.marketPrice,
        volume: 1,
      }];

  // Price bounds
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let maxVol = 1;
  for (const c of candles) {
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    if (c.volume > maxVol) maxVol = c.volume;
  }
  for (const lv of [entry.triggerPrice, entry.entryPrice, entry.slPrice, entry.tpPrice, entry.marketPrice]) {
    if (Number.isFinite(lv) && lv > 0) {
      if (lv < minPrice) minPrice = lv;
      if (lv > maxPrice) maxPrice = lv;
    }
  }
  for (const pt of entry.points) {
    if (Number.isFinite(pt.price) && pt.price > 0) {
      if (pt.price < minPrice) minPrice = pt.price;
      if (pt.price > maxPrice) maxPrice = pt.price;
    }
  }
  for (const ln of entry.lines) {
    if (Number.isFinite(ln.fromPrice) && ln.fromPrice > 0) {
      minPrice = Math.min(minPrice, ln.fromPrice);
      maxPrice = Math.max(maxPrice, ln.fromPrice);
    }
    if (Number.isFinite(ln.toPrice) && ln.toPrice > 0) {
      minPrice = Math.min(minPrice, ln.toPrice);
      maxPrice = Math.max(maxPrice, ln.toPrice);
    }
  }
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) {
    minPrice = entry.marketPrice - 100;
    maxPrice = entry.marketPrice + 100;
  }
  const span = Math.max(15, maxPrice - minPrice);
  minPrice -= span * 0.1;
  maxPrice += span * 0.1;

  const yFor = (p: number) => {
    const ratio = (p - minPrice) / Math.max(0.01, maxPrice - minPrice);
    return padTop + plotH - ratio * plotH;
  };

  // Future bars needed for projections
  const lastTime = candles[candles.length - 1].time;
  const tfSec = getTimeframeSecondsSafe(entry.timeframe);
  let maxFutureBars = 2;
  for (const pt of entry.points) {
    if (pt.time > lastTime) maxFutureBars = Math.max(maxFutureBars, (pt.time - lastTime) / tfSec);
  }
  for (const ln of entry.lines) {
    if (ln.toTime > lastTime) maxFutureBars = Math.max(maxFutureBars, (ln.toTime - lastTime) / tfSec);
  }
  const futureSlots = Math.min(10, Math.max(3, Math.ceil(maxFutureBars) + 1));
  const totalSlots = candles.length + futureSlots;

  const { timeToX, xForIndex, step } = createTimeToX({
    candles,
    padLeft,
    plotW,
    totalSlots,
    timeframeSec: tfSec,
    maxFutureBarsFromLast: maxFutureBars,
  });

  // Grid & Right-axis ticks
  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1];
  for (const f of ticks) {
    const p = minPrice + (maxPrice - minPrice) * f;
    const y = yFor(p);
    canvas.drawLine(padLeft, y, width - padRight, y, '#1E293B', 1, 0.75, 2, 4);
    canvas.drawText(width - padRight + 6, y - 3, p.toFixed(2), '#64748B', 1, 1);
  }

  // Plot boundary border
  canvas.strokeRect(padLeft, padTop, plotW, plotH, '#1E293B', 0.9);
  canvas.setClip(padLeft + 1, padTop + 1, width - padRight - 1, height - padBottom - 1);

  // Shaded pattern zone polygon
  const resLine = entry.lines.find((l) => l.kind === 'RESISTANCE');
  const supLine = entry.lines.find((l) => l.kind === 'SUPPORT');
  if (resLine && supLine) {
    canvas.fillPolygon(
      [
        { x: timeToX(resLine.fromTime), y: yFor(resLine.fromPrice) },
        { x: timeToX(resLine.toTime), y: yFor(resLine.toPrice) },
        { x: timeToX(supLine.toTime), y: yFor(supLine.toPrice) },
        { x: timeToX(supLine.fromTime), y: yFor(supLine.fromPrice) },
      ],
      isBuy ? '#10B981' : '#A78BFA',
      0.08
    );
  }

  // Volume bars + candlesticks
  const cw = Math.max(2, Math.min(9, step * 0.62));
  const volMaxH = plotH * 0.14;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const cx = xForIndex(i);
    const isUp = c.close >= c.open;
    const col = isUp ? '#10B981' : '#EF4444';

    const vh = Math.max(1, (c.volume / maxVol) * volMaxH);
    canvas.fillRect(cx - cw / 2, height - padBottom - vh, cw, vh, col, 0.22);

    const yh = yFor(c.high);
    const yl = yFor(c.low);
    const yo = yFor(c.open);
    const yc = yFor(c.close);
    canvas.drawLine(cx, yh, cx, yl, col, 1, 0.95);
    const bodyY = Math.min(yo, yc);
    const bodyH = Math.max(1.5, Math.abs(yc - yo));
    canvas.fillRect(cx - cw / 2, bodyY, cw, bodyH, col, 0.95);
  }

  // Horizontal key price levels
  const levels: { id: string; price: number; label: string; color: string; priority: number }[] = [];
  if (entry.tpPrice > 0) {
    levels.push({ id: 'TP', price: entry.tpPrice, label: `TP ${entry.tpPrice.toFixed(1)}`, color: '#10B981', priority: 2 });
  }
  if (entry.triggerPrice > 0) {
    levels.push({ id: 'TRG', price: entry.triggerPrice, label: `TRG ${entry.triggerPrice.toFixed(1)}`, color: '#38BDF8', priority: 3 });
  }
  if (entry.slPrice > 0) {
    levels.push({ id: 'SL', price: entry.slPrice, label: `SL ${entry.slPrice.toFixed(1)}`, color: '#EA580C', priority: 4 });
  }
  levels.push({ id: 'NOW', price: entry.marketPrice, label: `${entry.marketPrice.toFixed(1)}`, color: '#F59E0B', priority: 1 });

  for (const lv of levels) {
    const y = yFor(lv.price);
    canvas.drawLine(padLeft, y, width - padRight, y, lv.color, 1, 0.65, 5, 3);
  }

  // Pattern lines with dark halo
  const { placedPoints, placedLines } = resolvePatternAnnotations({
    lines: entry.lines,
    points: entry.points,
    candles,
    timeToX,
    yForPrice: yFor,
    bounds: {
      left: padLeft + 6,
      right: width - padRight - 6,
      top: padTop + 6,
      bottom: height - padBottom - 6,
    },
    minLineLenForLabel: 52,
  });

  for (const ln of placedLines) {
    const st = strokeStyleForKind(ln.kind);
    canvas.drawLine(ln.x1, ln.y1, ln.x2, ln.y2, '#090D14', st.width + 2, 0.8);
    canvas.drawLine(ln.x1, ln.y1, ln.x2, ln.y2, st.color, st.width, 0.96, st.dashOn, st.dashOff);
  }

  canvas.clearClip();

  // Right-axis level tags (de-overlapped)
  const tagMap = deOverlapVerticalTags(
    levels.map((lv) => ({ id: lv.id, idealY: yFor(lv.price), height: 15, priority: lv.priority })),
    padTop,
    height - padBottom,
    2
  );
  for (const lv of levels) {
    const ty = tagMap.get(lv.id);
    if (ty === undefined) continue;
    canvas.fillRect(width - padRight + 2, ty, padRight - 6, 15, lv.color, 0.92);
    canvas.drawText(width - padRight + 6, ty + 4, lv.label, '#090D14', 1, 1);
  }

  // Pivot dots & non-overlapping labels
  for (const pt of placedPoints) {
    if (pt.displaced) {
      const nearestX = Math.max(pt.box.x, Math.min(pt.box.x + pt.box.w, pt.cx));
      const nearestY = Math.max(pt.box.y, Math.min(pt.box.y + pt.box.h, pt.cy));
      canvas.drawLine(pt.cx, pt.cy, nearestX, nearestY, '#A78BFA', 1, 0.6, 2, 2);
    }
    canvas.fillCircle(pt.cx, pt.cy, 5, '#A78BFA', 0.28);
    canvas.fillCircle(pt.cx, pt.cy, 3, '#C084FC', 1);
    canvas.fillRect(pt.box.x, pt.box.y, pt.box.w, pt.box.h, '#090D14', 0.94);
    canvas.strokeRect(pt.box.x, pt.box.y, pt.box.w, pt.box.h, '#8B5CF6', 0.95);
    const tw = canvas.measureText(pt.label, 1);
    canvas.drawText(pt.box.x + Math.max(3, (pt.box.w - tw) / 2), pt.box.y + 4, pt.label, '#EDE9FE', 1, 1);
  }

  // Footer strip
  canvas.fillRect(0, height - footerH, width, footerH, '#0D131F', 1);
  canvas.drawLine(0, height - footerH, width, height - footerH, '#1E293B', 1, 1);
  const footerLeft = `Terbaca: ${formatUtcWibShort(entry.detectedAt)} | Trigger $${entry.triggerPrice.toFixed(2)} | SL $${entry.slPrice.toFixed(2)} | TP $${entry.tpPrice.toFixed(2)}`;
  canvas.drawText(16, height - footerH + 9, footerLeft.slice(0, 145), '#94A3B8', 1, 1);

  return encodePngRgba(width, height, canvas.data);
}
