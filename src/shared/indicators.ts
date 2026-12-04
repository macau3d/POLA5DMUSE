import type {
  BacktestResult,
  BacktestTrade,
  BotConfig,
  Candle,
  DetectedPattern,
  GateCheck,
  MarketAnalysis,
  PatternBias,
  PatternCategory,
  PatternId,
  PatternOverlayLine,
  PatternOverlayPoint,
  SignalMarker,
  SkippedSignalEntry,
  SymbolType,
  Timeframe,
  TradeSide,
} from './types.ts';
import {
  PATTERN_CATEGORY_LABELS,
  WORKBOOK_100_CATALOG,
  type PatternCatalogItem,
} from './workbookCatalog.ts';
import { scanWorkbookPatternsAtBar, type PivotPoint } from './workbookDetectors.ts';

export { PATTERN_CATEGORY_LABELS, WORKBOOK_100_CATALOG, type PatternCatalogItem };

export const SUPPORTED_TIMEFRAMES: { value: Timeframe; label: string; seconds: number; mql5Enum: string }[] = [
  { value: '1m', label: 'M1 (1 Menit)', seconds: 60, mql5Enum: 'PERIOD_M1' },
  { value: '5m', label: 'M5 (5 Menit)', seconds: 300, mql5Enum: 'PERIOD_M5' },
  { value: '15m', label: 'M15 (15 Menit)', seconds: 900, mql5Enum: 'PERIOD_M15' },
  { value: '1h', label: 'H1 (1 Jam)', seconds: 3600, mql5Enum: 'PERIOD_H1' },
];

export function getTimeframeSeconds(tf: Timeframe = '5m'): number {
  const found = SUPPORTED_TIMEFRAMES.find((t) => t.value === tf);
  return found ? found.seconds : 300;
}

export const SUPPORTED_TIMEZONES: { value: string; label: string; utcOffsetHours: number }[] = [
  { value: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta · UTC+7)', utcOffsetHours: 7 },
  { value: 'Asia/Makassar', label: 'WITA (Asia/Makassar · UTC+8)', utcOffsetHours: 8 },
  { value: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura · UTC+9)', utcOffsetHours: 9 },
  { value: 'Asia/Singapore', label: 'SGT (Asia/Singapore · UTC+8)', utcOffsetHours: 8 },
  { value: 'Asia/Tokyo', label: 'JST (Asia/Tokyo · UTC+9)', utcOffsetHours: 9 },
  { value: 'Europe/London', label: 'London (Europe/London · UTC+0/+1)', utcOffsetHours: 0 },
  { value: 'America/New_York', label: 'New York (America/New_York · UTC-5/-4)', utcOffsetHours: -5 },
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)', utcOffsetHours: 0 },
];

const LEGACY_PATTERN_CATALOG: PatternCatalogItem[] = [
  {
    id: 'BEARISH_FLAG',
    name: 'Bearish Flag',
    videoRef: 'Video #1 & #10',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: true,
    entryRule: 'Short saat harga menembus support kanal di titik C',
    targetRule: 'Proyeksi 100% tinggi tiang AB ke bawah (CD=AB)',
    stopRule: 'Di atas resistance bendera',
    clipNote: 'Volume awal besar di tiang AB lalu berkurang selama konsolidasi.',
  },
  {
    id: 'THREE_VALLEYS_ABCD',
    name: 'Tiga Lembah (AB=CD)',
    videoRef: 'Video #2',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Long di area C setelah false breakdown/pantulan support 3 lembah',
    targetRule: 'Ukur kenaikan AB lalu proyeksikan dari C ke D (AB=CD)',
    stopRule: 'Di bawah titik C',
    clipNote: 'Tiga lembah di dekat support; sempat menembus support lalu memantul naik dari C (liquidity sweep).',
  },
  {
    id: 'BEARISH_CUP_HANDLE',
    name: 'Inverted Cup & Handle',
    videoRef: 'Video #3 & #5',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: true,
    entryRule: 'Short saat breakdown di bawah support handle',
    targetRule: 'Proyeksi 100% kedalaman cup ke bawah dari breakout',
    stopRule: 'Di atas puncak handle',
    clipNote: 'Kubah terbalik di atas zona support, pullback kecil membentuk handle dengan volume meningkat di handle.',
  },
  {
    id: 'BEARISH_BAT',
    name: 'Bearish Bat (XABCD)',
    videoRef: 'Video #4 & #10',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Short di/dekat area D (~0.886 XA & ~1.75 BC)',
    targetRule: 'Level rendah sebelumnya (area A / C) atau zona bawah',
    stopRule: 'Di atas titik D / X',
    clipNote: 'Harmonik XABCD: B ~0.42 XA, C ~0.749 AB, D ~0.886 XA sebagai area pembalikan.',
  },
  {
    id: 'BULLISH_CRAB',
    name: 'Bullish Crab (XABCD)',
    videoRef: 'Video #6',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Long di titik D (ekstensi ~1.618 XA)',
    targetRule: 'Asumsi Pelengkap: Area B/A atau Fallback RR',
    stopRule: 'Asumsi Pelengkap: Di bawah titik D + buffer',
    clipNote: 'B 0.382–0.618 XA, C 0.382–0.886 AB, D ekstensi Fibonacci Crab (~1.618 XA).',
  },
  {
    id: 'FALLING_WEDGE',
    name: 'Falling Wedge',
    videoRef: 'Video #7 & #12',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: true,
    entryRule: 'Long setelah breakout ke atas resistance wedge',
    targetRule: 'Target 1 resistance lokal; Target 2 awal pembentukan wedge',
    stopRule: 'Di bawah support / low struktur wedge',
    clipNote: 'Lower highs & lower lows menyempit saat downtrend melemah; volume & volatilitas mengecil.',
  },
  {
    id: 'BULLISH_CUP',
    name: 'Bullish Cup (Tanpa Handle)',
    videoRef: 'Video #8 & #19',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Long saat pemulihan menembus rim / resistance sisi kanan cup',
    targetRule: 'Proyeksi kedalaman cup ke atas dari resistance',
    stopRule: 'Di bawah dasar atau low konsolidasi terakhir',
    clipNote: 'Downtrend melambat membentuk dasar membulat tanpa handle jelas, lalu pulih menembus rim.',
  },
  {
    id: 'BULLISH_WOLFE_WAVE',
    name: 'Bullish Wolfe Wave',
    videoRef: 'Video #9',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Long di zona titik 5 (tembus sebentar garis 1–3 lalu pantul)',
    targetRule: 'Titik 6 pada proyeksi garis 1–4 (EPA)',
    stopRule: 'Sedikit di bawah titik 5',
    clipNote: 'Struktur 5 gelombang (1–5) menuju Sweet Zone titik 5 dengan target proyeksi garis 1–4.',
  },
  {
    id: 'RISING_WEDGE',
    name: 'Rising Wedge',
    videoRef: 'Video #10',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Short saat support miring ke atas ditembus ke bawah',
    targetRule: 'Zona bawah / awal pembentukan support wedge',
    stopRule: 'Di atas puncak / resistance wedge',
    clipNote: 'Higher highs & higher lows menyempit ke atas; breakdown support memicu penurunan.',
  },
  {
    id: 'BULLISH_FLAG',
    name: 'Bullish Flag',
    videoRef: 'Video #11',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: true,
    entryRule: 'Long saat harga menembus resistance flag ke atas',
    targetRule: 'Proyeksi tinggi flagpole AB dari breakout (AB=CD)',
    stopRule: 'Di bawah support atau low konsolidasi flag',
    clipNote: 'Kenaikan tajam flagpole diikuti konsolidasi turun dalam kanal dengan volume cenderung turun.',
  },
  {
    id: 'BULLISH_DRAGON',
    name: 'Dragon Pattern Bullish',
    videoRef: 'Video #13',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Long setelah Paw 2 terbentuk & menembus garis tren Head–Hump',
    targetRule: 'Area resistance setinggi Head (Tail of the Dragon)',
    stopRule: 'Di bawah area breakout / Paw 2',
    clipNote: 'Struktur Head, Paw 1, Hump, Paw 2, dan Tail; breakout garis tren Head–Hump memicu reli.',
  },
  {
    id: 'THREE_INSIDE_DOWN',
    name: 'Three Inside Down',
    videoRef: 'Video #14',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: true,
    entryRule: 'Short setelah candle ke-3 bearish menutup di bawah open candle ke-1',
    targetRule: 'Support terdekat atau minimal rasio R:R 1:2',
    stopRule: 'Di atas high candle pertama',
    clipNote: 'Candlestick reversal bearish pasca-uptrend dengan konfirmasi volume & divergensi RSI.',
  },
  {
    id: 'TRIPLE_BOTTOM',
    name: 'Triple Bottom',
    videoRef: 'Video #15',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: true,
    entryRule: 'Long pada breakout neckline ke atas',
    targetRule: 'Proyeksi jarak support–neckline ke atas dari breakout',
    stopRule: 'Di bawah area breakout / neckline',
    clipNote: 'Tiga low sejajar di sekitar support pasca-downtrend; volume menurun saat pola terbentuk.',
  },
  {
    id: 'BEARISH_WOLFE_WAVE',
    name: 'Bearish Wolfe Wave',
    videoRef: 'Video #16',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Short di titik 5 / Sweet Zone sekitar garis proyeksi 1–3',
    targetRule: 'Titik 6 saat proyeksi garis 1–4 (EPA) bertemu harga',
    stopRule: 'Di atas titik 5',
    clipNote: 'Struktur 5 titik bearish; zona entry short pada Sweet Zone di sekitar proyeksi garis 1–3.',
  },
  {
    id: 'THREE_VALLEYS_RIVER',
    name: 'Three Valleys & a River',
    videoRef: 'Video #17 & #21',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Short di puncak C setelah kenaikan pasca-breakout selesai',
    targetRule: 'Proyeksi jarak AB dari C ke titik D ("River")',
    stopRule: 'Di atas puncak C',
    clipNote: 'Tiga lembah di bawah resistance menurun; setelah tembus naik ke C, entry short menuju River (CD=AB).',
  },
  {
    id: 'DESCENDING_TRIANGLE',
    name: 'Descending Triangle',
    videoRef: 'Video #18',
    direction: 'SELL',
    bias: 'SELL',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: true,
    entryRule: 'Short ketika harga menembus support mendatar ke bawah',
    targetRule: 'Proyeksi tinggi bagian terlebar segitiga ke bawah dari breakout',
    stopRule: 'Di atas resistance diagonal / puncak terakhir',
    clipNote: 'Lower highs menekan support datar; volume cenderung turun saat pola menyempit.',
  },
  {
    id: 'BULL_PENNANT',
    name: 'Bull Pennant',
    videoRef: 'Video #20',
    direction: 'BUY',
    bias: 'BUY',
    category: 'LEGACY_21_VIDEO',
    sourcePack: 'VIDEO_21',
    usesVolume: false,
    entryRule: 'Long ketika harga breakout ke atas resistance pennant di titik C',
    targetRule: 'Proyeksi tinggi flagpole AB dari breakout ke titik D (AB=CD)',
    stopRule: 'Di bawah support pennant',
    clipNote: 'Kenaikan tajam AB diikuti konsolidasi segitiga menyempit lalu breakout lanjut naik.',
  },
];

export const PATTERN_CATALOG: PatternCatalogItem[] = [...LEGACY_PATTERN_CATALOG, ...WORKBOOK_100_CATALOG];

export const ALL_PATTERN_IDS: PatternId[] = PATTERN_CATALOG.map((p) => p.id);

export const PATTERN_BY_ID = new Map<PatternId, PatternCatalogItem>(
  PATTERN_CATALOG.map((p) => [p.id, p])
);

export const PATTERN_INDEX_BY_ID = new Map<PatternId, number>(
  PATTERN_CATALOG.map((p, idx) => [p.id, idx + 1])
);

export interface PatternStrategyPreset {
  id: 'ALL_117' | 'MACRO_WYCKOFF' | 'HARMONIC_WAVE' | 'LEGACY_21' | 'NO_CANDLESTICK';
  label: string;
  description: string;
  patternIds: PatternId[];
}

export const PATTERN_STRATEGY_PRESETS: PatternStrategyPreset[] = [
  {
    id: 'ALL_117',
    label: `Semua ${PATTERN_CATALOG.length}`,
    description: 'Aktifkan seluruh 117 pola (100 Workbook + 21 Video)',
    patternIds: [...ALL_PATTERN_IDS],
  },
  {
    id: 'MACRO_WYCKOFF',
    label: 'Makro & Wyckoff',
    description: 'Fokus Chart Reversal, Formation, Channel & Wyckoff tanpa noise candle tunggal',
    patternIds: PATTERN_CATALOG.filter(
      (p) =>
        p.category === 'CHART_REVERSAL' ||
        p.category === 'CHART_FORMATION' ||
        p.category === 'PRICE_ACTION_REVERSAL' ||
        p.category === 'CHANNEL' ||
        p.category === 'WYCKOFF'
    ).map((p) => p.id),
  },
  {
    id: 'HARMONIC_WAVE',
    label: 'Harmonik & Wave',
    description: 'XABCD (Gartley, Butterfly, Bat, Crab, Shark, Cypher), Wolfe & Elliott Wave',
    patternIds: PATTERN_CATALOG.filter(
      (p) =>
        p.category === 'HARMONIC' ||
        p.category === 'WAVE_SWING' ||
        p.id === 'BEARISH_BAT' ||
        p.id === 'BULLISH_CRAB' ||
        p.id === 'BULLISH_WOLFE_WAVE' ||
        p.id === 'BEARISH_WOLFE_WAVE'
    ).map((p) => p.id),
  },
  {
    id: 'LEGACY_21',
    label: '21 Video (17 Pola)',
    description: 'Hanya 17 pola strategi klasik dari materi 21 Video',
    patternIds: PATTERN_CATALOG.filter((p) => p.sourcePack === 'VIDEO_21').map((p) => p.id),
  },
  {
    id: 'NO_CANDLESTICK',
    label: 'Tanpa Candlestick',
    description: '58 pola struktur chart, harmonik, wave, Wyckoff & 21 Video (tanpa pola 1–5 bar)',
    patternIds: PATTERN_CATALOG.filter((p) => p.category !== 'CANDLESTICK').map((p) => p.id),
  },
];

export function getPatternMt5Comment(patternId?: PatternId | null, patternName?: string | null): string {
  const idx = patternId ? PATTERN_INDEX_BY_ID.get(patternId) : undefined;
  const rawName = (patternName || (patternId ? PATTERN_BY_ID.get(patternId)?.name : '') || 'Signal').trim();
  if (idx) {
    return `PDF#${idx}:${rawName}`.slice(0, 28);
  }
  return `PDF:${rawName}`.slice(0, 28);
}

