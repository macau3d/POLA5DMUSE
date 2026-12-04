export type Timeframe = '1m' | '5m' | '15m' | '1h';
export type SymbolType = 'BTCUSDm';
export type TradeSide = 'BUY' | 'SELL';
export type LotMode = 'RANDOM' | 'RISK_PCT';

export type PatternBias = 'BUY' | 'SELL' | 'NETRAL';

export type PatternCategory =
  | 'LEGACY_21_VIDEO'
  | 'CHART_REVERSAL'
  | 'CHART_FORMATION'
  | 'PRICE_ACTION_REVERSAL'
  | 'CHANNEL'
  | 'CANDLESTICK'
  | 'HARMONIC'
  | 'WAVE_SWING'
  | 'WYCKOFF';

export type PatternId =
  // 17 Pola Strategi 21 Video (dipertahankan)
  | 'BEARISH_FLAG'
  | 'THREE_VALLEYS_ABCD'
  | 'BEARISH_CUP_HANDLE'
  | 'BEARISH_BAT'
  | 'BULLISH_CRAB'
  | 'FALLING_WEDGE'
  | 'BULLISH_CUP'
  | 'BULLISH_WOLFE_WAVE'
  | 'RISING_WEDGE'
  | 'BULLISH_FLAG'
  | 'BULLISH_DRAGON'
  | 'THREE_INSIDE_DOWN'
  | 'TRIPLE_BOTTOM'
  | 'BEARISH_WOLFE_WAVE'
  | 'THREE_VALLEYS_RIVER'
  | 'DESCENDING_TRIANGLE'
  | 'BULL_PENNANT'
  // 100 Pola Workbook PDF (#1 - #100)
  | 'HEAD_AND_SHOULDERS_TOP'
  | 'INVERSE_HEAD_AND_SHOULDERS'
  | 'DOUBLE_TOP'
  | 'DOUBLE_BOTTOM'
  | 'TRIPLE_TOP'
  | 'ASCENDING_TRIANGLE'
  | 'SYMMETRICAL_TRIANGLE'
  | 'RECTANGLE_CONSOLIDATION'
  | 'DIAMOND_TOP'
  | 'DIAMOND_BOTTOM'
  | 'BROADENING_TOP'
  | 'BROADENING_BOTTOM'
  | 'ISLAND_REVERSAL_TOP'
  | 'ISLAND_REVERSAL_BOTTOM'
  | 'V_BOTTOM_REVERSAL'
  | 'V_TOP_REVERSAL'
  | 'PIPE_TOP'
  | 'PIPE_BOTTOM'
  | 'BUMP_AND_RUN_TOP'
  | 'BUMP_AND_RUN_BOTTOM'
  | 'ONE_TWO_THREE_TOP'
  | 'ONE_TWO_THREE_BOTTOM'
  | 'ASCENDING_CHANNEL'
  | 'DESCENDING_CHANNEL'
  | 'BULLISH_ENGULFING'
  | 'BEARISH_ENGULFING'
  | 'HAMMER'
  | 'HANGING_MAN'
  | 'INVERTED_HAMMER'
  | 'SHOOTING_STAR'
  | 'MORNING_STAR'
  | 'EVENING_STAR'
  | 'PIERCING_LINE'
  | 'DARK_CLOUD_COVER'
  | 'DOJI'
  | 'DRAGONFLY_DOJI'
  | 'GRAVESTONE_DOJI'
  | 'LONG_LEGGED_DOJI'
  | 'FOUR_PRICE_DOJI'
  | 'SPINNING_TOP'
  | 'BULLISH_MARUBOZU'
  | 'BEARISH_MARUBOZU'
  | 'BULLISH_HARAMI'
  | 'BEARISH_HARAMI'
  | 'BULLISH_HARAMI_CROSS'
  | 'BEARISH_HARAMI_CROSS'
  | 'TWEEZER_BOTTOM'
  | 'TWEEZER_TOP'
  | 'BULLISH_KICKING'
  | 'BEARISH_KICKING'
  | 'BULLISH_BELT_HOLD'
  | 'BEARISH_BELT_HOLD'
  | 'BULLISH_COUNTERATTACK'
  | 'BEARISH_COUNTERATTACK'
  | 'BULLISH_SEPARATING'
  | 'BEARISH_SEPARATING'
  | 'UPSIDE_TASUKI_GAP'
  | 'DOWNSIDE_TASUKI_GAP'
  | 'RISING_THREE_METHODS'
  | 'FALLING_THREE_METHODS'
  | 'THREE_WHITE_SOLDIERS'
  | 'THREE_BLACK_CROWS'
  | 'ADVANCE_BLOCK'
  | 'DELIBERATION_PATTERN'
  | 'STICK_SANDWICH'
  | 'HOMING_PIGEON'
  | 'DESCENDING_HAWK'
  | 'LADDER_BOTTOM'
  | 'CONCEALING_BABY_SWALLOW'
  | 'BULLISH_BREAKAWAY'
  | 'BEARISH_BREAKAWAY'
  | 'BULLISH_ABANDONED_BABY'
  | 'BEARISH_ABANDONED_BABY'
  | 'BULLISH_TRI_STAR'
  | 'BEARISH_TRI_STAR'
  | 'BULLISH_THREE_LINE_STRIKE'
  | 'BEARISH_THREE_LINE_STRIKE'
  | 'UPSIDE_GAP_TWO_CROWS'
  | 'DOWNSIDE_GAP_THREE_METHODS'
  | 'SIDE_BY_SIDE_WHITE_LINES'
  | 'HIGH_WAVE_CANDLE'
  | 'RISING_WINDOW'
  | 'FALLING_WINDOW'
  | 'GARTLEY_HARMONIC'
  | 'BUTTERFLY_HARMONIC'
  | 'SHARK_HARMONIC'
  | 'CYPHER_HARMONIC'
  | 'FIVE_O_HARMONIC'
  | 'WHITE_SWAN_HARMONIC'
  | 'THREE_DRIVES_BULLISH'
  | 'THREE_DRIVES_BEARISH'
  | 'ELLIOTT_IMPULSE_WAVE'
  | 'ELLIOTT_ZIGZAG'
  | 'ELLIOTT_FLAT'
  | 'ELLIOTT_TRIANGLE'
  | 'WYCKOFF_ACCUMULATION'
  | 'WYCKOFF_DISTRIBUTION'
  | 'WYCKOFF_SPRING'
  | 'WYCKOFF_UTAD'
  | 'WYCKOFF_REACCUMULATION';

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PatternOverlayPoint {
  time: number;
  price: number;
  label: string;
}

