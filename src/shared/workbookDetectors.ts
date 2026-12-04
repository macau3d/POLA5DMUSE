import type {
  BotConfig,
  Candle,
  DetectedPattern,
  PatternId,
  PatternOverlayLine,
  PatternOverlayPoint,
  TradeSide,
} from './types.ts';

export interface PivotPoint {
  idx: number;
  confirmIdx: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
}

// ============================================================================
// Fast Index-Based Helpers (Causal, Zero-Slice)
// ============================================================================

function avgVol(candles: Candle[], startIdx: number, endIdx: number): number {
  const s = Math.max(0, startIdx);
  const e = Math.min(candles.length - 1, endIdx);
  if (e < s) return 0;
  let sum = 0;
  for (let i = s; i <= e; i++) sum += candles[i].volume || 0;
  return sum / (e - s + 1);
}

function fitLine(pts: { idx: number; price: number }[]): { slope: number; intercept: number } {
  const n = pts.length;
  if (n < 2) return { slope: 0, intercept: pts[0]?.price ?? 0 };
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sx += pts[i].idx;
    sy += pts[i].price;
    sxy += pts[i].idx * pts[i].price;
    sxx += pts[i].idx * pts[i].idx;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-9) return { slope: 0, intercept: sy / n };
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

function barBody(c: Candle): number {
  return Math.abs(c.close - c.open);
}

function barRange(c: Candle): number {
  return Math.max(1e-6, c.high - c.low);
}

function isBull(c: Candle): boolean {
  return c.close > c.open;
}

function isBear(c: Candle): boolean {
  return c.close < c.open;
}

function upperWick(c: Candle): number {
  return c.high - Math.max(c.open, c.close);
}

function lowerWick(c: Candle): number {
  return Math.min(c.open, c.close) - c.low;
}

function trendSlope(candles: Candle[], endIdx: number, lookback = 8, atr = 30): number {
  const s = Math.max(0, endIdx - lookback);
  if (endIdx <= s + 2) return 0;
  return (candles[endIdx].close - candles[s].close) / Math.max(1, atr);
}

function isDowntrend(candles: Candle[], endIdx: number, atr: number, lookback = 8, minAtrMove = 0.6): boolean {
  return trendSlope(candles, endIdx, lookback, atr) <= -minAtrMove;
}

function isUptrend(candles: Candle[], endIdx: number, atr: number, lookback = 8, minAtrMove = 0.6): boolean {
  return trendSlope(candles, endIdx, lookback, atr) >= minAtrMove;
}

function localSwingLow(candles: Candle[], fromIdx: number, toIdx: number): { idx: number; price: number } {
  const s = Math.max(0, fromIdx);
  const e = Math.min(candles.length - 1, toIdx);
  let bestIdx = s;
  for (let i = s + 1; i <= e; i++) {
    if (candles[i].low < candles[bestIdx].low) bestIdx = i;
  }
  return { idx: bestIdx, price: candles[bestIdx].low };
}

function localSwingHigh(candles: Candle[], fromIdx: number, toIdx: number): { idx: number; price: number } {
  const s = Math.max(0, fromIdx);
  const e = Math.min(candles.length - 1, toIdx);
  let bestIdx = s;
  for (let i = s + 1; i <= e; i++) {
    if (candles[i].high > candles[bestIdx].high) bestIdx = i;
  }
  return { idx: bestIdx, price: candles[bestIdx].high };
}

function makePattern(params: {
  idSuffix: string;
  patternId: PatternId;
  patternName: string;
  videoRef: string;
  direction: TradeSide;
  phase: 'FORMING' | 'TRIGGERED';
  sigBar: Candle;
  entryBar: Candle;
  triggerPrice: number;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  slRule: string;
  tpRule: string;
  volumeNote: string | null;
  confidenceNote: string;
  confidenceScore: number;
  qualityFactors: string[];
  points: PatternOverlayPoint[];
  lines: PatternOverlayLine[];
}): DetectedPattern {
  return {
    id: `pat-${params.idSuffix}-${params.sigBar.time}`,
    patternId: params.patternId,
    patternName: params.patternName,
    videoRef: params.videoRef,
    direction: params.direction,
    phase: params.phase,
    signalTime: params.sigBar.time,
    entryTime: params.entryBar.time,
    triggerPrice: Number(params.triggerPrice.toFixed(2)),
    entryPrice: Number(params.entryPrice.toFixed(2)),
    slPrice: Number(params.slPrice.toFixed(2)),
    tpPrice: Number(params.tpPrice.toFixed(2)),
    slRule: params.slRule,
    tpRule: params.tpRule,
    volumeNote: params.volumeNote,
    confidenceNote: params.confidenceNote,
    confidenceScore: Math.max(35, Math.min(98, Math.round(params.confidenceScore))),
    qualityFactors: params.qualityFactors,
    points: params.points,
    lines: params.lines,
  };
}

// ============================================================================
// 1. CHART REVERSAL & FORMATION & PRICE ACTION & CHANNELS (#1 - #24)
// ============================================================================