export function resolvePatternFromComment(comment?: string): PatternCatalogItem | null {
  if (!comment || !comment.trim()) return null;
  const trimmed = comment.trim();

  // Priority 1: compact collision-free catalog code "PDF#<idx>:..."
  const codeMatch = trimmed.match(/^pdf#(\d{1,3})(?::|$|\s)/i);
  if (codeMatch) {
    const num = Number(codeMatch[1]);
    if (Number.isInteger(num) && num >= 1 && num <= PATTERN_CATALOG.length) {
      return PATTERN_CATALOG[num - 1];
    }
  }

  const rawClean = trimmed.toLowerCase().replace(/^pdf(?:#\d+)?[:\s]*/i, '').trim();
  const clean = rawClean.replace(/\s*\((bullish|bearish)\)\s*$/i, '').trim();
  if (!clean) return null;
  // Exact match first
  for (const item of PATTERN_CATALOG) {
    if (item.name.toLowerCase() === clean) return item;
  }
  // Substring or MQL5 24-char truncated prefix match
  for (const item of PATTERN_CATALOG) {
    const nameLower = item.name.toLowerCase();
    if (
      clean.includes(nameLower) ||
      (clean.length >= 10 && nameLower.startsWith(clean)) ||
      (clean.length >= 12 && nameLower.includes(clean))
    ) {
      return item;
    }
  }
  if (clean.includes('river') || clean.includes('three valleys &')) return PATTERN_CATALOG.find((p) => p.id === 'THREE_VALLEYS_RIVER') ?? null;
  if (clean.includes('lembah') || clean.includes('ab=cd')) return PATTERN_CATALOG.find((p) => p.id === 'THREE_VALLEYS_ABCD') ?? null;
  if (clean.includes('bullish flag')) return PATTERN_CATALOG.find((p) => p.id === 'BULLISH_FLAG') ?? null;
  if (clean.includes('bearish flag')) return PATTERN_CATALOG.find((p) => p.id === 'BEARISH_FLAG') ?? null;
  if (clean.includes('cup & handle') && clean.includes('inverted')) return PATTERN_CATALOG.find((p) => p.id === 'BEARISH_CUP_HANDLE') ?? null;
  if (clean.includes('bullish cup')) return PATTERN_CATALOG.find((p) => p.id === 'BULLISH_CUP') ?? null;
  if (clean.includes('bearish bat')) return PATTERN_CATALOG.find((p) => p.id === 'BEARISH_BAT') ?? null;
  if (clean.includes('bullish crab')) return PATTERN_CATALOG.find((p) => p.id === 'BULLISH_CRAB') ?? null;
  if (clean.includes('rising wedge')) return PATTERN_CATALOG.find((p) => p.id === 'RISING_WEDGE') ?? null;
  if (clean.includes('falling wedge')) return PATTERN_CATALOG.find((p) => p.id === 'FALLING_WEDGE') ?? null;
  if (clean.includes('bearish wolfe')) return PATTERN_CATALOG.find((p) => p.id === 'BEARISH_WOLFE_WAVE') ?? null;
  if (clean.includes('wolfe')) return PATTERN_CATALOG.find((p) => p.id === 'BULLISH_WOLFE_WAVE') ?? null;
  if (clean.includes('dragon')) return PATTERN_CATALOG.find((p) => p.id === 'BULLISH_DRAGON') ?? null;
  if (clean.includes('three inside down')) return PATTERN_CATALOG.find((p) => p.id === 'THREE_INSIDE_DOWN') ?? null;
  if (clean.includes('triple bottom')) return PATTERN_CATALOG.find((p) => p.id === 'TRIPLE_BOTTOM') ?? null;
  if (clean.includes('descending triangle')) return PATTERN_CATALOG.find((p) => p.id === 'DESCENDING_TRIANGLE') ?? null;
  if (clean.includes('pennant')) return PATTERN_CATALOG.find((p) => p.id === 'BULL_PENNANT') ?? null;
  return null;
}

export function getUsdPerDollarMovePerLot(_symbol?: string): number {
  // BTCUSDm (Exness Standard USD): 1.00 lot = 1 BTC = $1.00 USD per $1 price move
  return 1;
}

export function formatUsdAmount(amount: number, showSign = false): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = showSign ? (safe >= 0 ? '+' : '-') : safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}$${formatted}`;
}

export function getSymbolPresetDefaults(): Omit<BotConfig, 'symbol' | 'timeframe'> {
  return {
    enabledPatterns: [...ALL_PATTERN_IDS],
    patternWindowBars: 56,
    pivotLookback: 2,
    requireCandleClose: true,
    useVolumeFilter: true,
    htfConfirmationEnabled: false,
    slBufferUsd: 3,
    fallbackRiskReward: 2,
    riskPercentPerTrade: 1,
    enforceDailyLimit: false,
    maxTradesPerDay: 2,
    tradingTimezone: 'Asia/Jakarta',
    enforceMaxOpenPositions: false,
    maxOpenPositions: 1,
    simulatedSpreadUsd: 6.5,
    maxSpreadUsd: 25,
    commissionPerLotUsd: 0,
    slippageUsd: 0,
    lotSize: 0.01,
    lotMode: 'RANDOM',
    randomLotMin: 0.3,
    randomLotMax: 1,
    autoBreakevenEnabled: false,
    breakevenTriggerRr: 1,
    trailingStopEnabled: false,
    trailingAtrMultiplier: 1.5,
    partialTpEnabled: false,
    partialTpRr: 1,
    enforceDailyLossLimit: false,
    maxDailyLossUsd: 300,
    enforceConsecutiveLossStop: false,
    maxConsecutiveLosses: 3,
    sessionFilterEnabled: false,
    sessionStartHour: 13,
    sessionEndHour: 23,
    minConfidenceScore: 55,
    minRiskReward: 1,
    useDistanceTpEnabled: true,
    tpDistanceUsd: 12,
    useDistanceSlEnabled: false,
    slDistanceUsd: 12,
  };
}

export function getEffectiveConfig(config: Partial<BotConfig>): BotConfig {
  const defaults = getSymbolPresetDefaults();
  const rawMin = Number(config.randomLotMin ?? defaults.randomLotMin ?? 0.3);
  const rawMax = Number(config.randomLotMax ?? defaults.randomLotMax ?? 1);
  const clampedMin = Math.max(0.01, Math.min(100, Number((Number.isFinite(rawMin) ? rawMin : 0.3).toFixed(2))));
  const clampedMax = Math.max(clampedMin, Math.min(100, Number((Number.isFinite(rawMax) ? rawMax : 1).toFixed(2))));
  const validEnabled = Array.isArray(config.enabledPatterns)
    ? config.enabledPatterns.filter((p): p is PatternId => ALL_PATTERN_IDS.includes(p))
    : [...ALL_PATTERN_IDS];

  const validTf: Timeframe =
    config.timeframe === '1m' || config.timeframe === '15m' || config.timeframe === '1h'
      ? config.timeframe
      : '5m';

  const rawMinConf = Number(config.minConfidenceScore ?? defaults.minConfidenceScore);
  const rawMinRr = Number(config.minRiskReward ?? defaults.minRiskReward);
  const rawTpDist = Number(config.tpDistanceUsd ?? defaults.tpDistanceUsd);
  const rawSlDist = Number(config.slDistanceUsd ?? defaults.slDistanceUsd);

  return {
    symbol: 'BTCUSDm',
    timeframe: validTf,
    enabledPatterns: validEnabled.length > 0 ? validEnabled : [...ALL_PATTERN_IDS],
    patternWindowBars: Math.max(24, Math.min(120, Math.round(config.patternWindowBars ?? defaults.patternWindowBars))),
    pivotLookback: Math.max(1, Math.min(5, Math.round(config.pivotLookback ?? defaults.pivotLookback))),
    requireCandleClose: config.requireCandleClose !== false,
    useVolumeFilter: config.useVolumeFilter !== false,
    htfConfirmationEnabled: config.htfConfirmationEnabled === true,
    slBufferUsd: Math.max(0.5, Math.min(50, Number(config.slBufferUsd ?? defaults.slBufferUsd))),
    fallbackRiskReward: Math.max(1, Math.min(5, Number(config.fallbackRiskReward ?? defaults.fallbackRiskReward))),
    riskPercentPerTrade: Math.max(0.1, Math.min(10, Number(config.riskPercentPerTrade ?? defaults.riskPercentPerTrade))),
    enforceDailyLimit: config.enforceDailyLimit === true,
    maxTradesPerDay: Math.max(1, Math.min(20, Math.round(config.maxTradesPerDay ?? defaults.maxTradesPerDay))),
    tradingTimezone: config.tradingTimezone || 'Asia/Jakarta',
    enforceMaxOpenPositions: config.enforceMaxOpenPositions === true,
    maxOpenPositions: Math.max(1, Math.min(20, Math.round(config.maxOpenPositions ?? defaults.maxOpenPositions))),
    maxSpreadUsd: Math.max(0.2, Math.min(100, Number(config.maxSpreadUsd ?? defaults.maxSpreadUsd))),
    simulatedSpreadUsd: Math.max(0, Math.min(40, Number(config.simulatedSpreadUsd ?? defaults.simulatedSpreadUsd))),
    commissionPerLotUsd: Math.max(0, Math.min(100, Number(config.commissionPerLotUsd ?? 0))),
    slippageUsd: Math.max(0, Math.min(30, Number(config.slippageUsd ?? 0))),
    lotSize: Math.max(0.01, Math.min(100, Number(config.lotSize ?? 0.01))),
    lotMode: config.lotMode === 'RISK_PCT' ? 'RISK_PCT' : 'RANDOM',
    randomLotMin: clampedMin,
    randomLotMax: clampedMax,
    autoBreakevenEnabled: config.autoBreakevenEnabled === true,
    breakevenTriggerRr: Math.max(0.5, Math.min(5, Number(config.breakevenTriggerRr ?? 1))),
    trailingStopEnabled: config.trailingStopEnabled === true,
    trailingAtrMultiplier: Math.max(0.5, Math.min(5, Number(config.trailingAtrMultiplier ?? 1.5))),
    partialTpEnabled: config.partialTpEnabled === true,
    partialTpRr: Math.max(0.5, Math.min(5, Number(config.partialTpRr ?? 1))),
    enforceDailyLossLimit: config.enforceDailyLossLimit === true,
    maxDailyLossUsd: Math.max(10, Math.min(100000, Number(config.maxDailyLossUsd ?? 300))),
    enforceConsecutiveLossStop: config.enforceConsecutiveLossStop === true,
    maxConsecutiveLosses: Math.max(1, Math.min(15, Math.round(config.maxConsecutiveLosses ?? 3))),
    sessionFilterEnabled: config.sessionFilterEnabled === true,
    sessionStartHour: Math.max(0, Math.min(23, Math.round(config.sessionStartHour ?? 13))),
    sessionEndHour: Math.max(0, Math.min(23, Math.round(config.sessionEndHour ?? 23))),
    minConfidenceScore: Math.max(35, Math.min(95, Math.round(Number.isFinite(rawMinConf) ? rawMinConf : 55))),
    minRiskReward: Math.max(0.5, Math.min(5, Number((Number.isFinite(rawMinRr) ? rawMinRr : 1).toFixed(2)))),
    useDistanceTpEnabled:
      config.useDistanceTpEnabled !== undefined
        ? config.useDistanceTpEnabled === true
        : defaults.useDistanceTpEnabled,
    tpDistanceUsd: Math.max(1, Math.min(5000, Number((Number.isFinite(rawTpDist) ? rawTpDist : defaults.tpDistanceUsd).toFixed(2)))),
    useDistanceSlEnabled: config.useDistanceSlEnabled === true,
    slDistanceUsd: Math.max(1, Math.min(5000, Number((Number.isFinite(rawSlDist) ? rawSlDist : defaults.slDistanceUsd).toFixed(2)))),
  };
}

export function pickRandomLot(minLot = 0.3, maxLot = 1, rng: () => number = Math.random): number {
  const safeMin = Math.max(0.01, Math.min(100, Number.isFinite(minLot) ? minLot : 0.3));
  const safeMax = Math.max(safeMin, Math.min(100, Number.isFinite(maxLot) ? maxLot : 1));
  const minSteps = Math.round(safeMin * 100);
  const maxSteps = Math.round(safeMax * 100);
  const pickedSteps = minSteps + Math.floor(rng() * (maxSteps - minSteps + 1));
  return Number((pickedSteps / 100).toFixed(2));
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTradingDayKey(unixMs: number, timeZone = 'Asia/Jakarta'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(unixMs));
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(unixMs));
  }
}

export function getLocalHourInTimezone(unixMs: number, timeZone = 'Asia/Jakarta'): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date(unixMs));
    const hr = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    return Number.isFinite(hr) ? hr % 24 : 0;
  } catch {
    return new Date(unixMs).getUTCHours();
  }
}

export function isWithinTradingSession(unixMs: number, cfg: BotConfig): boolean {
  if (!cfg.sessionFilterEnabled) return true;
  const hr = getLocalHourInTimezone(unixMs, cfg.tradingTimezone);
  const start = cfg.sessionStartHour;
  const end = cfg.sessionEndHour;
  if (start === end) return true;
  if (start < end) {
    return hr >= start && hr <= end;
  }
  return hr >= start || hr <= end;
}

export function computeHigherTimeframeBias(
  candles: Candle[],
  tf: Timeframe,
  endIdx: number = candles.length - 1
): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  const safeEnd = Math.min(candles.length - 1, Math.max(-1, endIdx));
  const count = safeEnd + 1;
  if (count < 26) return 'NEUTRAL';

  // Aggregate step bars without allocating slice copies
  const step = tf === '1m' ? 5 : tf === '5m' ? 3 : 4;
  if (count < step * 16) {
    if (count < 30) return 'NEUTRAL';
    const lookStart = Math.max(0, safeEnd - 79);
    const closes: number[] = [];
    for (let i = lookStart; i <= safeEnd; i++) closes.push(candles[i].close);
    const emaFast = computeSimpleEma(closes, 12);
    const emaSlow = computeSimpleEma(closes, 26);
    if (emaFast === null || emaSlow === null) return 'NEUTRAL';
    const diffPct = ((emaFast - emaSlow) / Math.max(1, emaSlow)) * 100;
    if (diffPct > 0.04) return 'BULLISH';
    if (diffPct < -0.04) return 'BEARISH';
    return 'NEUTRAL';
  }
  const htfCloses: number[] = [];
  const startOffset = Math.max(step - 1, safeEnd - step * 35);
  for (let i = startOffset; i <= safeEnd; i += step) {
    htfCloses.push(candles[i].close);
  }
  const emaFast = computeSimpleEma(htfCloses, 9);
  const emaSlow = computeSimpleEma(htfCloses, 21);
  if (emaFast === null || emaSlow === null) return 'NEUTRAL';
  const diffPct = ((emaFast - emaSlow) / Math.max(1, emaSlow)) * 100;
  if (diffPct > 0.04) return 'BULLISH';
  if (diffPct < -0.04) return 'BEARISH';
  return 'NEUTRAL';
}

function computeSimpleEma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

export function computeATR(
  candles: Candle[],
  period = 14,
  defaultAtr = 35,
  endIdx: number = candles.length - 1
): number {
  const safeEnd = Math.min(candles.length - 1, endIdx);
  if (safeEnd < period) return defaultAtr;
  const start = Math.max(1, safeEnd - period + 1);
  let trSum = 0;
  let count = 0;
  for (let i = start; i <= safeEnd; i++) {
    const curr = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prevClose),
      Math.abs(curr.low - prevClose)
    );
    trSum += tr;
    count++;
  }
  return count > 0 ? trSum / count : defaultAtr;
}

export function calculatePnlUsd(
  side: TradeSide,
  entryPrice: number,
  exitPrice: number,
  lotSize: number,
  symbol?: SymbolType,
  commissionPerLotUsd = 0
): { pointsDelta: number; grossPnlUsd: number; commissionUsd: number; pnlUsd: number } {
  const priceDiff = side === 'BUY' ? exitPrice - entryPrice : entryPrice - exitPrice;
  const pointsDelta = priceDiff / 0.01;
  const usdPerDollarMove = getUsdPerDollarMovePerLot(symbol);
  const grossPnlUsd = Number((priceDiff * lotSize * usdPerDollarMove).toFixed(2));
  const commissionUsd = Number((Math.max(0, commissionPerLotUsd) * lotSize).toFixed(2));
  const pnlUsd = Number((grossPnlUsd - commissionUsd).toFixed(2));
  return {
    pointsDelta: Number(pointsDelta.toFixed(1)),
    grossPnlUsd,
    commissionUsd,
    pnlUsd,
  };
}

export function formatCountdownSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function calculatePatternTradeSetup(
  side: TradeSide,
  entryPrice: number,
  rawSlPrice: number,
  rawTpPrice: number,
  config: BotConfig,
  balanceUsd: number,
  fallbackAtr = 35,
  lotOverride?: number
): {
  slPrice: number;
  tpPrice: number;
  slDistUsd: number;
  tpDistUsd: number;
  lotSize: number;
  riskUsd: number;
  rewardUsd: number;
  actualRiskPct: number;
  minLotRiskWarning: string | null;
} {
  const eff = getEffectiveConfig(config);
  const spreadFloor = Math.max(8, eff.simulatedSpreadUsd * 1.6);
  const minDist = Math.max(spreadFloor, Number((fallbackAtr * 0.45).toFixed(2)));
  const maxDist = Math.max(minDist * 3, Number((fallbackAtr * 8).toFixed(2)));

  let slPrice = Number(rawSlPrice.toFixed(2));
  let slDistUsd: number;
  if (eff.useDistanceSlEnabled && eff.slDistanceUsd >= 1) {
    slDistUsd = Number(eff.slDistanceUsd.toFixed(2));
    slPrice =
      side === 'BUY'
        ? Number((entryPrice - slDistUsd).toFixed(2))
        : Number((entryPrice + slDistUsd).toFixed(2));
  } else {
    if (side === 'BUY') {
      if (!Number.isFinite(slPrice) || slPrice >= entryPrice - minDist) {
        slPrice = Number((entryPrice - minDist).toFixed(2));
      } else if (entryPrice - slPrice > maxDist) {
        slPrice = Number((entryPrice - maxDist).toFixed(2));
      }
    } else {
      if (!Number.isFinite(slPrice) || slPrice <= entryPrice + minDist) {
        slPrice = Number((entryPrice + minDist).toFixed(2));
      } else if (slPrice - entryPrice > maxDist) {
        slPrice = Number((entryPrice + maxDist).toFixed(2));
      }
    }
    slDistUsd = Number(Math.max(minDist, Math.abs(entryPrice - slPrice)).toFixed(2));
  }

  const minTpDist = Math.max(minDist * 1.2, eff.simulatedSpreadUsd * 2);

  let tpPrice = Number(rawTpPrice.toFixed(2));
  if (eff.useDistanceTpEnabled && eff.tpDistanceUsd >= 1) {
    tpPrice =
      side === 'BUY'
        ? Number((entryPrice + eff.tpDistanceUsd).toFixed(2))
        : Number((entryPrice - eff.tpDistanceUsd).toFixed(2));
  } else if (side === 'BUY') {
    if (!Number.isFinite(tpPrice) || tpPrice <= entryPrice + minTpDist) {
      tpPrice = Number((entryPrice + slDistUsd * eff.fallbackRiskReward).toFixed(2));
    }
  } else {
    if (!Number.isFinite(tpPrice) || tpPrice >= entryPrice - minTpDist) {
      tpPrice = Number((entryPrice - slDistUsd * eff.fallbackRiskReward).toFixed(2));
    }
  }

  const tpDistUsd = Number(Math.max(1, Math.abs(tpPrice - entryPrice)).toFixed(2));
  const safeBal = Math.max(10, balanceUsd);
  const riskUsd = Number(((safeBal * eff.riskPercentPerTrade) / 100).toFixed(2));
  const usdPerDollarPerLot = getUsdPerDollarMovePerLot(eff.symbol); // $1.00 USD per $1 move per 1.00 lot
  const rawLot = riskUsd / Math.max(0.01, slDistUsd * usdPerDollarPerLot);
  const riskBasedLot = Math.min(100, Math.max(0.01, Number((Math.round(rawLot * 100) / 100).toFixed(2))));
  const lotSize =
    typeof lotOverride === 'number' && Number.isFinite(lotOverride) && lotOverride >= 0.01
      ? Math.min(100, Math.max(0.01, Number(lotOverride.toFixed(2))))
      : eff.lotMode === 'RANDOM'
      ? Number((((eff.randomLotMin ?? 0.3) + (eff.randomLotMax ?? 1)) / 2).toFixed(2))
      : riskBasedLot;

  const actualRiskUsd = Number((slDistUsd * lotSize * usdPerDollarPerLot).toFixed(2));
  const rewardUsd = Number((tpDistUsd * lotSize * usdPerDollarPerLot).toFixed(2));
  const actualRiskPct = Number(((actualRiskUsd / safeBal) * 100).toFixed(2));
  const minLotRiskWarning =
    eff.lotMode !== 'RANDOM' && lotSize <= 0.01 && actualRiskPct > eff.riskPercentPerTrade * 1.15
      ? `Risiko riil lot minimum 0.01 mencapai ${actualRiskPct.toFixed(2)}% modal (> target ${eff.riskPercentPerTrade}%) karena jarak SL $${slDistUsd.toFixed(2)}.`
      : null;

  return {
    slPrice,
    tpPrice,
    slDistUsd,
    tpDistUsd,
    lotSize,
    riskUsd: actualRiskUsd,
    rewardUsd,
    actualRiskPct,
    minLotRiskWarning,
  };
}

// ============================================================================
// Causal Swing Pivot Extractor & Volume Helpers
// ============================================================================


function extractAllPivots(candles: Candle[], lookback = 2): PivotPoint[] {
  const pivots: PivotPoint[] = [];
  if (candles.length < lookback * 2 + 1) return pivots;

  for (let i = lookback; i < candles.length - lookback; i++) {
    const hi = candles[i].high;
    const lo = candles[i].low;
    let isHigh = true;
    let isLow = true;
    for (let k = i - lookback; k <= i + lookback; k++) {
      if (k === i) continue;
      if (candles[k].high >= hi) isHigh = false;
      if (candles[k].low <= lo) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) {
      pivots.push({
        idx: i,
        confirmIdx: i + lookback,
        time: candles[i].time,
        price: hi,
        type: 'HIGH',
      });
    }
    if (isLow) {
      pivots.push({
        idx: i,
        confirmIdx: i + lookback,
        time: candles[i].time,
        price: lo,
        type: 'LOW',
      });
    }
  }
  return pivots;
}

function avgVolume(candles: Candle[], startIdx: number, endIdx: number): number {
  const s = Math.max(0, startIdx);
  const e = Math.min(candles.length - 1, endIdx);
  if (e < s) return 0;
  let sum = 0;
  for (let i = s; i <= e; i++) sum += candles[i].volume || 0;
  return sum / (e - s + 1);
}

function linearFit(points: { idx: number; price: number }[]): { slope: number; intercept: number } {
  const n = points.length;
  if (n < 2) return { slope: 0, intercept: points[0]?.price ?? 0 };
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (const p of points) {
    sumX += p.idx;
    sumY += p.price;
    sumXY += p.idx * p.price;
    sumXX += p.idx * p.idx;
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-9) return { slope: 0, intercept: sumY / n };
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { slope, intercept };
}

function computeVolumeRegime(candles: Candle[], endIdx: number): MarketAnalysis['volumeRegime'] {
  if (endIdx < 16) return 'NEUTRAL';
  const prevVol = avgVolume(candles, endIdx - 15, endIdx - 6);
  const recentVol = avgVolume(candles, endIdx - 5, endIdx);
  if (prevVol <= 0) return 'NEUTRAL';
  if (recentVol >= prevVol * 1.12) return 'EXPANDING';
  if (recentVol <= prevVol * 0.88) return 'CONTRACTING';
  return 'NEUTRAL';
}

// ============================================================================
// 8 Chart Pattern Detectors Faithful to the 10-Video PDF
// ============================================================================

function detectBearishFlag(
  candles: Candle[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (sigIdx < 16) return null;
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  // Look for a consolidation of 4..12 bars ending at `sigIdx` (or `sigIdx - 1` before break)
  for (const flagBars of [5, 7, 9]) {
    const flagEnd = sigIdx - 1;
    const flagStart = flagEnd - flagBars + 1;
    const poleSearchStart = Math.max(0, flagStart - 10);
    if (poleSearchStart >= flagStart - 2) continue;

    // Pole A = highest high before pole drop, Pole B = lowest low at base of flagpole
    let poleHighIdx = poleSearchStart;
    for (let i = poleSearchStart; i < flagStart; i++) {
      if (candles[i].high > candles[poleHighIdx].high) poleHighIdx = i;
    }
    let poleLowIdx = poleHighIdx + 1;
    if (poleLowIdx > flagStart) continue;
    for (let i = poleHighIdx + 1; i <= flagStart; i++) {
      if (candles[i].low < candles[poleLowIdx].low) poleLowIdx = i;
    }
    if (poleLowIdx <= poleHighIdx) continue;

    const poleA = candles[poleHighIdx].high;
    const poleB = candles[poleLowIdx].low;
    const poleHeight = poleA - poleB;
    if (poleHeight < Math.max(atr * 1.8, 35)) continue;
    if (flagStart - poleLowIdx > 3) continue; // flag consolidation must begin right at base of flagpole

    // Consolidation channel [flagStart .. flagEnd]: gently rising or flat
    const flagSlice: { idx: number; high: number; low: number }[] = [];
    let flagMaxHigh = -Infinity;
    let flagMinLow = Infinity;
    for (let i = flagStart; i <= flagEnd; i++) {
      flagSlice.push({ idx: i, high: candles[i].high, low: candles[i].low });
      if (candles[i].high > flagMaxHigh) flagMaxHigh = candles[i].high;
      if (candles[i].low < flagMinLow) flagMinLow = candles[i].low;
    }
    const retrace = (flagMaxHigh - poleB) / poleHeight;
    if (retrace < 0.15 || retrace > 0.58) continue;

    const upperFit = linearFit(flagSlice.map((f) => ({ idx: f.idx, price: f.high })));
    const lowerFit = linearFit(flagSlice.map((f) => ({ idx: f.idx, price: f.low })));
    if (lowerFit.slope < -atr * 0.05) continue; // flag must consolidate flat or upward, not drop sharply

    const supportAtSig = lowerFit.slope * sigIdx + lowerFit.intercept;
    const resistanceAtEnd = Math.max(flagMaxHigh, upperFit.slope * flagEnd + upperFit.intercept);

    // Volume rule (PDF #1): initial volume in flagpole > consolidation volume
    const poleVol = avgVolume(candles, poleHighIdx, poleLowIdx);
    const flagVol = avgVolume(candles, flagStart, flagEnd);
    const volumePass = !eff.useVolumeFilter || poleVol >= flagVol * 1.02;
    if (!volumePass) continue;

    const broken = eff.requireCandleClose
      ? sigBar.close < supportAtSig && sigBar.close < sigBar.open && candles[flagEnd].close >= lowerFit.slope * flagEnd + lowerFit.intercept - atr * 0.1
      : sigBar.low < supportAtSig;
    const formingNear = !broken && Math.abs(sigBar.close - supportAtSig) <= atr * 0.8 && sigBar.close <= resistanceAtEnd;

    if (!broken && !formingNear) continue;

    const entryPrice = broken ? entryBar.open : sigBar.close;
    const slPrice = Number((Math.max(resistanceAtEnd + eff.slBufferUsd, entryPrice + atr * 0.7)).toFixed(2));
    const tpPrice = Number((entryPrice - poleHeight).toFixed(2));

    const tA = candles[poleHighIdx].time;
    const tB = candles[poleLowIdx].time;
    const tFlagStart = candles[flagStart].time;
    const tSig = sigBar.time;
    const targetTime = entryBar.time + 300 * 4;

    const lines: PatternOverlayLine[] = [
      { fromTime: tA, fromPrice: poleA, toTime: tB, toPrice: poleB, label: 'Flagpole AB', kind: 'PATTERN' },
      {
        fromTime: tFlagStart,
        fromPrice: Number((upperFit.slope * flagStart + upperFit.intercept).toFixed(2)),
        toTime: tSig,
        toPrice: Number((upperFit.slope * sigIdx + upperFit.intercept).toFixed(2)),
        label: 'Resistance Flag',
        kind: 'RESISTANCE',
      },
      {
        fromTime: tFlagStart,
        fromPrice: Number((lowerFit.slope * flagStart + lowerFit.intercept).toFixed(2)),
        toTime: tSig,
        toPrice: Number(supportAtSig.toFixed(2)),
        label: 'Support Flag',
        kind: 'SUPPORT',
      },
      {
        fromTime: entryBar.time,
        fromPrice: entryPrice,
        toTime: targetTime,
        toPrice: tpPrice,
        label: 'Proyeksi AB=CD',
        kind: 'PROJECTION',
      },
    ];
    const points: PatternOverlayPoint[] = [
      { time: tA, price: poleA, label: 'A' },
      { time: tB, price: poleB, label: 'B' },
      { time: tFlagStart, price: Number((lowerFit.slope * flagStart + lowerFit.intercept).toFixed(2)), label: 'C' },
      { time: tSig, price: Number(supportAtSig.toFixed(2)), label: broken ? 'Break' : 'Uji' },
    ];

    const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
    const volRatio = flagVol > 0 ? poleVol / flagVol : 1;
    const qualityFactors = [
      retrace >= 0.25 && retrace <= 0.48 ? 'Retrace flag ideal (25–48%)' : 'Retrace flag valid',
      volRatio >= 1.15 ? 'Volume flagpole > konsolidasi kuat' : 'Volume konsolidasi melandai',
      rrRatio >= 1.6 ? `R:R proyeksi ${rrRatio.toFixed(1)}x` : `R:R ${rrRatio.toFixed(1)}x`,
    ];
    const confidenceScore = Math.min(
      98,
      Math.round(58 + (broken ? 18 : 6) + Math.min(12, rrRatio * 5) + (volRatio >= 1.15 ? 8 : 2))
    );

    return {
      id: `pat-flag-${sigBar.time}`,
      patternId: 'BEARISH_FLAG',
      patternName: 'Bearish Flag',
      videoRef: 'Video #1 & #10',
      direction: 'SELL',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(supportAtSig.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Di atas Resistance Flag',
      tpRule: 'Proyeksi 100% Panjang AB (AB=CD)',
      volumeNote: `Vol Pole ${poleVol.toFixed(1)} vs Flag ${flagVol.toFixed(1)} (menurun saat konsolidasi)`,
      confidenceNote: `Pole AB $${poleHeight.toFixed(2)} · Retrace ${(retrace * 100).toFixed(0)}%`,
      confidenceScore,
      qualityFactors,
      points,
      lines,
    };
  }
  return null;
}

function detectThreeValleysAbcd(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  // PDF §2.2: Tiga lembah terbentuk dekat garis support; harga sempat menembus support (false breakdown / sweep) lalu berbalik naik dari C (Long)
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const lows = pivots.filter((p) => p.type === 'LOW' && p.idx >= windowStart && p.confirmIdx <= sigIdx);
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.idx >= windowStart && p.confirmIdx <= sigIdx);
  if (lows.length < 3 || highs.length < 2) return null;

  const v1 = lows[lows.length - 3];
  const v2 = lows[lows.length - 2];
  const v3 = lows[lows.length - 1];
  if (v3.idx - v1.idx < 6) return null;

  const supportLevel = Math.min(v1.price, v2.price);
  const maxValley = Math.max(v1.price, v2.price);
  if (maxValley - supportLevel > atr * 1.15) return null;
  if (Math.abs(v3.price - supportLevel) > atr * 1.4) return null;

  const peakA = highs.find((h) => h.idx > v1.idx && h.idx < v2.idx) ?? highs[highs.length - 2];
  const peakB = highs.find((h) => h.idx > v2.idx && h.idx < v3.idx) ?? highs[highs.length - 1];
  if (!peakA || !peakB) return null;

  const legAB = Math.abs(Math.max(peakA.price, peakB.price) - supportLevel);
  if (legAB < atr * 0.85) return null;

  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  // Liquidity sweep / false breakdown near v3 or recent 3 bars below supportLevel, followed by bounce up at area C
  const recentLow = Math.min(v3.price, sigBar.low, prevBar ? prevBar.low : sigBar.low);
  const sweptSupport = recentLow <= supportLevel + atr * 0.15;
  if (!sweptSupport || sigIdx - v3.idx > 6) return null;

  const triggered = eff.requireCandleClose
    ? sigBar.close > sigBar.open && sigBar.close >= supportLevel - atr * 0.15 && sigBar.close > prevBar.close
    : sigBar.high > prevBar.high && sigBar.close >= recentLow + atr * 0.25;
  const forming = !triggered && Math.abs(sigBar.close - supportLevel) <= atr * 0.9;
  if (!triggered && !forming) return null;

  const entryPrice = triggered ? entryBar.open : sigBar.close;
  const pointC = recentLow;
  const tpPrice = Number((pointC + legAB).toFixed(2));
  const slPrice = Number((pointC - eff.slBufferUsd).toFixed(2));

  const lines: PatternOverlayLine[] = [
    { fromTime: v1.time, fromPrice: supportLevel, toTime: sigBar.time, toPrice: supportLevel, label: 'Support 3 Lembah', kind: 'SUPPORT' },
    { fromTime: v1.time, fromPrice: v1.price, toTime: peakA.time, toPrice: peakA.price, label: 'Kaki A–B', kind: 'PATTERN' },
    { fromTime: sigBar.time, fromPrice: pointC, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Proyeksi C–D (AB=CD)', kind: 'PROJECTION' },
  ];
  const points: PatternOverlayPoint[] = [
    { time: v1.time, price: v1.price, label: 'L1' },
    { time: peakA.time, price: peakA.price, label: 'B' },
    { time: v2.time, price: v2.price, label: 'L2' },
    { time: v3.time, price: v3.price, label: 'L3/C' },
  ];

  const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
  const spreadVal = maxValley - supportLevel;
  const confidenceScore = Math.min(
    96,
    Math.round(57 + (triggered ? 16 : 6) + (spreadVal <= atr * 0.6 ? 10 : 4) + Math.min(12, rrRatio * 5))
  );

  return {
    id: `pat-3val-${sigBar.time}`,
    patternId: 'THREE_VALLEYS_ABCD',
    patternName: 'Tiga Lembah (AB=CD)',
    videoRef: 'Video #2',
    direction: 'BUY',
    phase: triggered ? 'TRIGGERED' : 'FORMING',
    signalTime: sigBar.time,
    entryTime: entryBar.time,
    triggerPrice: Number(supportLevel.toFixed(2)),
    entryPrice: Number(entryPrice.toFixed(2)),
    slPrice,
    tpPrice,
    slRule: 'Di bawah Titik C (Sweep)',
    tpRule: 'Proyeksi Kenaikan AB dari C ke D (AB=CD)',
    volumeNote: null,
    confidenceNote: `3 Lembah @ $${supportLevel.toFixed(2)} · Kaki AB $${legAB.toFixed(2)}`,
    confidenceScore,
    qualityFactors: [
      recentLow < supportLevel ? 'False breakdown / liquidity sweep' : 'Pantulan support 3 lembah',
      `Proyeksi AB=CD +$${legAB.toFixed(2)}`,
      `R:R ${rrRatio.toFixed(1)}x`,
    ],
    points,
    lines,
  };
}

function detectBearishCupHandle(
  candles: Candle[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (sigIdx < 24) return null;
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  // Inverted cup [cupStart .. cupEnd], small handle [cupEnd .. sigIdx - 1], breakout at sigIdx
  for (const cupLen of [12, 16, 20, 24]) {
    for (const handleLen of [3, 5, 7]) {
      const handleEnd = sigIdx - 1;
      const cupEnd = handleEnd - handleLen;
      const cupStart = cupEnd - cupLen;
      if (cupStart < 1) continue;

      const leftRimLow = candles[cupStart].low;
      const rightRimLow = candles[cupEnd].low;
      const support = Number(Math.min(leftRimLow, rightRimLow).toFixed(2));
      if (Math.abs(leftRimLow - rightRimLow) > atr * 1.5) continue;

      // Peak in middle 64% of cup
      let peakIdx = cupStart;
      for (let i = cupStart; i <= cupEnd; i++) {
        if (candles[i].high > candles[peakIdx].high) peakIdx = i;
      }
      const peakPos = (peakIdx - cupStart) / cupLen;
      if (peakPos < 0.18 || peakPos > 0.82) continue;

      const cupPeak = candles[peakIdx].high;
      const cupHeight = cupPeak - support;
      if (cupHeight < Math.max(atr * 1.2, 22)) continue;

      // Handle pullback stays below 58% of cup height
      let handlePeak = -Infinity;
      let handlePeakIdx = cupEnd;
      for (let i = cupEnd; i <= handleEnd; i++) {
        if (candles[i].high > handlePeak) {
          handlePeak = candles[i].high;
          handlePeakIdx = i;
        }
      }
      const handleRetrace = (handlePeak - support) / cupHeight;
      if (handleRetrace < 0.08 || handleRetrace > 0.58) continue;

      // Video #5 Volume rule: low near inverted cup peak, rising during 2nd half of cup
      const peakVol = avgVolume(candles, Math.max(cupStart, peakIdx - 2), Math.min(cupEnd, peakIdx + 2));
      const secondHalfVol = avgVolume(candles, peakIdx + 1, cupEnd);
      const volPass = !eff.useVolumeFilter || peakVol <= 0 || secondHalfVol >= peakVol * 0.9;
      if (!volPass) continue;

      const broken = eff.requireCandleClose
        ? sigBar.close < support && candles[handleEnd].close >= support - atr * 0.15
        : sigBar.low < support;
      const forming = !broken && Math.abs(sigBar.close - support) <= atr * 0.9;
      if (!broken && !forming) continue;

      const entryPrice = broken ? entryBar.open : sigBar.close;
      const tpPrice = Number((support - cupHeight).toFixed(2));
      const slPrice = Number((handlePeak + eff.slBufferUsd).toFixed(2));

      const lines: PatternOverlayLine[] = [
        { fromTime: candles[cupStart].time, fromPrice: support, toTime: sigBar.time, toPrice: support, label: 'Support Cup & Handle', kind: 'SUPPORT' },
        { fromTime: candles[cupStart].time, fromPrice: leftRimLow, toTime: candles[peakIdx].time, toPrice: cupPeak, kind: 'PATTERN' },
        { fromTime: candles[peakIdx].time, fromPrice: cupPeak, toTime: candles[cupEnd].time, toPrice: rightRimLow, kind: 'PATTERN' },
        { fromTime: candles[cupEnd].time, fromPrice: rightRimLow, toTime: candles[handlePeakIdx].time, toPrice: handlePeak, label: 'Handle', kind: 'RESISTANCE' },
        { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: '100% Tinggi Cup', kind: 'PROJECTION' },
      ];
      const points: PatternOverlayPoint[] = [
        { time: candles[peakIdx].time, price: cupPeak, label: 'Puncak Cup' },
        { time: candles[handlePeakIdx].time, price: handlePeak, label: 'Handle' },
      ];

      const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
      const volBoost = peakVol > 0 ? secondHalfVol / peakVol : 1;
      const confidenceScore = Math.min(
        97,
        Math.round(57 + (broken ? 17 : 5) + (volBoost >= 1.05 ? 8 : 3) + Math.min(12, rrRatio * 5))
      );

      return {
        id: `pat-bch-${sigBar.time}`,
        patternId: 'BEARISH_CUP_HANDLE',
        patternName: 'Bearish Cup & Handle',
        videoRef: 'Video #3 & #5',
        direction: 'SELL',
        phase: broken ? 'TRIGGERED' : 'FORMING',
        signalTime: sigBar.time,
        entryTime: entryBar.time,
        triggerPrice: support,
        entryPrice: Number(entryPrice.toFixed(2)),
        slPrice,
        tpPrice,
        slRule: 'Di atas High Tertinggi Handle',
        tpRule: 'Proyeksi 100% Tinggi Cup ke Bawah',
        volumeNote: `Vol Puncak Cup ${peakVol.toFixed(1)} → Paruh Kedua ${secondHalfVol.toFixed(1)}`,
        confidenceNote: `Tinggi Cup $${cupHeight.toFixed(2)} · Handle ${(handleRetrace * 100).toFixed(0)}%`,
        confidenceScore,
        qualityFactors: [
          handleRetrace <= 0.38 ? 'Handle dangkal (<38%)' : 'Handle terkontrol',
          volBoost >= 1.05 ? 'Volume paruh kedua meningkat' : 'Pola volume cup valid',
          `R:R ${rrRatio.toFixed(1)}x`,
        ],
        points,
        lines,
      };
    }
  }
  return null;
}

function detectBearishBat(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const recent = pivots.filter((p) => p.idx >= windowStart && p.confirmIdx <= sigIdx);
  if (recent.length < 4) return null;

  // Look for X(HIGH) -> A(LOW) -> B(HIGH) -> C(LOW) and current candle testing/reversing at D
  const seq = recent;
  for (let i = seq.length - 4; i >= 0; i--) {
    const X = seq[i];
    const A = seq[i + 1];
    const B = seq[i + 2];
    const C = seq[i + 3];
    if (X.type !== 'HIGH' || A.type !== 'LOW' || B.type !== 'HIGH' || C.type !== 'LOW') continue;
    const xa = X.price - A.price;
    if (xa < Math.max(atr * 1.3, 25)) continue;

    const abRetrace = (B.price - A.price) / xa;
    const ab = B.price - A.price;
    if (ab <= 0 || abRetrace < 0.34 || abRetrace > 0.62) continue;

    const bcRetrace = (B.price - C.price) / ab;
    if (bcRetrace < 0.34 || bcRetrace > 0.94 || C.price <= A.price) continue;

    const dTarget = A.price + 0.886 * xa;
    const sigBar = candles[sigIdx];
    const prevBar = candles[sigIdx - 1];
    const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

    // Bearish Bat D zone around 0.78 - 1.01 XA (below X)
    const maxSinceC = Math.max(...candles.slice(C.idx, sigIdx + 1).map((c) => c.high));
    const dRatio = (maxSinceC - A.price) / xa;
    if (dRatio < 0.78 || dRatio > 1.01) continue;

    const recentTouchD =
      sigBar.high >= dTarget - atr * 0.5 ||
      (prevBar && prevBar.high >= dTarget - atr * 0.4);
    const triggered = eff.requireCandleClose
      ? sigBar.close < sigBar.open && recentTouchD && maxSinceC < X.price + eff.slBufferUsd
      : recentTouchD && maxSinceC < X.price + eff.slBufferUsd;

    const entryPrice = triggered ? entryBar.open : sigBar.close;
    const slPrice = Number((Math.max(X.price, maxSinceC) + eff.slBufferUsd).toFixed(2));
    const tpPrice = Number(Math.min(C.price, A.price + 0.15 * xa).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: X.time, fromPrice: X.price, toTime: A.time, toPrice: A.price, kind: 'PATTERN' },
      { fromTime: A.time, fromPrice: A.price, toTime: B.time, toPrice: B.price, kind: 'PATTERN' },
      { fromTime: B.time, fromPrice: B.price, toTime: C.time, toPrice: C.price, kind: 'PATTERN' },
      { fromTime: C.time, fromPrice: C.price, toTime: sigBar.time, toPrice: maxSinceC, label: 'CD → Area D', kind: 'RESISTANCE' },
      { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Target Low Sblm', kind: 'TARGET_LINE' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: X.time, price: X.price, label: 'X' },
      { time: A.time, price: A.price, label: 'A' },
      { time: B.time, price: B.price, label: 'B' },
      { time: C.time, price: C.price, label: 'C' },
      { time: sigBar.time, price: maxSinceC, label: 'D (0.886)' },
    ];

    const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
    const dPrecision = 1 - Math.min(1, Math.abs(dRatio - 0.886) / 0.15);
    const confidenceScore = Math.min(
      97,
      Math.round(58 + (triggered ? 16 : 6) + dPrecision * 12 + Math.min(10, rrRatio * 4))
    );

    return {
      id: `pat-bat-${sigBar.time}`,
      patternId: 'BEARISH_BAT',
      patternName: 'Bearish Bat (XABCD)',
      videoRef: 'Video #4 & #10',
      direction: 'SELL',
      phase: triggered ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(dTarget.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Di atas Titik D / X',
      tpRule: 'Level Rendah Sebelumnya (A/C)',
      volumeNote: null,
      confidenceNote: `AB ${(abRetrace * 100).toFixed(1)}% · D ${(dRatio * 100).toFixed(1)}% XA`,
      confidenceScore,
      qualityFactors: [
        `D ${(dRatio * 100).toFixed(1)}% XA (target 88.6%)`,
        `AB ${(abRetrace * 100).toFixed(0)}% XA`,
        `R:R ${rrRatio.toFixed(1)}x`,
      ],
      points,
      lines,
    };
  }
  return null;
}

function detectBullishCrab(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const recent = pivots.filter((p) => p.idx >= windowStart && p.confirmIdx <= sigIdx);
  if (recent.length < 4) return null;

  const seq = recent;
  for (let i = seq.length - 4; i >= 0; i--) {
    const X = seq[i];
    const A = seq[i + 1];
    const B = seq[i + 2];
    const C = seq[i + 3];
    if (X.type !== 'LOW' || A.type !== 'HIGH' || B.type !== 'LOW' || C.type !== 'HIGH') continue;
    const xa = A.price - X.price;
    if (xa < Math.max(atr * 1.2, 22)) continue;

    const abRetrace = (A.price - B.price) / xa;
    const ab = A.price - B.price;
    if (ab <= 0 || abRetrace < 0.34 || abRetrace > 0.65) continue;

    const bcRetrace = (C.price - B.price) / ab;
    if (bcRetrace < 0.34 || bcRetrace > 0.94) continue;

    const dTarget = A.price - 1.618 * xa;
    const sigBar = candles[sigIdx];
    const prevBar = candles[sigIdx - 1];
    const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;
    const minSinceC = Math.min(...candles.slice(C.idx, sigIdx + 1).map((c) => c.low));
    const xaExt = (A.price - minSinceC) / xa;
    const bc = Math.max(1, C.price - B.price);
    const cdExt = (C.price - minSinceC) / bc;

    if (xaExt < 1.27 || xaExt > 1.85 || cdExt < 1.8) continue;

    const recentTouchD =
      sigBar.low <= dTarget + atr * 0.75 ||
      (prevBar && prevBar.low <= dTarget + atr * 0.6);
    const triggered = eff.requireCandleClose
      ? sigBar.close > sigBar.open && recentTouchD
      : recentTouchD;

    const entryPrice = triggered ? entryBar.open : sigBar.close;
    const slPrice = Number((minSinceC - eff.slBufferUsd).toFixed(2));
    // PDF §3 & "Bagian yang harus dilengkapi sendiri": Crab tidak menentukan target/stop di klip -> fallback terukur
    const slDist = Math.max(atr * 0.45, entryPrice - slPrice);
    const tpPrice = Number(Math.max(B.price, entryPrice + slDist * eff.fallbackRiskReward).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: X.time, fromPrice: X.price, toTime: A.time, toPrice: A.price, kind: 'PATTERN' },
      { fromTime: A.time, fromPrice: A.price, toTime: B.time, toPrice: B.price, kind: 'PATTERN' },
      { fromTime: B.time, fromPrice: B.price, toTime: C.time, toPrice: C.price, kind: 'PATTERN' },
      { fromTime: C.time, fromPrice: C.price, toTime: sigBar.time, toPrice: minSinceC, label: 'CD → Titik D (1.618)', kind: 'SUPPORT' },
      { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'TP Pelengkap (Crab)', kind: 'TARGET_LINE' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: X.time, price: X.price, label: 'X' },
      { time: A.time, price: A.price, label: 'A' },
      { time: B.time, price: B.price, label: 'B' },
      { time: C.time, price: C.price, label: 'C' },
      { time: sigBar.time, price: minSinceC, label: 'D (1.618)' },
    ];

    const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
    const dPrecision = 1 - Math.min(1, Math.abs(xaExt - 1.618) / 0.35);
    const confidenceScore = Math.min(
      96,
      Math.round(56 + (triggered ? 16 : 6) + dPrecision * 12 + Math.min(10, rrRatio * 4))
    );

    return {
      id: `pat-crab-${sigBar.time}`,
      patternId: 'BULLISH_CRAB',
      patternName: 'Bullish Crab (XABCD)',
      videoRef: 'Video #6',
      direction: 'BUY',
      phase: triggered ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(dTarget.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Asumsi Pelengkap: Di bawah Titik D',
      tpRule: `Asumsi Pelengkap: Area B / RR 1:${eff.fallbackRiskReward} (Klip Crab tanpa TP/SL)`,
      volumeNote: null,
      confidenceNote: `AB ${(abRetrace * 100).toFixed(0)}% XA · CD ${cdExt.toFixed(2)} BC · D ${xaExt.toFixed(2)} XA`,
      confidenceScore,
      qualityFactors: [
        `D ${xaExt.toFixed(2)} XA (target 1.618)`,
        `CD ${cdExt.toFixed(2)} BC`,
        `R:R ${rrRatio.toFixed(1)}x`,
      ],
      points,
      lines,
    };
  }
  return null;
}

function detectFallingWedge(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  const lows = pivots.filter((p) => p.type === 'LOW' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  if (highs.length < 2 || lows.length < 2) return null;

  const h1 = highs[highs.length - 2];
  const h2 = highs[highs.length - 1];
  const l1 = lows[lows.length - 2];
  const l2 = lows[lows.length - 1];

  if (h2.price >= h1.price || l2.price >= l1.price) return null; // both trendlines must slope down
  if (h2.idx <= h1.idx || l2.idx <= l1.idx) return null;

  const slopeH = (h2.price - h1.price) / (h2.idx - h1.idx);
  const slopeL = (l2.price - l1.price) / (l2.idx - l1.idx);
  if (slopeH >= slopeL) return null; // resistance must converge downward faster than support

  // Volume & volatility narrowing check (PDF #7)
  const earlyMid = Math.min(h1.idx, l1.idx);
  const lateEnd = sigIdx - 1;
  const midIdx = Math.floor((earlyMid + lateEnd) / 2);
  const volEarly = avgVolume(candles, earlyMid, midIdx);
  const volLate = avgVolume(candles, midIdx + 1, lateEnd);
  if (eff.useVolumeFilter && volLate > volEarly * 1.15) return null;

  const resAtSig = h1.price + slopeH * (sigIdx - h1.idx);
  const supAtSig = l1.price + slopeL * (sigIdx - l1.idx);
  if (resAtSig <= supAtSig) return null;

  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  const broken = eff.requireCandleClose
    ? sigBar.close > resAtSig && prevBar.close <= h1.price + slopeH * (sigIdx - 1 - h1.idx) + atr * 0.1
    : sigBar.high > resAtSig;
  const forming = !broken && sigBar.close >= supAtSig && sigBar.close <= resAtSig;
  if (!broken && !forming) return null;

  const entryPrice = broken ? entryBar.open : sigBar.close;
  const tpPrice = Number(Math.max(h1.price, entryPrice + atr).toFixed(2));
  const slPrice = Number((Math.min(l2.price, supAtSig) - eff.slBufferUsd).toFixed(2));

  const lines: PatternOverlayLine[] = [
    { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: Number(resAtSig.toFixed(2)), label: 'Resistance Wedge', kind: 'RESISTANCE' },
    { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: Number(supAtSig.toFixed(2)), label: 'Support Wedge', kind: 'SUPPORT' },
    { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Target 2 Awal Wedge (R1)', kind: 'TARGET_LINE' },
  ];
  const points: PatternOverlayPoint[] = [
    { time: h1.time, price: h1.price, label: 'R1/T2' },
    { time: l1.time, price: l1.price, label: 'S1' },
    { time: h2.time, price: h2.price, label: 'R2/T1' },
    { time: l2.time, price: l2.price, label: 'S2' },
  ];

  const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
  const volDrop = volEarly > 0 && volLate < volEarly;
  const confidenceScore = Math.min(
    97,
    Math.round(58 + (broken ? 17 : 6) + (volDrop ? 10 : 3) + Math.min(11, rrRatio * 4.5))
  );

  return {
    id: `pat-wedge-${sigBar.time}`,
    patternId: 'FALLING_WEDGE',
    patternName: 'Falling Wedge',
    videoRef: 'Video #7 & #12',
    direction: 'BUY',
    phase: broken ? 'TRIGGERED' : 'FORMING',
    signalTime: sigBar.time,
    entryTime: entryBar.time,
    triggerPrice: Number(resAtSig.toFixed(2)),
    entryPrice: Number(entryPrice.toFixed(2)),
    slPrice,
    tpPrice,
    slRule: 'Di bawah Support / Low Wedge',
    tpRule: `T1 Lokal $${h2.price.toFixed(2)} · T2 Awal Wedge $${h1.price.toFixed(2)}`,
    volumeNote: `Vol Awal ${volEarly.toFixed(1)} → Menyempit ${volLate.toFixed(1)}`,
    confidenceNote: `Menyempit menuju apex · T1 $${h2.price.toFixed(2)} / T2 $${h1.price.toFixed(2)}`,
    confidenceScore,
    qualityFactors: [
      'Garis resistance & support konvergen',
      volDrop ? 'Volume menyempit menuju apex' : 'Volatilitas menyempit',
      `R:R ${rrRatio.toFixed(1)}x`,
    ],
    points,
    lines,
  };
}

function detectBullishCup(
  candles: Candle[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (sigIdx < 20) return null;
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  for (const cupLen of [14, 18, 26]) {
    const startIdx = sigIdx - 1 - cupLen;
    if (startIdx < 2) continue;
    const leftRim = candles[startIdx].high;
    // Left rim must be a true local peak, not the middle of a noisy range
    if (
      candles[startIdx - 1].high > leftRim ||
      candles[startIdx - 2].high > leftRim ||
      candles[startIdx + 1].high > leftRim
    ) {
      continue;
    }
    const rightRim = candles[sigIdx - 1].high;
    const resistance = Number(Math.max(leftRim, rightRim).toFixed(2));
    if (Math.abs(leftRim - rightRim) > atr * 1.2) continue;

    let bottomIdx = startIdx + 2;
    for (let i = startIdx + 2; i < sigIdx - 1; i++) {
      if (candles[i].low < candles[bottomIdx].low) bottomIdx = i;
    }
    const pos = (bottomIdx - startIdx) / cupLen;
    if (pos < 0.25 || pos > 0.75) continue;

    // Interior closes must stay beneath the horizontal cup resistance
    let interiorBrokeAbove = false;
    for (let i = startIdx + 1; i < sigIdx; i++) {
      if (candles[i].close > resistance + atr * 0.15) {
        interiorBrokeAbove = true;
        break;
      }
    }
    if (interiorBrokeAbove) continue;

    const cupLow = candles[bottomIdx].low;
    const depth = resistance - cupLow;
    if (depth < Math.max(atr * 1.8, 35)) continue;

    const broken = eff.requireCandleClose
      ? sigBar.close > resistance && sigBar.close > sigBar.open && candles[sigIdx - 1].close <= resistance + atr * 0.1
      : sigBar.high > resistance;
    const forming = !broken && Math.abs(sigBar.close - resistance) <= atr * 0.85 && sigBar.close > cupLow + depth * 0.55;
    if (!broken && !forming) continue;

    const entryPrice = broken ? entryBar.open : sigBar.close;
    const recentConsolidationLow = Math.min(
      ...candles.slice(Math.max(bottomIdx + 1, sigIdx - 5), sigIdx + 1).map((c) => c.low)
    );
    const slPrice = Number(
      Math.min(recentConsolidationLow - eff.slBufferUsd, resistance - Math.max(eff.slBufferUsd, atr * 0.5), entryPrice - atr * 0.7).toFixed(2)
    );
    const tpPrice = Number((resistance + depth).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: candles[startIdx].time, fromPrice: resistance, toTime: sigBar.time, toPrice: resistance, label: 'Resistance Cup', kind: 'RESISTANCE' },
      { fromTime: candles[startIdx].time, fromPrice: leftRim, toTime: candles[bottomIdx].time, toPrice: cupLow, kind: 'PATTERN' },
      { fromTime: candles[bottomIdx].time, fromPrice: cupLow, toTime: candles[sigIdx - 1].time, toPrice: rightRim, kind: 'PATTERN' },
      { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Proyeksi Kedalaman Cup', kind: 'PROJECTION' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: candles[startIdx].time, price: leftRim, label: 'Awal Cup' },
      { time: candles[bottomIdx].time, price: cupLow, label: 'Dasar Bulat' },
      { time: candles[sigIdx - 1].time, price: rightRim, label: 'Rim Kanan' },
    ];

    const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
    const symmetry = 1 - Math.min(1, Math.abs(pos - 0.5) * 2);
    const confidenceScore = Math.min(
      97,
      Math.round(57 + (broken ? 17 : 6) + symmetry * 10 + Math.min(12, rrRatio * 4.5))
    );

    return {
      id: `pat-bcup-${sigBar.time}`,
      patternId: 'BULLISH_CUP',
      patternName: 'Bullish Cup (Tanpa Handle)',
      videoRef: 'Video #8 & #19',
      direction: 'BUY',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: resistance,
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Di bawah Dasar / Low Konsolidasi Terakhir',
      tpRule: 'Proyeksi Kedalaman Cup ke Atas Resistance',
      volumeNote: null,
      confidenceNote: `Dasar $${cupLow.toFixed(2)} · Kedalaman $${depth.toFixed(2)}`,
      confidenceScore,
      qualityFactors: [
        symmetry >= 0.65 ? 'Dasar cup simetris' : 'Dasar cup membulat',
        `Kedalaman $${depth.toFixed(2)}`,
        `R:R ${rrRatio.toFixed(1)}x`,
      ],
      points,
      lines,
    };
  }
  return null;
}

function detectBullishWolfeWave(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const recent = pivots.filter((p) => p.idx >= windowStart && p.confirmIdx <= sigIdx);
  if (recent.length < 4) return null;

  const seq = recent.slice(-8);
  for (let i = seq.length - 4; i >= 0; i--) {
    const p1 = seq[i];
    const p2 = seq[i + 1];
    const p3 = seq[i + 2];
    const p4 = seq[i + 3];
    if (p1.type !== 'LOW' || p2.type !== 'HIGH' || p3.type !== 'LOW' || p4.type !== 'HIGH') continue;
    if (p3.price >= p1.price || p4.price >= p2.price || p4.price <= p3.price) continue;

    // Extension of line 1-3 at sigIdx
    const span13 = Math.max(1, p3.idx - p1.idx);
    const slope13 = (p3.price - p1.price) / span13;
    const line13AtSig = p1.price + slope13 * (sigIdx - p1.idx);

    const sigBar = candles[sigIdx];
    const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

    // Point 5 ENTRY ZONE: price touches or slightly dips near line 1-3 extension
    const touchedLine13 = sigBar.low <= line13AtSig + atr * 0.25 && sigBar.low >= line13AtSig - atr * 1.1;
    if (!touchedLine13) continue;

    const triggered = eff.requireCandleClose ? sigBar.close > sigBar.open && sigBar.low <= line13AtSig + atr * 0.25 : touchedLine13;

    // Target 6 = extension of line 1-4 projected ahead
    const span14 = Math.max(1, p4.idx - p1.idx);
    const slope14 = (p4.price - p1.price) / span14;
    const targetIdx = sigIdx + Math.max(6, Math.round(span13 * 0.6));
    const target6 = Number((p1.price + slope14 * (targetIdx - p1.idx)).toFixed(2));

    const entryPrice = triggered ? entryBar.open : sigBar.close;
    const tpPrice = target6 > entryPrice + atr * 0.4 ? target6 : Number((p4.price + atr * 0.5).toFixed(2));
    const slPrice = Number((Math.min(sigBar.low, line13AtSig) - eff.slBufferUsd).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: p1.time, fromPrice: p1.price, toTime: p2.time, toPrice: p2.price, kind: 'PATTERN' },
      { fromTime: p2.time, fromPrice: p2.price, toTime: p3.time, toPrice: p3.price, kind: 'PATTERN' },
      { fromTime: p3.time, fromPrice: p3.price, toTime: p4.time, toPrice: p4.price, kind: 'PATTERN' },
      { fromTime: p1.time, fromPrice: p1.price, toTime: sigBar.time, toPrice: Number(line13AtSig.toFixed(2)), label: 'Garis 1–3 (Entry 5)', kind: 'SUPPORT' },
      { fromTime: p1.time, fromPrice: p1.price, toTime: sigBar.time + 1800, toPrice: tpPrice, label: 'Proyeksi 1–4 (Target 6)', kind: 'TARGET_LINE' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: p1.time, price: p1.price, label: '1' },
      { time: p2.time, price: p2.price, label: '2' },
      { time: p3.time, price: p3.price, label: '3' },
      { time: p4.time, price: p4.price, label: '4' },
      { time: sigBar.time, price: sigBar.low, label: '5 (ENTRY)' },
    ];

    const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
    const confidenceScore = Math.min(
      96,
      Math.round(58 + (triggered ? 16 : 6) + Math.min(12, rrRatio * 4.5))
    );

    return {
      id: `pat-wolfe-${sigBar.time}`,
      patternId: 'BULLISH_WOLFE_WAVE',
      patternName: 'Bullish Wolfe Wave',
      videoRef: 'Video #9',
      direction: 'BUY',
      phase: triggered ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(line13AtSig.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Sedikit di bawah Titik 5',
      tpRule: 'Titik 6 pada Perpanjangan Garis 1–4',
      volumeNote: null,
      confidenceNote: `Entry Zone Titik 5 @ $${line13AtSig.toFixed(2)} → T6 $${tpPrice.toFixed(2)}`,
      confidenceScore,
      qualityFactors: [
        'Struktur 1–5 menyempit valid',
        `Proyeksi Target 6 $${tpPrice.toFixed(2)}`,
        `R:R ${rrRatio.toFixed(1)}x`,
      ],
      points,
      lines,
    };
  }
  return null;
}

function computeQuickRsi(candles: Candle[], endIdx: number, period = 14): number | null {
  if (endIdx < period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses += -diff;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function detectRisingWedge(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  const lows = pivots.filter((p) => p.type === 'LOW' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  if (highs.length < 2 || lows.length < 2) return null;

  const h1 = highs[highs.length - 2];
  const h2 = highs[highs.length - 1];
  const l1 = lows[lows.length - 2];
  const l2 = lows[lows.length - 1];

  if (h2.price <= h1.price || l2.price <= l1.price) return null;
  if (h2.idx <= h1.idx || l2.idx <= l1.idx) return null;

  const slopeH = (h2.price - h1.price) / (h2.idx - h1.idx);
  const slopeL = (l2.price - l1.price) / (l2.idx - l1.idx);
  if (slopeL <= slopeH) return null; // support must rise steeper than resistance to converge upward

  const resAtSig = h1.price + slopeH * (sigIdx - h1.idx);
  const supAtSig = l1.price + slopeL * (sigIdx - l1.idx);
  if (resAtSig <= supAtSig) return null;

  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  const broken = eff.requireCandleClose
    ? sigBar.close < supAtSig && prevBar.close >= l1.price + slopeL * (sigIdx - 1 - l1.idx) - atr * 0.1
    : sigBar.low < supAtSig;
  const forming = !broken && sigBar.close >= supAtSig && sigBar.close <= resAtSig;
  if (!broken && !forming) return null;

  const entryPrice = broken ? entryBar.open : sigBar.close;
  const tpPrice = Number(Math.min(l1.price, entryPrice - atr).toFixed(2));
  const slPrice = Number((Math.max(h2.price, resAtSig) + eff.slBufferUsd).toFixed(2));

  const lines: PatternOverlayLine[] = [
    { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: Number(resAtSig.toFixed(2)), label: 'Resistance Wedge', kind: 'RESISTANCE' },
    { fromTime: l1.time, fromPrice: l1.price, toTime: sigBar.time, toPrice: Number(supAtSig.toFixed(2)), label: 'Support Wedge', kind: 'SUPPORT' },
    { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Zona Bawah (S1)', kind: 'TARGET_LINE' },
  ];
  const points: PatternOverlayPoint[] = [
    { time: l1.time, price: l1.price, label: 'S1' },
    { time: h1.time, price: h1.price, label: 'R1' },
    { time: l2.time, price: l2.price, label: 'S2' },
    { time: h2.time, price: h2.price, label: 'R2' },
  ];

  const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
  const confidenceScore = Math.min(96, Math.round(57 + (broken ? 17 : 6) + Math.min(13, rrRatio * 5)));

  return {
    id: `pat-rwedge-${sigBar.time}`,
    patternId: 'RISING_WEDGE',
    patternName: 'Rising Wedge',
    videoRef: 'Video #10',
    direction: 'SELL',
    phase: broken ? 'TRIGGERED' : 'FORMING',
    signalTime: sigBar.time,
    entryTime: entryBar.time,
    triggerPrice: Number(supAtSig.toFixed(2)),
    entryPrice: Number(entryPrice.toFixed(2)),
    slPrice,
    tpPrice,
    slRule: 'Di atas Puncak / Resistance Wedge',
    tpRule: 'Zona Bawah / Awal Support Wedge (S1)',
    volumeNote: null,
    confidenceNote: `Menyempit ke atas · Support tembus @ $${supAtSig.toFixed(2)}`,
    confidenceScore,
    qualityFactors: ['Support miring ke atas konvergen', `Target awal wedge $${l1.price.toFixed(2)}`, `R:R ${rrRatio.toFixed(1)}x`],
    points,
    lines,
  };
}

function detectBullishFlag(
  candles: Candle[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (sigIdx < 16) return null;
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  for (const flagBars of [5, 7, 9]) {
    const flagEnd = sigIdx - 1;
    const flagStart = flagEnd - flagBars + 1;
    const poleSearchStart = Math.max(0, flagStart - 10);
    if (poleSearchStart >= flagStart - 2) continue;

    let poleLowIdx = poleSearchStart;
    for (let i = poleSearchStart; i < flagStart; i++) {
      if (candles[i].low < candles[poleLowIdx].low) poleLowIdx = i;
    }
    let poleHighIdx = poleLowIdx + 1;
    if (poleHighIdx > flagStart) continue;
    for (let i = poleLowIdx + 1; i <= flagStart; i++) {
      if (candles[i].high > candles[poleHighIdx].high) poleHighIdx = i;
    }
    if (poleHighIdx <= poleLowIdx) continue;

    const poleA = candles[poleLowIdx].low;
    const poleB = candles[poleHighIdx].high;
    const poleHeight = poleB - poleA;
    if (poleHeight < Math.max(atr * 1.8, 35)) continue;
    if (flagStart - poleHighIdx > 3) continue;

    const flagSlice: { idx: number; high: number; low: number }[] = [];
    let flagMaxHigh = -Infinity;
    let flagMinLow = Infinity;
    for (let i = flagStart; i <= flagEnd; i++) {
      flagSlice.push({ idx: i, high: candles[i].high, low: candles[i].low });
      if (candles[i].high > flagMaxHigh) flagMaxHigh = candles[i].high;
      if (candles[i].low < flagMinLow) flagMinLow = candles[i].low;
    }
    const retrace = (poleB - flagMinLow) / poleHeight;
    if (retrace < 0.15 || retrace > 0.58) continue;

    const upperFit = linearFit(flagSlice.map((f) => ({ idx: f.idx, price: f.high })));
    const lowerFit = linearFit(flagSlice.map((f) => ({ idx: f.idx, price: f.low })));
    if (upperFit.slope > atr * 0.05) continue; // flag consolidates flat or downward

    const resistanceAtSig = upperFit.slope * sigIdx + upperFit.intercept;
    const supportAtEnd = Math.min(flagMinLow, lowerFit.slope * flagEnd + lowerFit.intercept);

    const poleVol = avgVolume(candles, poleLowIdx, poleHighIdx);
    const flagVol = avgVolume(candles, flagStart, flagEnd);
    const volumePass = !eff.useVolumeFilter || poleVol >= flagVol * 1.02;
    if (!volumePass) continue;

    const broken = eff.requireCandleClose
      ? sigBar.close > resistanceAtSig && sigBar.close > sigBar.open && candles[flagEnd].close <= upperFit.slope * flagEnd + upperFit.intercept + atr * 0.1
      : sigBar.high > resistanceAtSig;
    const formingNear = !broken && Math.abs(sigBar.close - resistanceAtSig) <= atr * 0.8 && sigBar.close >= supportAtEnd;
    if (!broken && !formingNear) continue;

    const entryPrice = broken ? entryBar.open : sigBar.close;
    const slPrice = Number(Math.min(supportAtEnd - eff.slBufferUsd, entryPrice - atr * 0.7).toFixed(2));
    const tpPrice = Number((entryPrice + poleHeight).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: candles[poleLowIdx].time, fromPrice: poleA, toTime: candles[poleHighIdx].time, toPrice: poleB, label: 'Flagpole AB', kind: 'PATTERN' },
      {
        fromTime: candles[flagStart].time,
        fromPrice: Number((upperFit.slope * flagStart + upperFit.intercept).toFixed(2)),
        toTime: sigBar.time,
        toPrice: Number(resistanceAtSig.toFixed(2)),
        label: 'Resistance Flag',
        kind: 'RESISTANCE',
      },
      {
        fromTime: candles[flagStart].time,
        fromPrice: Number((lowerFit.slope * flagStart + lowerFit.intercept).toFixed(2)),
        toTime: sigBar.time,
        toPrice: Number((lowerFit.slope * sigIdx + lowerFit.intercept).toFixed(2)),
        label: 'Support Flag',
        kind: 'SUPPORT',
      },
      { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Proyeksi AB=CD', kind: 'PROJECTION' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: candles[poleLowIdx].time, price: poleA, label: 'A' },
      { time: candles[poleHighIdx].time, price: poleB, label: 'B' },
      { time: candles[flagStart].time, price: Number((upperFit.slope * flagStart + upperFit.intercept).toFixed(2)), label: 'C' },
      { time: sigBar.time, price: Number(resistanceAtSig.toFixed(2)), label: broken ? 'Break' : 'Uji' },
    ];

    const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
    const volRatio = flagVol > 0 ? poleVol / flagVol : 1;
    const confidenceScore = Math.min(
      98,
      Math.round(58 + (broken ? 18 : 6) + Math.min(12, rrRatio * 5) + (volRatio >= 1.15 ? 8 : 2))
    );

    return {
      id: `pat-bflag-${sigBar.time}`,
      patternId: 'BULLISH_FLAG',
      patternName: 'Bullish Flag',
      videoRef: 'Video #11',
      direction: 'BUY',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(resistanceAtSig.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Di bawah Support / Low Konsolidasi Flag',
      tpRule: 'Proyeksi Tinggi Flagpole AB (AB=CD)',
      volumeNote: `Vol Pole ${poleVol.toFixed(1)} vs Flag ${flagVol.toFixed(1)} (turun saat flag)`,
      confidenceNote: `Pole AB +$${poleHeight.toFixed(2)} · Retrace ${(retrace * 100).toFixed(0)}%`,
      confidenceScore,
      qualityFactors: [
        retrace >= 0.25 && retrace <= 0.48 ? 'Retrace flag ideal (25–48%)' : 'Retrace flag valid',
        volRatio >= 1.15 ? 'Volume flagpole > konsolidasi kuat' : 'Volume konsolidasi menurun',
        `R:R proyeksi ${rrRatio.toFixed(1)}x`,
      ],
      points,
      lines,
    };
  }
  return null;
}

function detectBullishDragon(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const seq = pivots.filter((p) => p.idx >= windowStart && p.confirmIdx <= sigIdx);
  if (seq.length < 4) return null;

  for (let i = seq.length - 4; i >= 0; i--) {
    const head = seq[i];
    const paw1 = seq[i + 1];
    const hump = seq[i + 2];
    const paw2 = seq[i + 3];
    if (head.type !== 'HIGH' || paw1.type !== 'LOW' || hump.type !== 'HIGH' || paw2.type !== 'LOW') continue;

    const drop = head.price - paw1.price;
    if (drop < Math.max(atr * 1.4, 28)) continue;
    const humpRatio = (hump.price - paw1.price) / drop;
    if (humpRatio < 0.28 || humpRatio > 0.68 || hump.price >= head.price) continue;
    if (Math.abs(paw2.price - paw1.price) > atr * 1.25) continue;

    const spanHH = Math.max(1, hump.idx - head.idx);
    const slopeHH = (hump.price - head.price) / spanHH;
    if (slopeHH >= 0) continue;

    const trendAtSig = head.price + slopeHH * (sigIdx - head.idx);
    if (trendAtSig <= paw2.price) continue;

    const sigBar = candles[sigIdx];
    const prevBar = candles[sigIdx - 1];
    const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;
    const trendAtPrev = head.price + slopeHH * (sigIdx - 1 - head.idx);

    const broken = eff.requireCandleClose
      ? sigBar.close > trendAtSig && prevBar.close <= trendAtPrev + atr * 0.1
      : sigBar.high > trendAtSig;
    const forming = !broken && sigBar.close >= paw2.price && Math.abs(sigBar.close - trendAtSig) <= atr * 0.9;
    if (!broken && !forming) continue;

    const entryPrice = broken ? entryBar.open : sigBar.close;
    const tpPrice = Number(Math.max(head.price, entryPrice + atr * 1.2).toFixed(2));
    const slPrice = Number((Math.min(paw2.price, trendAtSig) - eff.slBufferUsd).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: head.time, fromPrice: head.price, toTime: paw1.time, toPrice: paw1.price, kind: 'PATTERN' },
      { fromTime: paw1.time, fromPrice: paw1.price, toTime: hump.time, toPrice: hump.price, kind: 'PATTERN' },
      { fromTime: hump.time, fromPrice: hump.price, toTime: paw2.time, toPrice: paw2.price, kind: 'PATTERN' },
      { fromTime: head.time, fromPrice: head.price, toTime: sigBar.time, toPrice: Number(trendAtSig.toFixed(2)), label: 'Garis Tren Head–Hump', kind: 'RESISTANCE' },
      { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Tail of the Dragon', kind: 'TARGET_LINE' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: head.time, price: head.price, label: 'Head' },
      { time: paw1.time, price: paw1.price, label: 'Paw 1' },
      { time: hump.time, price: hump.price, label: 'Hump' },
      { time: paw2.time, price: paw2.price, label: 'Paw 2' },
    ];

    const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
    const confidenceScore = Math.min(96, Math.round(57 + (broken ? 16 : 6) + Math.min(12, rrRatio * 4.5)));

    return {
      id: `pat-dragon-${sigBar.time}`,
      patternId: 'BULLISH_DRAGON',
      patternName: 'Dragon Pattern Bullish',
      videoRef: 'Video #13',
      direction: 'BUY',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(trendAtSig.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Di bawah Breakout / Paw 2',
      tpRule: 'Resistance Setinggi Head ("Tail of the Dragon")',
      volumeNote: null,
      confidenceNote: `Hump ${(humpRatio * 100).toFixed(0)}% · Tail $${head.price.toFixed(2)}`,
      confidenceScore,
      qualityFactors: ['Struktur Head–Paw1–Hump–Paw2 valid', `Target Tail $${head.price.toFixed(2)}`, `R:R ${rrRatio.toFixed(1)}x`],
      points,
      lines,
    };
  }
  return null;
}

function detectThreeInsideDown(
  candles: Candle[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (sigIdx < 16) return null;
  const c1 = candles[sigIdx - 2];
  const c2 = candles[sigIdx - 1];
  const c3 = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : c3;

  // Must follow an uptrend
  if (c1.close <= candles[Math.max(0, sigIdx - 6)].close + atr * 0.35) return null;

  // Candle 1: strong bullish; Candle 2: bearish inside Candle 1 body; Candle 3: bearish closing below Candle 1 open
  const c1Body = c1.close - c1.open;
  if (c1Body < Math.max(atr * 0.3, 6)) return null;
  if (c2.close >= c2.open) return null;
  if (c2.open > c1.close + atr * 0.08 || c2.close < c1.open - atr * 0.08) return null;
  if (c3.close >= c3.open) return null;
  if (c3.close >= c1.open) return null;

  const avgVol = avgVolume(candles, sigIdx - 12, sigIdx - 3);
  if (eff.useVolumeFilter && avgVol > 0 && c3.volume < avgVol * 0.8) return null;

  const rsiPrev = computeQuickRsi(candles, sigIdx - 2, 14);
  const rsiNow = computeQuickRsi(candles, sigIdx, 14);
  const rsiBearish = rsiPrev !== null && rsiNow !== null && rsiNow < rsiPrev;

  const entryPrice = entryBar.open;
  const highCandle1 = Math.max(c1.high, c2.high, c3.high);
  const slPrice = Number((highCandle1 + eff.slBufferUsd).toFixed(2));
  const slDist = Math.max(atr * 0.45, slPrice - entryPrice);

  let nearestSup = entryPrice - slDist * 2.2;
  for (let i = Math.max(0, sigIdx - 22); i < sigIdx - 2; i++) {
    if (candles[i].low < entryPrice - slDist * 1.8 && candles[i].low > nearestSup) {
      nearestSup = candles[i].low;
    }
  }
  const tpPrice = Number(Math.min(nearestSup, entryPrice - slDist * 2).toFixed(2));

  const lines: PatternOverlayLine[] = [
    { fromTime: c1.time, fromPrice: highCandle1, toTime: c3.time, toPrice: highCandle1, label: 'High Candle 1 (SL)', kind: 'RESISTANCE' },
    { fromTime: c1.time, fromPrice: c1.open, toTime: c3.time, toPrice: c1.open, label: 'Batas Open C1', kind: 'SUPPORT' },
    { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Target Min 1:2 / Support', kind: 'TARGET_LINE' },
  ];
  const points: PatternOverlayPoint[] = [
    { time: c1.time, price: c1.high, label: 'C1' },
    { time: c2.time, price: c2.high, label: 'C2' },
    { time: c3.time, price: c3.close, label: 'C3 (Break)' },
  ];

  const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
  const confidenceScore = Math.min(95, Math.round(64 + (rsiBearish ? 10 : 3) + (c3.volume >= avgVol * 1.15 ? 8 : 3) + Math.min(8, rrRatio * 3)));

  return {
    id: `pat-3id-${c3.time}`,
    patternId: 'THREE_INSIDE_DOWN',
    patternName: 'Three Inside Down',
    videoRef: 'Video #14',
    direction: 'SELL',
    phase: 'TRIGGERED',
    signalTime: c3.time,
    entryTime: entryBar.time,
    triggerPrice: Number(c1.open.toFixed(2)),
    entryPrice: Number(entryPrice.toFixed(2)),
    slPrice,
    tpPrice,
    slRule: 'Di atas High Candle Pertama',
    tpRule: 'Support Terdekat / Minimal R:R 1:2',
    volumeNote: `Vol C3 ${c3.volume.toFixed(1)} vs Rata-rata ${avgVol.toFixed(1)}`,
    confidenceNote: `Reversal 3 candle di $${c3.close.toFixed(2)}${rsiBearish ? ' · RSI turun' : ''}`,
    confidenceScore,
    qualityFactors: ['C2 bearish di dalam C1', 'C3 tutup di bawah open C1', `R:R ${rrRatio.toFixed(1)}x`],
    points,
    lines,
  };
}

function detectTripleBottom(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const lows = pivots.filter((p) => p.type === 'LOW' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  if (lows.length < 3 || highs.length < 2) return null;

  const b1 = lows[lows.length - 3];
  const b2 = lows[lows.length - 2];
  const b3 = lows[lows.length - 1];
  if (b3.idx - b1.idx < 6) return null;

  const minBot = Math.min(b1.price, b2.price, b3.price);
  const maxBot = Math.max(b1.price, b2.price, b3.price);
  if (maxBot - minBot > atr * 1.15) return null;

  const p1 = highs.find((h) => h.idx > b1.idx && h.idx < b2.idx);
  const p2 = highs.find((h) => h.idx > b2.idx && h.idx < b3.idx);
  if (!p1 || !p2) return null;

  const neckline = Number(Math.max(p1.price, p2.price).toFixed(2));
  const height = neckline - minBot;
  if (height < Math.max(atr * 1.3, 25)) return null;

  // Volume declines during pattern formation (PDF §2.15)
  const midIdx = Math.floor((b1.idx + b3.idx) / 2);
  const volEarly = avgVolume(candles, b1.idx, midIdx);
  const volLate = avgVolume(candles, midIdx + 1, b3.idx);
  if (eff.useVolumeFilter && volEarly > 0 && volLate > volEarly * 1.18) return null;

  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  const broken = eff.requireCandleClose
    ? sigBar.close > neckline && prevBar.close <= neckline + atr * 0.1
    : sigBar.high > neckline;
  const forming = !broken && Math.abs(sigBar.close - neckline) <= atr * 0.9 && sigBar.close > minBot + height * 0.5;
  if (!broken && !forming) return null;

  const entryPrice = broken ? entryBar.open : sigBar.close;
  const tpPrice = Number((neckline + height).toFixed(2));
  const slPrice = Number(Math.min(neckline - Math.max(eff.slBufferUsd, atr * 0.5), entryPrice - atr * 0.7).toFixed(2));

  const lines: PatternOverlayLine[] = [
    { fromTime: b1.time, fromPrice: neckline, toTime: sigBar.time, toPrice: neckline, label: 'Neckline Triple Bottom', kind: 'RESISTANCE' },
    { fromTime: b1.time, fromPrice: minBot, toTime: b3.time, toPrice: minBot, label: 'Support Triple Bottom', kind: 'SUPPORT' },
    { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Proyeksi Support–Neckline', kind: 'PROJECTION' },
  ];
  const points: PatternOverlayPoint[] = [
    { time: b1.time, price: b1.price, label: 'B1' },
    { time: p1.time, price: p1.price, label: 'N1' },
    { time: b2.time, price: b2.price, label: 'B2' },
    { time: p2.time, price: p2.price, label: 'N2' },
    { time: b3.time, price: b3.price, label: 'B3' },
  ];

  const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
  const confidenceScore = Math.min(96, Math.round(57 + (broken ? 16 : 6) + (volLate <= volEarly ? 8 : 2) + Math.min(12, rrRatio * 4.5)));

  return {
    id: `pat-3bot-${sigBar.time}`,
    patternId: 'TRIPLE_BOTTOM',
    patternName: 'Triple Bottom',
    videoRef: 'Video #15',
    direction: 'BUY',
    phase: broken ? 'TRIGGERED' : 'FORMING',
    signalTime: sigBar.time,
    entryTime: entryBar.time,
    triggerPrice: neckline,
    entryPrice: Number(entryPrice.toFixed(2)),
    slPrice,
    tpPrice,
    slRule: 'Di bawah Area Breakout / Neckline',
    tpRule: 'Proyeksi Jarak Support–Neckline ke Atas',
    volumeNote: `Vol Awal ${volEarly.toFixed(1)} → Terbentuk ${volLate.toFixed(1)}`,
    confidenceNote: `3 Dasar @ $${minBot.toFixed(2)} · Neckline $${neckline.toFixed(2)}`,
    confidenceScore,
    qualityFactors: ['3 dasar sejajar di support', `Tinggi pola $${height.toFixed(2)}`, `R:R ${rrRatio.toFixed(1)}x`],
    points,
    lines,
  };
}

function detectBearishWolfeWave(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const recent = pivots.filter((p) => p.idx >= windowStart && p.confirmIdx <= sigIdx);
  if (recent.length < 4) return null;

  const seq = recent.slice(-8);
  for (let i = seq.length - 4; i >= 0; i--) {
    const p1 = seq[i];
    const p2 = seq[i + 1];
    const p3 = seq[i + 2];
    const p4 = seq[i + 3];
    if (p1.type !== 'HIGH' || p2.type !== 'LOW' || p3.type !== 'HIGH' || p4.type !== 'LOW') continue;
    if (p3.price <= p1.price || p4.price <= p2.price || p4.price >= p3.price) continue;

    const span13 = Math.max(1, p3.idx - p1.idx);
    const slope13 = (p3.price - p1.price) / span13;
    const line13AtSig = p1.price + slope13 * (sigIdx - p1.idx);

    const sigBar = candles[sigIdx];
    const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

    const touchedLine13 = sigBar.high >= line13AtSig - atr * 0.25 && sigBar.high <= line13AtSig + atr * 1.1;
    if (!touchedLine13) continue;

    const triggered = eff.requireCandleClose ? sigBar.close < sigBar.open && sigBar.high >= line13AtSig - atr * 0.25 : touchedLine13;

    const span14 = Math.max(1, p4.idx - p1.idx);
    const slope14 = (p4.price - p1.price) / span14;
    const targetIdx = sigIdx + Math.max(6, Math.round(span13 * 0.6));
    const target6 = Number((p1.price + slope14 * (targetIdx - p1.idx)).toFixed(2));

    const entryPrice = triggered ? entryBar.open : sigBar.close;
    const tpPrice = target6 < entryPrice - atr * 0.4 ? target6 : Number((p4.price - atr * 0.5).toFixed(2));
    const slPrice = Number((Math.max(sigBar.high, line13AtSig) + eff.slBufferUsd).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: p1.time, fromPrice: p1.price, toTime: p2.time, toPrice: p2.price, kind: 'PATTERN' },
      { fromTime: p2.time, fromPrice: p2.price, toTime: p3.time, toPrice: p3.price, kind: 'PATTERN' },
      { fromTime: p3.time, fromPrice: p3.price, toTime: p4.time, toPrice: p4.price, kind: 'PATTERN' },
      { fromTime: p1.time, fromPrice: p1.price, toTime: sigBar.time, toPrice: Number(line13AtSig.toFixed(2)), label: 'Garis 1–3 (Sweet Zone 5)', kind: 'RESISTANCE' },
      { fromTime: p1.time, fromPrice: p1.price, toTime: sigBar.time + 1800, toPrice: tpPrice, label: 'Proyeksi 1–4 (Titik 6 EPA)', kind: 'TARGET_LINE' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: p1.time, price: p1.price, label: '1' },
      { time: p2.time, price: p2.price, label: '2' },
      { time: p3.time, price: p3.price, label: '3' },
      { time: p4.time, price: p4.price, label: '4' },
      { time: sigBar.time, price: sigBar.high, label: '5 (Sweet Zone)' },
    ];

    const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
    const confidenceScore = Math.min(96, Math.round(58 + (triggered ? 16 : 6) + Math.min(12, rrRatio * 4.5)));

    return {
      id: `pat-bwolfe-${sigBar.time}`,
      patternId: 'BEARISH_WOLFE_WAVE',
      patternName: 'Bearish Wolfe Wave',
      videoRef: 'Video #16',
      direction: 'SELL',
      phase: triggered ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(line13AtSig.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Di atas Titik 5',
      tpRule: 'Titik 6 Proyeksi Garis 1–4 (EPA)',
      volumeNote: null,
      confidenceNote: `Sweet Zone Titik 5 @ $${line13AtSig.toFixed(2)} → T6 $${tpPrice.toFixed(2)}`,
      confidenceScore,
      qualityFactors: ['Struktur Wolfe bearish 1–5 valid', `Proyeksi EPA T6 $${tpPrice.toFixed(2)}`, `R:R ${rrRatio.toFixed(1)}x`],
      points,
      lines,
    };
  }
  return null;
}

function detectThreeValleysRiver(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  // PDF §2.17 & §2.21: 3 lembah di bawah resistance menurun -> tembus resistance naik ke puncak C -> Short di C menuju D ("River", CD=AB)
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const lows = pivots.filter((p) => p.type === 'LOW' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 2);
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  if (lows.length < 3 || highs.length < 2) return null;

  const v1 = lows[lows.length - 3];
  const v2 = lows[lows.length - 2];
  const v3 = lows[lows.length - 1];
  const r1 = highs.find((h) => h.idx > v1.idx && h.idx < v2.idx);
  const r2 = highs.find((h) => h.idx > v2.idx && h.idx < v3.idx);
  if (!r1 || !r2 || r2.price >= r1.price) return null; // descending resistance over the 3 valleys

  const slopeRes = (r2.price - r1.price) / Math.max(1, r2.idx - r1.idx);
  const resAtV3 = r1.price + slopeRes * (v3.idx - r1.idx);
  if (v3.price >= resAtV3) return null;

  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  // Price must have broken above the descending resistance line after v3 and reached swing peak C
  const resAtSig = r1.price + slopeRes * (sigIdx - r1.idx);
  let peakCPrice = -Infinity;
  let peakCIdx = v3.idx;
  for (let i = v3.idx + 1; i <= sigIdx; i++) {
    if (candles[i].high > peakCPrice) {
      peakCPrice = candles[i].high;
      peakCIdx = i;
    }
  }
  const legAB = Math.max(r1.price - v1.price, peakCPrice - v3.price * 1.0);
  if (peakCPrice <= Math.max(resAtV3, resAtSig) + atr * 0.4) return null;
  if (sigIdx - peakCIdx > 3) return null;

  const legBaseAB = Math.max(atr * 1.2, r1.price - Math.min(v1.price, v2.price, v3.price));
  const triggered = eff.requireCandleClose
    ? sigBar.close < sigBar.open && sigBar.close < prevBar.close
    : sigBar.low < prevBar.low;
  const forming = !triggered && sigBar.high >= peakCPrice - atr * 0.5;
  if (!triggered && !forming) return null;

  const entryPrice = triggered ? entryBar.open : sigBar.close;
  const tpPrice = Number((peakCPrice - Math.max(legBaseAB, legAB * 0.75)).toFixed(2));
  const slPrice = Number((peakCPrice + eff.slBufferUsd).toFixed(2));

  const lines: PatternOverlayLine[] = [
    { fromTime: r1.time, fromPrice: r1.price, toTime: candles[v3.idx].time, toPrice: Number(resAtV3.toFixed(2)), label: 'Resistance Menurun', kind: 'RESISTANCE' },
    { fromTime: v3.time, fromPrice: v3.price, toTime: candles[peakCIdx].time, toPrice: peakCPrice, label: 'Breakout ke C', kind: 'PATTERN' },
    { fromTime: candles[peakCIdx].time, fromPrice: peakCPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'River CD=AB', kind: 'PROJECTION' },
  ];
  const points: PatternOverlayPoint[] = [
    { time: v1.time, price: v1.price, label: 'L1' },
    { time: v2.time, price: v2.price, label: 'L2' },
    { time: v3.time, price: v3.price, label: 'L3' },
    { time: candles[peakCIdx].time, price: peakCPrice, label: 'C (Short)' },
  ];

  const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
  const confidenceScore = Math.min(95, Math.round(56 + (triggered ? 16 : 6) + Math.min(12, rrRatio * 4.5)));

  return {
    id: `pat-3vriv-${sigBar.time}`,
    patternId: 'THREE_VALLEYS_RIVER',
    patternName: 'Three Valleys & a River',
    videoRef: 'Video #17 & #21',
    direction: 'SELL',
    phase: triggered ? 'TRIGGERED' : 'FORMING',
    signalTime: sigBar.time,
    entryTime: entryBar.time,
    triggerPrice: Number(peakCPrice.toFixed(2)),
    entryPrice: Number(entryPrice.toFixed(2)),
    slPrice,
    tpPrice,
    slRule: 'Di atas Puncak C',
    tpRule: 'Proyeksi CD=AB ke Titik D ("River")',
    volumeNote: null,
    confidenceNote: `Puncak C $${peakCPrice.toFixed(2)} pasca-breakout · River $${tpPrice.toFixed(2)}`,
    confidenceScore,
    qualityFactors: ['3 lembah di bawah resistance turun', 'Reversal selesai naik di puncak C', `R:R ${rrRatio.toFixed(1)}x`],
    points,
    lines,
  };
}

function detectDescendingTriangle(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  const windowStart = Math.max(0, sigIdx - eff.patternWindowBars);
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  const lows = pivots.filter((p) => p.type === 'LOW' && p.idx >= windowStart && p.confirmIdx <= sigIdx - 1);
  if (highs.length < 2 || lows.length < 2) return null;

  const h1 = highs[highs.length - 2];
  const h2 = highs[highs.length - 1];
  const l1 = lows[lows.length - 2];
  const l2 = lows[lows.length - 1];

  if (h2.price >= h1.price || h2.idx <= h1.idx) return null;
  if (Math.abs(l2.price - l1.price) > atr * 0.9) return null; // flat horizontal support

  const flatSupport = Number(Math.min(l1.price, l2.price).toFixed(2));
  const triHeight = h1.price - flatSupport;
  if (triHeight < Math.max(atr * 1.3, 25)) return null;

  const slopeH = (h2.price - h1.price) / (h2.idx - h1.idx);
  const resAtSig = h1.price + slopeH * (sigIdx - h1.idx);
  if (resAtSig <= flatSupport) return null;

  const earlyStart = Math.min(h1.idx, l1.idx);
  const midIdx = Math.floor((earlyStart + sigIdx - 1) / 2);
  const volEarly = avgVolume(candles, earlyStart, midIdx);
  const volLate = avgVolume(candles, midIdx + 1, sigIdx - 1);
  if (eff.useVolumeFilter && volEarly > 0 && volLate > volEarly * 1.15) return null;

  const sigBar = candles[sigIdx];
  const prevBar = candles[sigIdx - 1];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  const broken = eff.requireCandleClose
    ? sigBar.close < flatSupport && prevBar.close >= flatSupport - atr * 0.1
    : sigBar.low < flatSupport;
  const forming = !broken && Math.abs(sigBar.close - flatSupport) <= atr * 0.9 && sigBar.close <= resAtSig;
  if (!broken && !forming) return null;

  const entryPrice = broken ? entryBar.open : sigBar.close;
  const tpPrice = Number((flatSupport - triHeight).toFixed(2));
  const slPrice = Number((Math.max(h2.price, resAtSig) + eff.slBufferUsd).toFixed(2));

  const lines: PatternOverlayLine[] = [
    { fromTime: h1.time, fromPrice: h1.price, toTime: sigBar.time, toPrice: Number(resAtSig.toFixed(2)), label: 'Resistance Diagonal', kind: 'RESISTANCE' },
    { fromTime: l1.time, fromPrice: flatSupport, toTime: sigBar.time, toPrice: flatSupport, label: 'Support Mendatar', kind: 'SUPPORT' },
    { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Tinggi Segitiga', kind: 'PROJECTION' },
  ];
  const points: PatternOverlayPoint[] = [
    { time: h1.time, price: h1.price, label: 'R1' },
    { time: l1.time, price: l1.price, label: 'S1' },
    { time: h2.time, price: h2.price, label: 'R2' },
    { time: l2.time, price: l2.price, label: 'S2' },
  ];

  const rrRatio = (entryPrice - tpPrice) / Math.max(1, slPrice - entryPrice);
  const confidenceScore = Math.min(97, Math.round(58 + (broken ? 17 : 6) + (volLate <= volEarly ? 8 : 2) + Math.min(12, rrRatio * 4.5)));

  return {
    id: `pat-dtri-${sigBar.time}`,
    patternId: 'DESCENDING_TRIANGLE',
    patternName: 'Descending Triangle',
    videoRef: 'Video #18',
    direction: 'SELL',
    phase: broken ? 'TRIGGERED' : 'FORMING',
    signalTime: sigBar.time,
    entryTime: entryBar.time,
    triggerPrice: flatSupport,
    entryPrice: Number(entryPrice.toFixed(2)),
    slPrice,
    tpPrice,
    slRule: 'Di atas Resistance Diagonal / Puncak Terakhir',
    tpRule: 'Proyeksi Tinggi Bagian Terlebar Segitiga ke Bawah',
    volumeNote: `Vol Awal ${volEarly.toFixed(1)} → Terbentuk ${volLate.toFixed(1)}`,
    confidenceNote: `Support datar $${flatSupport.toFixed(2)} · Tinggi $${triHeight.toFixed(2)}`,
    confidenceScore,
    qualityFactors: ['Puncak makin rendah menekan support datar', `Tinggi segitiga $${triHeight.toFixed(2)}`, `R:R ${rrRatio.toFixed(1)}x`],
    points,
    lines,
  };
}

function detectBullPennant(
  candles: Candle[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): DetectedPattern | null {
  if (sigIdx < 16) return null;
  const sigBar = candles[sigIdx];
  const entryBar = nextIdx !== null ? candles[nextIdx] : sigBar;

  for (const penBars of [6, 8, 10]) {
    const penEnd = sigIdx - 1;
    const penStart = penEnd - penBars + 1;
    const poleSearchStart = Math.max(0, penStart - 10);
    if (poleSearchStart >= penStart - 2) continue;

    let poleLowIdx = poleSearchStart;
    for (let i = poleSearchStart; i < penStart; i++) {
      if (candles[i].low < candles[poleLowIdx].low) poleLowIdx = i;
    }
    let poleHighIdx = poleLowIdx + 1;
    if (poleHighIdx > penStart) continue;
    for (let i = poleLowIdx + 1; i <= penStart; i++) {
      if (candles[i].high > candles[poleHighIdx].high) poleHighIdx = i;
    }
    if (poleHighIdx <= poleLowIdx || penStart - poleHighIdx > 3) continue;

    const poleA = candles[poleLowIdx].low;
    const poleB = candles[poleHighIdx].high;
    const poleHeight = poleB - poleA;
    if (poleHeight < Math.max(atr * 1.8, 35)) continue;

    const penSlice: { idx: number; high: number; low: number }[] = [];
    let penMinLow = Infinity;
    for (let i = penStart; i <= penEnd; i++) {
      penSlice.push({ idx: i, high: candles[i].high, low: candles[i].low });
      if (candles[i].low < penMinLow) penMinLow = candles[i].low;
    }
    const retrace = (poleB - penMinLow) / poleHeight;
    if (retrace < 0.12 || retrace > 0.55) continue;

    const upperFit = linearFit(penSlice.map((f) => ({ idx: f.idx, price: f.high })));
    const lowerFit = linearFit(penSlice.map((f) => ({ idx: f.idx, price: f.low })));
    // Pennant converges symmetrically: upper resistance slopes down, lower support slopes up
    if (upperFit.slope >= 0 || lowerFit.slope <= 0) continue;

    const resAtSig = upperFit.slope * sigIdx + upperFit.intercept;
    const supAtEnd = Math.min(penMinLow, lowerFit.slope * penEnd + lowerFit.intercept);
    if (resAtSig <= supAtEnd) continue;

    const broken = eff.requireCandleClose
      ? sigBar.close > resAtSig && sigBar.close > sigBar.open && candles[penEnd].close <= upperFit.slope * penEnd + upperFit.intercept + atr * 0.1
      : sigBar.high > resAtSig;
    const forming = !broken && Math.abs(sigBar.close - resAtSig) <= atr * 0.8 && sigBar.close >= supAtEnd;
    if (!broken && !forming) continue;

    const entryPrice = broken ? entryBar.open : sigBar.close;
    const slPrice = Number(Math.min(supAtEnd - eff.slBufferUsd, entryPrice - atr * 0.7).toFixed(2));
    const tpPrice = Number((entryPrice + poleHeight).toFixed(2));

    const lines: PatternOverlayLine[] = [
      { fromTime: candles[poleLowIdx].time, fromPrice: poleA, toTime: candles[poleHighIdx].time, toPrice: poleB, label: 'Flagpole AB', kind: 'PATTERN' },
      { fromTime: candles[penStart].time, fromPrice: Number((upperFit.slope * penStart + upperFit.intercept).toFixed(2)), toTime: sigBar.time, toPrice: Number(resAtSig.toFixed(2)), label: 'Resistance Pennant', kind: 'RESISTANCE' },
      { fromTime: candles[penStart].time, fromPrice: Number((lowerFit.slope * penStart + lowerFit.intercept).toFixed(2)), toTime: sigBar.time, toPrice: Number((lowerFit.slope * sigIdx + lowerFit.intercept).toFixed(2)), label: 'Support Pennant', kind: 'SUPPORT' },
      { fromTime: entryBar.time, fromPrice: entryPrice, toTime: entryBar.time + 1200, toPrice: tpPrice, label: 'Proyeksi AB=CD', kind: 'PROJECTION' },
    ];
    const points: PatternOverlayPoint[] = [
      { time: candles[poleLowIdx].time, price: poleA, label: 'A' },
      { time: candles[poleHighIdx].time, price: poleB, label: 'B' },
      { time: sigBar.time, price: Number(resAtSig.toFixed(2)), label: broken ? 'C (Break)' : 'C (Uji)' },
    ];

    const rrRatio = (tpPrice - entryPrice) / Math.max(1, entryPrice - slPrice);
    const confidenceScore = Math.min(97, Math.round(58 + (broken ? 17 : 6) + Math.min(13, rrRatio * 5)));

    return {
      id: `pat-pennant-${sigBar.time}`,
      patternId: 'BULL_PENNANT',
      patternName: 'Bull Pennant',
      videoRef: 'Video #20',
      direction: 'BUY',
      phase: broken ? 'TRIGGERED' : 'FORMING',
      signalTime: sigBar.time,
      entryTime: entryBar.time,
      triggerPrice: Number(resAtSig.toFixed(2)),
      entryPrice: Number(entryPrice.toFixed(2)),
      slPrice,
      tpPrice,
      slRule: 'Di bawah Support Pennant',
      tpRule: 'Proyeksi Tinggi Flagpole AB (AB=CD)',
      volumeNote: null,
      confidenceNote: `Pole AB +$${poleHeight.toFixed(2)} · Segitiga menyempit`,
      confidenceScore,
      qualityFactors: ['Segitiga konvergen simetris (R turun, S naik)', `Proyeksi AB=CD +$${poleHeight.toFixed(2)}`, `R:R ${rrRatio.toFixed(1)}x`],
      points,
      lines,
    };
  }
  return null;
}

function scanAllPatternsAtBar(
  candles: Candle[],
  pivots: PivotPoint[],
  sigIdx: number,
  nextIdx: number | null,
  eff: BotConfig,
  atr: number
): { patterns: DetectedPattern[]; conflictNote: string | null; filteredByQuality: number } {
  const enabled = new Set(eff.enabledPatterns);
  const found: DetectedPattern[] = [];

  if (enabled.has('BEARISH_FLAG')) {
    const p = detectBearishFlag(candles, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('THREE_VALLEYS_ABCD')) {
    const p = detectThreeValleysAbcd(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BEARISH_CUP_HANDLE')) {
    const p = detectBearishCupHandle(candles, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BEARISH_BAT')) {
    const p = detectBearishBat(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BULLISH_CRAB')) {
    const p = detectBullishCrab(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('FALLING_WEDGE')) {
    const p = detectFallingWedge(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BULLISH_CUP')) {
    const p = detectBullishCup(candles, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BULLISH_WOLFE_WAVE')) {
    const p = detectBullishWolfeWave(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('RISING_WEDGE')) {
    const p = detectRisingWedge(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BULLISH_FLAG')) {
    const p = detectBullishFlag(candles, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BULLISH_DRAGON')) {
    const p = detectBullishDragon(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('THREE_INSIDE_DOWN')) {
    const p = detectThreeInsideDown(candles, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('TRIPLE_BOTTOM')) {
    const p = detectTripleBottom(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BEARISH_WOLFE_WAVE')) {
    const p = detectBearishWolfeWave(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('THREE_VALLEYS_RIVER')) {
    const p = detectThreeValleysRiver(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('DESCENDING_TRIANGLE')) {
    const p = detectDescendingTriangle(candles, pivots, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }
  if (enabled.has('BULL_PENNANT')) {
    const p = detectBullPennant(candles, sigIdx, nextIdx, eff, atr);
    if (p) found.push(p);
  }

  found.push(...scanWorkbookPatternsAtBar(candles, pivots, sigIdx, nextIdx, eff, atr, enabled));

  // Enrich category/bias & filter triggered candidates by minConfidenceScore + minRiskReward
  const buyTriggeredCount = found.filter((p) => p.phase === 'TRIGGERED' && p.direction === 'BUY').length;
  const sellTriggeredCount = found.filter((p) => p.phase === 'TRIGGERED' && p.direction === 'SELL').length;
  const buyAllCount = found.filter((p) => p.direction === 'BUY').length;
  const sellAllCount = found.filter((p) => p.direction === 'SELL').length;

  let filteredByQuality = 0;
  const qualified: DetectedPattern[] = [];

  for (const p of found) {
    const catMeta = PATTERN_BY_ID.get(p.patternId);
    const cat = catMeta?.category;
    const isMacro = cat !== undefined && cat !== 'CANDLESTICK';
    const sameDirCount =
      p.phase === 'TRIGGERED'
        ? p.direction === 'BUY'
          ? buyTriggeredCount
          : sellTriggeredCount
        : p.direction === 'BUY'
        ? buyAllCount
        : sellAllCount;

    const confluenceBonus = Math.min(10, Math.max(0, sameDirCount - 1) * 3);
    const boostedScore = Math.min(98, Math.round(p.confidenceScore + confluenceBonus));
    const riskDist = Math.max(0.5, Math.abs(p.entryPrice - p.slPrice));
    const rewardDist = Math.abs(p.tpPrice - p.entryPrice);
    const estRr = rewardDist / riskDist;

    if (p.phase === 'TRIGGERED') {
      if (boostedScore < eff.minConfidenceScore || estRr + 0.01 < eff.minRiskReward) {
        filteredByQuality += 1;
        continue;
      }
    }

    p.category = cat;
    p.bias = catMeta?.bias;
    p.confidenceScore = boostedScore;
    p.confluenceCount = sameDirCount;
    if (confluenceBonus > 0 && !p.qualityFactors.some((q) => q.startsWith('Confluence'))) {
      p.qualityFactors = [`Confluence ${sameDirCount} pola searah (+${confluenceBonus})`, ...p.qualityFactors];
    }
    if (isMacro && !p.qualityFactors.some((q) => q.startsWith('Prioritas Makro'))) {
      // keep clean qualityFactors; priority reflected in sort weight
    }
    qualified.push(p);
  }

  // Sort: TRIGGERED before FORMING, then (confidenceScore + macroBonus 6pt) descending
  const effectiveRank = (p: DetectedPattern) =>
    p.confidenceScore + (p.category && p.category !== 'CANDLESTICK' ? 6 : 0);

  qualified.sort((a, b) => {
    if (a.phase !== b.phase) return a.phase === 'TRIGGERED' ? -1 : 1;
    return effectiveRank(b) - effectiveRank(a);
  });

  // Check for opposing-direction close-score conflict among TRIGGERED patterns
  let conflictNote: string | null = null;
  const triggeredBuy = qualified.filter((p) => p.phase === 'TRIGGERED' && p.direction === 'BUY');
  const triggeredSell = qualified.filter((p) => p.phase === 'TRIGGERED' && p.direction === 'SELL');
  if (triggeredBuy.length > 0 && triggeredSell.length > 0) {
    const topBuy = triggeredBuy[0];
    const topSell = triggeredSell[0];
    const diff = Math.abs(effectiveRank(topBuy) - effectiveRank(topSell));
    if (diff <= 6) {
      conflictNote = `Konflik sinyal berlawanan: ${topBuy.patternName} (BUY ${topBuy.confidenceScore}) vs ${topSell.patternName} (SELL ${topSell.confidenceScore}) — ditahan ke WAIT.`;
    }
  }

  return { patterns: qualified, conflictNote, filteredByQuality };
}

function evaluateHistoricalSignalMarkers(
  candles: Candle[],
  pivots: PivotPoint[],
  eff: BotConfig,
  balanceUsd: number
): SignalMarker[] {
  const markers: SignalMarker[] = [];
  const startBar = Math.max(24, eff.patternWindowBars);
  if (candles.length <= startBar + 2) return markers;

  const dayCounts = new Map<string, number>();
  let openSim: { side: TradeSide; slPrice: number; tpPrice: number }[] = [];
  let lastSignalIdx = -3;

  const scanFrom = Math.max(startBar, candles.length - 120);
  for (let i = scanFrom; i < candles.length; i++) {
    const sigIdx = i - 1;
    const nextBar = candles[i];

    if (sigIdx - lastSignalIdx >= 2) {
      const atr = computeATR(candles, 14, 35, sigIdx);
      const scanRes = scanAllPatternsAtBar(candles, pivots, sigIdx, i, eff, atr);
      const triggered = !scanRes.conflictNote ? scanRes.patterns.find((p) => p.phase === 'TRIGGERED') : undefined;

      if (triggered) {
        lastSignalIdx = sigIdx;
        const side = triggered.direction;
        const tradingDay = getTradingDayKey(nextBar.time * 1000, eff.tradingTimezone);
        const dayTrades = dayCounts.get(tradingDay) ?? 0;
        const slip = eff.slippageUsd ?? 0;
        const adjEntry = Number((side === 'BUY' ? nextBar.open + slip : nextBar.open - slip).toFixed(2));
        const setup = calculatePatternTradeSetup(
          side,
          adjEntry,
          triggered.slPrice,
          triggered.tpPrice,
          eff,
          balanceUsd,
          atr
        );

        const sessionOk = isWithinTradingSession(nextBar.time * 1000, eff);
        const htfBias = eff.htfConfirmationEnabled
          ? computeHigherTimeframeBias(candles, eff.timeframe, i - 1)
          : 'NEUTRAL';
        const htfOk =
          !eff.htfConfirmationEnabled ||
          htfBias === 'NEUTRAL' ||
          (side === 'BUY' && htfBias === 'BULLISH') ||
          (side === 'SELL' && htfBias === 'BEARISH');

        let status: SignalMarker['status'] = 'EXECUTED';
        let reason = `${triggered.patternName} (${triggered.videoRef}): ${triggered.tpRule}`;
        if (!sessionOk) {
          status = 'SKIPPED_SESSION';
          reason = `Di luar sesi trading (${eff.sessionStartHour}:00–${eff.sessionEndHour}:59)`;
        } else if (!htfOk) {
          status = 'SKIPPED_HTF';
          reason = `Bias HTF (${htfBias}) berlawanan arah ${side}`;
        } else if (eff.enforceDailyLimit && dayTrades >= eff.maxTradesPerDay) {
          status = 'SKIPPED_DAILY_LIMIT';
          reason = `Batas ${eff.maxTradesPerDay} trade/hari (${tradingDay}) tercapai`;
        } else if (eff.enforceMaxOpenPositions && openSim.length >= eff.maxOpenPositions) {
          status = 'SKIPPED_OPEN_LIMIT';
          reason = `Batas ${eff.maxOpenPositions} posisi terbuka tercapai`;
        } else {
          dayCounts.set(tradingDay, dayTrades + 1);
          openSim.push({ side, slPrice: setup.slPrice, tpPrice: setup.tpPrice });
        }

        markers.push({
          id: `sig-${triggered.patternId}-${candles[sigIdx].time}`,
          patternId: triggered.patternId,
          patternName: triggered.patternName,
          videoRef: triggered.videoRef,
          signalTime: candles[sigIdx].time,
          entryTime: nextBar.time,
          side,
          signalClose: candles[sigIdx].close,
          entryPrice: adjEntry,
          slPrice: setup.slPrice,
          tpPrice: setup.tpPrice,
          triggerPrice: triggered.triggerPrice,
          tpRule: triggered.tpRule,
          slRule: triggered.slRule,
          status,
          reason,
        });
      }
    }

    if (openSim.length > 0 && nextBar) {
      openSim = openSim.filter((pos) => {
        if (pos.side === 'BUY') {
          if (nextBar.low <= pos.slPrice || nextBar.high >= pos.tpPrice) return false;
        } else {
          if (nextBar.high >= pos.slPrice || nextBar.low <= pos.tpPrice) return false;
        }
        return true;
      });
    }
  }

  return markers;
}

export function analyzeMarket(
  candles: Candle[],
  livePrice: number,
  spreadUsd: number,
  source: MarketAnalysis['source'],
  config: BotConfig,
  opts?: {
    bid?: number;
    ask?: number;
    priceDirection?: 'UP' | 'DOWN' | 'FLAT';
    lastTickAt?: number;
    exchangeTimeMs?: number;
    tickIntervalMs?: number;
    tickCount?: number;
    balanceUsd?: number;
    nowMs?: number;
    mt5FeedSymbol?: string;
    todayTradeCount?: number;
    todayRealizedPnlUsd?: number;
    consecutiveLossesToday?: number;
    tradingDayKey?: string;
  }
): MarketAnalysis {
  const eff = getEffectiveConfig(config);
  const atr = computeATR(candles, 14, 35);
  const minReadyBars = Math.max(26, Math.min(eff.patternWindowBars, 30));

  const formingIdx = candles.length - 1;
  const closedSignalIdx = candles.length - 2;
  const hasEnoughData = closedSignalIdx >= minReadyBars && formingIdx > closedSignalIdx;
  const hasNextCandleForSignal = formingIdx > closedSignalIdx && Boolean(candles[formingIdx]);

  const formingBar = formingIdx >= 0 ? candles[formingIdx] : undefined;
  const lastClosedBar = closedSignalIdx >= 0 ? candles[closedSignalIdx] : formingBar;
  const sigClose = lastClosedBar?.close ?? livePrice;
  const nextOpen = formingBar?.open ?? livePrice;

  const pivots = hasEnoughData ? extractAllPivots(candles, eff.pivotLookback) : [];
  const mainScan = hasEnoughData
    ? scanAllPatternsAtBar(candles, pivots, closedSignalIdx, formingIdx, eff, atr)
    : { patterns: [], conflictNote: null, filteredByQuality: 0 };
  let detectedPatterns = mainScan.patterns;
  let conflictNote = mainScan.conflictNote;
  // When Konfirmasi Candle Close is disabled, also scan live forming bar for intra-candle triggers
  if (hasEnoughData && !eff.requireCandleClose && !conflictNote && !detectedPatterns.some((p) => p.phase === 'TRIGGERED')) {
    const intraScan = scanAllPatternsAtBar(candles, pivots, formingIdx, null, eff, atr);
    const intraBarPatterns = intraScan.patterns.filter((p) => p.phase === 'TRIGGERED');
    if (intraBarPatterns.length > 0 && !intraScan.conflictNote) {
      detectedPatterns = [...intraBarPatterns, ...detectedPatterns];
    } else if (intraScan.conflictNote) {
      conflictNote = intraScan.conflictNote;
    }
  }

  // Fallback support/resistance lines from recent 20 completed bars for chart context
  const srLookbackStart = Math.max(0, closedSignalIdx - 20);
  let recentHigh = -Infinity;
  let recentLow = Infinity;
  for (let i = srLookbackStart; i <= Math.max(0, closedSignalIdx); i++) {
    if (candles[i]?.high > recentHigh) recentHigh = candles[i].high;
    if (candles[i]?.low < recentLow) recentLow = candles[i].low;
  }
  const supportLevel = Number.isFinite(recentLow) ? Number(recentLow.toFixed(2)) : null;
  const resistanceLevel = Number.isFinite(recentHigh) ? Number(recentHigh.toFixed(2)) : null;
  const volumeRegime = computeVolumeRegime(candles, Math.max(0, closedSignalIdx));
  const htfTrendBias = hasEnoughData ? computeHigherTimeframeBias(candles, eff.timeframe) : 'NEUTRAL';

  const activePattern = detectedPatterns[0] ?? null;
  const triggeredPattern = !conflictNote ? detectedPatterns.find((p) => p.phase === 'TRIGGERED') ?? null : null;

  const balanceUsd = opts?.balanceUsd ?? 10000;
  const buyPreviewPattern = detectedPatterns.find((p) => p.direction === 'BUY');
  const sellPreviewPattern = detectedPatterns.find((p) => p.direction === 'SELL');

  const buySetup = calculatePatternTradeSetup(
    'BUY',
    nextOpen,
    buyPreviewPattern?.slPrice ?? (supportLevel ? supportLevel - eff.slBufferUsd : nextOpen - atr * 1.2),
    buyPreviewPattern?.tpPrice ?? (resistanceLevel && resistanceLevel > nextOpen + atr * 0.5 ? resistanceLevel : nextOpen + atr * 2.4),
    eff,
    balanceUsd,
    atr
  );
  const sellSetup = calculatePatternTradeSetup(
    'SELL',
    nextOpen,
    sellPreviewPattern?.slPrice ?? (resistanceLevel ? resistanceLevel + eff.slBufferUsd : nextOpen + atr * 1.2),
    sellPreviewPattern?.tpPrice ?? (supportLevel && supportLevel < nextOpen - atr * 0.5 ? supportLevel : nextOpen - atr * 2.4),
    eff,
    balanceUsd,
    atr
  );

  const nowMs = opts?.nowMs ?? Date.now();
  const tradingDayKey = opts?.tradingDayKey ?? getTradingDayKey(nowMs, eff.tradingTimezone);
  const todayTradeCount = opts?.todayTradeCount ?? 0;
  const todayRealizedPnlUsd = opts?.todayRealizedPnlUsd ?? 0;
  const consecutiveLossesToday = opts?.consecutiveLossesToday ?? 0;
  const dailyLimitReached = eff.enforceDailyLimit && todayTradeCount >= eff.maxTradesPerDay;
  const dailyLossLimitReached =
    eff.enforceDailyLossLimit && todayRealizedPnlUsd <= -Math.abs(eff.maxDailyLossUsd);
  const consecutiveLossLimitReached =
    eff.enforceConsecutiveLossStop && consecutiveLossesToday >= eff.maxConsecutiveLosses;
  const sessionActive = isWithinTradingSession(nowMs, eff);
  const sessionLabel = eff.sessionFilterEnabled
    ? `${String(eff.sessionStartHour).padStart(2, '0')}:00–${String(eff.sessionEndHour).padStart(2, '0')}:59 (${eff.tradingTimezone})`
    : '24 Jam (Bebas)';

  let trendBias: MarketAnalysis['trendBias'] = 'NEUTRAL';
  if (activePattern) {
    trendBias = activePattern.direction === 'BUY' ? 'BULLISH' : 'BEARISH';
  } else if (supportLevel !== null && resistanceLevel !== null) {
    const mid = (supportLevel + resistanceLevel) / 2;
    if (livePrice > mid + atr * 0.25) trendBias = 'BULLISH';
    else if (livePrice < mid - atr * 0.25) trendBias = 'BEARISH';
  }

  const tfSec = getTimeframeSeconds(eff.timeframe);
  const lastCandleTime = formingBar ? formingBar.time : Math.floor(nowMs / 1000);
  const candleCloseAt = (lastCandleTime + tfSec) * 1000;
  const candleRemainingSec = Math.max(0, Math.min(tfSec, Math.floor((candleCloseAt - nowMs) / 1000)));
  const candleDeltaUsd = formingBar ? Number((livePrice - formingBar.open).toFixed(2)) : 0;

  const htfMatchesTriggered =
    !eff.htfConfirmationEnabled ||
    !triggeredPattern ||
    htfTrendBias === 'NEUTRAL' ||
    (triggeredPattern.direction === 'BUY' && htfTrendBias === 'BULLISH') ||
    (triggeredPattern.direction === 'SELL' && htfTrendBias === 'BEARISH');

  // 5-Step PDF Synthesis Gates (Section 3 of PDF)
  const gate1Passed = hasEnoughData && detectedPatterns.length > 0;
  const gate1Detail = !hasEnoughData
    ? `Menunggu kecukupan bar ${eff.timeframe.toUpperCase()} (${candles.length}/${minReadyBars + 2}) untuk memindai ${eff.enabledPatterns.length} pola PDF`
    : activePattern
    ? `Terdeteksi ${activePattern.patternName} (${activePattern.videoRef} · Skor ${activePattern.confidenceScore}/100) — ${activePattern.confidenceNote}`
    : `Memindai ${eff.enabledPatterns.length} pola PDF pada ${eff.patternWindowBars} bar ${eff.timeframe.toUpperCase()}`;

  const gate2Passed = Boolean(triggeredPattern) && hasNextCandleForSignal;
  const gate2Detail = triggeredPattern
    ? `Pemicu ${triggeredPattern.direction} AKTIF: ${triggeredPattern.patternName} menembus/menyentuh level $${triggeredPattern.triggerPrice.toFixed(2)}`
    : activePattern
    ? `Pola ${activePattern.patternName} terbentuk — menunggu pemicu $${activePattern.triggerPrice.toFixed(2)} (${eff.requireCandleClose ? 'Close Candle' : 'Sentuh Harga'})`
    : `Belum ada pemicu breakout support/resistance atau zona entry D / Titik 5`;

  const gate3Passed = Boolean(activePattern);
  const gate3Detail = eff.useDistanceTpEnabled
    ? `Auto Stop Profit Jarak +$${eff.tpDistanceUsd.toFixed(2)} aktif${activePattern ? ` (Klip: $${activePattern.tpPrice.toFixed(2)})` : ''}`
    : activePattern
    ? `${activePattern.tpRule} → Target $${activePattern.tpPrice.toFixed(2)}`
    : 'Menunggu pola terbentuk untuk menghitung proyeksi target metode klip';

  const gate4Passed = Boolean(activePattern);
  const gate4Detail = eff.useDistanceSlEnabled
    ? `Auto Stop Rugi Jarak -$${eff.slDistanceUsd.toFixed(2)} aktif${activePattern ? ` (Struktur: $${activePattern.slPrice.toFixed(2)})` : ''}`
    : activePattern
    ? `${activePattern.slRule} → SL $${activePattern.slPrice.toFixed(2)} (Buffer $${eff.slBufferUsd.toFixed(1)})`
    : 'Stop relatif struktur (resistance flag, puncak handle, titik D, titik 5, atau wedge) akan dikunci saat pola muncul';

  const spreadOk = spreadUsd <= eff.maxSpreadUsd;
  const lotLabel =
    eff.lotMode === 'RANDOM'
      ? `Lot Random ${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}`
      : `Risiko ${eff.riskPercentPerTrade}%`;
  const gate5Passed =
    spreadOk &&
    !dailyLimitReached &&
    !dailyLossLimitReached &&
    !consecutiveLossLimitReached &&
    sessionActive &&
    htfMatchesTriggered &&
    (!activePattern?.volumeNote || !eff.useVolumeFilter || Boolean(activePattern.volumeNote));

  const gate5Detail = !spreadOk
    ? `Spread terlalu lebar ($${spreadUsd.toFixed(2)} > maks $${eff.maxSpreadUsd.toFixed(2)})`
    : dailyLossLimitReached
    ? `Batas rugi harian tercapai (${formatUsdAmount(todayRealizedPnlUsd)} ≤ -${formatUsdAmount(eff.maxDailyLossUsd)})`
    : consecutiveLossLimitReached
    ? `Circuit breaker aktif: ${consecutiveLossesToday}/${eff.maxConsecutiveLosses} loss beruntun hari ini`
    : dailyLimitReached
    ? `Batas ${eff.maxTradesPerDay} transaksi/hari tercapai (${todayTradeCount}/${eff.maxTradesPerDay})`
    : !sessionActive
    ? `Di luar jam sesi trading (${sessionLabel})`
    : !htfMatchesTriggered
    ? `Filter HTF (${htfTrendBias}) berlawanan arah dengan sinyal ${triggeredPattern?.direction}`
    : activePattern?.volumeNote
    ? `${activePattern.volumeNote} · Spread $${spreadUsd.toFixed(2)} aman · ${lotLabel}`
    : `Filter volume selektif siap · Spread $${spreadUsd.toFixed(2)} aman · ${lotLabel}`;

  const gates: GateCheck[] = [
    {
      id: 'pattern-structure',
      label: `1. Kenali Pola & Batas Struktur (${PATTERN_CATALOG.length} Pola PDF)`,
      passed: gate1Passed,
      detail: gate1Detail,
    },
    {
      id: 'pattern-trigger',
      label: '2. Pemicu Breakout / Titik D / Titik 5',
      passed: gate2Passed,
      detail: gate2Detail,
    },
    {
      id: 'clip-target',
      label: '3. Target Proyeksi Metode Klip',
      passed: gate3Passed,
      detail: gate3Detail,
    },
    {
      id: 'structure-stop',
      label: '4. Batas Stop Relatif Struktur',
      passed: gate4Passed,
      detail: gate4Detail,
    },
    {
      id: 'selective-volume-exec',
      label: '5. Volume, Sesi, & Proteksi Eksekusi',
      passed: gate5Passed,
      detail: gate5Detail,
    },
  ];

  let signal: MarketAnalysis['signal'] = 'WAIT';
  let summaryReason = `Memindai ${eff.enabledPatterns.length} pola chart PDF pada BTCUSDm ${eff.timeframe.toUpperCase()}.`;

  if (!hasEnoughData) {
    summaryReason = `Menunggu kecukupan data ${eff.timeframe.toUpperCase()} (${candles.length}/${minReadyBars + 2} candle) untuk memindai pola PDF.`;
  } else if (dailyLossLimitReached) {
    summaryReason = `Proteksi Rugi Harian aktif: PnL hari ini ${formatUsdAmount(todayRealizedPnlUsd)} mencapai batas -${formatUsdAmount(eff.maxDailyLossUsd)}.`;
  } else if (consecutiveLossLimitReached) {
    summaryReason = `Proteksi Loss Beruntun aktif: ${consecutiveLossesToday}x SL berturut-turut hari ini (maks ${eff.maxConsecutiveLosses}x).`;
  } else if (!sessionActive) {
    summaryReason = `Menunggu jam sesi trading aktif (${sessionLabel}).`;
  } else if (conflictNote) {
    summaryReason = conflictNote;
  } else if (triggeredPattern) {
    const rawSide = triggeredPattern.direction;
    if (!hasNextCandleForSignal) {
      summaryReason = `Sinyal ${triggeredPattern.patternName} (${rawSide}) diabaikan: candle berikutnya belum tersedia.`;
    } else if (!spreadOk) {
      summaryReason = `Sinyal ${triggeredPattern.patternName} (${rawSide}) tertahan: spread $${spreadUsd.toFixed(2)} > maks $${eff.maxSpreadUsd.toFixed(2)}.`;
    } else if (dailyLimitReached) {
      summaryReason = `Sinyal ${triggeredPattern.patternName} (${rawSide}) diabaikan: batas ${eff.maxTradesPerDay} transaksi/hari tercapai.`;
    } else if (!htfMatchesTriggered) {
      summaryReason = `Sinyal ${triggeredPattern.patternName} (${rawSide}) ditahan filter HTF (${htfTrendBias}).`;
    } else {
      signal = rawSide;
      const chosenSetup = rawSide === 'BUY' ? buySetup : sellSetup;
      const lotText =
        eff.lotMode === 'RANDOM'
          ? `Lot Random ${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}`
          : `Lot ${chosenSetup.lotSize.toFixed(2)}`;
      summaryReason =
        `${triggeredPattern.patternName} (${triggeredPattern.videoRef} · ${triggeredPattern.confidenceScore}/100) → ${rawSide} @ $${nextOpen.toFixed(2)} | ` +
        `SL $${chosenSetup.slPrice.toFixed(2)} (${triggeredPattern.slRule}) | ` +
        `TP $${chosenSetup.tpPrice.toFixed(2)} (${triggeredPattern.tpRule}) | ${lotText}.`;
    }
  } else if (activePattern) {
    summaryReason = `Pola ${activePattern.patternName} (${activePattern.videoRef} · Skor ${activePattern.confidenceScore}/100) sedang terbentuk — pantau pemicu ${activePattern.direction} di $${activePattern.triggerPrice.toFixed(2)}.`;
  } else if (mainScan.filteredByQuality > 0) {
    summaryReason = `${mainScan.filteredByQuality} pola terpicu disaring oleh batas Min Skor (${eff.minConfidenceScore}) atau Min R:R (1:${eff.minRiskReward}).`;
  } else if (dailyLimitReached) {
    summaryReason = `Batas harian ${todayTradeCount}/${eff.maxTradesPerDay} (${tradingDayKey}) tercapai.`;
  }

  const recentSignals = hasEnoughData
    ? evaluateHistoricalSignalMarkers(candles, pivots, eff, balanceUsd)
    : [];

  const confluencePassed = gates.filter((g) => g.passed).length;
  const halfSpread = spreadUsd / 2;
  const bid = opts?.bid ?? Number((livePrice - halfSpread).toFixed(2));
  const ask = opts?.ask ?? Number((livePrice + halfSpread).toFixed(2));

  const activeRiskWarning =
    trendBias === 'BULLISH'
      ? buySetup.minLotRiskWarning
      : trendBias === 'BEARISH'
      ? sellSetup.minLotRiskWarning
      : buySetup.minLotRiskWarning || sellSetup.minLotRiskWarning;

  return {
    symbol: eff.symbol,
    timeframe: eff.timeframe,
    timestamp: Date.now(),
    lastTickAt: opts?.lastTickAt ?? Date.now(),
    exchangeTimeMs: opts?.exchangeTimeMs ?? Date.now(),
    tickIntervalMs: opts?.tickIntervalMs ?? 0,
    tickCount: opts?.tickCount ?? 0,
    candleCloseAt,
    candleRemainingSec,
    candleDeltaUsd,
    price: Number(livePrice.toFixed(2)),
    priceDirection: opts?.priceDirection ?? 'FLAT',
    bid: Number(bid.toFixed(2)),
    ask: Number(ask.toFixed(2)),
    spreadUsd: Number(spreadUsd.toFixed(2)),
    source,
    mt5FeedSymbol: opts?.mt5FeedSymbol,
    activePattern,
    detectedPatterns,
    supportLevel,
    resistanceLevel,
    volumeRegime,
    htfTrendBias,
    sessionActive,
    sessionLabel,
    lastClosedBarTime: lastClosedBar?.time ?? 0,
    lastClosedClose: Number(sigClose.toFixed(2)),
    hasEnoughData,
    hasNextCandleForSignal,
    projectedSlBuy: hasEnoughData ? buySetup.slPrice : null,
    projectedTpBuy: hasEnoughData ? buySetup.tpPrice : null,
    projectedSlSell: hasEnoughData ? sellSetup.slPrice : null,
    projectedTpSell: hasEnoughData ? sellSetup.tpPrice : null,
    suggestedLotBuy: buySetup.lotSize,
    suggestedLotSell: sellSetup.lotSize,
    estimatedRiskPctBuy: buySetup.actualRiskPct,
    estimatedRiskPctSell: sellSetup.actualRiskPct,
    minLotRiskWarning: activeRiskWarning,
    atr: Number(atr.toFixed(2)),
    trendBias,
    signal,
    signalBarTime: lastClosedBar ? lastClosedBar.time : null,
    nextEntryOpenPrice: hasNextCandleForSignal ? Number(nextOpen.toFixed(2)) : null,
    todayTradeCount,
    todayRealizedPnlUsd,
    consecutiveLossesToday,
    dailyLossLimitReached,
    consecutiveLossLimitReached,
    tradingDayKey,
    dailyLimitReached,
    recentSignals,
    confluencePassed,
    confluenceTotal: gates.length,
    conflictNote,
    summaryReason,
    gates,
  };
}

export function generateMql5Script(
  config: BotConfig,
  bridgeBaseUrl: string,
  token: string
): string {
  const eff = getEffectiveConfig(config);
  const tzEntry = SUPPORTED_TIMEZONES.find((z) => z.value === eff.tradingTimezone);
  const tzOffsetHours = tzEntry ? tzEntry.utcOffsetHours : 7;
  const tfEntry = SUPPORTED_TIMEFRAMES.find((t) => t.value === eff.timeframe);
  const mql5Tf = tfEntry ? tfEntry.mql5Enum : 'PERIOD_M5';

  return `//+------------------------------------------------------------------+
//|                             BTCUSDm_MultiPolaPDF_Exness.mq5      |
//|   POLA4D-BTCMT5 — Strategi ${PATTERN_CATALOG.length} Pola PDF (100 Workbook + 21 Video) |
//|   Chart Patterns, Candlestick, Harmonik, Wave/Swing & Wyckoff    |
//|            Kompatibel Exness MT5 Standard USD (BTCUSDm)          |
//+------------------------------------------------------------------+
#property copyright "POLA4D-BTCMT5 ${PATTERN_CATALOG.length}-Pattern Engine"
#property version   "5.40"
#property strict

#include <Trade\\Trade.mqh>

input group "=== Simbol, Timeframe & Magic ==="
input string          InpSymbol              = "BTCUSDm";
input ENUM_TIMEFRAMES InpTimeframe           = ${mql5Tf};
input bool            InpAutoUseChartSymbol  = true;
input ulong           InpMagicNumber         = 20261201;

input group "=== Parameter Multi-Pola PDF (${PATTERN_CATALOG.length} Pola) ==="
input int      InpPatternWindowBars   = ${eff.patternWindowBars}; // Window scan bar
input bool     InpRequireCandleClose  = ${eff.requireCandleClose ? 'true' : 'false'}; // Konfirmasi candle tutup
input bool     InpUseVolumeFilter     = ${eff.useVolumeFilter ? 'true' : 'false'}; // Volume selektif pola PDF
input double   InpSlBufferUsd         = ${eff.slBufferUsd.toFixed(2)}; // Buffer SL di luar struktur pola
input double   InpFallbackRR          = ${eff.fallbackRiskReward.toFixed(2)}; // Fallback RR
input double   InpRiskPercent         = ${eff.riskPercentPerTrade.toFixed(2)};

input group "=== Taruhan Lot (Random / Risiko %) ==="
input bool     InpUseRandomLot        = ${eff.lotMode === 'RANDOM' ? 'true' : 'false'};
input double   InpRandomLotMin        = ${(eff.randomLotMin ?? 0.3).toFixed(2)};
input double   InpRandomLotMax        = ${(eff.randomLotMax ?? 1).toFixed(2)};

input group "=== Batas Transaksi, Sesi & Proteksi Risiko ==="
input bool     InpEnforceDailyLimit   = ${eff.enforceDailyLimit ? 'true' : 'false'};
input int      InpMaxTradesPerDay     = ${eff.maxTradesPerDay};
input int      InpTimezoneOffsetHours = ${tzOffsetHours};
input bool     InpEnforceMaxOpen      = ${eff.enforceMaxOpenPositions ? 'true' : 'false'};
input int      InpMaxOpenTrades       = ${eff.maxOpenPositions};
input bool     InpEnforceDailyLoss    = ${eff.enforceDailyLossLimit ? 'true' : 'false'};
input double   InpMaxDailyLossUsd     = ${eff.maxDailyLossUsd.toFixed(2)};
input bool     InpSessionFilter       = ${eff.sessionFilterEnabled ? 'true' : 'false'};
input int      InpSessionStartHour    = ${eff.sessionStartHour};
input int      InpSessionEndHour      = ${eff.sessionEndHour};

input group "=== Manajemen Posisi (Auto BE & Trailing) ==="
input bool     InpAutoBreakeven       = ${eff.autoBreakevenEnabled ? 'true' : 'false'};
input double   InpBreakevenTriggerRR  = ${eff.breakevenTriggerRr.toFixed(2)};
input bool     InpTrailingStop        = ${eff.trailingStopEnabled ? 'true' : 'false'};
input double   InpTrailingAtrMult     = ${eff.trailingAtrMultiplier.toFixed(2)};

input group "=== Filter Spread ==="
input double   InpMaxSpreadUsd        = ${eff.maxSpreadUsd.toFixed(2)};

input group "=== Sinkronisasi & Real Chart Feed Web (Eksekusi Sinyal Pola PDF) ==="
input bool     InpEnableWebSync       = true;
input bool     InpStreamChartToWeb    = true;
input int      InpChartBarsToSend     = 100;
input bool     InpFollowWebControl    = true;
input bool     InpFollowWebConfig     = true;
input string   InpBridgeURL           = "${bridgeBaseUrl}/api/mt5/sync";
input string   InpSignalURL           = "${bridgeBaseUrl}/api/mt5/signal";
input string   InpSyncToken           = "${token}";
input int      InpSyncIntervalSec     = 1;

CTrade trade;
datetime lastSignalBarTime = 0;
datetime lastSyncTime = 0;
datetime lastFullChartSync = 0;
string   pendingSkippedJson = "[]";
string   pendingExecutedCmdIds = "[]";
int      gAtrHandle = INVALID_HANDLE;

bool   gWebSyncOk           = false;
string gLastSyncStatus      = "Menunggu sinkronisasi pertama...";
int    gLastHttpStatus      = 0;
string gResolvedSymbol      = "";
bool   gBotRunning          = false;

string gTimeframeStr        = "${eff.timeframe}";
double gSlBufferUsd         = ${eff.slBufferUsd.toFixed(2)};
double gFallbackRR          = ${eff.fallbackRiskReward.toFixed(2)};
double gRiskPercent         = ${eff.riskPercentPerTrade.toFixed(2)};
bool   gUseRandomLot        = ${eff.lotMode === 'RANDOM' ? 'true' : 'false'};
double gRandomLotMin        = ${(eff.randomLotMin ?? 0.3).toFixed(2)};
double gRandomLotMax        = ${(eff.randomLotMax ?? 1).toFixed(2)};
bool   gEnforceDailyLimit   = ${eff.enforceDailyLimit ? 'true' : 'false'};
int    gMaxTradesPerDay     = ${eff.maxTradesPerDay};
int    gTimezoneOffsetHours = ${tzOffsetHours};
bool   gEnforceMaxOpen      = ${eff.enforceMaxOpenPositions ? 'true' : 'false'};
int    gMaxOpenTrades       = ${eff.maxOpenPositions};
bool   gEnforceDailyLoss    = ${eff.enforceDailyLossLimit ? 'true' : 'false'};
double gMaxDailyLossUsd     = ${eff.maxDailyLossUsd.toFixed(2)};
bool   gSessionFilter       = ${eff.sessionFilterEnabled ? 'true' : 'false'};
int    gSessionStartHour    = ${eff.sessionStartHour};
int    gSessionEndHour      = ${eff.sessionEndHour};
bool   gAutoBreakeven       = ${eff.autoBreakevenEnabled ? 'true' : 'false'};
double gBreakevenTriggerRR  = ${eff.breakevenTriggerRr.toFixed(2)};
bool   gTrailingStop        = ${eff.trailingStopEnabled ? 'true' : 'false'};
double gTrailingAtrMult     = ${eff.trailingAtrMultiplier.toFixed(2)};
double gMaxSpreadUsd        = ${eff.maxSpreadUsd.toFixed(2)};
string gActivePatternLabel  = "Memindai ${PATTERN_CATALOG.length} Pola PDF...";

ENUM_TIMEFRAMES ResolveEnumTimeframe(string tf)
{
   if(tf == "1m")  return PERIOD_M1;
   if(tf == "15m") return PERIOD_M15;
   if(tf == "1h")  return PERIOD_H1;
   return PERIOD_M5;
}

string GetActiveSymbol()
{
   if(gResolvedSymbol != "") return gResolvedSymbol;
   if(InpAutoUseChartSymbol || InpSymbol == "")
   {
      gResolvedSymbol = _Symbol;
      return gResolvedSymbol;
   }
   if(SymbolSelect(InpSymbol, true))
   {
      gResolvedSymbol = InpSymbol;
      return gResolvedSymbol;
   }
   gResolvedSymbol = _Symbol;
   return gResolvedSymbol;
}

string JsonExtractRawValue(string json, string key)
{
   string pattern = "\\"" + key + "\\":";
   int pos = StringFind(json, pattern);
   if(pos < 0) return "";
   int start = pos + StringLen(pattern);
   int len = StringLen(json);
   while(start < len && (StringGetCharacter(json, start) == ' ' || StringGetCharacter(json, start) == '\\t'))
      start++;
   if(start >= len) return "";
   ushort ch = StringGetCharacter(json, start);
   if(ch == '"')
   {
      int endQ = StringFind(json, "\\"", start + 1);
      if(endQ < 0) return "";
      return StringSubstr(json, start + 1, endQ - start - 1);
   }
   int endPos = start;
   while(endPos < len)
   {
      ushort c = StringGetCharacter(json, endPos);
      if(c == ',' || c == '}' || c == ']' || c == ' ' || c == '\\r' || c == '\\n') break;
      endPos++;
   }
   return StringSubstr(json, start, endPos - start);
}

bool JsonGetBool(string json, string key, bool fallback)
{
   string v = JsonExtractRawValue(json, key);
   if(v == "true") return true;
   if(v == "false") return false;
   return fallback;
}

double JsonGetDouble(string json, string key, double fallback)
{
   string v = JsonExtractRawValue(json, key);
   if(v == "") return fallback;
   return StringToDouble(v);
}

int JsonGetInt(string json, string key, int fallback)
{
   string v = JsonExtractRawValue(json, key);
   if(v == "") return fallback;
   return (int)StringToInteger(v);
}

double NormalizeLot(string sym, double rawLot)
{
   double minLot  = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double maxLot  = SymbolInfoDouble(sym, SYMBOL_VOLUME_MAX);
   double stepLot = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
   if(minLot <= 0) minLot = 0.01;
   if(maxLot <= 0) maxLot = 100.0;
   if(stepLot <= 0) stepLot = 0.01;
   double clamped = MathMax(minLot, MathMin(maxLot, rawLot));
   double steps = MathRound(clamped / stepLot);
   double norm = NormalizeDouble(steps * stepLot, 2);
   if(norm < minLot) norm = minLot;
   return norm;
}

double CalculateTradeLot(string sym, double slDistUsd)
{
   if(gUseRandomLot)
   {
      double lo = MathMax(0.01, gRandomLotMin);
      double hi = MathMax(lo, gRandomLotMax);
      double rawRand = lo + (MathRand() / 32767.0) * (hi - lo);
      return NormalizeLot(sym, rawRand);
   }
   double bal      = AccountInfoDouble(ACCOUNT_BALANCE);
   double tickVal  = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE);
   double tickSize = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
   double riskMoney = bal * (gRiskPercent / 100.0);
   double rawLot = 0.01;
   if(tickVal > 0 && tickSize > 0 && slDistUsd > 0)
      rawLot = riskMoney / (slDistUsd * (tickVal / tickSize));
   return NormalizeLot(sym, rawLot);
}

int CountOpenPositions(string sym)
{
   int count = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(PositionSelectByTicket(t) &&
         PositionGetString(POSITION_SYMBOL) == sym &&
         PositionGetInteger(POSITION_MAGIC) == (long)InpMagicNumber)
         count++;
   }
   return count;
}

datetime GetLocalDayStartGmt()
{
   datetime gmtNow = TimeGMT() + gTimezoneOffsetHours * 3600;
   MqlDateTime dt;
   TimeToStruct(gmtNow, dt);
   dt.hour = 0;
   dt.min  = 0;
   dt.sec  = 0;
   return StructToTime(dt) - gTimezoneOffsetHours * 3600;
}

int CountTodayTrades(string sym)
{
   datetime dayStart = GetLocalDayStartGmt();
   if(!HistorySelect(dayStart, TimeCurrent() + 60)) return 0;
   int count = 0;
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong dealTicket = HistoryDealGetTicket(i);
      if(dealTicket == 0) continue;
      if(HistoryDealGetString(dealTicket, DEAL_SYMBOL) != sym) continue;
      if(HistoryDealGetInteger(dealTicket, DEAL_ENTRY) == DEAL_ENTRY_IN)
         count++;
   }
   return count;
}