export interface PatternOverlayLine {
  fromTime: number;
  fromPrice: number;
  toTime: number;
  toPrice: number;
  label?: string;
  kind: 'RESISTANCE' | 'SUPPORT' | 'PROJECTION' | 'PATTERN' | 'TARGET_LINE';
}

export interface DetectedPattern {
  id: string;
  patternId: PatternId;
  patternName: string;
  videoRef: string;
  direction: TradeSide;
  phase: 'FORMING' | 'TRIGGERED';
  signalTime: number;
  entryTime: number;
  triggerPrice: number;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  slRule: string;
  tpRule: string;
  volumeNote: string | null;
  confidenceNote: string;
  confidenceScore: number; // 0-100 quality ranking
  confluenceCount?: number; // number of aligned patterns confirming same direction
  category?: PatternCategory;
  bias?: PatternBias;
  qualityFactors: string[];
  points: PatternOverlayPoint[];
  lines: PatternOverlayLine[];
}

export interface NotificationConfig {
  telegramEnabled: boolean;
  telegramBotToken?: string;
  telegramBotTokenConfigured?: boolean;
  telegramChatId: string;
  discordEnabled: boolean;
  discordWebhookUrl?: string;
  discordWebhookConfigured?: boolean;
  notifyOnSignal: boolean;
  notifyOnFormingPattern?: boolean;
  notifyOnEntry: boolean;
  notifyOnClose: boolean;
}