function detectHeadAndShoulders(
  candles: Candle[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  inverse: boolean
): DetectedPattern | null {
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;
  const primes = inverse ? winLows : winHighs;
  const contras = inverse ? winHighs : winLows;
  if (primes.length < 3 || contras.length < 2) return null;

  const p3 = primes[primes.length - 1];
  const p2 = primes[primes.length - 2];
  const p1 = primes[primes.length - 3];
  if (sigIdx - p3.idx > 14 || p3.idx - p1.idx < 6) return null;

  const nl1 = contras.find((c) => c.idx > p1.idx && c.idx < p2.idx);
  const nl2 = contras.find((c) => c.idx > p2.idx && c.idx < p3.idx);
  if (!nl1 || !nl2) return null;

  if (!inverse) {
    // Head is strictly highest peak
    if (!(p2.price > p1.price + atr * 0.25 && p2.price > p3.price + atr * 0.25)) return null;
    const shoulderDiff = Math.abs(p1.price - p3.price);
    const height = p2.price - (nl1.price + nl2.price) / 2;
    if (height < atr * 0.9 || shoulderDiff > height * 0.55) return null;
    const slope = (nl2.price - nl1.price) / Math.max(1, nl2.idx - nl1.idx);
    const neckAtSig = nl1.price + slope * (sigIdx - nl1.idx);
    const neckAtPrev = nl1.price + slope * (sigIdx - 1 - nl1.idx);
    const broken = eff.requireCandleClose
      ? sigBar.close < neckAtSig && candles[sigIdx - 1].close >= neckAtPrev - atr * 0.1
      : sigBar.low < neckAtSig;
    const forming = !broken && Math.abs(sigBar.close - neckAtSig) <= atr * 0.9 && sigBar.close < p3.price;
    if (!broken && !forming) return null;

    const entryP = broken ? entryBar.open : sigBar.close;
    const slP = p3.price + eff.slBufferUsd;
    const tpP = neckAtSig - height;
    const volNeck = avgVol(candles, Math.max(0, sigIdx - 2), sigIdx);
    const volBase = avgVol(candles, p1.idx, p3.idx);
    if (eff.useVolumeFilter && broken && volBase > 0 && volNeck < volBase * 0.85) return null;
    const rr = (entryP - tpP) / Math.max(1, slP - entryP);

    return makePattern({
      idSuffix: 'hs-top',
      patternId: 'HEAD_AND_SHOULDERS_TOP',
      patternName: 'Head and Shoulders Top',
      videoRef: 'PDF #1 · Chart Reversal',
      direction: 'SELL',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      sigBar,
      entryBar,
      triggerPrice: neckAtSig,
      entryPrice: entryP,
      slPrice: slP,
      tpPrice: tpP,
      slRule: 'Di atas Right Shoulder',
      tpRule: 'Proyeksi Jarak Head–Neckline ke Bawah',
      volumeNote: volBase > 0 ? `Vol Breakout ${volNeck.toFixed(0)} vs Struktur ${volBase.toFixed(0)}` : null,
      confidenceNote: `LS $${p1.price.toFixed(1)} · Head $${p2.price.toFixed(1)} · RS $${p3.price.toFixed(1)}`,
      confidenceScore: 66 + (broken ? 18 : 6) + Math.min(10, rr * 4),
      qualityFactors: [`Tinggi Head $${height.toFixed(1)}`, `Simetri bahu Δ$${shoulderDiff.toFixed(1)}`, `R:R ${rr.toFixed(1)}x`],
      points: [
        { time: p1.time, price: p1.price, label: 'LS' },
        { time: p2.time, price: p2.price, label: 'Head' },
        { time: p3.time, price: p3.price, label: 'RS' },
      ],
      lines: [
        { fromTime: nl1.time, fromPrice: nl1.price, toTime: sigBar.time, toPrice: neckAtSig, label: 'Neckline', kind: 'SUPPORT' },
        { fromTime: entryBar.time, fromPrice: entryP, toTime: entryBar.time + 1200, toPrice: tpP, label: 'Target H&S', kind: 'PROJECTION' },
      ],
    });
  } else {
    // Inverse H&S: p2 is deepest low
    if (!(p2.price < p1.price - atr * 0.25 && p2.price < p3.price - atr * 0.25)) return null;
    const shoulderDiff = Math.abs(p1.price - p3.price);
    const height = (nl1.price + nl2.price) / 2 - p2.price;
    if (height < atr * 0.9 || shoulderDiff > height * 0.55) return null;
    const slope = (nl2.price - nl1.price) / Math.max(1, nl2.idx - nl1.idx);
    const neckAtSig = nl1.price + slope * (sigIdx - nl1.idx);
    const neckAtPrev = nl1.price + slope * (sigIdx - 1 - nl1.idx);
    const broken = eff.requireCandleClose
      ? sigBar.close > neckAtSig && candles[sigIdx - 1].close <= neckAtPrev + atr * 0.1
      : sigBar.high > neckAtSig;
    const forming = !broken && Math.abs(sigBar.close - neckAtSig) <= atr * 0.9 && sigBar.close > p3.price;
    if (!broken && !forming) return null;

    const entryP = broken ? entryBar.open : sigBar.close;
    const slP = p3.price - eff.slBufferUsd;
    const tpP = neckAtSig + height;
    const volNeck = avgVol(candles, Math.max(0, sigIdx - 2), sigIdx);
    const volBase = avgVol(candles, p1.idx, p3.idx);
    if (eff.useVolumeFilter && broken && volBase > 0 && volNeck < volBase * 0.9) return null;
    const rr = (tpP - entryP) / Math.max(1, entryP - slP);

    return makePattern({
      idSuffix: 'inv-hs',
      patternId: 'INVERSE_HEAD_AND_SHOULDERS',
      patternName: 'Inverse Head and Shoulders',
      videoRef: 'PDF #2 · Chart Reversal',
      direction: 'BUY',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      sigBar,
      entryBar,
      triggerPrice: neckAtSig,
      entryPrice: entryP,
      slPrice: slP,
      tpPrice: tpP,
      slRule: 'Di bawah Right Shoulder',
      tpRule: 'Proyeksi Jarak Head–Neckline ke Atas',
      volumeNote: volBase > 0 ? `Vol Breakout ${volNeck.toFixed(0)} vs Struktur ${volBase.toFixed(0)}` : null,
      confidenceNote: `LS $${p1.price.toFixed(1)} · InvHead $${p2.price.toFixed(1)} · RS $${p3.price.toFixed(1)}`,
      confidenceScore: 66 + (broken ? 18 : 6) + Math.min(10, rr * 4) + (volBase > 0 && volNeck >= volBase ? 4 : 0),
      qualityFactors: [`Kedalaman Inv-Head $${height.toFixed(1)}`, `R:R ${rr.toFixed(1)}x`],
      points: [
        { time: p1.time, price: p1.price, label: 'LS' },
        { time: p2.time, price: p2.price, label: 'Head' },
        { time: p3.time, price: p3.price, label: 'RS' },
      ],
      lines: [
        { fromTime: nl1.time, fromPrice: nl1.price, toTime: sigBar.time, toPrice: neckAtSig, label: 'Neckline', kind: 'RESISTANCE' },
        { fromTime: entryBar.time, fromPrice: entryP, toTime: entryBar.time + 1200, toPrice: tpP, label: 'Target Inv-H&S', kind: 'PROJECTION' },
      ],
    });
  }
}

function detectDoubleTopBottom(
  candles: Candle[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  isBottom: boolean
): DetectedPattern | null {
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;
  const primes = isBottom ? winLows : winHighs;
  const contras = isBottom ? winHighs : winLows;
  if (primes.length < 2) return null;

  const p2 = primes[primes.length - 1];
  const p1 = primes[primes.length - 2];
  if (p2.idx - p1.idx < 4 || sigIdx - p2.idx > 14) return null;

  const mid = contras.find((c) => c.idx > p1.idx && c.idx < p2.idx);
  if (!mid) return null;

  const tol = Math.max(atr * 0.55, p1.price * 0.003);
  if (Math.abs(p1.price - p2.price) > tol) return null;

  if (!isBottom) {
    const height = Math.max(p1.price, p2.price) - mid.price;
    if (height < atr * 0.8) return null;
    const neck = mid.price;
    const broken = eff.requireCandleClose
      ? sigBar.close < neck && candles[sigIdx - 1].close >= neck - atr * 0.08
      : sigBar.low < neck;
    const forming = !broken && Math.abs(sigBar.close - neck) <= atr * 0.8 && sigBar.close < p2.price;
    if (!broken && !forming) return null;

    const entryP = broken ? entryBar.open : sigBar.close;
    const slP = Math.max(p1.price, p2.price) + eff.slBufferUsd;
    const tpP = neck - height;
    return makePattern({
      idSuffix: 'dbl-top',
      patternId: 'DOUBLE_TOP',
      patternName: 'Double Top',
      videoRef: 'PDF #3 · Chart Reversal',
      direction: 'SELL',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      sigBar,
      entryBar,
      triggerPrice: neck,
      entryPrice: entryP,
      slPrice: slP,
      tpPrice: tpP,
      slRule: 'Di atas puncak tertinggi Double Top',
      tpRule: 'Tinggi Puncak–Neckline ke Bawah',
      volumeNote: null,
      confidenceNote: `M-Top @ $${((p1.price + p2.price) / 2).toFixed(1)} · Neck $${neck.toFixed(1)}`,
      confidenceScore: 64 + (broken ? 17 : 5),
      qualityFactors: [`2 Puncak sejajar`, `Tinggi pola $${height.toFixed(1)}`],
      points: [
        { time: p1.time, price: p1.price, label: 'T1' },
        { time: mid.time, price: mid.price, label: 'Neck' },
        { time: p2.time, price: p2.price, label: 'T2' },
      ],
      lines: [
        { fromTime: p1.time, fromPrice: neck, toTime: sigBar.time, toPrice: neck, label: 'Neckline', kind: 'SUPPORT' },
        { fromTime: entryBar.time, fromPrice: entryP, toTime: entryBar.time + 1000, toPrice: tpP, label: 'TP Double Top', kind: 'PROJECTION' },
      ],
    });
  } else {
    const height = mid.price - Math.min(p1.price, p2.price);
    if (height < atr * 0.8) return null;
    const neck = mid.price;
    const broken = eff.requireCandleClose
      ? sigBar.close > neck && candles[sigIdx - 1].close <= neck + atr * 0.08
      : sigBar.high > neck;
    const forming = !broken && Math.abs(sigBar.close - neck) <= atr * 0.8 && sigBar.close > p2.price;
    if (!broken && !forming) return null;

    const entryP = broken ? entryBar.open : sigBar.close;
    const slP = Math.min(p1.price, p2.price) - eff.slBufferUsd;
    const tpP = neck + height;
    return makePattern({
      idSuffix: 'dbl-bot',
      patternId: 'DOUBLE_BOTTOM',
      patternName: 'Double Bottom',
      videoRef: 'PDF #4 · Chart Reversal',
      direction: 'BUY',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      sigBar,
      entryBar,
      triggerPrice: neck,
      entryPrice: entryP,
      slPrice: slP,
      tpPrice: tpP,
      slRule: 'Di bawah dasar terendah Double Bottom',
      tpRule: 'Tinggi Dasar–Neckline ke Atas',
      volumeNote: null,
      confidenceNote: `W-Bottom @ $${((p1.price + p2.price) / 2).toFixed(1)} · Neck $${neck.toFixed(1)}`,
      confidenceScore: 64 + (broken ? 17 : 5),
      qualityFactors: [`2 Dasar sejajar`, `Tinggi pola $${height.toFixed(1)}`],
      points: [
        { time: p1.time, price: p1.price, label: 'B1' },
        { time: mid.time, price: mid.price, label: 'Neck' },
        { time: p2.time, price: p2.price, label: 'B2' },
      ],
      lines: [
        { fromTime: p1.time, fromPrice: neck, toTime: sigBar.time, toPrice: neck, label: 'Neckline', kind: 'RESISTANCE' },
        { fromTime: entryBar.time, fromPrice: entryP, toTime: entryBar.time + 1000, toPrice: tpP, label: 'TP Double Bottom', kind: 'PROJECTION' },
      ],
    });
  }
}

function detectTripleTop(
  candles: Candle[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (winHighs.length < 3 || winLows.length < 2) return null;
  const t3 = winHighs[winHighs.length - 1];
  const t2 = winHighs[winHighs.length - 2];
  const t1 = winHighs[winHighs.length - 3];
  if (t3.idx - t1.idx < 8 || sigIdx - t3.idx > 14) return null;
  const maxT = Math.max(t1.price, t2.price, t3.price);
  const minT = Math.min(t1.price, t2.price, t3.price);
  if (maxT - minT > Math.max(atr * 0.7, maxT * 0.004)) return null;

  const l1 = winLows.find((l) => l.idx > t1.idx && l.idx < t2.idx);
  const l2 = winLows.find((l) => l.idx > t2.idx && l.idx < t3.idx);
  if (!l1 || !l2) return null;
  const support = Math.min(l1.price, l2.price);
  const height = maxT - support;
  if (height < atr * 0.85) return null;

  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;
  const broken = eff.requireCandleClose
    ? sigBar.close < support && candles[sigIdx - 1].close >= support - atr * 0.08
    : sigBar.low < support;
  const forming = !broken && Math.abs(sigBar.close - support) <= atr * 0.8;
  if (!broken && !forming) return null;

  const entryP = broken ? entryBar.open : sigBar.close;
  const slP = t3.price + eff.slBufferUsd;
  const tpP = support - height;
  return makePattern({
    idSuffix: 'tri-top',
    patternId: 'TRIPLE_TOP',
    patternName: 'Triple Top',
    videoRef: 'PDF #5 · Chart Reversal',
    direction: 'SELL',
    phase: broken ? 'TRIGGERED' : 'FORMING',
    sigBar,
    entryBar,
    triggerPrice: support,
    entryPrice: entryP,
    slPrice: slP,
    tpPrice: tpP,
    slRule: 'Di atas puncak ke-3 Triple Top',
    tpRule: 'Jarak Resistance–Support ke Bawah',
    volumeNote: null,
    confidenceNote: `3 Puncak @ $${maxT.toFixed(1)} · Support $${support.toFixed(1)}`,
    confidenceScore: 67 + (broken ? 17 : 5),
    qualityFactors: [`Tiga penolakan sejajar`, `Height $${height.toFixed(1)}`],
    points: [
      { time: t1.time, price: t1.price, label: 'T1' },
      { time: t2.time, price: t2.price, label: 'T2' },
      { time: t3.time, price: t3.price, label: 'T3' },
    ],
    lines: [
      { fromTime: t1.time, fromPrice: maxT, toTime: t3.time, toPrice: maxT, label: 'Triple Resistance', kind: 'RESISTANCE' },
      { fromTime: l1.time, fromPrice: support, toTime: sigBar.time, toPrice: support, label: 'Neckline Support', kind: 'SUPPORT' },
    ],
  });
}

function detectAscendingTriangle(
  candles: Candle[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (winHighs.length < 2 || winLows.length < 2) return null;
  const h2 = winHighs[winHighs.length - 1];
  const h1 = winHighs[winHighs.length - 2];
  const l2 = winLows[winLows.length - 1];
  const l1 = winLows[winLows.length - 2];
  if (Math.abs(h2.price - h1.price) > Math.max(atr * 0.5, h1.price * 0.0025)) return null;
  if (l2.price <= l1.price + atr * 0.25) return null;

  const flatRes = Math.max(h1.price, h2.price);
  const startLow = l1.price;
  const height = flatRes - startLow;
  if (height < atr * 0.9 || l2.idx < h1.idx - 2) return null;

  const slopeSup = (l2.price - l1.price) / Math.max(1, l2.idx - l1.idx);
  const supAtSig = l1.price + slopeSup * (sigIdx - l1.idx);
  if (supAtSig >= flatRes) return null;

  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;
  const broken = eff.requireCandleClose
    ? sigBar.close > flatRes && candles[sigIdx - 1].close <= flatRes + atr * 0.1
    : sigBar.high > flatRes;
  const forming = !broken && Math.abs(sigBar.close - flatRes) <= atr * 0.8 && sigBar.close >= supAtSig;
  if (!broken && !forming) return null;

  const volBreak = avgVol(candles, sigIdx - 1, sigIdx);
  const volBase = avgVol(candles, Math.min(h1.idx, l1.idx), sigIdx - 2);
  if (eff.useVolumeFilter && broken && volBase > 0 && volBreak < volBase * 0.9) return null;

  const entryP = broken ? entryBar.open : sigBar.close;
  const slP = Math.min(l2.price, supAtSig) - eff.slBufferUsd;
  const tpP = flatRes + height;
  return makePattern({
    idSuffix: 'atri',
    patternId: 'ASCENDING_TRIANGLE',
    patternName: 'Ascending Triangle',
    videoRef: 'PDF #6 · Chart Formation',
    direction: 'BUY',
    phase: broken ? 'TRIGGERED' : 'FORMING',
    sigBar,
    entryBar,
    triggerPrice: flatRes,
    entryPrice: entryP,
    slPrice: slP,
    tpPrice: tpP,
    slRule: 'Di bawah Higher Low terakhir',
    tpRule: 'Tinggi Segitiga ke Atas dari Resistance',
    volumeNote: volBase > 0 ? `Vol Breakout ${volBreak.toFixed(0)} vs Basis ${volBase.toFixed(0)}` : null,
    confidenceNote: `Resistance datar $${flatRes.toFixed(1)} · HL naik`,
    confidenceScore: 66 + (broken ? 17 : 5) + (volBase > 0 && volBreak >= volBase * 1.1 ? 5 : 0),
    qualityFactors: [`Resistance datar`, `Higher low menekan naik`],
    points: [
      { time: h1.time, price: h1.price, label: 'R1' },
      { time: l1.time, price: l1.price, label: 'S1' },
      { time: h2.time, price: h2.price, label: 'R2' },
      { time: l2.time, price: l2.price, label: 'S2' },
    ],
    lines: [
      { fromTime: h1.time, fromPrice: flatRes, toTime: sigBar.time, toPrice: flatRes, label: 'Resistance Datar', kind: 'RESISTANCE' },
      { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: supAtSig, label: 'Support Naik', kind: 'SUPPORT' },
    ],
  });
}

function detectSymmetricalTriangle(
  candles: Candle[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (winHighs.length < 2 || winLows.length < 2) return null;
  const h2 = winHighs[winHighs.length - 1];
  const h1 = winHighs[winHighs.length - 2];
  const l2 = winLows[winLows.length - 1];
  const l1 = winLows[winLows.length - 2];
  if (h2.price >= h1.price - atr * 0.2 || l2.price <= l1.price + atr * 0.2) return null;

  const slopeRes = (h2.price - h1.price) / Math.max(1, h2.idx - h1.idx);
  const slopeSup = (l2.price - l1.price) / Math.max(1, l2.idx - l1.idx);
  const resAtSig = h1.price + slopeRes * (sigIdx - h1.idx);
  const supAtSig = l1.price + slopeSup * (sigIdx - l1.idx);
  if (resAtSig <= supAtSig + atr * 0.15) return null;

  const height = Math.max(h1.price, h2.price) - Math.min(l1.price, l2.price);
  if (height < atr * 1.0) return null;

  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;
  const upBreak = eff.requireCandleClose
    ? sigBar.close > resAtSig && candles[sigIdx - 1].close <= resAtSig + atr * 0.08
    : sigBar.high > resAtSig;
  const dnBreak = eff.requireCandleClose
    ? sigBar.close < supAtSig && candles[sigIdx - 1].close >= supAtSig - atr * 0.08
    : sigBar.low < supAtSig;

  if (!upBreak && !dnBreak && Math.abs(sigBar.close - (resAtSig + supAtSig) / 2) > height * 0.55) {
    return null;
  }

  const volBreak = avgVol(candles, sigIdx - 1, sigIdx);
  const volBase = avgVol(candles, Math.min(h1.idx, l1.idx), sigIdx - 2);
  if (eff.useVolumeFilter && (upBreak || dnBreak) && volBase > 0 && volBreak < volBase * 0.88) return null;

  const dir: TradeSide = dnBreak ? 'SELL' : 'BUY';
  const trig = dir === 'BUY' ? resAtSig : supAtSig;
  const entryP = upBreak || dnBreak ? entryBar.open : sigBar.close;
  const slP = dir === 'BUY' ? supAtSig - eff.slBufferUsd : resAtSig + eff.slBufferUsd;
  const tpP = dir === 'BUY' ? resAtSig + height : supAtSig - height;

  return makePattern({
    idSuffix: 'sym-tri',
    patternId: 'SYMMETRICAL_TRIANGLE',
    patternName: 'Symmetrical Triangle',
    videoRef: 'PDF #7 · Chart Formation',
    direction: dir,
    phase: upBreak || dnBreak ? 'TRIGGERED' : 'FORMING',
    sigBar,
    entryBar,
    triggerPrice: trig,
    entryPrice: entryP,
    slPrice: slP,
    tpPrice: tpP,
    slRule: 'Di sisi berlawanan batas segitiga',
    tpRule: 'Tinggi Segitiga Terlebar searah Breakout',
    volumeNote: volBase > 0 ? `Vol Breakout ${volBreak.toFixed(0)} vs Basis ${volBase.toFixed(0)}` : null,
    confidenceNote: `Kompresi simetris LH/HL · Lebar $${height.toFixed(1)}`,
    confidenceScore: 62 + (upBreak || dnBreak ? 19 : 4) + (volBase > 0 && volBreak >= volBase * 1.1 ? 4 : 0),
    qualityFactors: [`Lower highs & higher lows`, `Lebar awal $${height.toFixed(1)}`],
    points: [
      { time: h1.time, price: h1.price, label: 'H1' },
      { time: l1.time, price: l1.price, label: 'L1' },
      { time: h2.time, price: h2.price, label: 'H2' },
      { time: l2.time, price: l2.price, label: 'L2' },
    ],
    lines: [
      { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: resAtSig, label: 'Upper', kind: 'RESISTANCE' },
      { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: supAtSig, label: 'Lower', kind: 'SUPPORT' },
    ],
  });
}

function detectRectangleChannelOrBroadening(
  candles: Candle[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  enabled: Set<PatternId>
): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  if (winHighs.length < 2 || winLows.length < 2) return out;
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  const h2 = winHighs[winHighs.length - 1];
  const h1 = winHighs[winHighs.length - 2];
  const l2 = winLows[winLows.length - 1];
  const l1 = winLows[winLows.length - 2];

  // #8 Rectangle Consolidation
  if (enabled.has('RECTANGLE_CONSOLIDATION')) {
    const resDiff = Math.abs(h2.price - h1.price);
    const supDiff = Math.abs(l2.price - l1.price);
    const top = Math.max(h1.price, h2.price);
    const bot = Math.min(l1.price, l2.price);
    const height = top - bot;
    if (height >= atr * 0.85 && resDiff <= Math.max(atr * 0.45, top * 0.0025) && supDiff <= Math.max(atr * 0.45, bot * 0.0025)) {
      const upBreak = eff.requireCandleClose ? sigBar.close > top : sigBar.high > top;
      const dnBreak = eff.requireCandleClose ? sigBar.close < bot : sigBar.low < bot;
      const inside = sigBar.close <= top && sigBar.close >= bot;
      if (upBreak || dnBreak || inside) {
        const dir: TradeSide = dnBreak ? 'SELL' : 'BUY';
        const entryP = upBreak || dnBreak ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'rect',
            patternId: 'RECTANGLE_CONSOLIDATION',
            patternName: 'Rectangle Consolidation',
            videoRef: 'PDF #8 · Chart Formation',
            direction: dir,
            phase: upBreak || dnBreak ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: dir === 'BUY' ? top : bot,
            entryPrice: entryP,
            slPrice: dir === 'BUY' ? bot - eff.slBufferUsd : top + eff.slBufferUsd,
            tpPrice: dir === 'BUY' ? top + height : bot - height,
            slRule: 'Di sisi berlawanan range kotak',
            tpRule: 'Proyeksi Tinggi Rectangle searah Breakout',
            volumeNote: null,
            confidenceNote: `Box [$${bot.toFixed(1)} – $${top.toFixed(1)}]`,
            confidenceScore: 62 + (upBreak || dnBreak ? 17 : 3),
            qualityFactors: [`Support & Resistance mendatar`, `Tinggi kotak $${height.toFixed(1)}`],
            points: [
              { time: h1.time, price: h1.price, label: 'R1' },
              { time: l1.time, price: l1.price, label: 'S1' },
              { time: h2.time, price: h2.price, label: 'R2' },
              { time: l2.time, price: l2.price, label: 'S2' },
            ],
            lines: [
              { fromTime: h1.time, fromPrice: top, toTime: sigBar.time, toPrice: top, label: 'Box Top', kind: 'RESISTANCE' },
              { fromTime: l1.time, fromPrice: bot, toTime: sigBar.time, toPrice: bot, label: 'Box Bot', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  // #11 Broadening Top & #12 Broadening Bottom (Megaphone)
  if ((enabled.has('BROADENING_TOP') || enabled.has('BROADENING_BOTTOM')) && h2.price > h1.price + atr * 0.25 && l2.price < l1.price - atr * 0.25) {
    const slopeTop = (h2.price - h1.price) / Math.max(1, h2.idx - h1.idx);
    const slopeBot = (l2.price - l1.price) / Math.max(1, l2.idx - l1.idx);
    const topSig = h1.price + slopeTop * (sigIdx - h1.idx);
    const botSig = l1.price + slopeBot * (sigIdx - l1.idx);
    const width = topSig - botSig;
    if (width > atr * 1.2) {
      const upBreak = sigBar.close > topSig;
      const dnBreak = sigBar.close < botSig;
      if (enabled.has('BROADENING_TOP') && (dnBreak || isUptrend(candles, h1.idx, atr, 8, 0.5))) {
        const entryP = dnBreak ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'broad-top',
            patternId: 'BROADENING_TOP',
            patternName: 'Broadening Top',
            videoRef: 'PDF #11 · Chart Formation',
            direction: upBreak ? 'BUY' : 'SELL',
            phase: dnBreak || upBreak ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: dnBreak ? botSig : upBreak ? topSig : botSig,
            entryPrice: entryP,
            slPrice: dnBreak ? h2.price + eff.slBufferUsd : l2.price - eff.slBufferUsd,
            tpPrice: dnBreak ? botSig - width * 0.75 : topSig + width * 0.75,
            slRule: 'Di atas/bawah ekstrem terakhir megaphone',
            tpRule: 'Kedalaman Swing Terakhir Megaphone',
            volumeNote: null,
            confidenceNote: `Megaphone melebar · Lebar $${width.toFixed(1)}`,
            confidenceScore: 60 + (dnBreak || upBreak ? 16 : 3),
            qualityFactors: [`Higher highs & lower lows melebar`],
            points: [
              { time: h1.time, price: h1.price, label: 'H1' },
              { time: l1.time, price: l1.price, label: 'L1' },
              { time: h2.time, price: h2.price, label: 'H2' },
              { time: l2.time, price: l2.price, label: 'L2' },
            ],
            lines: [
              { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: topSig, label: 'Upper Exp', kind: 'RESISTANCE' },
              { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: botSig, label: 'Lower Exp', kind: 'SUPPORT' },
            ],
          })
        );
      }
      if (enabled.has('BROADENING_BOTTOM') && (upBreak || isDowntrend(candles, l1.idx, atr, 8, 0.5))) {
        const entryP = upBreak ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'broad-bot',
            patternId: 'BROADENING_BOTTOM',
            patternName: 'Broadening Bottom',
            videoRef: 'PDF #12 · Chart Formation',
            direction: 'BUY',
            phase: upBreak ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: topSig,
            entryPrice: entryP,
            slPrice: l2.price - eff.slBufferUsd,
            tpPrice: topSig + width * 0.75,
            slRule: 'Di bawah swing low terakhir megaphone',
            tpRule: 'Lebar Struktur ke Atas',
            volumeNote: null,
            confidenceNote: `Broadening Bottom pasca-downtrend`,
            confidenceScore: 60 + (upBreak ? 17 : 3),
            qualityFactors: [`Megaphone di dasar penurunan`],
            points: [
              { time: l1.time, price: l1.price, label: 'L1' },
              { time: h1.time, price: h1.price, label: 'H1' },
              { time: l2.time, price: l2.price, label: 'L2' },
              { time: h2.time, price: h2.price, label: 'H2' },
            ],
            lines: [
              { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: topSig, label: 'Breakout R', kind: 'RESISTANCE' },
              { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: botSig, label: 'Base L', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  // #23 Ascending Channel & #24 Descending Channel
  if (enabled.has('ASCENDING_CHANNEL') && h2.price > h1.price + atr * 0.25 && l2.price > l1.price + atr * 0.25) {
    const sTop = (h2.price - h1.price) / Math.max(1, h2.idx - h1.idx);
    const sBot = (l2.price - l1.price) / Math.max(1, l2.idx - l1.idx);
    if (sTop > 0 && sBot > 0 && Math.abs(sTop - sBot) <= Math.max(sTop, sBot) * 0.65) {
      const topSig = h1.price + sTop * (sigIdx - h1.idx);
      const botSig = l1.price + sBot * (sigIdx - l1.idx);
      const width = topSig - botSig;
      if (width > atr * 0.9) {
        const upBreak = sigBar.close > topSig;
        const dnBreak = sigBar.close < botSig;
        const dir: TradeSide = dnBreak ? 'SELL' : 'BUY';
        const entryP = upBreak || dnBreak ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'asc-chan',
            patternId: 'ASCENDING_CHANNEL',
            patternName: 'Ascending Channel',
            videoRef: 'PDF #23 · Channel',
            direction: dir,
            phase: upBreak || dnBreak ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: dnBreak ? botSig : topSig,
            entryPrice: entryP,
            slPrice: dir === 'BUY' ? botSig - eff.slBufferUsd : topSig + eff.slBufferUsd,
            tpPrice: dir === 'BUY' ? topSig + width : botSig - width,
            slRule: 'Di luar batas kanal berlawanan',
            tpRule: 'Lebar Kanal searah Breakout / Sisi Atas Kanal',
            volumeNote: null,
            confidenceNote: `Kanal Naik Paralel · Lebar $${width.toFixed(1)}`,
            confidenceScore: 61 + (upBreak || dnBreak ? 16 : 3),
            qualityFactors: [`Higher highs & higher lows paralel`],
            points: [
              { time: l1.time, price: l1.price, label: 'S1' },
              { time: h1.time, price: h1.price, label: 'R1' },
              { time: l2.time, price: l2.price, label: 'S2' },
              { time: h2.time, price: h2.price, label: 'R2' },
            ],
            lines: [
              { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: topSig, label: 'Channel Upper', kind: 'RESISTANCE' },
              { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: botSig, label: 'Channel Lower', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  if (enabled.has('DESCENDING_CHANNEL') && h2.price < h1.price - atr * 0.25 && l2.price < l1.price - atr * 0.25) {
    const sTop = (h2.price - h1.price) / Math.max(1, h2.idx - h1.idx);
    const sBot = (l2.price - l1.price) / Math.max(1, l2.idx - l1.idx);
    if (sTop < 0 && sBot < 0 && Math.abs(sTop - sBot) <= Math.max(Math.abs(sTop), Math.abs(sBot)) * 0.65) {
      const topSig = h1.price + sTop * (sigIdx - h1.idx);
      const botSig = l1.price + sBot * (sigIdx - l1.idx);
      const width = topSig - botSig;
      if (width > atr * 0.9) {
        const dnBreak = sigBar.close < botSig;
        const rejectTop = isBear(sigBar) && sigBar.high >= topSig - atr * 0.25 && sigBar.close < topSig;
        const trig = dnBreak || rejectTop;
        const entryP = trig ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'desc-chan',
            patternId: 'DESCENDING_CHANNEL',
            patternName: 'Descending Channel',
            videoRef: 'PDF #24 · Channel',
            direction: 'SELL',
            phase: trig ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: dnBreak ? botSig : topSig,
            entryPrice: entryP,
            slPrice: topSig + eff.slBufferUsd,
            tpPrice: botSig - (dnBreak ? width * 0.8 : 0),
            slRule: 'Di atas resistance kanal turun',
            tpRule: 'Sisi bawah kanal / lebar kanal',
            volumeNote: null,
            confidenceNote: `Kanal Turun Paralel · Lebar $${width.toFixed(1)}`,
            confidenceScore: 61 + (trig ? 16 : 3),
            qualityFactors: [`Lower highs & lower lows paralel`],
            points: [
              { time: h1.time, price: h1.price, label: 'R1' },
              { time: l1.time, price: l1.price, label: 'S1' },
              { time: h2.time, price: h2.price, label: 'R2' },
              { time: l2.time, price: l2.price, label: 'S2' },
            ],
            lines: [
              { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: topSig, label: 'Channel Upper', kind: 'RESISTANCE' },
              { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: botSig, label: 'Channel Lower', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  return out;
}

function detectDiamondAndIslandAndVPipeBump123(
  candles: Candle[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  enabled: Set<PatternId>
): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  if (sigIdx < 16) return out;
  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  // #9 Diamond Top & #10 Diamond Bottom (expanding then contracting range over ~14 bars)
  if (enabled.has('DIAMOND_TOP') || enabled.has('DIAMOND_BOTTOM')) {
    const dStart = Math.max(0, sigIdx - 15);
    const mid = Math.floor((dStart + sigIdx - 1) / 2);
    const earlyHi = localSwingHigh(candles, dStart, dStart + 4);
    const earlyLo = localSwingLow(candles, dStart, dStart + 4);
    const midHi = localSwingHigh(candles, mid - 2, mid + 2);
    const midLo = localSwingLow(candles, mid - 2, mid + 2);
    const lateHi = localSwingHigh(candles, sigIdx - 4, sigIdx - 1);
    const lateLo = localSwingLow(candles, sigIdx - 4, sigIdx - 1);
    const width = midHi.price - midLo.price;

    if (
      width >= atr * 1.4 &&
      midHi.price > earlyHi.price + atr * 0.15 &&
      midLo.price < earlyLo.price - atr * 0.15 &&
      lateHi.price < midHi.price - atr * 0.15 &&
      lateLo.price > midLo.price + atr * 0.15
    ) {
      if (enabled.has('DIAMOND_TOP') && isUptrend(candles, dStart, atr, 8, 0.4)) {
        const broken = sigBar.close < lateLo.price;
        const entryP = broken ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'dia-top',
            patternId: 'DIAMOND_TOP',
            patternName: 'Diamond Top',
            videoRef: 'PDF #9 · Chart Reversal',
            direction: 'SELL',
            phase: broken ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: lateLo.price,
            entryPrice: entryP,
            slPrice: midHi.price + eff.slBufferUsd,
            tpPrice: lateLo.price - width,
            slRule: 'Di atas puncak diamond',
            tpRule: 'Lebar Vertikal Diamond ke Bawah',
            volumeNote: null,
            confidenceNote: `Melebar lalu menyempit di puncak · Lebar $${width.toFixed(1)}`,
            confidenceScore: 65 + (broken ? 17 : 4),
            qualityFactors: [`Struktur wajik puncak`, `Width $${width.toFixed(1)}`],
            points: [
              { time: candles[midHi.idx].time, price: midHi.price, label: 'Max' },
              { time: candles[midLo.idx].time, price: midLo.price, label: 'Min' },
              { time: candles[lateLo.idx].time, price: lateLo.price, label: 'Exit' },
            ],
            lines: [
              { fromTime: candles[earlyHi.idx].time, fromPrice: earlyHi.price, toTime: candles[midHi.idx].time, toPrice: midHi.price, kind: 'PATTERN' },
              { fromTime: candles[midHi.idx].time, fromPrice: midHi.price, toTime: sigBar.time, toPrice: lateHi.price, kind: 'RESISTANCE' },
              { fromTime: candles[midLo.idx].time, fromPrice: midLo.price, toTime: sigBar.time, toPrice: lateLo.price, kind: 'SUPPORT' },
            ],
          })
        );
      }
      if (enabled.has('DIAMOND_BOTTOM') && isDowntrend(candles, dStart, atr, 8, 0.4)) {
        const broken = sigBar.close > lateHi.price;
        const entryP = broken ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'dia-bot',
            patternId: 'DIAMOND_BOTTOM',
            patternName: 'Diamond Bottom',
            videoRef: 'PDF #10 · Chart Reversal',
            direction: 'BUY',
            phase: broken ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: lateHi.price,
            entryPrice: entryP,
            slPrice: midLo.price - eff.slBufferUsd,
            tpPrice: lateHi.price + width,
            slRule: 'Di bawah dasar diamond',
            tpRule: 'Lebar Vertikal Diamond ke Atas',
            volumeNote: null,
            confidenceNote: `Melebar lalu menyempit di dasar · Lebar $${width.toFixed(1)}`,
            confidenceScore: 65 + (broken ? 17 : 4),
            qualityFactors: [`Struktur wajik dasar`, `Width $${width.toFixed(1)}`],
            points: [
              { time: candles[midLo.idx].time, price: midLo.price, label: 'Min' },
              { time: candles[midHi.idx].time, price: midHi.price, label: 'Max' },
              { time: candles[lateHi.idx].time, price: lateHi.price, label: 'Exit' },
            ],
            lines: [
              { fromTime: candles[midHi.idx].time, fromPrice: midHi.price, toTime: sigBar.time, toPrice: lateHi.price, kind: 'RESISTANCE' },
              { fromTime: candles[midLo.idx].time, fromPrice: midLo.price, toTime: sigBar.time, toPrice: lateLo.price, kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  // #13 Island Reversal Top & #14 Island Reversal Bottom
  // Accepts true gap OR sharp crypto impulse separation isolating 2..5 bar cluster
  for (const clLen of [2, 3, 4]) {
    const clEnd = sigIdx - 1;
    const clStart = clEnd - clLen + 1;
    if (clStart < 4) continue;
    const beforeBar = candles[clStart - 1];
    const clHi = localSwingHigh(candles, clStart, clEnd);
    const clLo = localSwingLow(candles, clStart, clEnd);

    if (enabled.has('ISLAND_REVERSAL_TOP')) {
      const upImpulse = beforeBar.close - beforeBar.open >= atr * 0.5 || clLo.price > beforeBar.high;
      const downBreak = isBear(sigBar) && (sigBar.high < clLo.price || sigBar.close < clLo.price - atr * 0.25);
      if (upImpulse && downBreak && clHi.price > beforeBar.high && isUptrend(candles, clStart - 1, atr, 6, 0.5)) {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'isl-top',
            patternId: 'ISLAND_REVERSAL_TOP',
            patternName: 'Island Reversal Top',
            videoRef: 'PDF #13 · Chart Reversal',
            direction: 'SELL',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: clLo.price,
            entryPrice: entryP,
            slPrice: clHi.price + eff.slBufferUsd,
            tpPrice: entryP - Math.max(atr * 2.2, (clHi.price - entryP) * eff.fallbackRiskReward),
            slRule: 'Di atas cluster puncak Island',
            tpRule: 'Basis kenaikan / RR 1:2',
            volumeNote: null,
            confidenceNote: `Cluster puncak terisolasi (${clLen} bar) @ $${clHi.price.toFixed(1)}`,
            confidenceScore: 76,
            qualityFactors: [`Cluster puncak terisolasi`, `Breakdown impulsif`],
            points: [
              { time: candles[clHi.idx].time, price: clHi.price, label: 'Island Peak' },
              { time: sigBar.time, price: sigBar.close, label: 'Break' },
            ],
            lines: [
              { fromTime: candles[clStart].time, fromPrice: clLo.price, toTime: sigBar.time, toPrice: clLo.price, label: 'Island Floor', kind: 'SUPPORT' },
            ],
          })
        );
        break;
      }
    }

    if (enabled.has('ISLAND_REVERSAL_BOTTOM')) {
      const downImpulse = beforeBar.open - beforeBar.close >= atr * 0.5 || clHi.price < beforeBar.low;
      const upBreak = isBull(sigBar) && (sigBar.low > clHi.price || sigBar.close > clHi.price + atr * 0.25);
      if (downImpulse && upBreak && clLo.price < beforeBar.low && isDowntrend(candles, clStart - 1, atr, 6, 0.5)) {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'isl-bot',
            patternId: 'ISLAND_REVERSAL_BOTTOM',
            patternName: 'Island Reversal Bottom',
            videoRef: 'PDF #14 · Chart Reversal',
            direction: 'BUY',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: clHi.price,
            entryPrice: entryP,
            slPrice: clLo.price - eff.slBufferUsd,
            tpPrice: entryP + Math.max(atr * 2.2, (entryP - clLo.price) * eff.fallbackRiskReward),
            slRule: 'Di bawah cluster dasar Island',
            tpRule: 'Resistance sebelum jatuh / RR 1:2',
            volumeNote: null,
            confidenceNote: `Cluster dasar terisolasi (${clLen} bar) @ $${clLo.price.toFixed(1)}`,
            confidenceScore: 76,
            qualityFactors: [`Cluster dasar terisolasi`, `Breakout naik impulsif`],
            points: [
              { time: candles[clLo.idx].time, price: clLo.price, label: 'Island Base' },
              { time: sigBar.time, price: sigBar.close, label: 'Break' },
            ],
            lines: [
              { fromTime: candles[clStart].time, fromPrice: clHi.price, toTime: sigBar.time, toPrice: clHi.price, label: 'Island Cap', kind: 'RESISTANCE' },
            ],
          })
        );
        break;
      }
    }
  }

  // #15 V-Bottom & #16 V-Top
  if (enabled.has('V_BOTTOM_REVERSAL') && sigIdx >= 12) {
    const lowP = localSwingLow(candles, sigIdx - 7, sigIdx - 2);
    const leftHi = localSwingHigh(candles, Math.max(0, lowP.idx - 6), lowP.idx);
    const drop = leftHi.price - lowP.price;
    const bounce = sigBar.close - lowP.price;
    if (drop >= atr * 2.0 && bounce >= drop * 0.65 && isBull(sigBar) && candles[sigIdx - 1].close >= lowP.price) {
      const volV = avgVol(candles, lowP.idx, sigIdx);
      const volPre = avgVol(candles, Math.max(0, lowP.idx - 6), lowP.idx);
      if (eff.useVolumeFilter && volPre > 0 && volV < volPre * 0.9) {
        // insufficient rebound volume
      } else {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'v-bot',
            patternId: 'V_BOTTOM_REVERSAL',
            patternName: 'V-Bottom Reversal',
            videoRef: 'PDF #15 · Chart Reversal',
            direction: 'BUY',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: sigBar.close,
            entryPrice: entryP,
            slPrice: lowP.price - eff.slBufferUsd,
            tpPrice: Math.max(leftHi.price, entryP + drop * 0.8),
            slRule: 'Di bawah titik dasar V',
            tpRule: 'Swing High sebelum jatuh / RR 1:2',
            volumeNote: volPre > 0 ? `Vol Pantulan ${volV.toFixed(0)} vs Pre ${volPre.toFixed(0)}` : null,
            confidenceNote: `Drop $${drop.toFixed(1)} dibalas cepat +$${bounce.toFixed(1)}`,
            confidenceScore: 73 + (volV > volPre ? 7 : 0),
            qualityFactors: [`Reversal V tajam`, `Recovery ${(bounce / drop * 100).toFixed(0)}%`],
            points: [
              { time: candles[leftHi.idx].time, price: leftHi.price, label: 'Pre-V' },
              { time: candles[lowP.idx].time, price: lowP.price, label: 'V-Low' },
              { time: sigBar.time, price: sigBar.close, label: 'Bounce' },
            ],
            lines: [
              { fromTime: candles[leftHi.idx].time, fromPrice: leftHi.price, toTime: candles[lowP.idx].time, toPrice: lowP.price, kind: 'PATTERN' },
              { fromTime: candles[lowP.idx].time, fromPrice: lowP.price, toTime: sigBar.time, toPrice: sigBar.close, kind: 'PATTERN' },
            ],
          })
        );
      }
    }
  }

  if (enabled.has('V_TOP_REVERSAL') && sigIdx >= 12) {
    const hiP = localSwingHigh(candles, sigIdx - 7, sigIdx - 2);
    const leftLo = localSwingLow(candles, Math.max(0, hiP.idx - 6), hiP.idx);
    const surge = hiP.price - leftLo.price;
    const dump = hiP.price - sigBar.close;
    const volV = avgVol(candles, hiP.idx, sigIdx);
    const volPre = avgVol(candles, Math.max(0, hiP.idx - 6), hiP.idx);
    if (
      surge >= atr * 2.0 &&
      dump >= surge * 0.65 &&
      isBear(sigBar) &&
      candles[sigIdx - 1].close <= hiP.price &&
      (!eff.useVolumeFilter || volPre <= 0 || volV >= volPre * 0.9)
    ) {
      const entryP = entryBar.open;
      out.push(
        makePattern({
          idSuffix: 'v-top',
          patternId: 'V_TOP_REVERSAL',
          patternName: 'V-Top Reversal',
          videoRef: 'PDF #16 · Chart Reversal',
          direction: 'SELL',
          phase: 'TRIGGERED',
          sigBar,
          entryBar,
          triggerPrice: sigBar.close,
          entryPrice: entryP,
          slPrice: hiP.price + eff.slBufferUsd,
          tpPrice: Math.min(leftLo.price, entryP - surge * 0.8),
          slRule: 'Di atas puncak tertinggi V',
          tpRule: 'Dasar dorongan naik / RR 1:2',
          volumeNote: volPre > 0 ? `Vol Jual ${volV.toFixed(0)} vs Pre ${volPre.toFixed(0)}` : null,
          confidenceNote: `Reli $${surge.toFixed(1)} langsung dibalas turun -$${dump.toFixed(1)}`,
          confidenceScore: 73 + (volV > volPre ? 7 : 0),
          qualityFactors: [`Reversal V terbalik`, `Drop ${(dump / surge * 100).toFixed(0)}%`],
          points: [
            { time: candles[leftLo.idx].time, price: leftLo.price, label: 'Pre-V' },
            { time: candles[hiP.idx].time, price: hiP.price, label: 'V-High' },
            { time: sigBar.time, price: sigBar.close, label: 'Drop' },
          ],
          lines: [
            { fromTime: candles[leftLo.idx].time, fromPrice: leftLo.price, toTime: candles[hiP.idx].time, toPrice: hiP.price, kind: 'PATTERN' },
            { fromTime: candles[hiP.idx].time, fromPrice: hiP.price, toTime: sigBar.time, toPrice: sigBar.close, kind: 'PATTERN' },
          ],
        })
      );
    }
  }

  // #17 Pipe Top & #18 Pipe Bottom
  if (sigIdx >= 10) {
    const b1 = candles[sigIdx - 2];
    const b2 = prevBar;
    const avgPrevRng =
      (barRange(candles[sigIdx - 3]) + barRange(candles[sigIdx - 4]) + barRange(candles[sigIdx - 5])) / 3;

    if (
      enabled.has('PIPE_TOP') &&
      barRange(b1) >= Math.max(atr * 1.15, avgPrevRng * 1.25) &&
      barRange(b2) >= Math.max(atr * 1.15, avgPrevRng * 1.25) &&
      Math.abs(b1.high - b2.high) <= atr * 0.35 &&
      isUptrend(candles, sigIdx - 3, atr, 6, 0.4)
    ) {
      const pipeLo = Math.min(b1.low, b2.low);
      const pipeHi = Math.max(b1.high, b2.high);
      const pipeHeight = pipeHi - pipeLo;
      const broken = sigBar.close < pipeLo;
      const entryP = broken ? entryBar.open : sigBar.close;
      out.push(
        makePattern({
          idSuffix: 'pipe-top',
          patternId: 'PIPE_TOP',
          patternName: 'Pipe Top',
          videoRef: 'PDF #17 · Chart Reversal',
          direction: 'SELL',
          phase: broken ? 'TRIGGERED' : 'FORMING',
          sigBar,
          entryBar,
          triggerPrice: pipeLo,
          entryPrice: entryP,
          slPrice: pipeHi + eff.slBufferUsd,
          tpPrice: pipeLo - pipeHeight,
          slRule: 'Di atas puncak spike Pipe Top',
          tpRule: 'Tinggi Spike Pipe Top ke Bawah',
          volumeNote: null,
          confidenceNote: `2 Spike Puncak sejajar @ $${pipeHi.toFixed(1)}`,
          confidenceScore: broken ? 79 : 60,
          qualityFactors: [`Dual high spike`, `Height $${pipeHeight.toFixed(1)}`],
          points: [
            { time: b1.time, price: b1.high, label: 'Pipe1' },
            { time: b2.time, price: b2.high, label: 'Pipe2' },
          ],
          lines: [
            { fromTime: b1.time, fromPrice: pipeLo, toTime: sigBar.time, toPrice: pipeLo, label: 'Pipe Low', kind: 'SUPPORT' },
          ],
        })
      );
    }

    if (
      enabled.has('PIPE_BOTTOM') &&
      barRange(b1) >= Math.max(atr * 1.15, avgPrevRng * 1.25) &&
      barRange(b2) >= Math.max(atr * 1.15, avgPrevRng * 1.25) &&
      Math.abs(b1.low - b2.low) <= atr * 0.35 &&
      isDowntrend(candles, sigIdx - 3, atr, 6, 0.4)
    ) {
      const pipeLo = Math.min(b1.low, b2.low);
      const pipeHi = Math.max(b1.high, b2.high);
      const pipeHeight = pipeHi - pipeLo;
      const broken = sigBar.close > pipeHi;
      const entryP = broken ? entryBar.open : sigBar.close;
      out.push(
        makePattern({
          idSuffix: 'pipe-bot',
          patternId: 'PIPE_BOTTOM',
          patternName: 'Pipe Bottom',
          videoRef: 'PDF #18 · Chart Reversal',
          direction: 'BUY',
          phase: broken ? 'TRIGGERED' : 'FORMING',
          sigBar,
          entryBar,
          triggerPrice: pipeHi,
          entryPrice: entryP,
          slPrice: pipeLo - eff.slBufferUsd,
          tpPrice: pipeHi + pipeHeight,
          slRule: 'Di bawah dasar spike Pipe Bottom',
          tpRule: 'Tinggi Spike Pipe Bottom ke Atas',
          volumeNote: null,
          confidenceNote: `2 Spike Dasar sejajar @ $${pipeLo.toFixed(1)}`,
          confidenceScore: broken ? 79 : 60,
          qualityFactors: [`Dual low spike`, `Height $${pipeHeight.toFixed(1)}`],
          points: [
            { time: b1.time, price: b1.low, label: 'Pipe1' },
            { time: b2.time, price: b2.low, label: 'Pipe2' },
          ],
          lines: [
            { fromTime: b1.time, fromPrice: pipeHi, toTime: sigBar.time, toPrice: pipeHi, label: 'Pipe High', kind: 'RESISTANCE' },
          ],
        })
      );
    }
  }

  // #19 Bump-and-Run Top & #20 Bump-and-Run Bottom
  if (sigIdx >= 22) {
    const leadStart = Math.max(0, sigIdx - 20);
    const leadEnd = sigIdx - 10;
    const bumpStart = leadEnd + 1;
    const leadPts: { idx: number; price: number }[] = [];
    for (let i = leadStart; i <= leadEnd; i++) {
      leadPts.push({ idx: i, price: candles[i].close });
    }
    const leadFit = fitLine(leadPts);
    const leadProjected = leadFit.slope * sigIdx + leadFit.intercept;

    if (enabled.has('BUMP_AND_RUN_TOP') && leadFit.slope > 0.05) {
      const bumpPeak = localSwingHigh(candles, bumpStart, sigIdx - 1);
      const excess = bumpPeak.price - (leadFit.slope * bumpPeak.idx + leadFit.intercept);
      if (excess >= atr * 1.4 && sigBar.close < leadProjected && prevBar.close >= leadFit.slope * (sigIdx - 1) + leadFit.intercept - atr * 0.1) {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'barr-top',
            patternId: 'BUMP_AND_RUN_TOP',
            patternName: 'Bump-and-Run Reversal Top',
            videoRef: 'PDF #19 · Chart Reversal',
            direction: 'SELL',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: leadProjected,
            entryPrice: entryP,
            slPrice: bumpPeak.price + eff.slBufferUsd,
            tpPrice: Math.min(candles[leadStart].low, entryP - excess),
            slRule: 'Di atas puncak Bump',
            tpRule: 'Area Awal Trendline Lead-In',
            volumeNote: null,
            confidenceNote: `Lead-in patah di $${leadProjected.toFixed(1)} usai Bump +$${excess.toFixed(1)}`,
            confidenceScore: 78,
            qualityFactors: [`Akselerasi bump curam`, `Breakdown trendline lead-in`],
            points: [
              { time: candles[leadStart].time, price: candles[leadStart].low, label: 'Lead-in' },
              { time: candles[bumpPeak.idx].time, price: bumpPeak.price, label: 'Bump' },
              { time: sigBar.time, price: sigBar.close, label: 'Run' },
            ],
            lines: [
              { fromTime: candles[leadStart].time, fromPrice: leadFit.slope * leadStart + leadFit.intercept, toTime: sigBar.time, toPrice: leadProjected, label: 'Lead-in Line', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }

    if (enabled.has('BUMP_AND_RUN_BOTTOM') && leadFit.slope < -0.05) {
      const bumpTrough = localSwingLow(candles, bumpStart, sigIdx - 1);
      const excess = leadFit.slope * bumpTrough.idx + leadFit.intercept - bumpTrough.price;
      if (excess >= atr * 1.4 && sigBar.close > leadProjected && prevBar.close <= leadFit.slope * (sigIdx - 1) + leadFit.intercept + atr * 0.1) {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'barr-bot',
            patternId: 'BUMP_AND_RUN_BOTTOM',
            patternName: 'Bump-and-Run Reversal Bottom',
            videoRef: 'PDF #20 · Chart Reversal',
            direction: 'BUY',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: leadProjected,
            entryPrice: entryP,
            slPrice: bumpTrough.price - eff.slBufferUsd,
            tpPrice: Math.max(candles[leadStart].high, entryP + excess),
            slRule: 'Di bawah dasar Bump',
            tpRule: 'Area Awal Trendline Lead-In',
            volumeNote: null,
            confidenceNote: `Trendline lead-in tembus naik $${leadProjected.toFixed(1)}`,
            confidenceScore: 78,
            qualityFactors: [`Panic bump selesai`, `Breakout trendline lead-in`],
            points: [
              { time: candles[leadStart].time, price: candles[leadStart].high, label: 'Lead-in' },
              { time: candles[bumpTrough.idx].time, price: bumpTrough.price, label: 'Bump' },
              { time: sigBar.time, price: sigBar.close, label: 'Run' },
            ],
            lines: [
              { fromTime: candles[leadStart].time, fromPrice: leadFit.slope * leadStart + leadFit.intercept, toTime: sigBar.time, toPrice: leadProjected, label: 'Lead-in Line', kind: 'RESISTANCE' },
            ],
          })
        );
      }
    }
  }

  // #21 1-2-3 Top & #22 1-2-3 Bottom Reversal
  if (enabled.has('ONE_TWO_THREE_TOP') && winHighs.length >= 2 && winLows.length >= 1) {
    const p3 = winHighs[winHighs.length - 1];
    const p1 = winHighs[winHighs.length - 2];
    const p2 = winLows.find((l) => l.idx > p1.idx && l.idx < p3.idx);
    if (p2 && p3.price < p1.price - atr * 0.15 && p1.price - p2.price >= atr * 0.8 && sigIdx - p3.idx <= 12) {
      const broken = eff.requireCandleClose ? sigBar.close < p2.price && prevBar.close >= p2.price - atr * 0.08 : sigBar.low < p2.price;
      const forming = !broken && sigBar.close > p2.price && sigBar.close < p3.price;
      if (broken || forming) {
        const h = p1.price - p2.price;
        const entryP = broken ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: '123-top',
            patternId: 'ONE_TWO_THREE_TOP',
            patternName: '1-2-3 Top Reversal',
            videoRef: 'PDF #21 · Price Action',
            direction: 'SELL',
            phase: broken ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: p2.price,
            entryPrice: entryP,
            slPrice: p3.price + eff.slBufferUsd,
            tpPrice: p2.price - h,
            slRule: 'Di atas Titik 3 (Lower High)',
            tpRule: 'Jarak Titik 1–2 ke Bawah dari Titik 2',
            volumeNote: null,
            confidenceNote: `1 ($${p1.price.toFixed(1)}) -> 2 ($${p2.price.toFixed(1)}) -> 3 ($${p3.price.toFixed(1)})`,
            confidenceScore: 67 + (broken ? 17 : 4),
            qualityFactors: [`Struktur Lower High + Break Titik 2`],
            points: [
              { time: p1.time, price: p1.price, label: '1' },
              { time: p2.time, price: p2.price, label: '2' },
              { time: p3.time, price: p3.price, label: '3' },
            ],
            lines: [
              { fromTime: p1.time, fromPrice: p1.price, toTime: p2.time, toPrice: p2.price, kind: 'PATTERN' },
              { fromTime: p2.time, fromPrice: p2.price, toTime: sigBar.time, toPrice: p2.price, label: 'Break Titik 2', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  if (enabled.has('ONE_TWO_THREE_BOTTOM') && winLows.length >= 2 && winHighs.length >= 1) {
    const p3 = winLows[winLows.length - 1];
    const p1 = winLows[winLows.length - 2];
    const p2 = winHighs.find((h) => h.idx > p1.idx && h.idx < p3.idx);
    if (p2 && p3.price > p1.price + atr * 0.15 && p2.price - p1.price >= atr * 0.8 && sigIdx - p3.idx <= 12) {
      const broken = eff.requireCandleClose ? sigBar.close > p2.price && prevBar.close <= p2.price + atr * 0.08 : sigBar.high > p2.price;
      const forming = !broken && sigBar.close < p2.price && sigBar.close > p3.price;
      if (broken || forming) {
        const h = p2.price - p1.price;
        const entryP = broken ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: '123-bot',
            patternId: 'ONE_TWO_THREE_BOTTOM',
            patternName: '1-2-3 Bottom Reversal',
            videoRef: 'PDF #22 · Price Action',
            direction: 'BUY',
            phase: broken ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: p2.price,
            entryPrice: entryP,
            slPrice: p3.price - eff.slBufferUsd,
            tpPrice: p2.price + h,
            slRule: 'Di bawah Titik 3 (Higher Low)',
            tpRule: 'Jarak Titik 1–2 ke Atas dari Titik 2',
            volumeNote: null,
            confidenceNote: `1 ($${p1.price.toFixed(1)}) -> 2 ($${p2.price.toFixed(1)}) -> 3 ($${p3.price.toFixed(1)})`,
            confidenceScore: 67 + (broken ? 17 : 4),
            qualityFactors: [`Struktur Higher Low + Break Titik 2`],
            points: [
              { time: p1.time, price: p1.price, label: '1' },
              { time: p2.time, price: p2.price, label: '2' },
              { time: p3.time, price: p3.price, label: '3' },
            ],
            lines: [
              { fromTime: p1.time, fromPrice: p1.price, toTime: p2.time, toPrice: p2.price, kind: 'PATTERN' },
              { fromTime: p2.time, fromPrice: p2.price, toTime: sigBar.time, toPrice: p2.price, label: 'Break Titik 2', kind: 'RESISTANCE' },
            ],
          })
        );
      }
    }
  }

  return out;
}

// ============================================================================
// 2. ALL 59 CANDLESTICK PATTERNS (#25 - #83)
// ============================================================================

function isDojiCandle(c: Candle, maxRatio = 0.14): boolean {
  return barBody(c) <= barRange(c) * maxRatio;
}

function scanCandlestickPatterns(
  candles: Candle[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  enabled: Set<PatternId>
): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  if (sigIdx < 12) return out;

  const c0 = candles[sigIdx]; // newest completed bar (confirmation or pattern completion bar)
  const c1 = candles[sigIdx - 1];
  const c2 = candles[sigIdx - 2];
  const c3 = candles[sigIdx - 3];
  const c4 = candles[sigIdx - 4];
  const entryBar = nextIdx !== null ? candles[nextIdx] : c0;

  const r0 = barRange(c0);
  const b0 = barBody(c0);
  const b1 = barBody(c1);
  const b2 = barBody(c2);

  const upPre1 = isUptrend(candles, sigIdx - 1, atr, 7, 0.55);
  const dnPre1 = isDowntrend(candles, sigIdx - 1, atr, 7, 0.55);
  const upPre2 = isUptrend(candles, sigIdx - 2, atr, 7, 0.55);
  const dnPre2 = isDowntrend(candles, sigIdx - 2, atr, 7, 0.55);
  const upPre3 = isUptrend(candles, sigIdx - 3, atr, 7, 0.5);
  const dnPre3 = isDowntrend(candles, sigIdx - 3, atr, 7, 0.5);

  const rrMult = eff.fallbackRiskReward;
  const nearTol = Math.max(atr * 0.12, c0.close * 0.00035);

  const avgRecentVol = avgVol(candles, Math.max(0, sigIdx - 10), sigIdx - 1);
  const c0Vol = c0.volume || 0;
  const hasVolExpansion = avgRecentVol <= 0 || c0Vol >= avgRecentVol * 0.95;

  // Helper to emit a candlestick pattern cleanly
  const emit = (
    id: PatternId,
    name: string,
    num: number,
    direction: TradeSide,
    phase: 'FORMING' | 'TRIGGERED',
    triggerPrice: number,
    slPrice: number,
    tpPrice: number,
    slRule: string,
    tpRule: string,
    note: string,
    score: number,
    barsBack = 2,
    volNote: string | null = null
  ) => {
    const startBar = candles[Math.max(0, sigIdx - barsBack + 1)];
    const ep = phase === 'TRIGGERED' ? entryBar.open : c0.close;
    out.push(
      makePattern({
        idSuffix: `cs-${num}`,
        patternId: id,
        patternName: name,
        videoRef: `PDF #${num} · Candlestick`,
        direction,
        phase,
        sigBar: c0,
        entryBar,
        triggerPrice,
        entryPrice: ep,
        slPrice,
        tpPrice,
        slRule,
        tpRule,
        volumeNote: volNote,
        confidenceNote: note,
        confidenceScore: score,
        qualityFactors: volNote ? [note, volNote] : [note],
        points: [
          { time: startBar.time, price: direction === 'BUY' ? startBar.low : startBar.high, label: name.split(' ')[0] },
          { time: c0.time, price: c0.close, label: phase === 'TRIGGERED' ? 'Signal' : 'Forming' },
        ],
        lines: [],
      })
    );
  };

  // #25 Bullish Engulfing
  if (
    enabled.has('BULLISH_ENGULFING') &&
    dnPre2 &&
    isBear(c1) &&
    isBull(c0) &&
    c0.open <= c1.close + nearTol &&
    c0.close >= c1.open &&
    b0 > b1 * 1.05 &&
    b0 >= atr * 0.45
  ) {
    const sl = Math.min(c0.low, c1.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    emit('BULLISH_ENGULFING', 'Bullish Engulfing', 25, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low Engulfing', `RR 1:${rrMult} / Resistance`, 'Candle bullish menelan penuh body bearish', 71, 2);
  }

  // #26 Bearish Engulfing
  if (
    enabled.has('BEARISH_ENGULFING') &&
    upPre2 &&
    isBull(c1) &&
    isBear(c0) &&
    c0.open >= c1.close - nearTol &&
    c0.close <= c1.open &&
    b0 > b1 * 1.05 &&
    b0 >= atr * 0.45
  ) {
    const sl = Math.max(c0.high, c1.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    emit('BEARISH_ENGULFING', 'Bearish Engulfing', 26, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high Engulfing', `RR 1:${rrMult} / Support`, 'Candle bearish menelan penuh body bullish', 71, 2);
  }

  // #27 Hammer (ekor bawah >= 2x body pasca-downtrend)
  if (
    enabled.has('HAMMER') &&
    dnPre1 &&
    r0 >= atr * 0.55 &&
    lowerWick(c0) >= Math.max(b0 * 2, r0 * 0.55) &&
    upperWick(c0) <= r0 * 0.18
  ) {
    const sl = c0.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('HAMMER', 'Hammer', 27, 'BUY', 'TRIGGERED', c0.high, sl, entryBar.open + dist * rrMult, 'Di bawah ekor Hammer', `RR 1:${rrMult}`, 'Ekor bawah panjang menolak penurunan di dasar', 67, 1);
  }

  // #28 Hanging Man (membutuhkan candle konfirmasi turun c0 setelah c1 hanging man)
  if (enabled.has('HANGING_MAN')) {
    const r1 = barRange(c1);
    if (upPre2 && r1 >= atr * 0.5 && lowerWick(c1) >= Math.max(b1 * 2, r1 * 0.55) && upperWick(c1) <= r1 * 0.18 && isBear(c0) && c0.close < Math.min(c1.open, c1.close)) {
      const sl = Math.max(c1.high, c0.high) + eff.slBufferUsd;
      const dist = Math.max(atr * 0.85, sl - entryBar.open);
      emit('HANGING_MAN', 'Hanging Man', 28, 'SELL', 'TRIGGERED', Math.min(c1.open, c1.close), sl, entryBar.open - dist * rrMult, 'Di atas high Hanging Man', `RR 1:${rrMult}`, 'Hanging Man dikonfirmasi candle bearish berikutnya', 68, 2);
    }
  }

  // #29 Inverted Hammer (konfirmasi bullish pada c0 setelah c1 inverted hammer)
  if (enabled.has('INVERTED_HAMMER')) {
    const r1 = barRange(c1);
    if (dnPre2 && r1 >= atr * 0.5 && upperWick(c1) >= Math.max(b1 * 2, r1 * 0.55) && lowerWick(c1) <= r1 * 0.18 && isBull(c0) && c0.close > Math.max(c1.open, c1.close)) {
      const sl = Math.min(c1.low, c0.low) - eff.slBufferUsd;
      const dist = Math.max(atr * 0.85, entryBar.open - sl);
      emit('INVERTED_HAMMER', 'Inverted Hammer', 29, 'BUY', 'TRIGGERED', Math.max(c1.open, c1.close), sl, entryBar.open + dist * rrMult, 'Di bawah low Inverted Hammer', `RR 1:${rrMult}`, 'Inverted Hammer terkonfirmasi candle hijau', 67, 2);
    }
  }

  // #30 Shooting Star
  if (
    enabled.has('SHOOTING_STAR') &&
    upPre1 &&
    r0 >= atr * 0.55 &&
    upperWick(c0) >= Math.max(b0 * 2, r0 * 0.55) &&
    lowerWick(c0) <= r0 * 0.18
  ) {
    const sl = c0.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('SHOOTING_STAR', 'Shooting Star', 30, 'SELL', 'TRIGGERED', c0.low, sl, entryBar.open - dist * rrMult, 'Di atas ekor Shooting Star', `RR 1:${rrMult}`, 'Penolakan ekor atas tajam di puncak uptrend', 68, 1);
  }

  // #31 Morning Star & #72 Bullish Abandoned Baby
  if (dnPre3 && isBear(c2) && b2 >= atr * 0.45 && b1 <= b2 * 0.45 && isBull(c0) && c0.close >= (c2.open + c2.close) / 2) {
    const starLow = Math.min(c1.low, c2.low, c0.low);
    const sl = starLow - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    if (enabled.has('BULLISH_ABANDONED_BABY') && isDojiCandle(c1, 0.16) && c1.high <= Math.min(c2.close, c0.open) + nearTol * 1.5) {
      emit('BULLISH_ABANDONED_BABY', 'Bullish Abandoned Baby', 72, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low Doji', `RR 1:${rrMult}`, 'Doji dasar terisolasi + pembalikan bullish', 76, 3);
    } else if (enabled.has('MORNING_STAR')) {
      emit('MORNING_STAR', 'Morning Star', 31, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low bintang tengah', `RR 1:${rrMult}`, 'Reversal 3 candle di dasar penurunan', 73, 3);
    }
  }

  // #32 Evening Star & #73 Bearish Abandoned Baby
  if (upPre3 && isBull(c2) && b2 >= atr * 0.45 && b1 <= b2 * 0.45 && isBear(c0) && c0.close <= (c2.open + c2.close) / 2) {
    const starHigh = Math.max(c1.high, c2.high, c0.high);
    const sl = starHigh + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    if (enabled.has('BEARISH_ABANDONED_BABY') && isDojiCandle(c1, 0.16) && c1.low >= Math.max(c2.close, c0.open) - nearTol * 1.5) {
      emit('BEARISH_ABANDONED_BABY', 'Bearish Abandoned Baby', 73, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high Doji', `RR 1:${rrMult}`, 'Doji puncak terisolasi + pembalikan bearish', 76, 3);
    } else if (enabled.has('EVENING_STAR')) {
      emit('EVENING_STAR', 'Evening Star', 32, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high bintang tengah', `RR 1:${rrMult}`, 'Reversal 3 candle di puncak kenaikan', 73, 3);
    }
  }

  // #33 Piercing Line
  if (
    enabled.has('PIERCING_LINE') &&
    dnPre2 &&
    isBear(c1) &&
    b1 >= atr * 0.5 &&
    isBull(c0) &&
    c0.low < c1.low &&
    c0.close > (c1.open + c1.close) / 2 &&
    c0.close < c1.open
  ) {
    const sl = c0.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('PIERCING_LINE', 'Piercing Line', 33, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low candle ke-2', `RR 1:${rrMult}`, 'Menembus >50% body merah sebelumnya', 68, 2);
  }

  // #34 Dark Cloud Cover
  if (
    enabled.has('DARK_CLOUD_COVER') &&
    upPre2 &&
    isBull(c1) &&
    b1 >= atr * 0.5 &&
    isBear(c0) &&
    c0.high > c1.high &&
    c0.close < (c1.open + c1.close) / 2 &&
    c0.close > c1.open
  ) {
    const sl = c0.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('DARK_CLOUD_COVER', 'Dark Cloud Cover', 34, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high candle ke-2', `RR 1:${rrMult}`, 'Menutup <50% body hijau sebelumnya', 68, 2);
  }

  // #35 Doji, #38 Long-Legged Doji, #39 Four-Price Doji, #40 Spinning Top, #81 High-Wave Candle
  // All neutral: only TRIGGERED on `c0` confirming breakout of `c1`! Otherwise `FORMING` when on `c0`.
  if (enabled.has('DOJI') || enabled.has('LONG_LEGGED_DOJI') || enabled.has('FOUR_PRICE_DOJI') || enabled.has('SPINNING_TOP') || enabled.has('HIGH_WAVE_CANDLE')) {
    const r1 = barRange(c1);
    if (isDojiCandle(c1, 0.12) && (c0.close > c1.high || c0.close < c1.low)) {
      const dir: TradeSide = c0.close > c1.high ? 'BUY' : 'SELL';
      const sl = dir === 'BUY' ? c1.low - eff.slBufferUsd : c1.high + eff.slBufferUsd;
      const dist = Math.max(atr * 0.85, Math.abs(entryBar.open - sl));
      const tp = dir === 'BUY' ? entryBar.open + dist * rrMult : entryBar.open - dist * rrMult;

      if (enabled.has('FOUR_PRICE_DOJI') && r1 <= atr * 0.15) {
        emit('FOUR_PRICE_DOJI', 'Four-Price Doji', 39, dir, 'TRIGGERED', dir === 'BUY' ? c1.high : c1.low, sl, tp, 'Di luar kompresi Doji', `RR 1:${rrMult}`, 'Ekspansi breakout usai Four-Price Doji', 62, 2);
      } else if (enabled.has('LONG_LEGGED_DOJI') && r1 >= atr * 1.15 && upperWick(c1) >= r1 * 0.35 && lowerWick(c1) >= r1 * 0.35) {
        emit('LONG_LEGGED_DOJI', 'Long-Legged Doji', 38, dir, 'TRIGGERED', dir === 'BUY' ? c1.high : c1.low, sl, tp, 'Di ujung berlawanan Doji', `RR 1:${rrMult}`, 'Breakout konfirmasi pasca Long-Legged Doji', 65, 2);
      } else if (enabled.has('DOJI') && r1 >= atr * 0.35) {
        emit('DOJI', 'Doji', 35, dir, 'TRIGGERED', dir === 'BUY' ? c1.high : c1.low, sl, tp, 'Di sisi berlawanan Doji', `RR 1:${rrMult}`, 'Konfirmasi breakout pasca Doji', 60, 2);
      }
    } else if (
      enabled.has('HIGH_WAVE_CANDLE') &&
      b1 <= r1 * 0.25 &&
      r1 >= atr * 1.25 &&
      upperWick(c1) >= r1 * 0.32 &&
      lowerWick(c1) >= r1 * 0.32 &&
      (c0.close > c1.high || c0.close < c1.low)
    ) {
      const dir: TradeSide = c0.close > c1.high ? 'BUY' : 'SELL';
      const sl = dir === 'BUY' ? c1.low - eff.slBufferUsd : c1.high + eff.slBufferUsd;
      const dist = Math.max(atr * 0.85, Math.abs(entryBar.open - sl));
      emit('HIGH_WAVE_CANDLE', 'High-Wave Candle', 81, dir, 'TRIGGERED', dir === 'BUY' ? c1.high : c1.low, sl, dir === 'BUY' ? entryBar.open + dist * rrMult : entryBar.open - dist * rrMult, 'Di luar High-Wave ekstrem', `RR 1:${rrMult}`, 'Breakout terkonfirmasi setelah High-Wave', 64, 2);
    } else if (
      enabled.has('SPINNING_TOP') &&
      b1 > r1 * 0.12 &&
      b1 <= r1 * 0.32 &&
      upperWick(c1) >= b1 * 0.9 &&
      lowerWick(c1) >= b1 * 0.9 &&
      (c0.close > c1.high || c0.close < c1.low)
    ) {
      const dir: TradeSide = c0.close > c1.high ? 'BUY' : 'SELL';
      const sl = dir === 'BUY' ? c1.low - eff.slBufferUsd : c1.high + eff.slBufferUsd;
      const dist = Math.max(atr * 0.85, Math.abs(entryBar.open - sl));
      emit('SPINNING_TOP', 'Spinning Top', 40, dir, 'TRIGGERED', dir === 'BUY' ? c1.high : c1.low, sl, dir === 'BUY' ? entryBar.open + dist * rrMult : entryBar.open - dist * rrMult, 'Di luar Spinning Top', `RR 1:${rrMult}`, 'Konfirmasi close di luar Spinning Top', 59, 2);
    }
  }

  // #36 Dragonfly Doji & #37 Gravestone Doji
  if (enabled.has('DRAGONFLY_DOJI') && dnPre1 && isDojiCandle(c0, 0.14) && r0 >= atr * 0.5 && lowerWick(c0) >= r0 * 0.65 && upperWick(c0) <= r0 * 0.15) {
    const sl = c0.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('DRAGONFLY_DOJI', 'Dragonfly Doji', 36, 'BUY', 'TRIGGERED', c0.high, sl, entryBar.open + dist * rrMult, 'Di bawah ekor Dragonfly', `RR 1:${rrMult}`, 'Penolakan kuat harga bawah di support', 67, 1);
  }
  if (enabled.has('GRAVESTONE_DOJI') && upPre1 && isDojiCandle(c0, 0.14) && r0 >= atr * 0.5 && upperWick(c0) >= r0 * 0.65 && lowerWick(c0) <= r0 * 0.15) {
    const sl = c0.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('GRAVESTONE_DOJI', 'Gravestone Doji', 37, 'SELL', 'TRIGGERED', c0.low, sl, entryBar.open - dist * rrMult, 'Di atas ekor Gravestone', `RR 1:${rrMult}`, 'Penolakan keras harga atas di resistance', 67, 1);
  }

  // #41 Bullish Marubozu & #42 Bearish Marubozu
  if (
    enabled.has('BULLISH_MARUBOZU') &&
    isBull(c0) &&
    b0 >= atr * 0.9 &&
    b0 >= r0 * 0.78 &&
    (!eff.useVolumeFilter || hasVolExpansion)
  ) {
    const sl = (c0.open + c0.low) / 2 - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    const vNote = avgRecentVol > 0 ? `Vol ${c0Vol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
    emit('BULLISH_MARUBOZU', 'Bullish Marubozu', 41, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * 1.5, 'Di bawah midpoint/low Marubozu', '1.5x Body / Resistance', 'Candle hijau penuh dominan nyaris tanpa wick', 66 + (c0Vol > avgRecentVol * 1.15 ? 4 : 0), 1, vNote);
  }
  if (
    enabled.has('BEARISH_MARUBOZU') &&
    isBear(c0) &&
    b0 >= atr * 0.9 &&
    b0 >= r0 * 0.78 &&
    (!eff.useVolumeFilter || hasVolExpansion)
  ) {
    const sl = (c0.open + c0.high) / 2 + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    const vNote = avgRecentVol > 0 ? `Vol ${c0Vol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
    emit('BEARISH_MARUBOZU', 'Bearish Marubozu', 42, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * 1.5, 'Di atas midpoint/high Marubozu', '1.5x Body / Support', 'Candle merah penuh dominan nyaris tanpa wick', 66 + (c0Vol > avgRecentVol * 1.15 ? 4 : 0), 1, vNote);
  }

  // #43-#46 Bullish/Bearish Harami & Harami Cross (confirmed on c0 or c1 inside c2)
  if (dnPre3 && isBear(c2) && b2 >= atr * 0.65 && c1.high <= c2.open && c1.low >= c2.close && isBull(c0) && c0.close > Math.max(c1.open, c1.close)) {
    const sl = c2.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    if (enabled.has('BULLISH_HARAMI_CROSS') && isDojiCandle(c1, 0.15)) {
      emit('BULLISH_HARAMI_CROSS', 'Bullish Harami Cross', 45, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low mother candle', `RR 1:${rrMult}`, 'Doji di dalam mother merah + konfirmasi hijau', 70, 3);
    } else if (enabled.has('BULLISH_HARAMI') && isBull(c1)) {
      emit('BULLISH_HARAMI', 'Bullish Harami', 43, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low mother candle', `RR 1:${rrMult}`, 'Inside bar bullish + konfirmasi naik', 67, 3);
    }
  }
  if (upPre3 && isBull(c2) && b2 >= atr * 0.65 && c1.high <= c2.close && c1.low >= c2.open && isBear(c0) && c0.close < Math.min(c1.open, c1.close)) {
    const sl = c2.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    if (enabled.has('BEARISH_HARAMI_CROSS') && isDojiCandle(c1, 0.15)) {
      emit('BEARISH_HARAMI_CROSS', 'Bearish Harami Cross', 46, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high mother candle', `RR 1:${rrMult}`, 'Doji di dalam mother hijau + konfirmasi merah', 70, 3);
    } else if (enabled.has('BEARISH_HARAMI') && isBear(c1)) {
      emit('BEARISH_HARAMI', 'Bearish Harami', 44, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high mother candle', `RR 1:${rrMult}`, 'Inside bar bearish + konfirmasi turun', 67, 3);
    }
  }

  // #47 Tweezer Bottom & #48 Tweezer Top
  if (enabled.has('TWEEZER_BOTTOM') && dnPre2 && isBear(c1) && isBull(c0) && Math.abs(c0.low - c1.low) <= nearTol * 1.4 && c0.close > c1.close) {
    const sl = Math.min(c0.low, c1.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('TWEEZER_BOTTOM', 'Tweezer Bottom', 47, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low sejajar Tweezer', `RR 1:${rrMult}`, 'Low sejajar bertahan 2 bar di support', 67, 2);
  }
  if (enabled.has('TWEEZER_TOP') && upPre2 && isBull(c1) && isBear(c0) && Math.abs(c0.high - c1.high) <= nearTol * 1.4 && c0.close < c1.close) {
    const sl = Math.max(c0.high, c1.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('TWEEZER_TOP', 'Tweezer Top', 48, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high sejajar Tweezer', `RR 1:${rrMult}`, 'High sejajar ditolak 2 bar di resistance', 67, 2);
  }

  // #49 Bullish Kicking & #50 Bearish Kicking
  if (
    enabled.has('BULLISH_KICKING') &&
    isBear(c1) &&
    b1 >= atr * 0.65 &&
    b1 >= barRange(c1) * 0.7 &&
    isBull(c0) &&
    b0 >= atr * 0.7 &&
    b0 >= r0 * 0.72 &&
    c0.open >= c1.open - nearTol &&
    (!eff.useVolumeFilter || hasVolExpansion)
  ) {
    const sl = c0.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    const vNote = avgRecentVol > 0 ? `Vol ${c0Vol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
    emit('BULLISH_KICKING', 'Bullish Kicking', 49, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low Marubozu hijau', `RR 1:${rrMult}`, 'Pembalikan Marubozu ekstrem berlawanan arah', 75 + (c0Vol > avgRecentVol * 1.15 ? 4 : 0), 2, vNote);
  }
  if (
    enabled.has('BEARISH_KICKING') &&
    isBull(c1) &&
    b1 >= atr * 0.65 &&
    b1 >= barRange(c1) * 0.7 &&
    isBear(c0) &&
    b0 >= atr * 0.7 &&
    b0 >= r0 * 0.72 &&
    c0.open <= c1.open + nearTol &&
    (!eff.useVolumeFilter || hasVolExpansion)
  ) {
    const sl = c0.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    const vNote = avgRecentVol > 0 ? `Vol ${c0Vol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
    emit('BEARISH_KICKING', 'Bearish Kicking', 50, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high Marubozu merah', `RR 1:${rrMult}`, 'Pembalikan Marubozu merah mematahkan kenaikan', 75 + (c0Vol > avgRecentVol * 1.15 ? 4 : 0), 2, vNote);
  }

  // #51 Bullish Belt Hold & #52 Bearish Belt Hold
  if (enabled.has('BULLISH_BELT_HOLD') && dnPre1 && isBull(c0) && b0 >= atr * 0.75 && lowerWick(c0) <= r0 * 0.08 && upperWick(c0) <= r0 * 0.25) {
    const sl = c0.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('BULLISH_BELT_HOLD', 'Bullish Belt Hold', 51, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low Belt Hold', `RR 1:${rrMult}`, 'Open dekat low langsung reli kuat naik', 65, 1);
  }
  if (enabled.has('BEARISH_BELT_HOLD') && upPre1 && isBear(c0) && b0 >= atr * 0.75 && upperWick(c0) <= r0 * 0.08 && lowerWick(c0) <= r0 * 0.25) {
    const sl = c0.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('BEARISH_BELT_HOLD', 'Bearish Belt Hold', 52, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high Belt Hold', `RR 1:${rrMult}`, 'Open dekat high langsung menekan turun', 65, 1);
  }

  // #53 Bullish Counterattack & #54 Bearish Counterattack
  if (enabled.has('BULLISH_COUNTERATTACK') && dnPre2 && isBear(c1) && b1 >= atr * 0.6 && isBull(c0) && b0 >= atr * 0.5 && c0.open < c1.close && Math.abs(c0.close - c1.close) <= nearTol * 1.6) {
    const sl = Math.min(c0.low, c1.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('BULLISH_COUNTERATTACK', 'Bullish Counterattack Lines', 53, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low pola', `RR 1:${rrMult}`, 'Close bullish menutup tepat di level close merah', 68, 2);
  }
  if (enabled.has('BEARISH_COUNTERATTACK') && upPre2 && isBull(c1) && b1 >= atr * 0.6 && isBear(c0) && b0 >= atr * 0.5 && c0.open > c1.close && Math.abs(c0.close - c1.close) <= nearTol * 1.6) {
    const sl = Math.max(c0.high, c1.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('BEARISH_COUNTERATTACK', 'Bearish Counterattack Lines', 54, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high pola', `RR 1:${rrMult}`, 'Close bearish menutup tepat di level close hijau', 68, 2);
  }

  // #55 Bullish Separating & #56 Bearish Separating
  if (enabled.has('BULLISH_SEPARATING') && upPre2 && isBear(c1) && isBull(c0) && b0 >= atr * 0.65 && Math.abs(c0.open - c1.open) <= nearTol * 1.8) {
    const sl = c0.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('BULLISH_SEPARATING', 'Bullish Separating Lines', 55, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low candle hijau', `RR 1:${rrMult}`, 'Lanjutkan uptrend dari level open candle koreksi', 67, 2);
  }
  if (enabled.has('BEARISH_SEPARATING') && dnPre2 && isBull(c1) && isBear(c0) && b0 >= atr * 0.65 && Math.abs(c0.open - c1.open) <= nearTol * 1.8) {
    const sl = c0.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('BEARISH_SEPARATING', 'Bearish Separating Lines', 56, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high candle merah', `RR 1:${rrMult}`, 'Lanjutkan downtrend dari level open candle pantulan', 67, 2);
  }

  // #57 Upside Tasuki Gap & #58 Downside Tasuki Gap
  if (enabled.has('UPSIDE_TASUKI_GAP') && upPre3 && isBull(c2) && isBull(c1) && c1.close > c2.close && isBear(c0) && b0 < b1 && c0.close > c2.open) {
    const sl = c2.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('UPSIDE_TASUKI_GAP', 'Upside Tasuki Gap', 57, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low candle ke-1', `RR 1:${rrMult}`, 'Pullback kecil ke-3 gagal menutup impuls naik', 66, 3);
  }
  if (enabled.has('DOWNSIDE_TASUKI_GAP') && dnPre3 && isBear(c2) && isBear(c1) && c1.close < c2.close && isBull(c0) && b0 < b1 && c0.close < c2.open) {
    const sl = c2.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('DOWNSIDE_TASUKI_GAP', 'Downside Tasuki Gap', 58, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high candle ke-1', `RR 1:${rrMult}`, 'Pantulan kecil ke-3 tertahan zona breakdown', 66, 3);
  }

  // #59 Rising Three Methods & #60 Falling Three Methods (5 bars: c4..c0)
  const midConsolVol = avgVol(candles, sigIdx - 3, sigIdx - 1);
  if (
    enabled.has('RISING_THREE_METHODS') &&
    isBull(c4) &&
    barBody(c4) >= atr * 0.7 &&
    barBody(c3) < barBody(c4) * 0.65 &&
    barBody(c2) < barBody(c4) * 0.65 &&
    barBody(c1) < barBody(c4) * 0.65 &&
    Math.min(c3.low, c2.low, c1.low) >= c4.low - nearTol &&
    isBull(c0) &&
    c0.close > c4.high &&
    (!eff.useVolumeFilter || midConsolVol <= 0 || c0Vol >= midConsolVol * 0.95)
  ) {
    const sl = Math.min(c4.low, c1.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    const vNote = midConsolVol > 0 ? `Vol Breakout ${c0Vol.toFixed(0)} vs Konsol ${midConsolVol.toFixed(0)}` : null;
    emit('RISING_THREE_METHODS', 'Rising Three Methods', 59, 'BUY', 'TRIGGERED', c4.high, sl, entryBar.open + dist * rrMult, 'Di bawah low candle ke-1', `RR 1:${rrMult}`, 'Konsolidasi 3 bar kecil diikuti breakout ke-5', 77, 5, vNote);
  }
  if (
    enabled.has('FALLING_THREE_METHODS') &&
    isBear(c4) &&
    barBody(c4) >= atr * 0.7 &&
    barBody(c3) < barBody(c4) * 0.65 &&
    barBody(c2) < barBody(c4) * 0.65 &&
    barBody(c1) < barBody(c4) * 0.65 &&
    Math.max(c3.high, c2.high, c1.high) <= c4.high + nearTol &&
    isBear(c0) &&
    c0.close < c4.low &&
    (!eff.useVolumeFilter || midConsolVol <= 0 || c0Vol >= midConsolVol * 0.95)
  ) {
    const sl = Math.max(c4.high, c1.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    const vNote = midConsolVol > 0 ? `Vol Breakout ${c0Vol.toFixed(0)} vs Konsol ${midConsolVol.toFixed(0)}` : null;
    emit('FALLING_THREE_METHODS', 'Falling Three Methods', 60, 'SELL', 'TRIGGERED', c4.low, sl, entryBar.open - dist * rrMult, 'Di atas high candle ke-1', `RR 1:${rrMult}`, 'Pantulan 3 bar kecil disambar breakdown ke-5', 77, 5, vNote);
  }

  // #61 Three White Soldiers & #63 Advance Block & #64 Deliberation Pattern
  if (isBull(c2) && isBull(c1) && isBull(c0) && c1.close > c2.close && c0.close > c1.close) {
    const soldiersVol = avgVol(candles, sigIdx - 2, sigIdx);
    if (
      enabled.has('THREE_WHITE_SOLDIERS') &&
      dnPre3 &&
      b2 >= atr * 0.4 &&
      b1 >= atr * 0.4 &&
      b0 >= atr * 0.4 &&
      upperWick(c0) <= r0 * 0.25 &&
      upperWick(c1) <= barRange(c1) * 0.25 &&
      (!eff.useVolumeFilter || avgRecentVol <= 0 || soldiersVol >= avgRecentVol * 0.9)
    ) {
      const sl = Math.min(c1.low, c2.low) - eff.slBufferUsd;
      const dist = Math.max(atr * 0.9, entryBar.open - sl);
      const vNote = avgRecentVol > 0 ? `Vol 3 Bar ${soldiersVol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
      emit('THREE_WHITE_SOLDIERS', 'Three White Soldiers', 61, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low Soldier ke-1/2', `RR 1:${rrMult}`, '3 Candle bullish solid berturut-turut dari bawah', 74, 3, vNote);
    }
    if (enabled.has('ADVANCE_BLOCK') && upPre3 && b0 < b1 && b1 < b2 && upperWick(c0) > b0 * 0.8 && upperWick(c1) > b1 * 0.5) {
      const sl = Math.max(c0.high, c1.high) + eff.slBufferUsd;
      const dist = Math.max(atr * 0.9, sl - entryBar.open);
      emit('ADVANCE_BLOCK', 'Advance Block', 63, 'SELL', 'FORMING', c0.low, sl, entryBar.open - dist * rrMult, 'Di atas high candle ke-3', 'Support swing sebelumnya', 'Momentum naik menyusut dengan wick atas panjang', 64, 3);
    }
    if (enabled.has('DELIBERATION_PATTERN') && upPre3 && b2 >= atr * 0.5 && b1 >= atr * 0.5 && b0 <= b1 * 0.38) {
      const sl = c0.high + eff.slBufferUsd;
      const dist = Math.max(atr * 0.9, sl - entryBar.open);
      emit('DELIBERATION_PATTERN', 'Deliberation Pattern', 64, 'SELL', 'FORMING', c0.low, sl, entryBar.open - dist * rrMult, 'Di atas puncak candle ke-3', `RR 1:${rrMult}`, '2 hijau kuat disusul body kecil ragu-ragu di puncak', 63, 3);
    }
  }

  // #62 Three Black Crows
  const crowsVol = avgVol(candles, sigIdx - 2, sigIdx);
  if (
    enabled.has('THREE_BLACK_CROWS') &&
    upPre3 &&
    isBear(c2) &&
    isBear(c1) &&
    isBear(c0) &&
    c1.close < c2.close &&
    c0.close < c1.close &&
    b2 >= atr * 0.4 &&
    b1 >= atr * 0.4 &&
    b0 >= atr * 0.4 &&
    lowerWick(c0) <= r0 * 0.28 &&
    (!eff.useVolumeFilter || avgRecentVol <= 0 || crowsVol >= avgRecentVol * 0.9)
  ) {
    const sl = Math.max(c1.high, c2.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    const vNote = avgRecentVol > 0 ? `Vol 3 Bar ${crowsVol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
    emit('THREE_BLACK_CROWS', 'Three Black Crows', 62, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high Crow ke-1/2', `RR 1:${rrMult}`, '3 Candle bearish solid berturut-turut di puncak', 74, 3, vNote);
  }

  // #65 Stick Sandwich (M-H-M with matching close of 1st & 3rd)
  if (enabled.has('STICK_SANDWICH') && dnPre3 && isBear(c2) && isBull(c1) && isBear(c0) && c1.close > c2.open && Math.abs(c0.close - c2.close) <= nearTol * 1.8) {
    const sl = Math.min(c2.low, c0.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    emit('STICK_SANDWICH', 'Stick Sandwich', 65, 'BUY', 'TRIGGERED', c0.high, sl, entryBar.open + dist * rrMult, 'Di bawah low terendah pola', `RR 1:${rrMult}`, 'Dua merah menutup sejajar mengapit hijau (support lantai)', 69, 3);
  }

  // #66 Homing Pigeon (bearish inside bearish + c0 confirm) & #67 Descending Hawk (bullish inside bullish + c0 confirm)
  if (enabled.has('HOMING_PIGEON') && dnPre3 && isBear(c2) && b2 >= atr * 0.6 && isBear(c1) && c1.open < c2.open && c1.close > c2.close && isBull(c0) && c0.close > c1.open) {
    const sl = c2.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, entryBar.open - sl);
    emit('HOMING_PIGEON', 'Homing Pigeon', 66, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low candle ke-1', `RR 1:${rrMult}`, 'Tekanan jual menyusut di dasar + konfirmasi naik', 69, 3);
  }
  if (enabled.has('DESCENDING_HAWK') && upPre3 && isBull(c2) && b2 >= atr * 0.6 && isBull(c1) && c1.close < c2.close && c1.open > c2.open && isBear(c0) && c0.close < c1.open) {
    const sl = c2.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('DESCENDING_HAWK', 'Descending Hawk', 67, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high candle ke-1', `RR 1:${rrMult}`, 'Tekanan beli menyusut di puncak + konfirmasi turun', 69, 3);
  }

  // #68 Ladder Bottom
  if (
    enabled.has('LADDER_BOTTOM') &&
    isBear(c4) &&
    isBear(c3) &&
    isBear(c2) &&
    c3.close < c4.close &&
    c2.close < c3.close &&
    isBear(c1) &&
    upperWick(c1) >= b1 * 0.8 &&
    isBull(c0) &&
    c0.close > c1.open
  ) {
    const sl = Math.min(c2.low, c1.low, c0.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    emit('LADDER_BOTTOM', 'Ladder Bottom', 68, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low 5 candle', `RR 1:${rrMult}`, 'Penurunan bertingkat merah dibalas candle hijau ke-5', 75, 5);
  }

  // #69 Concealing Baby Swallow
  if (
    enabled.has('CONCEALING_BABY_SWALLOW') &&
    dnPre3 &&
    isBear(c3) &&
    isBear(c2) &&
    isBear(c1) &&
    upperWick(c1) > b1 &&
    isBear(c0) &&
    c0.open >= c1.high - nearTol &&
    c0.close <= c1.low + nearTol
  ) {
    const sl = c0.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    emit('CONCEALING_BABY_SWALLOW', 'Concealing Baby Swallow', 69, 'BUY', 'TRIGGERED', c1.high, sl, entryBar.open + dist * rrMult, 'Di bawah low candle ke-4', `RR 1:${rrMult}`, 'Kapitulasi 4 candle bearish ekstrem di dasar', 72, 4);
  }

  // #70 Bullish Breakaway & #71 Bearish Breakaway
  if (enabled.has('BULLISH_BREAKAWAY') && dnPre3 && isBear(c4) && barBody(c4) >= atr * 0.65 && barBody(c3) < barBody(c4) * 0.6 && b2 < barBody(c4) * 0.6 && b1 < barBody(c4) * 0.6 && c1.close <= c4.close && isBull(c0) && c0.close > c3.open && b0 >= atr * 0.6) {
    const sl = Math.min(c2.low, c1.low, c0.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    emit('BULLISH_BREAKAWAY', 'Bullish Breakaway', 70, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low 5 bar', `RR 1:${rrMult}`, 'Kelelahan jual diikuti candle hijau besar ke-5', 75, 5);
  }
  if (enabled.has('BEARISH_BREAKAWAY') && upPre3 && isBull(c4) && barBody(c4) >= atr * 0.65 && barBody(c3) < barBody(c4) * 0.6 && b2 < barBody(c4) * 0.6 && b1 < barBody(c4) * 0.6 && c1.close >= c4.close && isBear(c0) && c0.close < c3.open && b0 >= atr * 0.6) {
    const sl = Math.max(c2.high, c1.high, c0.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    emit('BEARISH_BREAKAWAY', 'Bearish Breakaway', 71, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas puncak 5 bar', `RR 1:${rrMult}`, 'Kelelahan beli diikuti candle merah besar ke-5', 75, 5);
  }

  // #74 Bullish Tri-Star & #75 Bearish Tri-Star (3 doji + breakout confirmation c0)
  if (isDojiCandle(c3, 0.18) && isDojiCandle(c2, 0.18) && isDojiCandle(c1, 0.18)) {
    if (enabled.has('BULLISH_TRI_STAR') && c2.low <= c3.low && c2.low <= c1.low && isBull(c0) && c0.close > Math.max(c3.high, c1.high)) {
      const sl = Math.min(c3.low, c2.low, c1.low) - eff.slBufferUsd;
      const dist = Math.max(atr * 0.9, entryBar.open - sl);
      emit('BULLISH_TRI_STAR', 'Bullish Tri-Star', 74, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low 3 Doji', `RR 1:${rrMult}`, '3 Doji dasar ditembus bullish', 72, 4);
    }
    if (enabled.has('BEARISH_TRI_STAR') && c2.high >= c3.high && c2.high >= c1.high && isBear(c0) && c0.close < Math.min(c3.low, c1.low)) {
      const sl = Math.max(c3.high, c2.high, c1.high) + eff.slBufferUsd;
      const dist = Math.max(atr * 0.9, sl - entryBar.open);
      emit('BEARISH_TRI_STAR', 'Bearish Tri-Star', 75, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high 3 Doji', `RR 1:${rrMult}`, '3 Doji puncak ditembus bearish', 72, 4);
    }
  }

  // #76 Bullish Three-Line Strike & #77 Bearish Three-Line Strike
  if (enabled.has('BULLISH_THREE_LINE_STRIKE') && isBull(c3) && isBull(c2) && isBull(c1) && c2.close > c3.close && c1.close > c2.close && isBear(c0) && c0.open >= c1.close - nearTol && c0.close < c3.open) {
    const sl = Math.min(c3.low, c0.low) - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    emit('BULLISH_THREE_LINE_STRIKE', 'Bullish Three-Line Strike', 76, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah low pola 4 bar', `RR 1:${rrMult}`, '3 hijau bertangga + 1 sweep merah', 70, 4);
  }
  if (enabled.has('BEARISH_THREE_LINE_STRIKE') && isBear(c3) && isBear(c2) && isBear(c1) && c2.close < c3.close && c1.close < c2.close && isBull(c0) && c0.open <= c1.close + nearTol && c0.close > c3.open) {
    const sl = Math.max(c3.high, c0.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    emit('BEARISH_THREE_LINE_STRIKE', 'Bearish Three-Line Strike', 77, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high candle ke-4', `RR 1:${rrMult}`, '3 merah bertangga + 1 spike hijau pullback', 70, 4);
  }

  // #78 Upside Gap Two Crows & #79 Downside Gap Three Methods
  if (enabled.has('UPSIDE_GAP_TWO_CROWS') && upPre3 && isBull(c2) && b2 >= atr * 0.6 && isBear(c1) && c1.close > c2.close && isBear(c0) && c0.open >= c1.open && c0.close < c1.close && c0.close > c2.open) {
    const sl = Math.max(c1.high, c0.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('UPSIDE_GAP_TWO_CROWS', 'Upside Gap Two Crows', 78, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas puncak dua gagak', `RR 1:${rrMult}`, '2 merah beruntun menekan kenaikan di puncak', 71, 3);
  }
  if (enabled.has('DOWNSIDE_GAP_THREE_METHODS') && dnPre3 && isBear(c2) && b2 >= atr * 0.5 && isBear(c1) && c1.close < c2.close && isBull(c0) && c0.close > c1.open && c0.close < c2.open) {
    const sl = c2.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, sl - entryBar.open);
    emit('DOWNSIDE_GAP_THREE_METHODS', 'Downside Gap Three Methods', 79, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas high candle ke-1', `RR 1:${rrMult}`, 'Pullback hijau ke-3 tertahan area breakdown', 69, 3);
  }

  // #80 Side-by-Side White Lines
  if (enabled.has('SIDE_BY_SIDE_WHITE_LINES') && isBull(c1) && isBull(c0) && b1 >= atr * 0.4 && b0 >= atr * 0.4 && Math.abs(c0.open - c1.open) <= nearTol * 1.8 && Math.abs(b0 - b1) <= Math.max(b0, b1) * 0.35) {
    const dir: TradeSide = isDowntrend(candles, sigIdx - 2, atr, 6, 0.5) ? 'SELL' : 'BUY';
    const sl = dir === 'BUY' ? Math.min(c0.low, c1.low) - eff.slBufferUsd : Math.max(c0.high, c1.high) + eff.slBufferUsd;
    const dist = Math.max(atr * 0.85, Math.abs(entryBar.open - sl));
    emit('SIDE_BY_SIDE_WHITE_LINES', 'Side-by-Side White Lines', 80, dir, 'TRIGGERED', c0.close, sl, dir === 'BUY' ? entryBar.open + dist * rrMult : entryBar.open - dist * rrMult, 'Di bawah low dua candle putih', `RR 1:${rrMult}`, 'Dua candle bullish sejajar berurutan', 66, 2);
  }

  // #82 Rising Window & #83 Falling Window
  const c1Vol = c1.volume || 0;
  const winVolOk = !eff.useVolumeFilter || avgRecentVol <= 0 || c1Vol >= avgRecentVol * 0.9 || c0Vol >= avgRecentVol * 0.9;
  if (enabled.has('RISING_WINDOW') && isBull(c1) && b1 >= atr * 0.85 && (c1.low > c2.high || c1.close - c2.high >= atr * 0.6) && c0.low >= c2.high && isBull(c0) && winVolOk) {
    const sl = c2.low - eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, entryBar.open - sl);
    const vNote = avgRecentVol > 0 ? `Vol Gap ${c1Vol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
    emit('RISING_WINDOW', 'Rising Window', 82, 'BUY', 'TRIGGERED', c0.close, sl, entryBar.open + dist * rrMult, 'Di bawah zona Rising Window', `RR 1:${rrMult}`, 'Zona demand/imbalance naik bertahan', 70, 3, vNote);
  }
  if (enabled.has('FALLING_WINDOW') && isBear(c1) && b1 >= atr * 0.85 && (c1.high < c2.low || c2.low - c1.close >= atr * 0.6) && c0.high <= c2.low && isBear(c0) && winVolOk) {
    const sl = c2.high + eff.slBufferUsd;
    const dist = Math.max(atr * 0.9, sl - entryBar.open);
    const vNote = avgRecentVol > 0 ? `Vol Gap ${c1Vol.toFixed(0)} vs Avg ${avgRecentVol.toFixed(0)}` : null;
    emit('FALLING_WINDOW', 'Falling Window', 83, 'SELL', 'TRIGGERED', c0.close, sl, entryBar.open - dist * rrMult, 'Di atas zona Falling Window', `RR 1:${rrMult}`, 'Zona supply/imbalance turun bertahan', 70, 3, vNote);
  }

  return out;
}

// ============================================================================
// 3. HARMONIC PATTERNS (#84 - #89): Gartley, Butterfly, Shark, Cypher, 5-0, White Swan
// ============================================================================

function scanHarmonicPatterns(
  candles: Candle[],
  winPivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  enabled: Set<PatternId>
): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  if (winPivots.length < 4) return out;
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  // Build alternating X-A-B-C pivots using last 4 alternating pivots + current D bar/pivot
  for (let start = winPivots.length - 4; start >= Math.max(0, winPivots.length - 6); start--) {
    const X = winPivots[start];
    const A = winPivots[start + 1];
    const B = winPivots[start + 2];
    const C = winPivots[start + 3];
    if (X.type === A.type || A.type === B.type || B.type === C.type) continue;
    if (sigIdx - C.idx < 2 || sigIdx - C.idx > 14) continue;

    // Bullish harmonic: X low -> A high -> B low -> C high -> D low (near sigIdx) -> BUY
    // Bearish harmonic: X high -> A low -> B high -> C low -> D high (near sigIdx) -> SELL
    const bullish = X.type === 'LOW' && A.type === 'HIGH' && B.type === 'LOW' && C.type === 'HIGH';
    const bearish = X.type === 'HIGH' && A.type === 'LOW' && B.type === 'HIGH' && C.type === 'LOW';
    if (!bullish && !bearish) continue;

    const xa = Math.abs(A.price - X.price);
    const ab = Math.abs(B.price - A.price);
    const bc = Math.abs(C.price - B.price);
    if (xa < atr * 1.2 || ab < atr * 0.4 || bc < atr * 0.35) continue;

    const dSwing = bullish
      ? localSwingLow(candles, C.idx + 1, sigIdx)
      : localSwingHigh(candles, C.idx + 1, sigIdx);
    const dTime = candles[dSwing.idx].time;
    const dPrice = dSwing.price;
    const xaRetraceD = Math.abs(A.price - dPrice) / xa;
    const abRatio = ab / xa;
    const bcRatio = bc / ab;
    const xcLeg = Math.abs(C.price - X.price);
    const xcRetraceD = xcLeg > 0 ? Math.abs(C.price - dPrice) / xcLeg : 0;

    const dir: TradeSide = bullish ? 'BUY' : 'SELL';
    const reacted = bullish
      ? isBull(sigBar) && sigBar.close > dPrice + atr * 0.1
      : isBear(sigBar) && sigBar.close < dPrice - atr * 0.1;

    const buildHarmonic = (
      id: PatternId,
      name: string,
      num: number,
      slPrice: number,
      tpPrice: number,
      ratioLabel: string
    ) => {
      const entryP = reacted ? entryBar.open : sigBar.close;
      out.push(
        makePattern({
          idSuffix: `harm-${num}`,
          patternId: id,
          patternName: `${name} (${bullish ? 'Bullish' : 'Bearish'})`,
          videoRef: `PDF #${num} · Harmonic`,
          direction: dir,
          phase: reacted ? 'TRIGGERED' : 'FORMING',
          sigBar,
          entryBar,
          triggerPrice: dPrice,
          entryPrice: entryP,
          slPrice,
          tpPrice,
          slRule: `Di luar ekstrem X / PRZ ${name}`,
          tpRule: `TP1 0.382 AD · TP2 0.618 AD`,
          volumeNote: null,
          confidenceNote: ratioLabel,
          confidenceScore: reacted ? 82 : 63,
          qualityFactors: [ratioLabel, reacted ? 'Konfirmasi reaksi PRZ D' : 'Menuju / di zona PRZ D'],
          points: [
            { time: X.time, price: X.price, label: 'X' },
            { time: A.time, price: A.price, label: 'A' },
            { time: B.time, price: B.price, label: 'B' },
            { time: C.time, price: C.price, label: 'C' },
            { time: dTime, price: dPrice, label: 'D (PRZ)' },
          ],
          lines: [
            { fromTime: X.time, fromPrice: X.price, toTime: A.time, toPrice: A.price, kind: 'PATTERN' },
            { fromTime: A.time, fromPrice: A.price, toTime: B.time, toPrice: B.price, kind: 'PATTERN' },
            { fromTime: B.time, fromPrice: B.price, toTime: C.time, toPrice: C.price, kind: 'PATTERN' },
            { fromTime: C.time, fromPrice: C.price, toTime: dTime, toPrice: dPrice, kind: 'PATTERN' },
          ],
        })
      );
    };

    const adSpan = Math.abs(A.price - dPrice);
    const tpAd = bullish ? dPrice + adSpan * 0.618 : dPrice - adSpan * 0.618;

    // #84 Gartley (B ~0.618 XA, C 0.382-0.886 AB, D ~0.786 XA without exceeding X)
    if (
      enabled.has('GARTLEY_HARMONIC') &&
      abRatio >= 0.5 &&
      abRatio <= 0.72 &&
      bcRatio >= 0.35 &&
      bcRatio <= 0.92 &&
      xaRetraceD >= 0.72 &&
      xaRetraceD <= 0.86
    ) {
      const sl = bullish ? X.price - eff.slBufferUsd : X.price + eff.slBufferUsd;
      buildHarmonic('GARTLEY_HARMONIC', 'Gartley Harmonic Pattern', 84, sl, tpAd, `B=${abRatio.toFixed(2)}XA · D=${xaRetraceD.toFixed(2)}XA`);
    }

    // #85 Butterfly (B ~0.786 XA, D extends past X 1.24-1.65 XA)
    if (
      enabled.has('BUTTERFLY_HARMONIC') &&
      abRatio >= 0.7 &&
      abRatio <= 0.86 &&
      bcRatio >= 0.35 &&
      bcRatio <= 0.92 &&
      xaRetraceD >= 1.22 &&
      xaRetraceD <= 1.65
    ) {
      const sl = bullish ? dPrice - atr * 0.9 - eff.slBufferUsd : dPrice + atr * 0.9 + eff.slBufferUsd;
      buildHarmonic('BUTTERFLY_HARMONIC', 'Butterfly Harmonic Pattern', 85, sl, tpAd, `B=${abRatio.toFixed(2)}XA · D=${xaRetraceD.toFixed(2)}XA`);
    }

    // #86 Shark (C past A, D/PRZ 0.886-1.15 XA)
    if (
      enabled.has('SHARK_HARMONIC') &&
      abRatio >= 0.35 &&
      abRatio <= 0.65 &&
      bcRatio >= 1.05 &&
      bcRatio <= 1.65 &&
      xaRetraceD >= 0.85 &&
      xaRetraceD <= 1.15
    ) {
      const sl = bullish ? dPrice - atr * 0.9 - eff.slBufferUsd : dPrice + atr * 0.9 + eff.slBufferUsd;
      const cdTp = bullish ? dPrice + Math.abs(C.price - dPrice) * 0.618 : dPrice - Math.abs(C.price - dPrice) * 0.618;
      buildHarmonic('SHARK_HARMONIC', 'Shark Harmonic Pattern', 86, sl, cdTp, `BC=${bcRatio.toFixed(2)}AB · D=${xaRetraceD.toFixed(2)}XA`);
    }

    // #87 Cypher (B 0.382-0.618 XA, C past A, D ~0.786 XC)
    if (
      enabled.has('CYPHER_HARMONIC') &&
      abRatio >= 0.35 &&
      abRatio <= 0.65 &&
      (bullish ? C.price > A.price : C.price < A.price) &&
      xcRetraceD >= 0.72 &&
      xcRetraceD <= 0.85
    ) {
      const sl = bullish ? X.price - eff.slBufferUsd : X.price + eff.slBufferUsd;
      const cdTp = bullish ? dPrice + Math.abs(C.price - dPrice) * 0.618 : dPrice - Math.abs(C.price - dPrice) * 0.618;
      buildHarmonic('CYPHER_HARMONIC', 'Cypher Harmonic Pattern', 87, sl, cdTp, `D=${xcRetraceD.toFixed(2)}XC · C melewati A`);
    }

    // #88 5-0 Harmonic (BC extends >= 1.5 AB, D retraces 0.44-0.56 BC)
    const dRetraceBc = bc > 0 ? Math.abs(C.price - dPrice) / bc : 0;
    if (
      enabled.has('FIVE_O_HARMONIC') &&
      bcRatio >= 1.45 &&
      bcRatio <= 2.35 &&
      dRetraceBc >= 0.44 &&
      dRetraceBc <= 0.56
    ) {
      const sl = bullish ? B.price - eff.slBufferUsd : B.price + eff.slBufferUsd;
      buildHarmonic('FIVE_O_HARMONIC', '5-0 Harmonic Pattern', 88, sl, C.price, `D=${dRetraceBc.toFixed(2)}BC (50% Retrace)`);
    }

    // #89 White Swan (shallow B 0.35-0.55 XA, C past A, D close to X)
    if (
      enabled.has('WHITE_SWAN_HARMONIC') &&
      abRatio >= 0.35 &&
      abRatio <= 0.56 &&
      (bullish ? C.price > A.price : C.price < A.price) &&
      xaRetraceD >= 0.88 &&
      xaRetraceD <= 1.06
    ) {
      const sl = bullish ? Math.min(X.price, dPrice) - atr * 0.6 - eff.slBufferUsd : Math.max(X.price, dPrice) + atr * 0.6 + eff.slBufferUsd;
      buildHarmonic('WHITE_SWAN_HARMONIC', 'White Swan Harmonic Pattern', 89, sl, tpAd, `B=${abRatio.toFixed(2)}XA · D≈X`);
    }
  }

  return out;
}

// ============================================================================
// 4. WAVE / SWING & WYCKOFF PATTERNS (#90 - #100)
// ============================================================================

function scanWaveAndWyckoffPatterns(
  candles: Candle[],
  winPivots: PivotPoint[],
  winHighs: PivotPoint[],
  winLows: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  enabled: Set<PatternId>
): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  // #90 Three Drives Bullish & #91 Three Drives Bearish
  if (enabled.has('THREE_DRIVES_BULLISH') && winLows.length >= 3 && winHighs.length >= 2) {
    const d3 = winLows[winLows.length - 1];
    const d2 = winLows[winLows.length - 2];
    const d1 = winLows[winLows.length - 3];
    if (d3.price < d2.price - atr * 0.2 && d2.price < d1.price - atr * 0.2 && sigIdx - d3.idx <= 6) {
      const h12 = winHighs.find((h) => h.idx > d1.idx && h.idx < d2.idx);
      const h23 = winHighs.find((h) => h.idx > d2.idx && h.idx < d3.idx);
      if (h12 && h23) {
        const trigger = isBull(sigBar) && sigBar.close > d3.price + atr * 0.25;
        const entryP = trigger ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: '3drv-bull',
            patternId: 'THREE_DRIVES_BULLISH',
            patternName: 'Three Drives Bullish Reversal',
            videoRef: 'PDF #90 · Wave / Swing',
            direction: 'BUY',
            phase: trigger ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: d3.price + atr * 0.25,
            entryPrice: entryP,
            slPrice: d3.price - eff.slBufferUsd,
            tpPrice: Math.max(h12.price, h23.price),
            slRule: 'Di bawah low Drive ke-3',
            tpRule: 'Area Awal Drive 1 / 0.618 Penurunan',
            volumeNote: null,
            confidenceNote: `Drive 1 ($${d1.price.toFixed(1)}) -> Drive 2 ($${d2.price.toFixed(1)}) -> Drive 3 ($${d3.price.toFixed(1)})`,
            confidenceScore: trigger ? 78 : 60,
            qualityFactors: [`3 dorongan turun simetris`],
            points: [
              { time: d1.time, price: d1.price, label: 'D1' },
              { time: d2.time, price: d2.price, label: 'D2' },
              { time: d3.time, price: d3.price, label: 'D3' },
            ],
            lines: [
              { fromTime: d1.time, fromPrice: d1.price, toTime: d3.time, toPrice: d3.price, label: 'Three Drives Support', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  if (enabled.has('THREE_DRIVES_BEARISH') && winHighs.length >= 3 && winLows.length >= 2) {
    const d3 = winHighs[winHighs.length - 1];
    const d2 = winHighs[winHighs.length - 2];
    const d1 = winHighs[winHighs.length - 3];
    if (d3.price > d2.price + atr * 0.2 && d2.price > d1.price + atr * 0.2 && sigIdx - d3.idx <= 6) {
      const l12 = winLows.find((l) => l.idx > d1.idx && l.idx < d2.idx);
      const l23 = winLows.find((l) => l.idx > d2.idx && l.idx < d3.idx);
      if (l12 && l23) {
        const trigger = isBear(sigBar) && sigBar.close < d3.price - atr * 0.25;
        const entryP = trigger ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: '3drv-bear',
            patternId: 'THREE_DRIVES_BEARISH',
            patternName: 'Three Drives Bearish Reversal',
            videoRef: 'PDF #91 · Wave / Swing',
            direction: 'SELL',
            phase: trigger ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: d3.price - atr * 0.25,
            entryPrice: entryP,
            slPrice: d3.price + eff.slBufferUsd,
            tpPrice: Math.min(l12.price, l23.price),
            slRule: 'Di atas puncak Drive ke-3',
            tpRule: 'Area Dasar Drive 1 / 0.618 Kenaikan',
            volumeNote: null,
            confidenceNote: `Drive 1 ($${d1.price.toFixed(1)}) -> Drive 2 ($${d2.price.toFixed(1)}) -> Drive 3 ($${d3.price.toFixed(1)})`,
            confidenceScore: trigger ? 78 : 60,
            qualityFactors: [`3 dorongan naik simetris`],
            points: [
              { time: d1.time, price: d1.price, label: 'D1' },
              { time: d2.time, price: d2.price, label: 'D2' },
              { time: d3.time, price: d3.price, label: 'D3' },
            ],
            lines: [
              { fromTime: d1.time, fromPrice: d1.price, toTime: d3.time, toPrice: d3.price, label: 'Three Drives Res', kind: 'RESISTANCE' },
            ],
          })
        );
      }
    }
  }

  // #92 Elliott Impulse Wave (W0..W4 -> trading W5 breakout)
  if (enabled.has('ELLIOTT_IMPULSE_WAVE') && winPivots.length >= 5) {
    const p0 = winPivots[winPivots.length - 5];
    const p1 = winPivots[winPivots.length - 4];
    const p2 = winPivots[winPivots.length - 3];
    const p3 = winPivots[winPivots.length - 2];
    const p4 = winPivots[winPivots.length - 1];
    if (sigIdx - p4.idx <= 10 && p0.type !== p1.type && p1.type !== p2.type && p2.type !== p3.type && p3.type !== p4.type) {
      const bullImp = p0.type === 'LOW' && p2.price > p0.price && p3.price > p1.price && p4.price > p1.price && (p3.price - p2.price) >= (p1.price - p0.price);
      const bearImp = p0.type === 'HIGH' && p2.price < p0.price && p3.price < p1.price && p4.price < p1.price && (p2.price - p3.price) >= (p0.price - p1.price);
      if (bullImp) {
        const w1 = p1.price - p0.price;
        const trig = isBull(sigBar) && sigBar.close > p4.price + atr * 0.2;
        const entryP = trig ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'elliott-imp',
            patternId: 'ELLIOTT_IMPULSE_WAVE',
            patternName: 'Elliott Impulse Wave',
            videoRef: 'PDF #92 · Wave / Swing',
            direction: 'BUY',
            phase: trig ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: p3.price,
            entryPrice: entryP,
            slPrice: p4.price - eff.slBufferUsd,
            tpPrice: p4.price + w1 * 1.25,
            slRule: 'Di bawah Wave 4 (Tak overlap Wave 1)',
            tpRule: 'Proyeksi Wave 5 (0.618–1.00 Wave 1–3)',
            volumeNote: null,
            confidenceNote: `Bullish 1-2-3-4 menanti/ekspansi Wave 5`,
            confidenceScore: trig ? 78 : 61,
            qualityFactors: [`W2 tidak langgar awal W1`, `W4 di atas W1 (valid)`],
            points: [
              { time: p0.time, price: p0.price, label: '0' },
              { time: p1.time, price: p1.price, label: 'W1' },
              { time: p2.time, price: p2.price, label: 'W2' },
              { time: p3.time, price: p3.price, label: 'W3' },
              { time: p4.time, price: p4.price, label: 'W4' },
            ],
            lines: [
              { fromTime: p0.time, fromPrice: p0.price, toTime: p1.time, toPrice: p1.price, kind: 'PATTERN' },
              { fromTime: p1.time, fromPrice: p1.price, toTime: p2.time, toPrice: p2.price, kind: 'PATTERN' },
              { fromTime: p2.time, fromPrice: p2.price, toTime: p3.time, toPrice: p3.price, kind: 'PATTERN' },
              { fromTime: p3.time, fromPrice: p3.price, toTime: p4.time, toPrice: p4.price, kind: 'PATTERN' },
            ],
          })
        );
      } else if (bearImp) {
        const w1 = p0.price - p1.price;
        const trig = isBear(sigBar) && sigBar.close < p4.price - atr * 0.2;
        const entryP = trig ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'elliott-imp',
            patternId: 'ELLIOTT_IMPULSE_WAVE',
            patternName: 'Elliott Impulse Wave',
            videoRef: 'PDF #92 · Wave / Swing',
            direction: 'SELL',
            phase: trig ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: p3.price,
            entryPrice: entryP,
            slPrice: p4.price + eff.slBufferUsd,
            tpPrice: p4.price - w1 * 1.25,
            slRule: 'Di atas Wave 4 (Tak overlap Wave 1)',
            tpRule: 'Proyeksi Wave 5 ke Bawah',
            volumeNote: null,
            confidenceNote: `Bearish 1-2-3-4 ekspansi Wave 5 turun`,
            confidenceScore: trig ? 78 : 61,
            qualityFactors: [`W4 tak overlap W1`, `Wave 3 impulsif dominan`],
            points: [
              { time: p0.time, price: p0.price, label: '0' },
              { time: p1.time, price: p1.price, label: 'W1' },
              { time: p2.time, price: p2.price, label: 'W2' },
              { time: p3.time, price: p3.price, label: 'W3' },
              { time: p4.time, price: p4.price, label: 'W4' },
            ],
            lines: [
              { fromTime: p0.time, fromPrice: p0.price, toTime: p1.time, toPrice: p1.price, kind: 'PATTERN' },
              { fromTime: p1.time, fromPrice: p1.price, toTime: p2.time, toPrice: p2.price, kind: 'PATTERN' },
              { fromTime: p2.time, fromPrice: p2.price, toTime: p3.time, toPrice: p3.price, kind: 'PATTERN' },
              { fromTime: p3.time, fromPrice: p3.price, toTime: p4.time, toPrice: p4.price, kind: 'PATTERN' },
            ],
          })
        );
      }
    }
  }

  // #93 Elliott Zigzag & #94 Elliott Flat (A-B-C correction completion)
  if ((enabled.has('ELLIOTT_ZIGZAG') || enabled.has('ELLIOTT_FLAT')) && winPivots.length >= 4) {
    const pO = winPivots[winPivots.length - 4];
    const pA = winPivots[winPivots.length - 3];
    const pB = winPivots[winPivots.length - 2];
    const pC = winPivots[winPivots.length - 1];
    if (sigIdx - pC.idx <= 8 && pO.type !== pA.type && pA.type !== pB.type && pB.type !== pC.type) {
      const aLen = Math.abs(pA.price - pO.price);
      if (aLen >= atr * 0.9) {
        const bRetrace = Math.abs(pB.price - pA.price) / aLen;
        const bullResumption = pO.type === 'HIGH' && pC.type === 'LOW';
        const bearResumption = pO.type === 'LOW' && pC.type === 'HIGH';
        if (bullResumption || bearResumption) {
          const dir: TradeSide = bullResumption ? 'BUY' : 'SELL';
          const confirmed = bullResumption ? isBull(sigBar) && sigBar.close > pC.price + atr * 0.25 : isBear(sigBar) && sigBar.close < pC.price - atr * 0.25;
          const entryP = confirmed ? entryBar.open : sigBar.close;

          // Zigzag: B retraces 0.35-0.75 of A, C goes beyond A
          const pastA = bullResumption ? pC.price < pA.price - atr * 0.15 : pC.price > pA.price + atr * 0.15;
          if (enabled.has('ELLIOTT_ZIGZAG') && bRetrace >= 0.32 && bRetrace <= 0.78 && pastA) {
            out.push(
              makePattern({
                idSuffix: 'el-zz',
                patternId: 'ELLIOTT_ZIGZAG',
                patternName: 'Elliott Zigzag Correction',
                videoRef: 'PDF #93 · Wave / Swing',
                direction: dir,
                phase: confirmed ? 'TRIGGERED' : 'FORMING',
                sigBar,
                entryBar,
                triggerPrice: pC.price,
                entryPrice: entryP,
                slPrice: dir === 'BUY' ? pC.price - eff.slBufferUsd : pC.price + eff.slBufferUsd,
                tpPrice: pB.price,
                slRule: 'Di luar titik ekstrem Wave C',
                tpRule: 'Kembali melewati Wave B',
                volumeNote: null,
                confidenceNote: `ABC Zigzag selesai di C ($${pC.price.toFixed(1)})`,
                confidenceScore: confirmed ? 76 : 59,
                qualityFactors: [`Koreksi tajam A-B-C`],
                points: [
                  { time: pO.time, price: pO.price, label: '0' },
                  { time: pA.time, price: pA.price, label: 'A' },
                  { time: pB.time, price: pB.price, label: 'B' },
                  { time: pC.time, price: pC.price, label: 'C' },
                ],
                lines: [
                  { fromTime: pO.time, fromPrice: pO.price, toTime: pA.time, toPrice: pA.price, kind: 'PATTERN' },
                  { fromTime: pA.time, fromPrice: pA.price, toTime: pB.time, toPrice: pB.price, kind: 'PATTERN' },
                  { fromTime: pB.time, fromPrice: pB.price, toTime: pC.time, toPrice: pC.price, kind: 'PATTERN' },
                ],
              })
            );
          }

          // Flat: B returns >= 0.80 of A, C finishes near A
          if (enabled.has('ELLIOTT_FLAT') && bRetrace >= 0.8 && Math.abs(pC.price - pA.price) <= aLen * 0.38) {
            out.push(
              makePattern({
                idSuffix: 'el-flat',
                patternId: 'ELLIOTT_FLAT',
                patternName: 'Elliott Flat Correction',
                videoRef: 'PDF #94 · Wave / Swing',
                direction: dir,
                phase: confirmed ? 'TRIGGERED' : 'FORMING',
                sigBar,
                entryBar,
                triggerPrice: pC.price,
                entryPrice: entryP,
                slPrice: dir === 'BUY' ? Math.min(pA.price, pC.price) - eff.slBufferUsd : Math.max(pA.price, pC.price) + eff.slBufferUsd,
                tpPrice: pB.price,
                slRule: 'Di luar ekstrem akhir Wave C',
                tpRule: 'Melewati ekstrem Wave B',
                volumeNote: null,
                confidenceNote: `ABC Flat menyamping selesai di C ($${pC.price.toFixed(1)})`,
                confidenceScore: confirmed ? 75 : 58,
                qualityFactors: [`Koreksi sideways 3-3-5`],
                points: [
                  { time: pO.time, price: pO.price, label: '0' },
                  { time: pA.time, price: pA.price, label: 'A' },
                  { time: pB.time, price: pB.price, label: 'B' },
                  { time: pC.time, price: pC.price, label: 'C' },
                ],
                lines: [
                  { fromTime: pO.time, fromPrice: pO.price, toTime: pA.time, toPrice: pA.price, kind: 'PATTERN' },
                  { fromTime: pA.time, fromPrice: pA.price, toTime: pB.time, toPrice: pB.price, kind: 'PATTERN' },
                  { fromTime: pB.time, fromPrice: pB.price, toTime: pC.time, toPrice: pC.price, kind: 'PATTERN' },
                ],
              })
            );
          }
        }
      }
    }
  }

  // #95 Elliott Triangle Correction (A-B-C-D-E converging)
  if (enabled.has('ELLIOTT_TRIANGLE') && winPivots.length >= 5) {
    const A = winPivots[winPivots.length - 5];
    const B = winPivots[winPivots.length - 4];
    const C = winPivots[winPivots.length - 3];
    const D = winPivots[winPivots.length - 2];
    const E = winPivots[winPivots.length - 1];
    if (sigIdx - E.idx <= 8 && A.type !== B.type && B.type !== C.type && C.type !== D.type && D.type !== E.type) {
      const span1 = Math.abs(A.price - B.price);
      const span2 = Math.abs(C.price - D.price);
      const span3 = Math.abs(D.price - E.price);
      if (span1 >= atr * 0.9 && span2 < span1 * 0.9 && span3 < span2 * 0.95) {
        const upThr = Math.max(A.price, B.price, C.price, D.price);
        const dnThr = Math.min(A.price, B.price, C.price, D.price);
        const midHigh = Math.max(C.price, D.price);
        const midLow = Math.min(C.price, D.price);
        const upBreak = sigBar.close > midHigh && prevBar.close <= midHigh;
        const dnBreak = sigBar.close < midLow && prevBar.close >= midLow;
        const dir: TradeSide = dnBreak ? 'SELL' : 'BUY';
        const trig = upBreak || dnBreak;
        const entryP = trig ? entryBar.open : sigBar.close;
        out.push(
          makePattern({
            idSuffix: 'el-tri',
            patternId: 'ELLIOTT_TRIANGLE',
            patternName: 'Elliott Triangle Correction',
            videoRef: 'PDF #95 · Wave / Swing',
            direction: dir,
            phase: trig ? 'TRIGGERED' : 'FORMING',
            sigBar,
            entryBar,
            triggerPrice: dir === 'BUY' ? midHigh : midLow,
            entryPrice: entryP,
            slPrice: dir === 'BUY' ? Math.min(E.price, midLow) - eff.slBufferUsd : Math.max(E.price, midHigh) + eff.slBufferUsd,
            tpPrice: dir === 'BUY' ? upThr + span1 * 0.75 : dnThr - span1 * 0.75,
            slRule: 'Di sisi berlawanan titik D/E',
            tpRule: 'Lebar Gelombang A searah Thrust',
            volumeNote: null,
            confidenceNote: `A-B-C-D-E menyempit menanti thrust`,
            confidenceScore: trig ? 77 : 59,
            qualityFactors: [`5 sub-gelombang menyempit`],
            points: [
              { time: A.time, price: A.price, label: 'A' },
              { time: B.time, price: B.price, label: 'B' },
              { time: C.time, price: C.price, label: 'C' },
              { time: D.time, price: D.price, label: 'D' },
              { time: E.time, price: E.price, label: 'E' },
            ],
            lines: [
              { fromTime: A.time, fromPrice: A.price, toTime: C.time, toPrice: C.price, kind: 'PATTERN' },
              { fromTime: B.time, fromPrice: B.price, toTime: D.time, toPrice: D.price, kind: 'PATTERN' },
            ],
          })
        );
      }
    }
  }

  // #96-#100 WYCKOFF SCHEMATICS (Trading Range 14..24 bars)
  if (
    sigIdx >= 24 &&
    (enabled.has('WYCKOFF_ACCUMULATION') ||
      enabled.has('WYCKOFF_DISTRIBUTION') ||
      enabled.has('WYCKOFF_SPRING') ||
      enabled.has('WYCKOFF_UTAD') ||
      enabled.has('WYCKOFF_REACCUMULATION'))
  ) {
    const trStart = sigIdx - 18;
    const trEnd = sigIdx - 2;
    const trHiObj = localSwingHigh(candles, trStart, trEnd);
    const trLoObj = localSwingLow(candles, trStart, trEnd);
    const rangeTop = trHiObj.price;
    const rangeBot = trLoObj.price;
    const rangeH = rangeTop - rangeBot;

    if (rangeH >= atr * 1.1 && rangeH <= atr * 7.5) {
      const preUp = isUptrend(candles, trStart, atr, 10, 0.7);
      const preDn = isDowntrend(candles, trStart, atr, 10, 0.7);
      const volBreak = avgVol(candles, sigIdx - 1, sigIdx);
      const volRange = avgVol(candles, trStart, trEnd - 1);

      // #96 Wyckoff Accumulation SOS Breakout
      if (
        enabled.has('WYCKOFF_ACCUMULATION') &&
        preDn &&
        sigBar.close > rangeTop &&
        prevBar.close <= rangeTop + atr * 0.1 &&
        (!eff.useVolumeFilter || volRange <= 0 || volBreak >= volRange * 0.95)
      ) {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'wy-acc',
            patternId: 'WYCKOFF_ACCUMULATION',
            patternName: 'Wyckoff Accumulation Schematic',
            videoRef: 'PDF #96 · Wyckoff',
            direction: 'BUY',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: rangeTop,
            entryPrice: entryP,
            slPrice: rangeBot - eff.slBufferUsd,
            tpPrice: rangeTop + rangeH,
            slRule: 'Di bawah LPS / Dasar Trading Range',
            tpRule: 'Tinggi Range Akumulasi ke Atas (Markup)',
            volumeNote: volRange > 0 ? `Vol SOS ${volBreak.toFixed(0)} vs Range ${volRange.toFixed(0)}` : null,
            confidenceNote: `SOS Breakout di atas Range $${rangeTop.toFixed(1)}`,
            confidenceScore: 79 + (volBreak > volRange ? 8 : 0),
            qualityFactors: [`Akumulasi pasca-downtrend`, `Range $${rangeBot.toFixed(1)}–$${rangeTop.toFixed(1)}`],
            points: [
              { time: candles[trLoObj.idx].time, price: rangeBot, label: 'SC/ST' },
              { time: candles[trHiObj.idx].time, price: rangeTop, label: 'AR' },
              { time: sigBar.time, price: sigBar.close, label: 'SOS' },
            ],
            lines: [
              { fromTime: candles[trStart].time, fromPrice: rangeTop, toTime: sigBar.time, toPrice: rangeTop, label: 'Range Res (AR)', kind: 'RESISTANCE' },
              { fromTime: candles[trStart].time, fromPrice: rangeBot, toTime: sigBar.time, toPrice: rangeBot, label: 'Range Sup (SC)', kind: 'SUPPORT' },
            ],
          })
        );
      }

      // #97 Wyckoff Distribution SOW Breakdown
      if (
        enabled.has('WYCKOFF_DISTRIBUTION') &&
        preUp &&
        sigBar.close < rangeBot &&
        prevBar.close >= rangeBot - atr * 0.1 &&
        (!eff.useVolumeFilter || volRange <= 0 || volBreak >= volRange * 0.95)
      ) {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'wy-dist',
            patternId: 'WYCKOFF_DISTRIBUTION',
            patternName: 'Wyckoff Distribution Schematic',
            videoRef: 'PDF #97 · Wyckoff',
            direction: 'SELL',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: rangeBot,
            entryPrice: entryP,
            slPrice: rangeTop + eff.slBufferUsd,
            tpPrice: rangeBot - rangeH,
            slRule: 'Di atas LPSY / Range Distribusi',
            tpRule: 'Tinggi Range Distribusi ke Bawah (Markdown)',
            volumeNote: volRange > 0 ? `Vol SOW ${volBreak.toFixed(0)} vs Range ${volRange.toFixed(0)}` : null,
            confidenceNote: `SOW Breakdown di bawah Range $${rangeBot.toFixed(1)}`,
            confidenceScore: 79 + (volBreak > volRange ? 8 : 0),
            qualityFactors: [`Distribusi pasca-uptrend`, `Breakdown Support Range`],
            points: [
              { time: candles[trHiObj.idx].time, price: rangeTop, label: 'BC/UT' },
              { time: candles[trLoObj.idx].time, price: rangeBot, label: 'AR' },
              { time: sigBar.time, price: sigBar.close, label: 'SOW' },
            ],
            lines: [
              { fromTime: candles[trStart].time, fromPrice: rangeTop, toTime: sigBar.time, toPrice: rangeTop, label: 'Range Res', kind: 'RESISTANCE' },
              { fromTime: candles[trStart].time, fromPrice: rangeBot, toTime: sigBar.time, toPrice: rangeBot, label: 'Range Sup (AR)', kind: 'SUPPORT' },
            ],
          })
        );
      }

      // #98 Wyckoff Spring (temporary dip below rangeBot of trStart..sigIdx-4 then fast reclaim inside range)
      if (enabled.has('WYCKOFF_SPRING')) {
        const coreBot = localSwingLow(candles, trStart, sigIdx - 4).price;
        const springBar = prevBar.low < coreBot ? prevBar : sigBar.low < coreBot ? sigBar : null;
        if (springBar && sigBar.close > coreBot && isBull(sigBar) && coreBot > rangeTop - rangeH * 1.1) {
          const entryP = entryBar.open;
          out.push(
            makePattern({
              idSuffix: 'wy-spring',
              patternId: 'WYCKOFF_SPRING',
              patternName: 'Wyckoff Spring',
              videoRef: 'PDF #98 · Wyckoff',
              direction: 'BUY',
              phase: 'TRIGGERED',
              sigBar,
              entryBar,
              triggerPrice: coreBot,
              entryPrice: entryP,
              slPrice: Math.min(springBar.low, sigBar.low) - eff.slBufferUsd,
              tpPrice: rangeTop,
              slRule: 'Di bawah titik terendah sweep Spring',
              tpRule: 'Batas Atas Range / SOS Breakout',
              volumeNote: null,
              confidenceNote: `Sweep di bawah $${coreBot.toFixed(1)} & langsung reclaim masuk range`,
              confidenceScore: 81,
              qualityFactors: [`False breakdown Spring Fase C`, `Reclaim cepat di atas support`],
              points: [
                { time: springBar.time, price: springBar.low, label: 'Spring' },
                { time: sigBar.time, price: sigBar.close, label: 'Reclaim' },
              ],
              lines: [
                { fromTime: candles[trStart].time, fromPrice: coreBot, toTime: sigBar.time, toPrice: coreBot, label: 'Support Range', kind: 'SUPPORT' },
                { fromTime: candles[trStart].time, fromPrice: rangeTop, toTime: sigBar.time, toPrice: rangeTop, label: 'Target Atas Range', kind: 'RESISTANCE' },
              ],
            })
          );
        }
      }

      // #99 Wyckoff UTAD (temporary spike above rangeTop of trStart..sigIdx-4 then fast close back below)
      if (enabled.has('WYCKOFF_UTAD')) {
        const coreTop = localSwingHigh(candles, trStart, sigIdx - 4).price;
        const utadBar = prevBar.high > coreTop ? prevBar : sigBar.high > coreTop ? sigBar : null;
        if (utadBar && sigBar.close < coreTop && isBear(sigBar)) {
          const entryP = entryBar.open;
          out.push(
            makePattern({
              idSuffix: 'wy-utad',
              patternId: 'WYCKOFF_UTAD',
              patternName: 'Wyckoff Upthrust After Distribution (UTAD)',
              videoRef: 'PDF #99 · Wyckoff',
              direction: 'SELL',
              phase: 'TRIGGERED',
              sigBar,
              entryBar,
              triggerPrice: coreTop,
              entryPrice: entryP,
              slPrice: Math.max(utadBar.high, sigBar.high) + eff.slBufferUsd,
              tpPrice: rangeBot,
              slRule: 'Di atas puncak tertinggi UTAD',
              tpRule: 'Batas Bawah Range / SOW',
              volumeNote: null,
              confidenceNote: `False breakout di atas $${coreTop.toFixed(1)} terjebak turun masuk range`,
              confidenceScore: 81,
              qualityFactors: [`Bull trap UTAD di resistance range`],
              points: [
                { time: utadBar.time, price: utadBar.high, label: 'UTAD' },
                { time: sigBar.time, price: sigBar.close, label: 'Drop' },
              ],
              lines: [
                { fromTime: candles[trStart].time, fromPrice: coreTop, toTime: sigBar.time, toPrice: coreTop, label: 'Resistance Range', kind: 'RESISTANCE' },
                { fromTime: candles[trStart].time, fromPrice: rangeBot, toTime: sigBar.time, toPrice: rangeBot, label: 'Target Bawah Range', kind: 'SUPPORT' },
              ],
            })
          );
        }
      }

      // #100 Wyckoff Re-accumulation (range pause during uptrend then SOS breakout)
      if (
        enabled.has('WYCKOFF_REACCUMULATION') &&
        preUp &&
        sigBar.close > rangeTop &&
        prevBar.close <= rangeTop + atr * 0.1 &&
        (!eff.useVolumeFilter || volRange <= 0 || volBreak >= volRange * 0.95)
      ) {
        const entryP = entryBar.open;
        out.push(
          makePattern({
            idSuffix: 'wy-reacc',
            patternId: 'WYCKOFF_REACCUMULATION',
            patternName: 'Wyckoff Re-accumulation Schematic',
            videoRef: 'PDF #100 · Wyckoff',
            direction: 'BUY',
            phase: 'TRIGGERED',
            sigBar,
            entryBar,
            triggerPrice: rangeTop,
            entryPrice: entryP,
            slPrice: rangeBot - eff.slBufferUsd,
            tpPrice: rangeTop + rangeH,
            slRule: 'Di bawah LPS / Support Re-akumulasi',
            tpRule: 'Tinggi Range ke Atas (Lanjut Uptrend)',
            volumeNote: volRange > 0 ? `Vol SOS ${volBreak.toFixed(0)} vs Range ${volRange.toFixed(0)}` : null,
            confidenceNote: `Re-akumulasi di tengah uptrend · Breakout $${rangeTop.toFixed(1)}`,
            confidenceScore: 78 + (volBreak > volRange ? 6 : 0),
            qualityFactors: [`Uptrend jeda dalam range lalu SOS breakout`],
            points: [
              { time: candles[trLoObj.idx].time, price: rangeBot, label: 'LPS' },
              { time: sigBar.time, price: sigBar.close, label: 'SOS' },
            ],
            lines: [
              { fromTime: candles[trStart].time, fromPrice: rangeTop, toTime: sigBar.time, toPrice: rangeTop, label: 'Re-Acc Top', kind: 'RESISTANCE' },
              { fromTime: candles[trStart].time, fromPrice: rangeBot, toTime: sigBar.time, toPrice: rangeBot, label: 'Re-Acc Base', kind: 'SUPPORT' },
            ],
          })
        );
      }
    }
  }

  return out;
}

// ============================================================================
// MAIN ORCHESTRATOR: scanWorkbookPatternsAtBar
// ============================================================================

export function scanWorkbookPatternsAtBar(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number,
  enabled: Set<PatternId>
): DetectedPattern[] {
  const results: DetectedPattern[] = [];
  if (sigIdx < 16 || sigIdx >= candles.length) return results;

  const winStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const winPivots: PivotPoint[] = [];
  const winHighs: PivotPoint[] = [];
  const winLows: PivotPoint[] = [];
  for (let i = 0; i < pivots.length; i++) {
    const p = pivots[i];
    if (p.idx >= winStart && p.confirmIdx <= sigIdx) {
      winPivots.push(p);
      if (p.type === 'HIGH') winHighs.push(p);
      else winLows.push(p);
    }
  }

  // Structural / Chart Reversals / Formations / Channels
  if (enabled.has('HEAD_AND_SHOULDERS_TOP')) {
    const p = detectHeadAndShoulders(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr, false);
    if (p) results.push(p);
  }
  if (enabled.has('INVERSE_HEAD_AND_SHOULDERS')) {
    const p = detectHeadAndShoulders(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr, true);
    if (p) results.push(p);
  }
  if (enabled.has('DOUBLE_TOP')) {
    const p = detectDoubleTopBottom(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr, false);
    if (p) results.push(p);
  }
  if (enabled.has('DOUBLE_BOTTOM')) {
    const p = detectDoubleTopBottom(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr, true);
    if (p) results.push(p);
  }
  if (enabled.has('TRIPLE_TOP')) {
    const p = detectTripleTop(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr);
    if (p) results.push(p);
  }
  if (enabled.has('ASCENDING_TRIANGLE')) {
    const p = detectAscendingTriangle(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr);
    if (p) results.push(p);
  }
  if (enabled.has('SYMMETRICAL_TRIANGLE')) {
    const p = detectSymmetricalTriangle(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr);
    if (p) results.push(p);
  }

  results.push(...detectRectangleChannelOrBroadening(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr, enabled));
  results.push(...detectDiamondAndIslandAndVPipeBump123(candles, winHighs, winLows, sigIdx, nextIdx, eff, atr, enabled));

  // Candlestick (#25-#83)
  results.push(...scanCandlestickPatterns(candles, sigIdx, nextIdx, eff, atr, enabled));

  // Harmonic (#84-#89)
  results.push(...scanHarmonicPatterns(candles, winPivots, sigIdx, nextIdx, eff, atr, enabled));

  // Wave / Swing (#90-#95) & Wyckoff (#96-#100)
  results.push(...scanWaveAndWyckoffPatterns(candles, winPivots, winHighs, winLows, sigIdx, nextIdx, eff, atr, enabled));

  return results;
}