double GetTodayClosedPnl(string sym)
{
   datetime dayStart = GetLocalDayStartGmt();
   if(!HistorySelect(dayStart, TimeCurrent() + 60)) return 0.0;
   double sum = 0.0;
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong dealTicket = HistoryDealGetTicket(i);
      if(dealTicket == 0) continue;
      if(HistoryDealGetString(dealTicket, DEAL_SYMBOL) != sym) continue;
      long e = HistoryDealGetInteger(dealTicket, DEAL_ENTRY);
      if(e == DEAL_ENTRY_OUT || e == DEAL_ENTRY_INOUT)
         sum += HistoryDealGetDouble(dealTicket, DEAL_PROFIT) + HistoryDealGetDouble(dealTicket, DEAL_SWAP) + HistoryDealGetDouble(dealTicket, DEAL_COMMISSION);
   }
   return sum;
}

bool IsWithinSession()
{
   if(!gSessionFilter) return true;
   datetime localNow = TimeGMT() + gTimezoneOffsetHours * 3600;
   MqlDateTime dt;
   TimeToStruct(localNow, dt);
   int h = dt.hour;
   if(gSessionStartHour <= gSessionEndHour)
      return (h >= gSessionStartHour && h <= gSessionEndHour);
   return (h >= gSessionStartHour || h <= gSessionEndHour);
}