export interface BotConfig {
  symbol: SymbolType;
  timeframe: Timeframe;
  enabledPatterns: PatternId[];
  patternWindowBars: number; // default 56 bars scanned for pattern structures
  pivotLookback: number; // default 2 fractal bars on each side
  requireCandleClose: boolean; // default true (completion rule for false-breakout filtering)
  useVolumeFilter: boolean; // default true (strictly applied ONLY on Flag, Cup/Handle, Falling Wedge per PDF Step 5)
  htfConfirmationEnabled: boolean; // optional higher-timeframe trend alignment
  slBufferUsd: number; // default 3.0 ($ buffer outside resistance/handle/D/point 5/wedge)
  fallbackRiskReward: number; // default 2 (used only as simulation completion when clip omits target/stop e.g. Crab)
  riskPercentPerTrade: number; // default 1 (% of USD balance when lotMode === 'RISK_PCT')
  enforceDailyLimit: boolean; // default false (unlimited continuous trading unless enabled)
  maxTradesPerDay: number; // default 2 (used when enforceDailyLimit is true)
  tradingTimezone: string; // e.g. 'Asia/Jakarta'
  enforceMaxOpenPositions: boolean; // default false (unlimited concurrent entries unless enabled)
  maxOpenPositions: number; // default 1 (used when enforceMaxOpenPositions is true)
  maxSpreadUsd: number; // default 25
  simulatedSpreadUsd: number; // default 6.5 (realistic Exness Standard BTCUSDm spread)
  commissionPerLotUsd: number; // round-turn broker commission in USD per 1.00 lot (e.g. 7 for Raw/Pro)
  slippageUsd: number; // simulated execution slippage in USD
  lotSize: number; // fallback / min lot reference (0.01)
  lotMode?: LotMode; // default 'RANDOM' (random 0.30 - 1.00 lots)
  randomLotMin?: number; // default 0.3
  randomLotMax?: number; // default 1
  // Advanced Position Management
  autoBreakevenEnabled: boolean;
  breakevenTriggerRr: number; // move SL to BE when profit >= R * breakevenTriggerRr
  trailingStopEnabled: boolean;
  trailingAtrMultiplier: number; // trail distance = ATR * mult
  partialTpEnabled: boolean;
  partialTpRr: number; // close 50% at R * partialTpRr
  // Daily Risk Circuit Breakers
  enforceDailyLossLimit: boolean;
  maxDailyLossUsd: number;
  enforceConsecutiveLossStop: boolean;
  maxConsecutiveLosses: number;
  // Trading Session Hours (in tradingTimezone)
  sessionFilterEnabled: boolean;
  sessionStartHour: number; // 0-23
  sessionEndHour: number; // 0-23
  // Entry Signal Quality Filters
  minConfidenceScore: number; // 35-95 (default 55)
  minRiskReward: number; // 0.5-5.0 (default 1.0)
  // Fixed Distance ($) Auto-Close TP & SL
  useDistanceTpEnabled: boolean; // default true (+$12 price distance auto stop profit)
  tpDistanceUsd: number; // default 12 ($ price distance)
  useDistanceSlEnabled: boolean; // default false (optional -$ price distance auto stop loss)
  slDistanceUsd: number; // default 12 ($ price distance)
}

export interface GateCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface SignalMarker {
  id: string;
  patternId: PatternId;
  patternName: string;
  videoRef: string;
  signalTime: number; // unix seconds of signal candle
  entryTime: number; // unix seconds of entry candle
  side: TradeSide;
  signalClose: number;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  triggerPrice: number;
  tpRule: string;
  slRule: string;
  status:
    | 'EXECUTED'
    | 'SKIPPED_DAILY_LIMIT'
    | 'SKIPPED_OPEN_LIMIT'
    | 'SKIPPED_SPREAD'
    | 'SKIPPED_DAILY_LOSS'
    | 'SKIPPED_SESSION'
    | 'SKIPPED_HTF'
    | 'SKIPPED_NO_NEXT_BAR';
  reason: string;
}

export interface SkippedSignalEntry {
  id: string;
  timestamp: number; // ms
  signalTime: number; // unix seconds
  tradingDay: string; // YYYY-MM-DD in tradingTimezone
  timezone: string;
  side: TradeSide;
  patternName?: string;
  videoRef?: string;
  signalPrice: number;
  reason: string;
}