void AppendSkippedSignal(string side, string patName, double sigPrice, string reason)
{
   long nowMs = (long)TimeCurrent() * 1000;
   string entry = "{"
      + "\\"id\\":\\"mt5-skip-" + IntegerToString(nowMs) + "-" + IntegerToString(MathRand()) + "\\","
      + "\\"timestamp\\":" + IntegerToString(nowMs) + ","
      + "\\"signalTime\\":" + IntegerToString((long)TimeCurrent()) + ","
      + "\\"side\\":\\"" + side + "\\","
      + "\\"patternName\\":\\"" + JsonEscape(patName) + "\\","
      + "\\"signalPrice\\":" + DoubleToString(sigPrice, 2) + ","
      + "\\"reason\\":\\"" + JsonEscape(reason) + "\\""
      + "}";
   if(pendingSkippedJson == "[]" || pendingSkippedJson == "")
      pendingSkippedJson = "[" + entry + "]";
   else
      pendingSkippedJson = StringSubstr(pendingSkippedJson, 0, StringLen(pendingSkippedJson) - 1) + "," + entry + "]";
}

void AppendExecutedCommandId(string cmdId)
{
   if(cmdId == "") return;
   string quoted = "\\"" + JsonEscape(cmdId) + "\\"";
   if(pendingExecutedCmdIds == "[]" || pendingExecutedCmdIds == "")
      pendingExecutedCmdIds = "[" + quoted + "]";
   else
      pendingExecutedCmdIds = StringSubstr(pendingExecutedCmdIds, 0, StringLen(pendingExecutedCmdIds) - 1) + "," + quoted + "]";
}

double GetCurrentAtr(string sym)
{
   ENUM_TIMEFRAMES tf = ResolveEnumTimeframe(gTimeframeStr);
   if(gAtrHandle == INVALID_HANDLE)
      gAtrHandle = iATR(sym, tf, 14);
   if(gAtrHandle == INVALID_HANDLE) return 35.0;
   double buf[];
   ArraySetAsSeries(buf, true);
   if(CopyBuffer(gAtrHandle, 0, 0, 2, buf) > 0 && buf[0] > 0)
      return buf[0];
   return 35.0;
}

void ManageOpenPositions(string sym)
{
   if(!gAutoBreakeven && !gTrailingStop) return;
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double bid = SymbolInfoDouble(sym, SYMBOL_BID);
   double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
   double atr = GetCurrentAtr(sym);

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != sym) continue;
      if(PositionGetInteger(POSITION_MAGIC) != (long)InpMagicNumber) continue;

      long pType = PositionGetInteger(POSITION_TYPE);
      double entryP = PositionGetDouble(POSITION_PRICE_OPEN);
      double curSl  = PositionGetDouble(POSITION_SL);
      double curTp  = PositionGetDouble(POSITION_TP);
      if(curSl <= 0) continue;

      double riskDist = MathAbs(entryP - curSl);
      if(riskDist < 1.0) riskDist = atr;
      double newSl = curSl;

      if(pType == POSITION_TYPE_BUY)
      {
         double gain = bid - entryP;
         if(gAutoBreakeven && curSl < entryP && gain >= riskDist * gBreakevenTriggerRR)
            newSl = NormalizeDouble(entryP + 1.0, digits);
         if(gTrailingStop && gain > atr * 0.5)
         {
            double trailCandidate = NormalizeDouble(bid - atr * gTrailingAtrMult, digits);
            if(trailCandidate > newSl && trailCandidate < bid - 1.0)
               newSl = trailCandidate;
         }
         if(newSl > curSl + 0.5)
            trade.PositionModify(ticket, newSl, curTp);
      }
      else
      {
         double gain = entryP - ask;
         if(gAutoBreakeven && curSl > entryP && gain >= riskDist * gBreakevenTriggerRR)
            newSl = NormalizeDouble(entryP - 1.0, digits);
         if(gTrailingStop && gain > atr * 0.5)
         {
            double trailCandidate = NormalizeDouble(ask + atr * gTrailingAtrMult, digits);
            if(trailCandidate < newSl && trailCandidate > ask + 1.0)
               newSl = trailCandidate;
         }
         if(newSl < curSl - 0.5)
            trade.PositionModify(ticket, newSl, curTp);
      }
   }
}