export interface MarketAnalysis {
  symbol?: SymbolType;
  timeframe?: Timeframe;
  timestamp: number;
  lastTickAt: number;
  exchangeTimeMs: number;
  tickIntervalMs: number;
  tickCount: number;
  candleCloseAt: number;
  candleRemainingSec: number;
  candleDeltaUsd: number;
  price: number;
  priceDirection: 'UP' | 'DOWN' | 'FLAT';
  bid: number;
  ask: number;
  spreadUsd: number;
  source: 'mt5-live' | 'binance-ws' | 'coinbase' | 'binance' | 'kraken' | 'simulated-stream';
  mt5FeedSymbol?: string;
  activePattern: DetectedPattern | null;
  detectedPatterns: DetectedPattern[];
  supportLevel: number | null;
  resistanceLevel: number | null;
  volumeRegime: 'EXPANDING' | 'CONTRACTING' | 'NEUTRAL';
  htfTrendBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  sessionActive?: boolean;
  sessionLabel?: string;
  lastClosedBarTime: number;
  lastClosedClose: number;
  hasEnoughData: boolean;
  hasNextCandleForSignal: boolean;
  projectedSlBuy?: number | null;
  projectedTpBuy?: number | null;
  projectedSlSell?: number | null;
  projectedTpSell?: number | null;
  suggestedLotBuy: number;
  suggestedLotSell: number;
  estimatedRiskPctBuy?: number;
  estimatedRiskPctSell?: number;
  minLotRiskWarning?: string | null;
  atr: number;
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  signal: 'BUY' | 'SELL' | 'WAIT';
  signalBarTime: number | null;
  nextEntryOpenPrice: number | null;
  todayTradeCount: number;
  todayRealizedPnlUsd?: number;
  consecutiveLossesToday?: number;
  dailyLossLimitReached?: boolean;
  consecutiveLossLimitReached?: boolean;
  tradingDayKey: string;
  dailyLimitReached: boolean;
  recentSignals: SignalMarker[];
  confluencePassed: number;
  confluenceTotal: number;
  conflictNote?: string | null;
  summaryReason: string;
  gates: GateCheck[];
}

export interface StreamTickDelta {
  symbol?: SymbolType;
  timeframe: Timeframe;
  lastCandle: Candle | null;
  price: number;
  bid: number;
  ask: number;
  spreadUsd: number;
  priceDirection: 'UP' | 'DOWN' | 'FLAT';
  lastTickAt: number;
  exchangeTimeMs: number;
  tickIntervalMs: number;
  tickCount: number;
  candleCloseAt: number;
  candleRemainingSec: number;
  candleDeltaUsd: number;
  source: MarketAnalysis['source'];
  mt5FeedSymbol?: string;
  activePattern: DetectedPattern | null;
  detectedPatterns: DetectedPattern[];
  supportLevel: number | null;
  resistanceLevel: number | null;
  volumeRegime: MarketAnalysis['volumeRegime'];
  htfTrendBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  sessionActive?: boolean;
  sessionLabel?: string;
  lastClosedBarTime: number;
  lastClosedClose: number;
  hasEnoughData: boolean;
  hasNextCandleForSignal: boolean;
  projectedSlBuy?: number | null;
  projectedTpBuy?: number | null;
  projectedSlSell?: number | null;
  projectedTpSell?: number | null;
  suggestedLotBuy: number;
  suggestedLotSell: number;
  estimatedRiskPctBuy?: number;
  estimatedRiskPctSell?: number;
  minLotRiskWarning?: string | null;
  atr: number;
  trendBias: MarketAnalysis['trendBias'];
  signal: MarketAnalysis['signal'];
  signalBarTime: number | null;
  nextEntryOpenPrice: number | null;
  todayTradeCount: number;
  todayRealizedPnlUsd?: number;
  consecutiveLossesToday?: number;
  dailyLossLimitReached?: boolean;
  consecutiveLossLimitReached?: boolean;
  tradingDayKey: string;
  dailyLimitReached: boolean;
  recentSignals: SignalMarker[];
  confluencePassed: number;
  confluenceTotal: number;
  conflictNote?: string | null;
  summaryReason: string;
  gates: GateCheck[];
  botRunning: boolean;
  balanceUsd: number;
  lastActionNote: string;
  archivedLogsCount?: number;
  config?: BotConfig;
  mt5?: MT5BridgeState;
  notifications?: NotificationConfig;
  openPositions: OpenPosition[];
  skippedSignals?: SkippedSignalEntry[];
  latestClosedLog: TradeLogEntry | null;
  latestClosedLogs?: TradeLogEntry[];
  patternHistoryCount?: number;
  latestPatternHistory?: PatternHistoryEntry | null;
  appBuildId?: string;
  latestUpdateRev?: number;
  latestUpdateTitle?: string;
  latestUpdateNote?: string;
  latestUpdateAt?: number;
}