void ProcessPendingCommands(string sym, string commandsArrayJson)
{
   if(commandsArrayJson == "" || commandsArrayJson == "[]") return;
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   int pos = 0;
   while(true)
   {
      int objStart = StringFind(commandsArrayJson, "{", pos);
      if(objStart < 0) break;
      int objEnd = StringFind(commandsArrayJson, "}", objStart);
      if(objEnd < 0) break;
      string obj = StringSubstr(commandsArrayJson, objStart, objEnd - objStart + 1);
      pos = objEnd + 1;

      string cmdId  = JsonExtractRawValue(obj, "id");
      string action = JsonExtractRawValue(obj, "action");
      ulong  ticket = (ulong)StringToInteger(JsonExtractRawValue(obj, "ticket"));
      double lot    = JsonGetDouble(obj, "lotSize", 0.01);
      double slP    = NormalizeDouble(JsonGetDouble(obj, "slPrice", 0), digits);
      double tpP    = NormalizeDouble(JsonGetDouble(obj, "tpPrice", 0), digits);
      string cmt    = JsonExtractRawValue(obj, "comment");
      if(cmt == "") cmt = "WebCmd";

      bool done = false;
      if(action == "OPEN_BUY")
      {
         double nLot = NormalizeLot(sym, lot);
         done = trade.Buy(nLot, sym, 0, slP, tpP, StringSubstr(cmt, 0, 28));
      }
      else if(action == "OPEN_SELL")
      {
         double nLot = NormalizeLot(sym, lot);
         done = trade.Sell(nLot, sym, 0, slP, tpP, StringSubstr(cmt, 0, 28));
      }
      else if(action == "CLOSE_TICKET" && ticket > 0)
      {
         if(PositionSelectByTicket(ticket))
            done = trade.PositionClose(ticket);
         else
            done = true;
      }
      else if(action == "MODIFY_SLTP" && ticket > 0)
      {
         if(PositionSelectByTicket(ticket))
            done = trade.PositionModify(ticket, slP, tpP);
         else
            done = true;
      }

      if(done && cmdId != "")
         AppendExecutedCommandId(cmdId);
   }
}