export interface OpenPosition {
  id: string;
  ticket: number;
  entryOrderNumber?: number;
  symbol: SymbolType;
  timeframe?: Timeframe;
  side: TradeSide;
  patternId?: PatternId;
  patternName?: string;
  videoRef?: string;
  tpRule?: string;
  slRule?: string;
  lotSize: number;
  entryPrice: number;
  tpPrice: number;
  slPrice: number;
  initialSlPrice?: number;
  breakevenApplied?: boolean;
  partialClosed?: boolean;
  riskUsd?: number;
  signalBarTime?: number;
  entryBarTime?: number;
  openedAt: number; // ms
  source: 'AUTO_BOT' | 'MANUAL' | 'MT5_EXNESS';
  entryReason: string;
  unrealizedPnlUsd: number;
  currentPointsDelta: number;
  points?: PatternOverlayPoint[];
  lines?: PatternOverlayLine[];
}

export interface TradeLogEntry {
  id: string;
  ticket: number;
  entryOrderNumber?: number;
  symbol: SymbolType;
  timeframe?: Timeframe;
  side: TradeSide;
  patternId?: PatternId;
  patternName?: string;
  videoRef?: string;
  tpRule?: string;
  slRule?: string;
  lotSize: number;
  entryPrice: number;
  exitPrice: number;
  tpPrice: number;
  slPrice: number;
  pointsCaptured: number;
  commissionUsd?: number;
  pnlUsd: number;
  balanceAfterUsd: number;
  closeReason: 'TP_HIT' | 'SL_HIT' | 'MANUAL_CLOSE' | 'MT5_CLOSED' | 'PARTIAL_TP';
  source: 'AUTO_BOT' | 'MANUAL' | 'MT5_EXNESS';
  entryReason: string;
  signalBarTime?: number;
  openedAt: number;
  closedAt: number;
  durationSec: number;
  points?: PatternOverlayPoint[];
  lines?: PatternOverlayLine[];
}

export interface Mt5PendingCommand {
  id: string;
  action: 'OPEN_BUY' | 'OPEN_SELL' | 'CLOSE_TICKET' | 'MODIFY_SLTP';
  ticket?: number;
  lotSize?: number;
  slPrice?: number;
  tpPrice?: number;
  comment?: string;
  createdAt: number;
}

export interface MT5BridgeState {
  connected: boolean;
  token: string;
  brokerName: string;
  serverName: string;
  accountLogin: string;
  accountCurrency: 'USD';
  accountType: 'Exness Standard (Demo)' | 'Exness Standard (Real)' | 'Exness Pro / Raw (USD)';
  mt5BalanceUsd: number;
  mt5EquityUsd: number;
  lastHeartbeatAt: number | null;
  algoTradingAllowed: boolean;
  lastSyncedTicketCount: number;
  liveFeedActive?: boolean;
  liveSymbol?: string;
  lastChartSyncAt?: number | null;
  pendingCommandCount?: number;
}

export interface BotRuntimeState {
  botRunning: boolean;
  initialBalanceUsd: number;
  balanceUsd: number;
  lastBotEvalAt: number;
  lastTradeOpenedAt: number;
  lastActionNote: string;
  nextEntryOrderNumber?: number;
  logsClearedAt?: number;
  deletedTradeTickets?: number[];
  archivedLogsCount?: number;
  config: BotConfig;
  notifications?: NotificationConfig;
  openPositions: OpenPosition[];
  tradeLogs: TradeLogEntry[];
  skippedSignals: SkippedSignalEntry[];
  mt5: MT5BridgeState;
  appliedUpdateRev?: number;
  knownPatternIds?: PatternId[];
  lastGlobalUpdateNote?: string;
  lastGlobalUpdateAt?: number;
}

export interface BacktestTrade {
  id: string;
  entryOrderNumber?: number;
  side: TradeSide;
  patternId: PatternId;
  patternName: string;
  videoRef: string;
  tpRule: string;
  slRule: string;
  lotSize: number;
  signalTime: number;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  slPrice: number;
  tpPrice: number;
  riskUsd: number;
  pointsCaptured: number;
  commissionUsd?: number;
  pnlUsd: number;
  closeReason: 'TP_HIT' | 'SL_HIT' | 'END_OF_DATA' | 'PARTIAL_TP';
  points?: PatternOverlayPoint[];
  lines?: PatternOverlayLine[];
}

export interface BacktestResult {
  symbol?: SymbolType;
  timeframe: Timeframe;
  candleCount: number;
  startTime: number;
  endTime: number;
  initialBalanceUsd: number;
  finalBalanceUsd: number;
  netPnlUsd: number;
  roiPct: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  expectancyUsd: number;
  avgRMultiple: number;
  maxConsecutiveLosses: number;
  avgDurationSec: number;
  equityCurve: number[];
  trades: BacktestTrade[];
  skippedSignals: SkippedSignalEntry[];
  candles: Candle[];
  signalMarkers: SignalMarker[];
  patternStats: {
    patternId: PatternId;
    patternName: string;
    videoRef: string;
    direction: TradeSide;
    bias?: PatternBias;
    category?: PatternCategory;
    trades: number;
    wins: number;
    losses: number;
    netPnlUsd: number;
    expectancyUsd: number;
    avgRMultiple: number;
  }[];
  source: string;
}

export interface UserPublicProfile {
  id: string;
  username: string;
  displayName: string;
  email?: string;
  role?: 'admin' | 'user';
  createdAt: number;
}

export interface RadarTimeframeSummary {
  timeframe: Timeframe;
  label: string;
  candleCount: number;
  price: number;
  signal: MarketAnalysis['signal'];
  trendBias: MarketAnalysis['trendBias'];
  htfTrendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  volumeRegime: MarketAnalysis['volumeRegime'];
  activePatternName: string | null;
  activePatternPhase: 'FORMING' | 'TRIGGERED' | null;
  activePatternDirection: TradeSide | null;
  confidenceScore: number;
  confluenceCount: number;
  triggerPrice: number | null;
  conflictNote: string | null;
  detectedCount: number;
}

export interface PatternHistoryEntry {
  id: string;
  dedupeKey: string;
  detectedAt: number;
  updatedAt: number;
  symbol: SymbolType;
  timeframe: Timeframe;
  patternId: PatternId;
  patternName: string;
  videoRef: string;
  direction: TradeSide;
  phase: 'FORMING' | 'TRIGGERED';
  confidenceScore: number;
  qualityFactors: string[];
  confidenceNote: string;
  volumeNote: string | null;
  triggerPrice: number;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  slRule: string;
  tpRule: string;
  marketPrice: number;
  spreadUsd: number;
  volumeRegime: 'EXPANDING' | 'CONTRACTING' | 'NEUTRAL';
  htfTrendBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  signalTime: number;
  entryTime: number;
  points: PatternOverlayPoint[];
  lines: PatternOverlayLine[];
  candles: Candle[];
  discordSent?: boolean;
  discordError?: string | null;
  telegramSent?: boolean;
}

export interface GlobalUpdateConfigPatch {
  timeframe?: Timeframe;
  useDistanceTpEnabled?: boolean;
  tpDistanceUsd?: number;
  useDistanceSlEnabled?: boolean;
  slDistanceUsd?: number;
  minConfidenceScore?: number;
  minRiskReward?: number;
  slBufferUsd?: number;
  useVolumeFilter?: boolean;
  requireCandleClose?: boolean;
  htfConfirmationEnabled?: boolean;
  lotMode?: LotMode;
  randomLotMin?: number;
  randomLotMax?: number;
  riskPercentPerTrade?: number;
  enforceDailyLimit?: boolean;
  maxTradesPerDay?: number;
  enforceMaxOpenPositions?: boolean;
  maxOpenPositions?: number;
  autoBreakevenEnabled?: boolean;
  breakevenTriggerRr?: number;
  trailingStopEnabled?: boolean;
  trailingAtrMultiplier?: number;
  partialTpEnabled?: boolean;
  partialTpRr?: number;
  syncNewPatternsOnly?: boolean;
  enabledPatterns?: PatternId[];
}

export interface GlobalUpdateRecord {
  revision: number;
  publishedAt: number;
  publishedBy: string;
  title: string;
  note: string;
  configPatch: GlobalUpdateConfigPatch;
}

export interface GlobalUpdateStatus {
  appBuildId: string;
  latestRevision: number;
  appliedRevision: number;
  latestUpdate: GlobalUpdateRecord | null;
  history: GlobalUpdateRecord[];
  totalUsersCount?: number;
  runningBotsCount?: number;
}