void UpdateChartComment(string sym)
{
   string statusTxt = (!InpEnableWebSync || !InpFollowWebControl)
      ? "LOKAL"
      : (!gWebSyncOk ? "MENUNGGU SYNC WEB" : (gBotRunning ? "AKTIF (SCANNER ${PATTERN_CATALOG.length} POLA PDF)" : "DIHENTIKAN"));
   string accCur = AccountInfoString(ACCOUNT_CURRENCY);
   string accBalTxt = DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2) + " " + accCur;
   string lotTxt = gUseRandomLot
      ? ("Random " + DoubleToString(gRandomLotMin, 2) + "-" + DoubleToString(gRandomLotMax, 2) + " Lot")
      : (DoubleToString(gRiskPercent, 1) + "% Modal");
   Comment(
      "POLA4D-BTCMT5 Multi-Pola Engine v5.40 | ", sym, " [", gTimeframeStr, "] (", accBalTxt, ")\\n",
      "Koneksi Web: ", gLastSyncStatus, "\\n",
      "Status Bot : ", statusTxt, " | Sesi: ", (IsWithinSession() ? "AKTIF" : "TUTUP"), "\\n",
      "Pola Aktif : ", gActivePatternLabel, "\\n",
      "Taruhan Lot: ", lotTxt, " | Open: ", CountOpenPositions(sym), " | Trade Hari Ini: ", CountTodayTrades(sym)
   );
}

int OnInit()
{
   MathSrand((uint)GetTickCount());
   trade.SetExpertMagicNumber(InpMagicNumber);
   trade.SetDeviationInPoints(30);
   EventSetTimer(1);
   SyncWithDashboard(true);
   UpdateChartComment(GetActiveSymbol());
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   if(gAtrHandle != INVALID_HANDLE) IndicatorRelease(gAtrHandle);
   Comment("");
}

void OnTimer() { EvaluatePatternBridge(); }
void OnTick()  { EvaluatePatternBridge(); }

void EvaluatePatternBridge()
{
   string sym = GetActiveSymbol();
   ManageOpenPositions(sym);
   if(InpEnableWebSync && (TimeCurrent() - lastSyncTime >= InpSyncIntervalSec))
      SyncWithDashboard(false);

   UpdateChartComment(sym);
}

string JsonEscape(string raw)
{
   string s = raw;
   StringReplace(s, "\\\\", "\\\\\\\\");
   StringReplace(s, "\\"", "\\\\\\"");
   StringReplace(s, "\\r", " ");
   StringReplace(s, "\\n", " ");
   return s;
}

string BuildCandlesJson(string sym, ENUM_TIMEFRAMES tf, int bars)
{
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int copied = CopyRates(sym, tf, 0, bars, rates);
   if(copied <= 0) return "[]";
   string out = "[";
   for(int i = 0; i < copied; i++)
   {
      if(i > 0) out += ",";
      out += "[" + IntegerToString((long)rates[i].time) + ","
           + DoubleToString(rates[i].open, 2) + ","
           + DoubleToString(rates[i].high, 2) + ","
           + DoubleToString(rates[i].low, 2) + ","
           + DoubleToString(rates[i].close, 2) + ","
           + IntegerToString((long)rates[i].tick_volume) + "]";
   }
   out += "]";
   return out;
}

string BuildOpenPositionsJson(string sym)
{
   string out = "[";
   int added = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != sym) continue;
      if(added > 0) out += ",";
      string sideStr = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? "BUY" : "SELL";
      double profitVal = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      out += "{"
          + "\\"ticket\\":" + IntegerToString((long)ticket) + ","
          + "\\"symbol\\":\\"" + JsonEscape(sym) + "\\","
          + "\\"side\\":\\"" + sideStr + "\\","
          + "\\"lotSize\\":" + DoubleToString(PositionGetDouble(POSITION_VOLUME), 2) + ","
          + "\\"entryPrice\\":" + DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN), 2) + ","
          + "\\"tpPrice\\":" + DoubleToString(PositionGetDouble(POSITION_TP), 2) + ","
          + "\\"slPrice\\":" + DoubleToString(PositionGetDouble(POSITION_SL), 2) + ","
          + "\\"unrealizedPnlUsd\\":" + DoubleToString(profitVal, 2) + ","
          + "\\"openedAt\\":" + IntegerToString((long)PositionGetInteger(POSITION_TIME) * 1000) + ","
          + "\\"comment\\":\\"" + JsonEscape(PositionGetString(POSITION_COMMENT)) + "\\""
          + "}";
      added++;
   }
   out += "]";
   return out;
}

string BuildClosedTradesJson(string sym)
{
   datetime toTime = TimeCurrent() + 60;
   datetime fromTime = toTime - 7 * 86400;
   if(!HistorySelect(fromTime, toTime)) return "[]";
   string out = "[";
   int added = 0;
   int total = HistoryDealsTotal();
   int startIdx = MathMax(0, total - 80);
   for(int i = total - 1; i >= startIdx; i--)
   {
      ulong dealTicket = HistoryDealGetTicket(i);
      if(dealTicket == 0) continue;
      if(HistoryDealGetString(dealTicket, DEAL_SYMBOL) != sym) continue;
      long entryType = HistoryDealGetInteger(dealTicket, DEAL_ENTRY);
      if(entryType != DEAL_ENTRY_OUT && entryType != DEAL_ENTRY_INOUT) continue;
      long dealType = HistoryDealGetInteger(dealTicket, DEAL_TYPE);
      if(dealType != DEAL_TYPE_BUY && dealType != DEAL_TYPE_SELL) continue;

      string origSide = (dealType == DEAL_TYPE_SELL) ? "BUY" : "SELL";
      long posId = HistoryDealGetInteger(dealTicket, DEAL_POSITION_ID);
      double exitP = HistoryDealGetDouble(dealTicket, DEAL_PRICE);
      double vol = HistoryDealGetDouble(dealTicket, DEAL_VOLUME);
      double comm = HistoryDealGetDouble(dealTicket, DEAL_COMMISSION);
      double pnl = HistoryDealGetDouble(dealTicket, DEAL_PROFIT) + HistoryDealGetDouble(dealTicket, DEAL_SWAP) + comm;
      long closedAtMs = (long)HistoryDealGetInteger(dealTicket, DEAL_TIME) * 1000;
      string cmt = HistoryDealGetString(dealTicket, DEAL_COMMENT);

      if(added > 0) out += ",";
      out += "{"
          + "\\"ticket\\":" + IntegerToString(posId > 0 ? posId : (long)dealTicket) + ","
          + "\\"symbol\\":\\"" + JsonEscape(sym) + "\\","
          + "\\"side\\":\\"" + origSide + "\\","
          + "\\"lotSize\\":" + DoubleToString(vol, 2) + ","
          + "\\"exitPrice\\":" + DoubleToString(exitP, 2) + ","
          + "\\"commissionUsd\\":" + DoubleToString(MathAbs(comm), 2) + ","
          + "\\"pnlUsd\\":" + DoubleToString(pnl, 2) + ","
          + "\\"closedAt\\":" + IntegerToString(closedAtMs) + ","
          + "\\"comment\\":\\"" + JsonEscape(cmt) + "\\""
          + "}";
      added++;
      if(added >= 30) break;
   }
   out += "]";
   return out;
}

string ExtractJsonArrayBlock(string json, string key)
{
   string pattern = "\\"" + key + "\\":";
   int pos = StringFind(json, pattern);
   if(pos < 0) return "[]";
   int start = StringFind(json, "[", pos + StringLen(pattern));
   if(start < 0) return "[]";
   int depth = 0;
   int len = StringLen(json);
   for(int i = start; i < len; i++)
   {
      ushort c = StringGetCharacter(json, i);
      if(c == '[') depth++;
      else if(c == ']')
      {
         depth--;
         if(depth == 0)
            return StringSubstr(json, start, i - start + 1);
      }
   }
   return "[]";
}

void SyncWithDashboard(bool forceFullChart = false)
{
   lastSyncTime = TimeCurrent();
   string sym = GetActiveSymbol();
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double eq  = AccountInfoDouble(ACCOUNT_EQUITY);
   double bid = SymbolInfoDouble(sym, SYMBOL_BID);
   double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
   double spUsd = MathMax(0.01, ask - bid);
   bool sendFull = forceFullChart || (TimeCurrent() - lastFullChartSync >= 15);
   if(sendFull) lastFullChartSync = TimeCurrent();

   ENUM_TIMEFRAMES activeTf = ResolveEnumTimeframe(gTimeframeStr);
   string candlesJson = InpStreamChartToWeb ? BuildCandlesJson(sym, activeTf, sendFull ? InpChartBarsToSend : 2) : "[]";
   string payload = StringFormat(
      "{\\"token\\":\\"%s\\",\\"login\\":\\"%I64d\\",\\"broker\\":\\"%s\\",\\"server\\":\\"%s\\","
      "\\"currency\\":\\"%s\\",\\"symbol\\":\\"%s\\",\\"timeframe\\":\\"%s\\",\\"balance\\":%.2f,\\"equity\\":%.2f,"
      "\\"bid\\":%.2f,\\"ask\\":%.2f,\\"spreadUsd\\":%.2f,\\"algoAllowed\\":%s,\\"openCount\\":%d,"
      "\\"candles5m\\":%s,\\"openPositions\\":%s,\\"closedTrades\\":%s,\\"skippedSignals\\":%s,\\"executedCommandIds\\":%s}",
      JsonEscape(InpSyncToken), AccountInfoInteger(ACCOUNT_LOGIN),
      JsonEscape(AccountInfoString(ACCOUNT_COMPANY)), JsonEscape(AccountInfoString(ACCOUNT_SERVER)),
      JsonEscape(AccountInfoString(ACCOUNT_CURRENCY)), JsonEscape(sym), JsonEscape(gTimeframeStr), bal, eq, bid, ask, spUsd,
      (TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) ? "true" : "false"),
      CountOpenPositions(sym), candlesJson, BuildOpenPositionsJson(sym), BuildClosedTradesJson(sym),
      pendingSkippedJson, pendingExecutedCmdIds
   );

   char postData[];
   int len = StringToCharArray(payload, postData, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0) ArrayResize(postData, len - 1);

   char result[];
   string headers = "Content-Type: application/json\\r\\n";
   string respHeaders;
   ResetLastError();
   int resCode = WebRequest("POST", InpBridgeURL, headers, 3000, postData, result, respHeaders);
   gLastHttpStatus = resCode;
   if(resCode == 200)
   {
      gWebSyncOk = true;
      pendingSkippedJson = "[]";
      pendingExecutedCmdIds = "[]";
      gLastSyncStatus = "Tersinkron (HTTP 200)";
      string resp = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
      if(InpFollowWebControl) gBotRunning = JsonGetBool(resp, "botRunning", gBotRunning);
      if(InpFollowWebConfig)
      {
         string nextTf        = JsonExtractRawValue(resp, "timeframe");
         if(nextTf != "" && nextTf != gTimeframeStr)
         {
            gTimeframeStr = nextTf;
            if(gAtrHandle != INVALID_HANDLE) { IndicatorRelease(gAtrHandle); gAtrHandle = INVALID_HANDLE; }
            lastFullChartSync = 0;
         }
         gSlBufferUsd         = MathMax(0.5, JsonGetDouble(resp, "slBufferUsd", gSlBufferUsd));
         gFallbackRR          = MathMax(1.0, JsonGetDouble(resp, "fallbackRiskReward", gFallbackRR));
         gRiskPercent         = MathMax(0.1, JsonGetDouble(resp, "riskPercentPerTrade", gRiskPercent));
         string lotModeStr    = JsonExtractRawValue(resp, "lotMode");
         if(lotModeStr == "RANDOM") gUseRandomLot = true;
         else if(lotModeStr == "RISK_PCT") gUseRandomLot = false;
         gRandomLotMin        = MathMax(0.01, JsonGetDouble(resp, "randomLotMin", gRandomLotMin));
         gRandomLotMax        = MathMax(gRandomLotMin, JsonGetDouble(resp, "randomLotMax", gRandomLotMax));
         gEnforceDailyLimit   = JsonGetBool(resp, "enforceDailyLimit", gEnforceDailyLimit);
         gMaxTradesPerDay     = (int)MathMax(1, JsonGetInt(resp, "maxTradesPerDay", gMaxTradesPerDay));
         gTimezoneOffsetHours = JsonGetInt(resp, "timezoneOffsetHours", gTimezoneOffsetHours);
         gEnforceMaxOpen      = JsonGetBool(resp, "enforceMaxOpenPositions", gEnforceMaxOpen);
         gMaxOpenTrades       = (int)MathMax(1, JsonGetInt(resp, "maxOpenPositions", gMaxOpenTrades));
         gEnforceDailyLoss    = JsonGetBool(resp, "enforceDailyLossLimit", gEnforceDailyLoss);
         gMaxDailyLossUsd     = MathMax(10.0, JsonGetDouble(resp, "maxDailyLossUsd", gMaxDailyLossUsd));
         gSessionFilter       = JsonGetBool(resp, "sessionFilterEnabled", gSessionFilter);
         gSessionStartHour    = JsonGetInt(resp, "sessionStartHour", gSessionStartHour);
         gSessionEndHour      = JsonGetInt(resp, "sessionEndHour", gSessionEndHour);
         gAutoBreakeven       = JsonGetBool(resp, "autoBreakevenEnabled", gAutoBreakeven);
         gBreakevenTriggerRR  = MathMax(0.5, JsonGetDouble(resp, "breakevenTriggerRr", gBreakevenTriggerRR));
         gTrailingStop        = JsonGetBool(resp, "trailingStopEnabled", gTrailingStop);
         gTrailingAtrMult     = MathMax(0.5, JsonGetDouble(resp, "trailingAtrMultiplier", gTrailingAtrMult));
         gMaxSpreadUsd        = MathMax(0.2, JsonGetDouble(resp, "maxSpreadUsd", gMaxSpreadUsd));
      }

      // Process manual Web -> MT5 commands even if bot is stopped
      if(TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
      {
         string cmdBlock = ExtractJsonArrayBlock(resp, "commands");
         ProcessPendingCommands(sym, cmdBlock);
      }

      // Check web pattern engine signal for automatic MT5 execution
      if(gBotRunning && TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
      {
         char emptyPost[];
         char sigRes[];
         string sigHdrs;
         string sigReqHdrs = "X-MT5-Token: " + InpSyncToken + "\\r\\n";
         int sigHttp = WebRequest("GET", InpSignalURL, sigReqHdrs, 2500, emptyPost, sigRes, sigHdrs);
         if(sigHttp == 200)
         {
            string sJson = CharArrayToString(sigRes, 0, WHOLE_ARRAY, CP_UTF8);
            string patName = JsonExtractRawValue(sJson, "patternName");
            string patComment = JsonExtractRawValue(sJson, "patternComment");
            if(patName != "") gActivePatternLabel = patName;
            string sigDir = JsonExtractRawValue(sJson, "signal");
            datetime barTime = (datetime)JsonGetInt(sJson, "signalBarTime", 0);
            double sigSl = JsonGetDouble(sJson, "suggestedSl", 0);
            double sigTp = JsonGetDouble(sJson, "suggestedTp", 0);
            bool webDailyReached = JsonGetBool(sJson, "dailyLimitReached", false);

            if((sigDir == "BUY" || sigDir == "SELL") && barTime > lastSignalBarTime && sigSl > 0 && sigTp > 0)
            {
               double refPrice = (sigDir == "BUY") ? ask : bid;
               if(spUsd > gMaxSpreadUsd)
               {
                  lastSignalBarTime = barTime;
                  AppendSkippedSignal(sigDir, patName, refPrice, "MT5 skip: spread $" + DoubleToString(spUsd, 2) + " > maks $" + DoubleToString(gMaxSpreadUsd, 2));
               }
               else if(!IsWithinSession())
               {
                  lastSignalBarTime = barTime;
                  AppendSkippedSignal(sigDir, patName, refPrice, "MT5 skip: di luar jam sesi trading");
               }
               else if(gEnforceDailyLoss && GetTodayClosedPnl(sym) <= -MathAbs(gMaxDailyLossUsd))
               {
                  lastSignalBarTime = barTime;
                  AppendSkippedSignal(sigDir, patName, refPrice, "MT5 skip: batas rugi harian -$" + DoubleToString(gMaxDailyLossUsd, 2) + " tercapai");
               }
               else if(gEnforceDailyLimit && (webDailyReached || CountTodayTrades(sym) >= gMaxTradesPerDay))
               {
                  lastSignalBarTime = barTime;
                  AppendSkippedSignal(sigDir, patName, refPrice, "MT5 skip: batas " + IntegerToString(gMaxTradesPerDay) + " transaksi/hari tercapai");
               }
               else if(gEnforceMaxOpen && CountOpenPositions(sym) >= gMaxOpenTrades)
               {
                  lastSignalBarTime = barTime;
                  AppendSkippedSignal(sigDir, patName, refPrice, "MT5 skip: posisi terbuka penuh (" + IntegerToString(CountOpenPositions(sym)) + "/" + IntegerToString(gMaxOpenTrades) + ")");
               }
               else
               {
                  int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
                  double point = SymbolInfoDouble(sym, SYMBOL_POINT);
                  double stopsPts = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL);
                  double minStopDist = MathMax(stopsPts * point + 20 * point, spUsd * 1.6);
                  double entryP = refPrice;
                  double slP = NormalizeDouble(sigSl, digits);
                  double tpP = NormalizeDouble(sigTp, digits);
                  if(sigDir == "BUY")
                  {
                     if(slP >= bid - minStopDist) slP = NormalizeDouble(bid - MathMax(minStopDist, 15.0), digits);
                     if(tpP <= ask + minStopDist) tpP = NormalizeDouble(ask + MathAbs(entryP - slP) * gFallbackRR, digits);
                  }
                  else
                  {
                     if(slP <= ask + minStopDist) slP = NormalizeDouble(ask + MathMax(minStopDist, 15.0), digits);
                     if(tpP >= bid - minStopDist) tpP = NormalizeDouble(bid - MathAbs(slP - entryP) * gFallbackRR, digits);
                  }
                  double lot = CalculateTradeLot(sym, MathAbs(entryP - slP));
                  string rawCmt = (patComment != "") ? patComment : ("PDF:" + patName);
                  string cmt = StringSubstr(rawCmt, 0, 28);
                  bool ok = (sigDir == "BUY") ? trade.Buy(lot, sym, 0, slP, tpP, cmt) : trade.Sell(lot, sym, 0, slP, tpP, cmt);
                  if(ok)
                  {
                     lastSignalBarTime = barTime;
                     gLastSyncStatus = "Order MT5 Sukses (#" + IntegerToString((long)trade.ResultOrder()) + ")";
                  }
                  else
                  {
                     gLastSyncStatus = "Order MT5 Gagal: " + IntegerToString((int)trade.ResultRetcode()) + " " + trade.ResultRetcodeDescription();
                  }
               }
            }
         }
      }
   }
   else
   {
      gWebSyncOk = false;
      gLastSyncStatus = (resCode == -1) ? "ERR WebRequest (-1)" : ("HTTP " + IntegerToString(resCode));
   }
}
`;
}

export function runBacktest(
  candles: Candle[],
  config: BotConfig,
  initialBalanceUsd = 10000,
  source = 'historical-candles'
): BacktestResult {
  const eff = getEffectiveConfig(config);
  const pivots = extractAllPivots(candles, eff.pivotLookback);
  const halfSpread = eff.simulatedSpreadUsd / 2;
  const slip = eff.slippageUsd ?? 0;
  const commPerLot = eff.commissionPerLotUsd ?? 0;
  const minReadyIdx = Math.max(26, Math.min(eff.patternWindowBars, 30));

  let balance = initialBalanceUsd;
  let peak = initialBalanceUsd;
  let maxDdUsd = 0;
  const equityCurve: number[] = [balance];
  const trades: BacktestTrade[] = [];
  const skippedSignals: SkippedSignalEntry[] = [];
  const signalMarkers: SignalMarker[] = [];
  const dailyTradeCounts = new Map<string, number>();
  const dailyRealizedPnl = new Map<string, number>();
  const dailyConsecutiveLosses = new Map<string, number>();

  interface SimOpen {
    entryOrderNumber: number;
    side: TradeSide;
    patternId: PatternId;
    patternName: string;
    videoRef: string;
    tpRule: string;
    slRule: string;
    lotSize: number;
    signalTime: number;
    entryTime: number;
    entryPrice: number;
    slPrice: number;
    initialSlPrice: number;
    tpPrice: number;
    riskUsd: number;
    breakevenApplied: boolean;
    partialClosed: boolean;
    points?: PatternOverlayPoint[];
    lines?: PatternOverlayLine[];
  }

  let openPositions: SimOpen[] = [];
  let entrySeq = 1;
  let lastTriggerIdx = -3;
  const seedBase = (candles[0]?.time ?? 1700000000) ^ (candles.length * 2654435761);
  const backtestRng = createMulberry32(seedBase);

  const recordClosedTrade = (
    pos: SimOpen,
    lotClosed: number,
    exitPrice: number,
    exitTime: number,
    reason: BacktestTrade['closeReason'],
    atrHalf: number
  ) => {
    const { pointsDelta, commissionUsd, pnlUsd } = calculatePnlUsd(
      pos.side,
      pos.entryPrice,
      exitPrice,
      lotClosed,
      eff.symbol,
      commPerLot
    );
    balance = Number((balance + pnlUsd).toFixed(2));
    if (balance > peak) peak = balance;
    const dd = peak - balance;
    if (dd > maxDdUsd) maxDdUsd = dd;
    equityCurve.push(balance);

    const exitDay = getTradingDayKey(exitTime * 1000, eff.tradingTimezone);
    dailyRealizedPnl.set(exitDay, Number(((dailyRealizedPnl.get(exitDay) ?? 0) + pnlUsd).toFixed(2)));
    if (reason === 'SL_HIT' && pnlUsd < 0) {
      dailyConsecutiveLosses.set(exitDay, (dailyConsecutiveLosses.get(exitDay) ?? 0) + 1);
    } else if (pnlUsd > 0 && reason !== 'PARTIAL_TP') {
      dailyConsecutiveLosses.set(exitDay, 0);
    }

    trades.push({
      id: `bt-${trades.length + 1}`,
      entryOrderNumber: pos.entryOrderNumber,
      side: pos.side,
      patternId: pos.patternId,
      patternName: pos.patternName,
      videoRef: pos.videoRef,
      tpRule: pos.tpRule,
      slRule: pos.slRule,
      lotSize: lotClosed,
      signalTime: pos.signalTime,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: pos.entryPrice,
      exitPrice: Number(exitPrice.toFixed(2)),
      slPrice: pos.slPrice,
      tpPrice: pos.tpPrice,
      riskUsd: Number((pos.riskUsd * (lotClosed / Math.max(0.01, pos.lotSize + (pos.partialClosed ? lotClosed : 0)))).toFixed(2)) || atrHalf,
      pointsCaptured: pointsDelta,
      commissionUsd,
      pnlUsd,
      closeReason: reason,
      points: pos.points,
      lines: pos.lines,
    });
  };

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];
    const signalIdx = i - 1;
    const localAtr = computeATR(candles, 14, 35, i);

    if (signalIdx >= minReadyIdx && signalIdx - lastTriggerIdx >= 2) {
      const sigBar = candles[signalIdx];
      const sigAtr = computeATR(candles, 14, 35, signalIdx);
      const scanRes = scanAllPatternsAtBar(candles, pivots, signalIdx, i, eff, sigAtr);
      const triggered = !scanRes.conflictNote ? scanRes.patterns.find((p) => p.phase === 'TRIGGERED') : undefined;

      if (triggered) {
        lastTriggerIdx = signalIdx;
        const side = triggered.direction;
        const tradingDay = getTradingDayKey(bar.time * 1000, eff.tradingTimezone);
        const tradesToday = dailyTradeCounts.get(tradingDay) ?? 0;
        const dayPnl = dailyRealizedPnl.get(tradingDay) ?? 0;
        const consecLosses = dailyConsecutiveLosses.get(tradingDay) ?? 0;
        const sessionOk = isWithinTradingSession(bar.time * 1000, eff);
        const htfBias = eff.htfConfirmationEnabled
          ? computeHigherTimeframeBias(candles, eff.timeframe, i - 1)
          : 'NEUTRAL';
        const htfOk =
          !eff.htfConfirmationEnabled ||
          htfBias === 'NEUTRAL' ||
          (side === 'BUY' && htfBias === 'BULLISH') ||
          (side === 'SELL' && htfBias === 'BEARISH');

        const rawEntryPrice = Number(
          (side === 'BUY' ? bar.open + halfSpread + slip : bar.open - halfSpread - slip).toFixed(2)
        );
        const chosenLot =
          eff.lotMode === 'RANDOM'
            ? pickRandomLot(eff.randomLotMin ?? 0.3, eff.randomLotMax ?? 1, backtestRng)
            : undefined;

        const setup = calculatePatternTradeSetup(
          side,
          rawEntryPrice,
          triggered.slPrice,
          triggered.tpPrice,
          eff,
          balance,
          sigAtr,
          chosenLot
        );

        const pushSkip = (status: SignalMarker['status'], reason: string) => {
          skippedSignals.push({
            id: `bt-skip-${sigBar.time}`,
            timestamp: sigBar.time * 1000,
            signalTime: sigBar.time,
            tradingDay,
            timezone: eff.tradingTimezone,
            side,
            patternName: triggered.patternName,
            videoRef: triggered.videoRef,
            signalPrice: sigBar.close,
            reason,
          });
          signalMarkers.push({
            id: `bt-sig-${triggered.patternId}-${sigBar.time}`,
            patternId: triggered.patternId,
            patternName: triggered.patternName,
            videoRef: triggered.videoRef,
            signalTime: sigBar.time,
            entryTime: bar.time,
            side,
            signalClose: sigBar.close,
            entryPrice: rawEntryPrice,
            slPrice: setup.slPrice,
            tpPrice: setup.tpPrice,
            triggerPrice: triggered.triggerPrice,
            tpRule: triggered.tpRule,
            slRule: triggered.slRule,
            status,
            reason,
          });
        };

        if (eff.simulatedSpreadUsd > eff.maxSpreadUsd) {
          pushSkip(
            'SKIPPED_SPREAD',
            `Sinyal ${triggered.patternName} (${side}) diabaikan: spread simulasi $${eff.simulatedSpreadUsd.toFixed(2)} > maks $${eff.maxSpreadUsd.toFixed(2)}.`
          );
        } else if (!sessionOk) {
          pushSkip(
            'SKIPPED_SESSION',
            `Sinyal ${triggered.patternName} (${side}) diabaikan: di luar jam sesi trading (${eff.sessionStartHour}:00–${eff.sessionEndHour}:59).`
          );
        } else if (eff.enforceDailyLossLimit && dayPnl <= -Math.abs(eff.maxDailyLossUsd)) {
          pushSkip(
            'SKIPPED_DAILY_LOSS',
            `Proteksi rugi harian (${formatUsdAmount(dayPnl)} ≤ -${formatUsdAmount(eff.maxDailyLossUsd)}) — sinyal ${triggered.patternName} diabaikan.`
          );
        } else if (eff.enforceConsecutiveLossStop && consecLosses >= eff.maxConsecutiveLosses) {
          pushSkip(
            'SKIPPED_DAILY_LOSS',
            `Proteksi ${consecLosses}x loss beruntun tercapai — sinyal ${triggered.patternName} diabaikan.`
          );
        } else if (!htfOk) {
          pushSkip(
            'SKIPPED_HTF',
            `Sinyal ${triggered.patternName} (${side}) ditahan filter HTF (${htfBias}).`
          );
        } else if (eff.enforceDailyLimit && tradesToday >= eff.maxTradesPerDay) {
          pushSkip(
            'SKIPPED_DAILY_LIMIT',
            `Batas maksimal ${eff.maxTradesPerDay} transaksi/hari tercapai pada ${tradingDay} — sinyal ${triggered.patternName} diabaikan.`
          );
        } else if (eff.enforceMaxOpenPositions && openPositions.length >= eff.maxOpenPositions) {
          pushSkip(
            'SKIPPED_OPEN_LIMIT',
            `Sinyal ${triggered.patternName} (${side}) diabaikan: posisi terbuka (${openPositions.length}/${eff.maxOpenPositions}) penuh.`
          );
        } else {
          dailyTradeCounts.set(tradingDay, tradesToday + 1);
          const currentEntryNo = entrySeq++;
          openPositions.push({
            entryOrderNumber: currentEntryNo,
            side,
            patternId: triggered.patternId,
            patternName: triggered.patternName,
            videoRef: triggered.videoRef,
            tpRule: triggered.tpRule,
            slRule: triggered.slRule,
            lotSize: setup.lotSize,
            signalTime: sigBar.time,
            entryTime: bar.time,
            entryPrice: rawEntryPrice,
            slPrice: setup.slPrice,
            initialSlPrice: setup.slPrice,
            tpPrice: setup.tpPrice,
            riskUsd: setup.riskUsd,
            breakevenApplied: false,
            partialClosed: false,
            points: triggered.points,
            lines: triggered.lines,
          });
          signalMarkers.push({
            id: `bt-sig-${triggered.patternId}-${sigBar.time}`,
            patternId: triggered.patternId,
            patternName: triggered.patternName,
            videoRef: triggered.videoRef,
            signalTime: sigBar.time,
            entryTime: bar.time,
            side,
            signalClose: sigBar.close,
            entryPrice: rawEntryPrice,
            slPrice: setup.slPrice,
            tpPrice: setup.tpPrice,
            triggerPrice: triggered.triggerPrice,
            tpRule: triggered.tpRule,
            slRule: triggered.slRule,
            status: 'EXECUTED',
            reason: `${triggered.patternName} (${triggered.videoRef}) | ${triggered.tpRule}`,
          });
        }
      }
    }

    // Check SL, TP, Partial TP, Breakeven, and Trailing Stop on `bar`
    const nextOpen: SimOpen[] = [];
    for (const pos of openPositions) {
      let closed = false;
      let exitPrice = bar.close;
      let reason: BacktestTrade['closeReason'] = 'END_OF_DATA';
      const initialRiskDist = Math.max(1, Math.abs(pos.entryPrice - pos.initialSlPrice));

      if (pos.side === 'BUY') {
        const bidLow = bar.low - halfSpread;
        const bidHigh = bar.high - halfSpread;

        if (bidLow <= pos.slPrice) {
          closed = true;
          exitPrice = pos.slPrice - slip;
          reason = 'SL_HIT';
        } else {
          // Partial TP check
          if (eff.partialTpEnabled && !pos.partialClosed && pos.lotSize >= 0.02) {
            const partialTarget = Number((pos.entryPrice + initialRiskDist * eff.partialTpRr).toFixed(2));
            if (bidHigh >= partialTarget && partialTarget < pos.tpPrice) {
              const halfLot = Number((Math.floor((pos.lotSize / 2) * 100) / 100).toFixed(2));
              const remLot = Number((pos.lotSize - halfLot).toFixed(2));
              if (halfLot >= 0.01 && remLot >= 0.01) {
                pos.partialClosed = true;
                pos.lotSize = remLot;
                recordClosedTrade(pos, halfLot, partialTarget, bar.time, 'PARTIAL_TP', localAtr);
              }
            }
          }

          if (bidHigh >= pos.tpPrice) {
            closed = true;
            exitPrice = pos.tpPrice;
            reason = 'TP_HIT';
          } else {
            // Auto Breakeven & Trailing update for subsequent bars
            if (
              eff.autoBreakevenEnabled &&
              !pos.breakevenApplied &&
              bidHigh - pos.entryPrice >= initialRiskDist * eff.breakevenTriggerRr
            ) {
              pos.slPrice = Number((pos.entryPrice + 1).toFixed(2));
              pos.breakevenApplied = true;
            }
            if (eff.trailingStopEnabled && bidHigh - pos.entryPrice > localAtr * 0.5) {
              const trailCandidate = Number((bidHigh - localAtr * eff.trailingAtrMultiplier).toFixed(2));
              if (trailCandidate > pos.slPrice && trailCandidate < bar.close - halfSpread) {
                pos.slPrice = trailCandidate;
              }
            }
          }
        }
      } else {
        const askHigh = bar.high + halfSpread;
        const askLow = bar.low + halfSpread;

        if (askHigh >= pos.slPrice) {
          closed = true;
          exitPrice = pos.slPrice + slip;
          reason = 'SL_HIT';
        } else {
          if (eff.partialTpEnabled && !pos.partialClosed && pos.lotSize >= 0.02) {
            const partialTarget = Number((pos.entryPrice - initialRiskDist * eff.partialTpRr).toFixed(2));
            if (askLow <= partialTarget && partialTarget > pos.tpPrice) {
              const halfLot = Number((Math.floor((pos.lotSize / 2) * 100) / 100).toFixed(2));
              const remLot = Number((pos.lotSize - halfLot).toFixed(2));
              if (halfLot >= 0.01 && remLot >= 0.01) {
                pos.partialClosed = true;
                pos.lotSize = remLot;
                recordClosedTrade(pos, halfLot, partialTarget, bar.time, 'PARTIAL_TP', localAtr);
              }
            }
          }

          if (askLow <= pos.tpPrice) {
            closed = true;
            exitPrice = pos.tpPrice;
            reason = 'TP_HIT';
          } else {
            if (
              eff.autoBreakevenEnabled &&
              !pos.breakevenApplied &&
              pos.entryPrice - askLow >= initialRiskDist * eff.breakevenTriggerRr
            ) {
              pos.slPrice = Number((pos.entryPrice - 1).toFixed(2));
              pos.breakevenApplied = true;
            }
            if (eff.trailingStopEnabled && pos.entryPrice - askLow > localAtr * 0.5) {
              const trailCandidate = Number((askLow + localAtr * eff.trailingAtrMultiplier).toFixed(2));
              if (trailCandidate < pos.slPrice && trailCandidate > bar.close + halfSpread) {
                pos.slPrice = trailCandidate;
              }
            }
          }
        }
      }

      if (closed) {
        recordClosedTrade(pos, pos.lotSize, exitPrice, bar.time, reason, localAtr);
      } else {
        nextOpen.push(pos);
      }
    }
    openPositions = nextOpen;
  }

  // Close remaining positions at end of dataset
  if (openPositions.length > 0 && candles.length > 0) {
    const lastBar = candles[candles.length - 1];
    for (const pos of openPositions) {
      const exitPrice = Number((pos.side === 'BUY' ? lastBar.close - halfSpread : lastBar.close + halfSpread).toFixed(2));
      recordClosedTrade(pos, pos.lotSize, exitPrice, lastBar.time, 'END_OF_DATA', 0);
    }
  }

  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd < 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const netPnlUsd = Number((balance - initialBalanceUsd).toFixed(2));
  const totalTrades = trades.length;
  const winRate = totalTrades > 0 ? (wins.length / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.9 : 0;
  const maxDrawdownPct = peak > 0 ? (maxDdUsd / peak) * 100 : 0;
  const roiPct = initialBalanceUsd > 0 ? (netPnlUsd / initialBalanceUsd) * 100 : 0;

  let maxConsecutiveLosses = 0;
  let curConsecLoss = 0;
  let rSum = 0;
  let durSum = 0;
  for (const t of trades) {
    if (t.pnlUsd < 0) {
      curConsecLoss += 1;
      if (curConsecLoss > maxConsecutiveLosses) maxConsecutiveLosses = curConsecLoss;
    } else if (t.pnlUsd > 0 && t.closeReason !== 'PARTIAL_TP') {
      curConsecLoss = 0;
    }
    const rVal = t.riskUsd > 0 ? t.pnlUsd / t.riskUsd : 0;
    rSum += rVal;
    durSum += Math.max(1, t.exitTime - t.entryTime);
  }
  const expectancyUsd = totalTrades > 0 ? Number((netPnlUsd / totalTrades).toFixed(2)) : 0;
  const avgRMultiple = totalTrades > 0 ? Number((rSum / totalTrades).toFixed(2)) : 0;
  const avgDurationSec = totalTrades > 0 ? Math.round(durSum / totalTrades) : 0;

  // Per-pattern breakdown
  const statsMap = new Map<
    PatternId,
    {
      patternId: PatternId;
      patternName: string;
      videoRef: string;
      direction: TradeSide;
      bias: PatternBias;
      category: PatternCategory;
      trades: number;
      wins: number;
      losses: number;
      netPnlUsd: number;
      expectancyUsd: number;
      avgRMultiple: number;
      _rSum: number;
    }
  >();
  for (const cat of PATTERN_CATALOG) {
    statsMap.set(cat.id, {
      patternId: cat.id,
      patternName: cat.name,
      videoRef: cat.videoRef,
      direction: cat.direction,
      bias: cat.bias,
      category: cat.category,
      trades: 0,
      wins: 0,
      losses: 0,
      netPnlUsd: 0,
      expectancyUsd: 0,
      avgRMultiple: 0,
      _rSum: 0,
    });
  }
  for (const t of trades) {
    const row = statsMap.get(t.patternId);
    if (row) {
      row.trades += 1;
      if (t.pnlUsd > 0) row.wins += 1;
      else if (t.pnlUsd < 0) row.losses += 1;
      row.netPnlUsd = Number((row.netPnlUsd + t.pnlUsd).toFixed(2));
      row._rSum += t.riskUsd > 0 ? t.pnlUsd / t.riskUsd : 0;
    }
  }
  const patternStats = Array.from(statsMap.values()).map(({ _rSum, ...rest }) => ({
    ...rest,
    expectancyUsd: rest.trades > 0 ? Number((rest.netPnlUsd / rest.trades).toFixed(2)) : 0,
    avgRMultiple: rest.trades > 0 ? Number((_rSum / rest.trades).toFixed(2)) : 0,
  }));

  return {
    symbol: eff.symbol,
    timeframe: eff.timeframe,
    candleCount: candles.length,
    startTime: candles.length > 0 ? candles[0].time : 0,
    endTime: candles.length > 0 ? candles[candles.length - 1].time : 0,
    initialBalanceUsd,
    finalBalanceUsd: balance,
    netPnlUsd,
    roiPct: Number(roiPct.toFixed(2)),
    totalTrades,
    wins: wins.length,
    losses: losses.length,
    winRate: Number(winRate.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
    maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    expectancyUsd,
    avgRMultiple,
    maxConsecutiveLosses,
    avgDurationSec,
    equityCurve,
    trades: trades.reverse(),
    skippedSignals: skippedSignals.reverse(),
    candles,
    signalMarkers,
    patternStats,
    source,
  };
}
