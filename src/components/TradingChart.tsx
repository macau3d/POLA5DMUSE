import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Info, Maximize2, Minimize2, RotateCcw, Target, ZoomIn, ZoomOut } from 'lucide-react';
import {
  buildPatternZonePolygon,
  createTimeToX,
  deOverlapVerticalTags,
  getTimeframeSecondsSafe,
  resolvePatternAnnotations,
  type RectBox,
  type RightTagInput,
} from '../shared/chartOverlayUtils.ts';
import { getEffectiveConfig, PATTERN_CATALOG } from '../shared/indicators.ts';
import type {
  BotConfig,
  Candle,
  MarketAnalysis,
  OpenPosition,
  PatternOverlayLine,
  SignalMarker,
  TradeLogEntry,
} from '../shared/types.ts';

interface TradingChartProps {
  candles: Candle[];
  analysis: MarketAnalysis | null;
  config: BotConfig;
  openPositions: OpenPosition[];
  recentLogs: TradeLogEntry[];
  streamConnected: boolean;
  selectedPatternId?: string | null;
  wideMode?: boolean;
  onSelectPattern?: (id: string | null) => void;
}

function formatMsTime(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const sss = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${sss}`;
}

function lineStrokeForKind(kind: PatternOverlayLine['kind']): {
  stroke: string;
  width: number;
  dash?: string;
} {
  switch (kind) {
    case 'RESISTANCE':
      return { stroke: '#38BDF8', width: 1.65, dash: '5 3' };
    case 'SUPPORT':
      return { stroke: '#FBBF24', width: 1.65, dash: '5 3' };
    case 'PROJECTION':
      return { stroke: '#34D399', width: 1.85, dash: '5 3' };
    case 'TARGET_LINE':
      return { stroke: '#10B981', width: 1.6, dash: '3 3' };
    case 'PATTERN':
    default:
      return { stroke: '#C084FC', width: 2.1 };
  }
}

export const TradingChart: React.FC<TradingChartProps> = ({
  candles,
  analysis,
  config,
  openPositions,
  streamConnected,
  selectedPatternId,
  wideMode = false,
  onSelectPattern,
}) => {
  const reactUid = useId().replace(/:/g, '');
  const plotClipId = `chart-plot-clip-${reactUid}`;

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showProjection, setShowProjection] = useState<boolean>(true);
  const [showPatternInfo, setShowPatternInfo] = useState<boolean>(true);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [visibleCount, setVisibleCount] = useState<number>(80);
  const [panOffset, setPanOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ x: number; startOffset: number } | null>(null);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const eff = getEffectiveConfig(config);
  const tfSec = getTimeframeSecondsSafe(eff.timeframe);

  const btcPositions = useMemo(
    () => openPositions.filter((p) => p.symbol === 'BTCUSDm'),
    [openPositions]
  );

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExpanded]);

  const minVisible = 16;
  const maxVisible = Math.max(80, candles.length);
  const clampedVisible = Math.max(minVisible, Math.min(maxVisible, visibleCount));
  const maxPanOffset = Math.max(0, candles.length - clampedVisible);
  const clampedPan = Math.max(0, Math.min(maxPanOffset, panOffset));

  const viewData = useMemo(() => {
    const end = Math.max(0, candles.length - clampedPan);
    const start = Math.max(0, end - clampedVisible);
    const slice = candles.slice(start, end);
    return { slice };
  }, [candles, clampedVisible, clampedPan]);

  const activePattern = useMemo(() => {
    if (selectedPatternId && analysis?.detectedPatterns) {
      const found = analysis.detectedPatterns.find((p) => p.id === selectedPatternId);
      if (found) return found;
    }
    return analysis?.activePattern ?? null;
  }, [selectedPatternId, analysis]);

  const activeCatalogItem = useMemo(
    () => (activePattern ? PATTERN_CATALOG.find((p) => p.id === activePattern.patternId) ?? null : null),
    [activePattern]
  );

  const handleZoomIn = () => {
    setVisibleCount((prev) => Math.max(minVisible, Math.round(prev * 0.78)));
  };

  const handleZoomOut = () => {
    setVisibleCount((prev) => Math.min(maxVisible, Math.round(prev * 1.28)));
  };

  const handleResetView = () => {
    setVisibleCount(80);
    setPanOffset(0);
  };

  const handleFocusPattern = () => {
    if (!activePattern || candles.length === 0) return;
    const lastCandleTime = candles[candles.length - 1].time;
    const times: number[] = [];
    for (const pt of activePattern.points) {
      if (pt.time <= lastCandleTime) times.push(pt.time);
    }
    for (const ln of activePattern.lines) {
      if (ln.fromTime <= lastCandleTime) times.push(ln.fromTime);
      if (ln.toTime <= lastCandleTime) times.push(ln.toTime);
    }
    if (times.length === 0) {
      handleResetView();
      return;
    }

    const minT = Math.min(...times);
    const maxT = Math.max(...times);

    let minIdx = 0;
    let maxIdx = candles.length - 1;
    let bestMinDiff = Infinity;
    let bestMaxDiff = Infinity;
    for (let i = 0; i < candles.length; i++) {
      const d1 = Math.abs(candles[i].time - minT);
      if (d1 < bestMinDiff) {
        bestMinDiff = d1;
        minIdx = i;
      }
      const d2 = Math.abs(candles[i].time - maxT);
      if (d2 < bestMaxDiff) {
        bestMaxDiff = d2;
        maxIdx = i;
      }
    }

    const span = Math.max(8, maxIdx - minIdx + 1);
    const leftPad = Math.max(5, Math.round(span * 0.28));
    const rightPad = 3;
    const targetEndIdx = Math.min(candles.length - 1, maxIdx + rightPad);
    const targetPan = Math.max(0, candles.length - 1 - targetEndIdx);
    const targetVisible = Math.max(26, Math.min(maxVisible, span + leftPad + (targetEndIdx - maxIdx)));

    setPanOffset(targetPan);
    setVisibleCount(targetVisible);
    setHoverIdx(null);
  };

  const width = isExpanded || wideMode ? 1280 : 920;
  const priceHeight = isExpanded || wideMode ? 550 : 395;
  const padLeft = 14;
  const padRight = 90;
  const padTop = 26;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = priceHeight - padTop - padBottom;

  const { rightSlots, maxFutureBarsFromLast } = useMemo(() => {
    if (clampedPan > 0 || viewData.slice.length === 0) {
      return { rightSlots: 0, maxFutureBarsFromLast: 0 };
    }
    const lastT = viewData.slice[viewData.slice.length - 1].time;
    let maxFut = 0;
    if (activePattern) {
      for (const pt of activePattern.points) {
        if (pt.time > lastT) maxFut = Math.max(maxFut, (pt.time - lastT) / tfSec);
      }
      for (const ln of activePattern.lines) {
        if (ln.toTime > lastT) maxFut = Math.max(maxFut, (ln.toTime - lastT) / tfSec);
      }
    }
    const baseSlots = activePattern
      ? Math.min(7, Math.max(4.5, Math.round(clampedVisible * 0.16 * 10) / 10))
      : Math.min(4, Math.max(2.5, Math.round(clampedVisible * 0.08 * 10) / 10));
    return { rightSlots: baseSlots, maxFutureBarsFromLast: maxFut };
  }, [clampedPan, viewData.slice, activePattern, tfSec, clampedVisible]);

  const totalSlots = viewData.slice.length + rightSlots;

  const { minPrice, maxPrice, maxVol } = useMemo(() => {
    if (viewData.slice.length === 0) {
      return { minPrice: 59000, maxPrice: 60000, maxVol: 100 };
    }
    let lo = Infinity;
    let hi = -Infinity;
    let mVol = 1;
    for (const c of viewData.slice) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
      if (c.volume > mVol) mVol = c.volume;
    }

    const candleSpan = Math.max(15, hi - lo);
    const firstSliceTime = viewData.slice[0].time;
    const lastSliceTime = viewData.slice[viewData.slice.length - 1].time;
    const tightZoom = clampedVisible < 46;

    if (activePattern) {
      const timeMin = firstSliceTime - tfSec * 2;
      const timeMax = lastSliceTime + tfSec * 30;
      const includeIfNear = (price: number) => {
        if (!Number.isFinite(price) || price <= 0) return;
        if (!tightZoom || (price >= lo - candleSpan * 1.4 && price <= hi + candleSpan * 1.4)) {
          lo = Math.min(lo, price);
          hi = Math.max(hi, price);
        }
      };

      for (const pt of activePattern.points) {
        if (pt.time >= timeMin && pt.time <= timeMax) {
          includeIfNear(pt.price);
        }
      }
      for (const ln of activePattern.lines) {
        if (Math.max(ln.fromTime, ln.toTime) >= timeMin && Math.min(ln.fromTime, ln.toTime) <= timeMax) {
          if (ln.fromTime >= timeMin && ln.fromTime <= timeMax) includeIfNear(ln.fromPrice);
          if (ln.toTime >= timeMin && ln.toTime <= timeMax) includeIfNear(ln.toPrice);
        }
      }
      if (!tightZoom) {
        if (activePattern.slPrice > 0) {
          lo = Math.min(lo, activePattern.slPrice);
          hi = Math.max(hi, activePattern.slPrice);
        }
        if (activePattern.tpPrice > 0) {
          lo = Math.min(lo, activePattern.tpPrice);
          hi = Math.max(hi, activePattern.tpPrice);
        }
      }
    }

    for (const pos of btcPositions) {
      if (pos.entryPrice > 0) {
        lo = Math.min(lo, pos.entryPrice);
        hi = Math.max(hi, pos.entryPrice);
      }
      if (!tightZoom) {
        if (pos.slPrice > 0) {
          lo = Math.min(lo, pos.slPrice);
          hi = Math.max(hi, pos.slPrice);
        }
        if (pos.tpPrice > 0) {
          lo = Math.min(lo, pos.tpPrice);
          hi = Math.max(hi, pos.tpPrice);
        }
      }
    }

    if (showProjection && analysis?.hasEnoughData && !activePattern && !tightZoom) {
      const pSl = analysis.trendBias === 'BEARISH' ? analysis.projectedSlSell : analysis.projectedSlBuy;
      const pTp = analysis.trendBias === 'BEARISH' ? analysis.projectedTpSell : analysis.projectedTpBuy;
      if (typeof pSl === 'number' && Number.isFinite(pSl) && pSl > 0) {
        lo = Math.min(lo, pSl);
        hi = Math.max(hi, pSl);
      }
      if (typeof pTp === 'number' && Number.isFinite(pTp) && pTp > 0) {
        lo = Math.min(lo, pTp);
        hi = Math.max(hi, pTp);
      }
    }

    const span = Math.max(15, hi - lo);
    return { minPrice: lo - span * 0.12, maxPrice: hi + span * 0.12, maxVol: mVol };
  }, [viewData.slice, activePattern, btcPositions, showProjection, analysis, clampedVisible, tfSec]);

  const yForPrice = (p: number) => {
    const ratio = (p - minPrice) / Math.max(0.01, maxPrice - minPrice);
    return padTop + plotH - ratio * plotH;
  };

  const { timeToX, xForIndex, step } = useMemo(
    () =>
      createTimeToX({
        candles: viewData.slice,
        padLeft,
        plotW,
        totalSlots,
        timeframeSec: tfSec,
        maxFutureBarsFromLast,
      }),
    [viewData.slice, padLeft, plotW, totalSlots, tfSec, maxFutureBarsFromLast]
  );

  const activeIdx =
    hoverIdx !== null && hoverIdx < viewData.slice.length
      ? hoverIdx
      : Math.max(0, viewData.slice.length - 1);
  const inspectedCandle = viewData.slice[activeIdx];

  const priceTicks = useMemo(() => {
    const steps = 4;
    const out: number[] = [];
    for (let i = 0; i <= steps; i++) {
      out.push(minPrice + ((maxPrice - minPrice) * i) / steps);
    }
    return out;
  }, [minPrice, maxPrice]);

  const candleWidth = Math.max(2.5, Math.min(18, step * 0.62));

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY < 0) {
        setVisibleCount((prev) => Math.max(minVisible, Math.round(prev * 0.86)));
      } else if (e.deltaY > 0) {
        setVisibleCount((prev) => Math.min(maxVisible, Math.round(prev * 1.15)));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [maxVisible]);

  const formatBarTime = (unixSec: number) => {
    const d = new Date(unixSec * 1000);
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  const remSec = useMemo(() => {
    if (!analysis?.candleCloseAt) return 0;
    return Math.max(0, Math.floor((analysis.candleCloseAt - nowMs) / 1000));
  }, [analysis?.candleCloseAt, nowMs]);

  const countdownText = useMemo(() => {
    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
    const ss = String(remSec % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }, [remSec]);

  const liveColor =
    analysis?.priceDirection === 'UP'
      ? '#10B981'
      : analysis?.priceDirection === 'DOWN'
      ? '#EF4444'
      : '#334155';

  const xAxisTicks = useMemo(() => {
    const len = viewData.slice.length;
    if (len < 3) return [];
    const indices = [
      0,
      Math.floor(len * 0.25),
      Math.floor(len * 0.5),
      Math.floor(len * 0.75),
      len - 1,
    ];
    const unique = Array.from(new Set(indices)).filter((i) => i >= 0 && i < len);
    return unique.map((i) => {
      const d = new Date(viewData.slice[i].time * 1000);
      const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return { idx: i, label };
    });
  }, [viewData.slice]);

  const visibleSignals = useMemo(() => {
    if (!analysis?.recentSignals || viewData.slice.length === 0) return [];
    const timeToIdx = new Map<number, number>();
    viewData.slice.forEach((c, idx) => timeToIdx.set(c.time, idx));
    const out: {
      marker: SignalMarker;
      sigIdx: number;
      entryIdx: number | null;
    }[] = [];
    for (const m of analysis.recentSignals) {
      const sigIdx = timeToIdx.get(m.signalTime);
      if (sigIdx === undefined) continue;
      const entryIdx = timeToIdx.get(m.entryTime) ?? null;
      out.push({ marker: m, sigIdx, entryIdx });
    }
    return out;
  }, [analysis?.recentSignals, viewData.slice]);

  const hoveredSignal = useMemo(() => {
    if (hoverIdx === null) return null;
    return visibleSignals.find((s) => s.sigIdx === hoverIdx || s.entryIdx === hoverIdx) ?? null;
  }, [hoverIdx, visibleSignals]);

  const liveLineY = analysis ? yForPrice(analysis.price) : 0;

  const sourceLabel =
    analysis?.source === 'mt5-live'
      ? `MT5 Exness Real${analysis.mt5FeedSymbol ? ` (${analysis.mt5FeedSymbol})` : ''}`
      : analysis?.source === 'binance-ws'
      ? 'Binance WS Live'
      : analysis?.source === 'coinbase'
      ? 'Coinbase Live'
      : 'Stream Live';

  const projSide =
    activePattern?.direction ?? (analysis?.trendBias === 'BEARISH' ? 'SELL' : 'BUY');
  const refEntryPrice = analysis?.nextEntryOpenPrice ?? analysis?.price ?? 0;
  const projSl =
    eff.useDistanceSlEnabled && refEntryPrice > 0
      ? Number(
          (projSide === 'SELL' ? refEntryPrice + eff.slDistanceUsd : refEntryPrice - eff.slDistanceUsd).toFixed(2)
        )
      : activePattern?.slPrice ??
        (projSide === 'SELL' ? analysis?.projectedSlSell : analysis?.projectedSlBuy);
  const projTp =
    eff.useDistanceTpEnabled && refEntryPrice > 0
      ? Number(
          (projSide === 'SELL' ? refEntryPrice - eff.tpDistanceUsd : refEntryPrice + eff.tpDistanceUsd).toFixed(2)
        )
      : activePattern?.tpPrice ??
        (projSide === 'SELL' ? analysis?.projectedTpSell : analysis?.projectedTpBuy);
  const projLot =
    projSide === 'SELL' ? analysis?.suggestedLotSell : analysis?.suggestedLotBuy;

  const showSignalText = candleWidth >= 5.2;

  // Build signal geometry & obstacle rectangles so pattern labels never collide with BUY/SELL tags
  const signalRenderData = useMemo(() => {
    const obstacles: RectBox[] = [];
    const items = visibleSignals.map(({ marker, sigIdx, entryIdx }) => {
      const sx = xForIndex(sigIdx);
      const sigBar = viewData.slice[sigIdx];
      const isBuy = marker.side === 'BUY';
      const skipped = marker.status !== 'EXECUTED';
      const rawSy = isBuy ? yForPrice(sigBar.low) + 11 : yForPrice(sigBar.high) - 11;
      const sy = Math.max(padTop + 14, Math.min(priceHeight - padBottom - 16, rawSy));
      const textY = isBuy ? sy + 11 : sy - 6;

      obstacles.push({ x: sx - 7, y: Math.min(sy - 8, textY - 9), w: 14, h: 18 });
      if (showSignalText) {
        const lbl = skipped ? 'LIMIT' : marker.side;
        const tw = lbl.length * 6 + 6;
        obstacles.push({ x: sx - tw / 2, y: textY - 9, w: tw, h: 12 });
      }
      return { marker, sigIdx, entryIdx, sx, sy, textY, isBuy, skipped };
    });
    return { items, obstacles };
  }, [visibleSignals, viewData.slice, showSignalText, xForIndex, minPrice, maxPrice]);

  // Smart collision-free pattern overlay calculation
  const patternOverlay = useMemo(() => {
    if (!activePattern) return null;
    const zone = buildPatternZonePolygon(
      activePattern.lines,
      timeToX,
      yForPrice,
      activePattern.direction
    );
    const { placedPoints, placedLines } = resolvePatternAnnotations({
      lines: activePattern.lines,
      points: activePattern.points,
      candles: viewData.slice,
      timeToX,
      yForPrice,
      bounds: {
        left: padLeft + 4,
        right: width - padRight - 4,
        top: padTop + 4,
        bottom: priceHeight - padBottom - 4,
      },
      initialObstacles: signalRenderData.obstacles,
      minLineLenForLabel: 44,
    });
    return { zone, placedPoints, placedLines };
  }, [activePattern, viewData.slice, timeToX, minPrice, maxPrice, width, priceHeight, signalRenderData.obstacles]);

  // Check if active open position duplicates projected SL/TP lines
  const priceSpan = Math.max(1, maxPrice - minPrice);
  const hasNearOpenPosition = useMemo(() => {
    if (!showProjection || !projTp || !projSl || btcPositions.length === 0) return false;
    return btcPositions.some(
      (p) =>
        Math.abs(p.tpPrice - projTp) < priceSpan * 0.04 &&
        Math.abs(p.slPrice - projSl) < priceSpan * 0.04
    );
  }, [showProjection, projTp, projSl, btcPositions, priceSpan]);

  // De-overlap right-axis price tags & left-edge horizontal line labels
  const { rightTagPositions, leftLabelPositions, projVisible } = useMemo(() => {
    const rightItems: RightTagInput[] = [];
    const leftItems: RightTagInput[] = [];

    if (analysis) {
      rightItems.push({ id: 'live', idealY: liveLineY, height: 32, priority: 0 });
    }

    btcPositions.forEach((pos, idx) => {
      const prioBase = 10 + idx * 3;
      const yEntry = yForPrice(pos.entryPrice);
      rightItems.push({ id: `pos-entry-${pos.id}`, idealY: yEntry, height: 18, priority: prioBase });
      leftItems.push({ id: `pos-entry-${pos.id}`, idealY: yEntry - 10, height: 15, priority: prioBase });

      if (pos.tpPrice > 0) {
        const yTp = yForPrice(pos.tpPrice);
        rightItems.push({ id: `pos-tp-${pos.id}`, idealY: yTp, height: 18, priority: prioBase + 1 });
        leftItems.push({ id: `pos-tp-${pos.id}`, idealY: yTp - 10, height: 15, priority: prioBase + 1 });
      }
      if (pos.slPrice > 0) {
        const ySl = yForPrice(pos.slPrice);
        rightItems.push({ id: `pos-sl-${pos.id}`, idealY: ySl, height: 18, priority: prioBase + 2 });
        leftItems.push({ id: `pos-sl-${pos.id}`, idealY: ySl - 10, height: 15, priority: prioBase + 2 });
      }
    });

    const showProj = Boolean(showProjection && analysis?.hasEnoughData && projSl && projTp);
    if (showProj && projTp && projSl && !hasNearOpenPosition) {
      const yProjTp = yForPrice(projTp);
      const yProjSl = yForPrice(projSl);
      rightItems.push({ id: 'proj-tp', idealY: yProjTp, height: 17, priority: 50 });
      rightItems.push({ id: 'proj-sl', idealY: yProjSl, height: 17, priority: 51 });
      leftItems.push({ id: 'proj-tp', idealY: yProjTp - 10, height: 15, priority: 50 });
      leftItems.push({ id: 'proj-sl', idealY: yProjSl - 10, height: 15, priority: 51 });
    }

    return {
      rightTagPositions: deOverlapVerticalTags(rightItems, padTop + 2, priceHeight - padBottom - 2, 2),
      leftLabelPositions: deOverlapVerticalTags(leftItems, padTop + 2, priceHeight - padBottom - 2, 2),
      projVisible: showProj,
    };
  }, [analysis, liveLineY, btcPositions, showProjection, projSl, projTp, hasNearOpenPosition, minPrice, maxPrice, priceHeight]);

  return (
    <section
      className={
        isExpanded
          ? 'fixed inset-0 z-50 bg-[#0B0F17] flex flex-col overflow-hidden'
          : 'bg-[#111827] border border-slate-800 rounded-xl overflow-hidden'
      }
    >
      {/* Chart Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800 bg-[#111827] shrink-0">
        <div className="flex flex-wrap items-center gap-3.5">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-base font-semibold text-slate-100 tracking-tight">
              {config.symbol}
            </h2>
            <span className="text-xs text-slate-400 font-mono-tabular">
              <span className={analysis?.source === 'mt5-live' ? 'text-emerald-400 font-semibold' : ''}>
                {sourceLabel}
              </span>
              {' · '}
              <span className={streamConnected ? 'text-emerald-400' : 'text-amber-400'}>
                {streamConnected ? 'SSE Aktif' : 'Menghubungkan'}
              </span>
              {analysis ? ` · ${formatMsTime(analysis.lastTickAt)}` : ''}
            </span>
          </div>

          {inspectedCandle && (
            <div className="hidden sm:flex items-center gap-3 text-xs font-mono-tabular text-slate-400">
              <span>O <strong className="text-slate-200 font-medium">{inspectedCandle.open.toFixed(2)}</strong></span>
              <span>H <strong className="text-slate-200 font-medium">{inspectedCandle.high.toFixed(2)}</strong></span>
              <span>L <strong className="text-slate-200 font-medium">{inspectedCandle.low.toFixed(2)}</strong></span>
              <span>C <strong className="text-slate-100 font-medium">{inspectedCandle.close.toFixed(2)}</strong></span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Zoom & View Controls */}
          <div className="inline-flex items-center bg-[#0B0F17] border border-slate-800 rounded-lg p-0.5">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={clampedVisible >= maxVisible}
              title="Zoom Out (lihat lebih banyak candle)"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono-tabular text-slate-300 select-none whitespace-nowrap">
              {viewData.slice.length} bar
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={clampedVisible <= minVisible}
              title="Zoom In (perbesar detail candle)"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {(visibleCount !== 80 || clampedPan > 0) && (
              <button
                type="button"
                onClick={handleResetView}
                title="Reset zoom & kembali ke candle terbaru"
                className="inline-flex items-center gap-1 px-2 py-1 ml-0.5 text-[11px] font-medium text-amber-300 hover:text-amber-200 hover:bg-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                {clampedPan > 0 ? 'Live' : 'Reset'}
              </button>
            )}
          </div>

          {activePattern && (
            <button
              type="button"
              onClick={handleFocusPattern}
              title="Zoom pas ke rentang pola aktif agar garis & proyeksi mudah terbaca"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-violet-200 bg-violet-500/15 border border-violet-500/45 hover:bg-violet-500/25 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Target className="w-3.5 h-3.5 text-violet-300" />
              Fokus Pola
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowProjection((v) => !v)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showProjection
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {showProjection ? 'Proyeksi Pola & SL/TP: ON' : 'Proyeksi SL/TP'}
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            title={isExpanded ? 'Kecilkan layar chart (Esc)' : 'Perbesar layar chart'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isExpanded
                ? 'bg-amber-400 border-amber-400 text-slate-950 font-semibold'
                : 'bg-[#0B0F17] border-slate-800 text-slate-200 hover:border-amber-500/50 hover:text-amber-300'
            }`}
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {isExpanded ? 'Kecilkan' : 'Perbesar'}
          </button>

          <div className="px-2.5 py-1.5 text-xs font-medium text-amber-400 bg-[#0B0F17] border border-slate-800 rounded-lg whitespace-nowrap shrink-0 font-mono-tabular">
            {eff.timeframe.toUpperCase()} · {eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola PDF
          </div>
        </div>
      </div>

      {/* Pattern Overlay Legend Line */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2 border-b border-slate-800/70 bg-[#0E1420] text-xs font-mono-tabular">
        <div className="flex flex-wrap items-center gap-4">
          <span
            className={`font-sans font-medium ${
              activePattern
                ? activePattern.phase === 'TRIGGERED'
                  ? activePattern.direction === 'BUY'
                    ? 'text-emerald-300'
                    : 'text-rose-300'
                  : 'text-violet-300'
                : 'text-violet-400'
            }`}
          >
            {activePattern
              ? `${activePattern.patternName} (${activePattern.videoRef} · ${activePattern.direction} ${activePattern.phase === 'TRIGGERED' ? 'TERPICU' : 'TERBENTUK'} · Skor ${activePattern.confidenceScore}/100)`
              : `Memindai ${eff.enabledPatterns.length} Pola PDF (${eff.patternWindowBars} bar ${eff.timeframe.toUpperCase()})`}
          </span>
          <span className="text-sky-400">
            Res: {analysis?.resistanceLevel !== null && analysis?.resistanceLevel !== undefined ? analysis.resistanceLevel.toFixed(2) : '—'}
          </span>
          <span className="text-amber-400">
            Sup: {analysis?.supportLevel !== null && analysis?.supportLevel !== undefined ? analysis.supportLevel.toFixed(2) : '—'}
          </span>
          <span className="text-slate-400">
            Vol: <strong className="text-slate-200">{analysis?.volumeRegime ?? 'NEUTRAL'}</strong>
          </span>
          {analysis?.htfTrendBias && (
            <span className="text-slate-400">
              HTF:{' '}
              <strong
                className={
                  analysis.htfTrendBias === 'BULLISH'
                    ? 'text-emerald-400'
                    : analysis.htfTrendBias === 'BEARISH'
                    ? 'text-rose-400'
                    : 'text-slate-200'
                }
              >
                {analysis.htfTrendBias}
              </strong>
            </span>
          )}
          <span className="text-emerald-400 font-sans text-[11px]">
            ▲▼ Pemicu Pola · <span className="text-blue-400">● Entry Open</span>
          </span>
        </div>
        <div className="flex items-center gap-3 text-slate-400">
          {analysis && (
            <span>
              Bar Close: <strong className="text-slate-200">{countdownText}</strong>
            </span>
          )}
          {analysis && (
            <span>
              Spread: <strong className="text-slate-200">${analysis.spreadUsd.toFixed(2)}</strong>
            </span>
          )}
          {inspectedCandle && (
            <span>
              Bar: {formatBarTime(inspectedCandle.time)}
            </span>
          )}
        </div>
      </div>

      {/* Hovered Signal Tooltip Strip */}
      {hoveredSignal && (
        <div className="px-5 py-1.5 bg-[#0B1220] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular">
          <span className={hoveredSignal.marker.side === 'BUY' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
            {hoveredSignal.marker.patternName} ({hoveredSignal.marker.videoRef}) · {hoveredSignal.marker.side} (
            {hoveredSignal.marker.status === 'EXECUTED' ? 'Tereksekusi' : hoveredSignal.marker.reason})
          </span>
          <span className="text-slate-300">
            Entry: {hoveredSignal.marker.entryPrice.toFixed(2)} · SL: {hoveredSignal.marker.slPrice.toFixed(2)} · TP: {hoveredSignal.marker.tpPrice.toFixed(2)}
          </span>
        </div>
      )}

      {/* Candlestick + Volume + Pattern Geometry Lines/Points + Signal Markers */}
      <div
        ref={chartContainerRef}
        className={`relative w-full select-none ${
          isExpanded ? 'flex-1 min-h-0 bg-[#0B0F17]' : ''
        } ${isDragging ? 'cursor-grabbing' : 'cursor-crosshair'}`}
      >
        {/* Top-Left Inline Pattern Explanation Overlay (no need to leave chart) */}
        {activePattern && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className="absolute top-2.5 left-3 z-20 max-w-[330px] sm:max-w-[390px] select-text"
          >
            {showPatternInfo ? (
              <div className="bg-[#0B0F17]/92 backdrop-blur-md border border-slate-700/80 rounded-lg p-3 shadow-2xl space-y-2 text-[11px]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-100 truncate">
                        {activePattern.patternName}
                      </span>
                      <span
                        className={`font-mono-tabular font-semibold text-[10px] ${
                          activePattern.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {activePattern.direction} · {activePattern.phase === 'TRIGGERED' ? 'TERPICU' : 'TERBENTUK'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono-tabular">
                      {activePattern.videoRef} · Skor {activePattern.confidenceScore}/100
                      {activeCatalogItem?.difficulty ? ` · ${activeCatalogItem.difficulty}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPatternInfo(false)}
                    title="Kecilkan keterangan pola"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-slate-100 bg-slate-800/70 hover:bg-slate-800 rounded cursor-pointer shrink-0"
                  >
                    <ChevronUp className="w-3 h-3" />
                    Tutup
                  </button>
                </div>

                {activeCatalogItem && (
                  <div className="space-y-1 text-[10.5px] leading-snug border-t border-slate-800 pt-1.5">
                    <div className="text-slate-200">
                      <span className="text-amber-300 font-semibold">Keterangan: </span>
                      {activeCatalogItem.clipNote}
                      {activeCatalogItem.biasNote ? ` (${activeCatalogItem.biasNote})` : ''}
                    </div>
                    <div className="text-slate-300">
                      <span className="text-sky-400 font-semibold">Aturan Entry: </span>
                      {activeCatalogItem.entryRule}
                    </div>
                    <div className="text-slate-300">
                      <span className="text-emerald-400 font-semibold">Target TP: </span>
                      {activeCatalogItem.targetRule}
                      {eff.useDistanceTpEnabled ? (
                        <span className="text-emerald-300 font-mono-tabular">
                          {' '}(Auto Profit Jarak +${eff.tpDistanceUsd.toFixed(0)})
                        </span>
                      ) : null}
                    </div>
                    <div className="text-slate-300">
                      <span className="text-orange-400 font-semibold">Batas SL: </span>
                      {activeCatalogItem.stopRule}
                      {eff.useDistanceSlEnabled ? (
                        <span className="text-rose-300 font-mono-tabular">
                          {' '}(Auto Rugi Jarak -${eff.slDistanceUsd.toFixed(0)})
                        </span>
                      ) : null}
                    </div>
                    {activeCatalogItem.avoidRule && (
                      <div className="text-slate-400">
                        <span className="text-rose-300 font-semibold">Hindari: </span>
                        {activeCatalogItem.avoidRule}
                      </div>
                    )}
                  </div>
                )}

                {activePattern.qualityFactors && activePattern.qualityFactors.length > 0 && (
                  <div className="text-[10px] text-violet-300/90 font-mono-tabular border-t border-slate-800/80 pt-1">
                    {activePattern.qualityFactors.slice(0, 3).join(' · ')}
                  </div>
                )}

                {analysis && analysis.detectedPatterns.length > 1 && onSelectPattern && (
                  <div className="border-t border-slate-800/80 pt-1.5 space-y-1">
                    <div className="text-[10px] text-slate-400">
                      Pola Terdeteksi Lainnya ({analysis.detectedPatterns.length}):
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {analysis.detectedPatterns.slice(0, 4).map((pat) => {
                        const isCur = pat.id === activePattern.id;
                        return (
                          <button
                            key={pat.id}
                            type="button"
                            onClick={() => onSelectPattern(pat.id)}
                            className={`px-1.5 py-0.5 text-[10px] rounded border transition-colors cursor-pointer ${
                              isCur
                                ? 'bg-violet-500/20 border-violet-400/60 text-violet-200 font-semibold'
                                : 'bg-[#111827] border-slate-800 text-slate-300 hover:border-slate-700'
                            }`}
                          >
                            {pat.patternName} ({pat.direction})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowPatternInfo(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 bg-[#0B0F17]/90 hover:bg-[#111827] border border-slate-700/80 rounded-lg shadow-lg cursor-pointer"
              >
                <Info className="w-3.5 h-3.5 text-amber-400" />
                <span>Keterangan: {activePattern.patternName}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>
            )}
          </div>
        )}

        <svg
          viewBox={`0 0 ${width} ${priceHeight}`}
          preserveAspectRatio={isExpanded ? 'xMidYMid meet' : undefined}
          className={isExpanded ? 'w-full h-full block' : 'w-full h-auto block'}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            setIsDragging(true);
            dragStartRef.current = { x: e.clientX, startOffset: clampedPan };
          }}
          onMouseUp={() => {
            setIsDragging(false);
            dragStartRef.current = null;
          }}
          onMouseLeave={() => {
            setHoverIdx(null);
            setIsDragging(false);
            dragStartRef.current = null;
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (dragStartRef.current) {
              const dx = e.clientX - dragStartRef.current.x;
              const pxPerSlot = (rect.width * (plotW / width)) / Math.max(1, totalSlots);
              const barDelta = Math.round(dx / Math.max(4, pxPerSlot));
              setPanOffset(Math.max(0, Math.min(maxPanOffset, dragStartRef.current.startOffset + barDelta)));
              return;
            }
            const relX = ((e.clientX - rect.left) / rect.width) * width;
            const idx = Math.floor(((relX - padLeft) / plotW) * totalSlots);
            if (idx >= 0 && idx < viewData.slice.length) {
              setHoverIdx(idx);
            } else {
              setHoverIdx(null);
            }
          }}
        >
          <defs>
            <clipPath id={plotClipId}>
              <rect x={padLeft} y={padTop} width={plotW} height={plotH} rx="2" />
            </clipPath>
          </defs>

          {/* Price gridlines & right-axis tick labels */}
          {priceTicks.map((tick, idx) => {
            const y = yForPrice(tick);
            return (
              <g key={idx}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#1E293B"
                  strokeDasharray="2 4"
                  strokeWidth="1"
                />
                <text
                  x={width - padRight + 8}
                  y={y + 3.5}
                  fill="#64748B"
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick.toFixed(2)}
                </text>
              </g>
            );
          })}

          {/* Subtle separator for live-edge future projection space */}
          {rightSlots > 0 && viewData.slice.length > 0 && (
            <line
              x1={xForIndex(viewData.slice.length - 1) + step * 0.6}
              y1={padTop}
              x2={xForIndex(viewData.slice.length - 1) + step * 0.6}
              y2={priceHeight - padBottom}
              stroke="#1E293B"
              strokeWidth="1"
              strokeDasharray="2 5"
              opacity="0.65"
            />
          )}

          {/* X-axis timestamps */}
          {xAxisTicks.map((xt) => {
            const x = xForIndex(xt.idx);
            return (
              <text
                key={`xt-${xt.idx}`}
                x={x}
                y={priceHeight - 10}
                textAnchor="middle"
                fill="#64748B"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {xt.label}
              </text>
            );
          })}

          {/* Clipped Plot Canvas (keeps zoomed/panned lines geometrically true without spilling) */}
          <g clipPath={`url(#${plotClipId})`}>
            {/* Volume histogram */}
            {viewData.slice.map((c, i) => {
              const x = xForIndex(i);
              const isUp = c.close >= c.open;
              const volH = Math.max(2, (c.volume / maxVol) * 22);
              const volY = priceHeight - padBottom + 1 - volH;
              return (
                <rect
                  key={`v-${c.time}`}
                  x={x - candleWidth / 2}
                  y={volY}
                  width={candleWidth}
                  height={volH}
                  fill={isUp ? '#10B981' : '#EF4444'}
                  opacity="0.18"
                  rx="0.5"
                />
              );
            })}

            {/* Signal candle subtle vertical highlight */}
            {signalRenderData.items.map(({ marker, sx, isBuy, skipped }) => {
              const isTriggerBar = activePattern?.signalTime === marker.signalTime;
              const bandW = Math.max(3.5, candleWidth * 1.15);
              return (
                <rect
                  key={`hl-${marker.id}`}
                  x={sx - bandW / 2}
                  y={padTop}
                  width={bandW}
                  height={plotH}
                  fill={skipped ? '#F59E0B' : isBuy ? '#10B981' : '#EF4444'}
                  opacity={isTriggerBar ? 0.11 : skipped ? 0.045 : 0.055}
                  rx="1.5"
                />
              );
            })}

            {/* Support/Resistance Context Bands when no pattern overlay is active */}
            {!activePattern && analysis?.supportLevel && analysis?.resistanceLevel && (
              <g opacity="0.55">
                <line
                  x1={padLeft}
                  y1={yForPrice(analysis.resistanceLevel)}
                  x2={width - padRight}
                  y2={yForPrice(analysis.resistanceLevel)}
                  stroke="#38BDF8"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
                <line
                  x1={padLeft}
                  y1={yForPrice(analysis.supportLevel)}
                  x2={width - padRight}
                  y2={yForPrice(analysis.supportLevel)}
                  stroke="#F59E0B"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
              </g>
            )}

            {/* Subtle shaded channel body between active pattern Support & Resistance */}
            {patternOverlay?.zone && (
              <polygon
                points={patternOverlay.zone.pointsAttr}
                fill={patternOverlay.zone.fill}
                fillOpacity="0.065"
              />
            )}

            {/* Projected SL & Pattern Target Horizontal Lines */}
            {projVisible && projSl && projTp && (
              <g opacity={hasNearOpenPosition ? 0.42 : 0.85}>
                <line
                  x1={padLeft}
                  y1={yForPrice(projTp)}
                  x2={width - padRight}
                  y2={yForPrice(projTp)}
                  stroke="#34D399"
                  strokeWidth="1.1"
                  strokeDasharray="5 4"
                />
                <line
                  x1={padLeft}
                  y1={yForPrice(projSl)}
                  x2={width - padRight}
                  y2={yForPrice(projSl)}
                  stroke="#FB923C"
                  strokeWidth="1.1"
                  strokeDasharray="5 4"
                />
              </g>
            )}

            {/* Active Position TP / Entry / SL Lines */}
            {btcPositions.map((pos) => {
              const yEntry = yForPrice(pos.entryPrice);
              const yTp = pos.tpPrice > 0 ? yForPrice(pos.tpPrice) : null;
              const ySl = pos.slPrice > 0 ? yForPrice(pos.slPrice) : null;
              return (
                <g key={`lines-${pos.id}`}>
                  {yTp !== null && (
                    <line x1={padLeft} y1={yTp} x2={width - padRight} y2={yTp} stroke="#10B981" strokeWidth="1.25" />
                  )}
                  <line x1={padLeft} y1={yEntry} x2={width - padRight} y2={yEntry} stroke="#3B82F6" strokeWidth="1.25" strokeDasharray="4 3" />
                  {ySl !== null && (
                    <line x1={padLeft} y1={ySl} x2={width - padRight} y2={ySl} stroke="#EA580C" strokeWidth="1.25" />
                  )}
                </g>
              );
            })}

            {/* Candlesticks */}
            {viewData.slice.map((c, i) => {
              const x = xForIndex(i);
              const isUp = c.close >= c.open;
              const color = isUp ? '#10B981' : '#EF4444';
              const yHigh = yForPrice(c.high);
              const yLow = yForPrice(c.low);
              const yOpen = yForPrice(c.open);
              const yClose = yForPrice(c.close);
              const bodyTop = Math.min(yOpen, yClose);
              const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
              const isHovered = hoverIdx === i;

              return (
                <g key={c.time} opacity={isHovered ? 1 : 0.94}>
                  <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth={isHovered ? '1.6' : '1.2'} />
                  <rect
                    x={x - candleWidth / 2}
                    y={bodyTop}
                    width={candleWidth}
                    height={bodyHeight}
                    fill={color}
                    stroke={isHovered ? '#F8FAFC' : undefined}
                    strokeWidth={isHovered ? '0.8' : undefined}
                    rx="0.8"
                  />
                </g>
              );
            })}

            {/* Active Pattern Geometry Lines (with dark contrast halo so lines pop crisply over candles) */}
            {patternOverlay && (
              <g>
                {patternOverlay.placedLines.map((ln, idx) => {
                  const st = lineStrokeForKind(ln.kind);
                  return (
                    <g key={`pat-ln-${idx}`}>
                      <line
                        x1={ln.x1}
                        y1={ln.y1}
                        x2={ln.x2}
                        y2={ln.y2}
                        stroke="#090D14"
                        strokeWidth={st.width + 2.8}
                        strokeLinecap="round"
                        opacity="0.78"
                      />
                      <line
                        x1={ln.x1}
                        y1={ln.y1}
                        x2={ln.x2}
                        y2={ln.y2}
                        stroke={st.stroke}
                        strokeWidth={st.width}
                        strokeDasharray={st.dash}
                        strokeLinecap="round"
                        opacity="0.96"
                      />
                      {ln.isProjectionEndpoint && (
                        <g>
                          <circle
                            cx={ln.x2}
                            cy={ln.y2}
                            r="5.5"
                            fill={st.stroke}
                            fillOpacity="0.18"
                            stroke={st.stroke}
                            strokeWidth="1.1"
                          />
                          <circle cx={ln.x2} cy={ln.y2} r="2.1" fill={st.stroke} />
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Signal next-bar entry dots */}
            {signalRenderData.items.map(({ marker, entryIdx, skipped }) => {
              if (entryIdx === null || skipped) return null;
              const ex = xForIndex(entryIdx);
              const ey = yForPrice(marker.entryPrice);
              return (
                <g key={`sig-e-${marker.id}`}>
                  <line
                    x1={ex - candleWidth * 0.9}
                    y1={ey}
                    x2={ex + candleWidth * 1.3}
                    y2={ey}
                    stroke="#60A5FA"
                    strokeWidth="1.6"
                  />
                  <circle cx={ex} cy={ey} r="3.2" fill="#3B82F6" stroke="#EFF6FF" strokeWidth="1" />
                </g>
              );
            })}

            {/* Live Price Dashed Horizontal Line */}
            {analysis && (
              <line
                x1={padLeft}
                y1={liveLineY}
                x2={width - padRight}
                y2={liveLineY}
                stroke={liveColor}
                strokeWidth="1"
                strokeDasharray="2 2"
              />
            )}

            {/* Hover Crosshair (Vertical + Horizontal) */}
            {hoverIdx !== null && inspectedCandle && (
              <g pointerEvents="none">
                <line
                  x1={xForIndex(hoverIdx)}
                  y1={padTop}
                  x2={xForIndex(hoverIdx)}
                  y2={priceHeight - padBottom}
                  stroke="#475569"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <line
                  x1={padLeft}
                  y1={yForPrice(inspectedCandle.close)}
                  x2={width - padRight}
                  y2={yForPrice(inspectedCandle.close)}
                  stroke="#334155"
                  strokeWidth="0.9"
                  strokeDasharray="3 3"
                />
              </g>
            )}
          </g>

          {/* Left-edge De-overlapped Horizontal Line Labels */}
          {projVisible && projSl && projTp && !hasNearOpenPosition && (() => {
            const tpBoxY = leftLabelPositions.get('proj-tp') ?? yForPrice(projTp) - 10;
            const slBoxY = leftLabelPositions.get('proj-sl') ?? yForPrice(projSl) - 10;
            const tpTxt = eff.useDistanceTpEnabled
              ? `Target ${projSide} (+$${eff.tpDistanceUsd.toFixed(0)} Jarak) · Lot ${(projLot ?? 0.5).toFixed(2)}`
              : `Target ${projSide}${activePattern ? ` (${activePattern.patternName})` : ''} · Lot ${(projLot ?? 0.5).toFixed(2)}`;
            const slTxt = eff.useDistanceSlEnabled
              ? `SL Jarak ${projSide} (-$${eff.slDistanceUsd.toFixed(0)})`
              : `SL Struktur ${projSide} (Buf $${eff.slBufferUsd.toFixed(1)})`;
            const tpW = Math.min(plotW * 0.48, tpTxt.length * 5.6 + 10);
            const slW = Math.min(plotW * 0.48, slTxt.length * 5.6 + 10);
            return (
              <g pointerEvents="none">
                <rect x={padLeft + 6} y={tpBoxY} width={tpW} height={14} rx={3} fill="#090D14" fillOpacity="0.86" stroke="#10B981" strokeOpacity="0.35" strokeWidth="0.7" />
                <text x={padLeft + 11} y={tpBoxY + 10} fill="#34D399" fontSize="9" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                  {tpTxt}
                </text>
                <rect x={padLeft + 6} y={slBoxY} width={slW} height={14} rx={3} fill="#090D14" fillOpacity="0.86" stroke="#EA580C" strokeOpacity="0.35" strokeWidth="0.7" />
                <text x={padLeft + 11} y={slBoxY + 10} fill="#FB923C" fontSize="9" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                  {slTxt}
                </text>
              </g>
            );
          })()}

          {btcPositions.map((pos) => {
            const tpUsd = pos.tpPrice > 0 ? Math.abs(pos.tpPrice - pos.entryPrice) * pos.lotSize : 0;
            const slSignedUsd =
              pos.slPrice > 0
                ? pos.side === 'BUY'
                  ? (pos.slPrice - pos.entryPrice) * pos.lotSize
                  : (pos.entryPrice - pos.slPrice) * pos.lotSize
                : 0;
            const entryUsdSign = pos.unrealizedPnlUsd >= 0 ? '+' : '-';
            const entryUsdAbs = Math.abs(pos.unrealizedPnlUsd).toFixed(2);
            const slUsdSign = slSignedUsd >= 0 ? '+' : '-';
            const slUsdAbs = Math.abs(slSignedUsd).toFixed(2);

            const entryTxt = `ENTRY${pos.entryOrderNumber ? ` #${pos.entryOrderNumber}` : ''} ${pos.side} ${pos.lotSize.toFixed(2)}, ${entryUsdSign}$${entryUsdAbs} USD`;
            const tpTxt = `TP${pos.patternName ? ` (${pos.patternName})` : ''}, +$${tpUsd.toFixed(2)} USD`;
            const slTxt = `SL Struktur, ${slUsdSign}$${slUsdAbs} USD`;

            const entryBoxY = leftLabelPositions.get(`pos-entry-${pos.id}`) ?? yForPrice(pos.entryPrice) - 10;
            const tpBoxY = pos.tpPrice > 0 ? (leftLabelPositions.get(`pos-tp-${pos.id}`) ?? yForPrice(pos.tpPrice) - 10) : 0;
            const slBoxY = pos.slPrice > 0 ? (leftLabelPositions.get(`pos-sl-${pos.id}`) ?? yForPrice(pos.slPrice) - 10) : 0;

            return (
              <g key={`lbl-${pos.id}`} pointerEvents="none">
                {pos.tpPrice > 0 && (
                  <>
                    <rect x={padLeft + 6} y={tpBoxY} width={Math.min(plotW * 0.48, tpTxt.length * 5.8 + 10)} height={15} rx={3} fill="#090D14" fillOpacity="0.88" stroke="#10B981" strokeOpacity="0.4" strokeWidth="0.7" />
                    <text x={padLeft + 11} y={tpBoxY + 10.5} fill="#34D399" fontSize="9.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                      {tpTxt}
                    </text>
                  </>
                )}
                <rect x={padLeft + 6} y={entryBoxY} width={Math.min(plotW * 0.52, entryTxt.length * 5.8 + 10)} height={15} rx={3} fill="#090D14" fillOpacity="0.88" stroke="#3B82F6" strokeOpacity="0.45" strokeWidth="0.7" />
                <text x={padLeft + 11} y={entryBoxY + 10.5} fill="#60A5FA" fontSize="9.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                  {entryTxt}
                </text>
                {pos.slPrice > 0 && (
                  <>
                    <rect x={padLeft + 6} y={slBoxY} width={Math.min(plotW * 0.48, slTxt.length * 5.8 + 10)} height={15} rx={3} fill="#090D14" fillOpacity="0.88" stroke="#EA580C" strokeOpacity="0.45" strokeWidth="0.7" />
                    <text x={padLeft + 11} y={slBoxY + 10.5} fill="#FB923C" fontSize="9.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                      {slTxt}
                    </text>
                  </>
                )}
              </g>
            );
          })}

          {/* Signal Triangles & Conditional Crisp Labels */}
          {signalRenderData.items.map(({ marker, sx, sy, textY, isBuy, skipped }) => {
            const triPts = isBuy
              ? `${sx},${sy - 7} ${sx - 4.5},${sy} ${sx + 4.5},${sy}`
              : `${sx},${sy + 7} ${sx - 4.5},${sy} ${sx + 4.5},${sy}`;
            return (
              <g key={`sig-m-${marker.id}`} pointerEvents="none">
                <polygon
                  points={triPts}
                  fill={skipped ? '#F59E0B' : isBuy ? '#10B981' : '#EF4444'}
                  stroke="#0B0F17"
                  strokeWidth="0.9"
                />
                {showSignalText && (
                  <text
                    x={sx}
                    y={textY}
                    textAnchor="middle"
                    fill={skipped ? '#FBBF24' : isBuy ? '#34D399' : '#FB7185'}
                    fontSize="8.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                    stroke="#090D14"
                    strokeWidth="2.4"
                    paintOrder="stroke"
                  >
                    {skipped ? 'LIMIT' : marker.side}
                  </text>
                )}
              </g>
            );
          })}

          {/* Collision-Free Pattern Line Labels & Two-Ring Pivot Points */}
          {patternOverlay && (
            <g pointerEvents="none">
              {patternOverlay.placedLines.map((ln, idx) => {
                if (!ln.label || !ln.labelBox) return null;
                const st = lineStrokeForKind(ln.kind);
                const b = ln.labelBox;
                return (
                  <g key={`pat-ln-lbl-${idx}`}>
                    <rect
                      x={b.x}
                      y={b.y}
                      width={b.w}
                      height={b.h}
                      rx={3}
                      fill="#090D14"
                      fillOpacity="0.9"
                      stroke={st.stroke}
                      strokeOpacity="0.45"
                      strokeWidth="0.8"
                    />
                    <text
                      x={b.x + b.w / 2}
                      y={b.y + 10}
                      textAnchor="middle"
                      fill={st.stroke}
                      fontSize="8.5"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {ln.label}
                    </text>
                  </g>
                );
              })}

              {patternOverlay.placedPoints.map((pt, idx) => {
                const b = pt.box;
                const nearestX = Math.max(b.x, Math.min(b.x + b.w, pt.cx));
                const nearestY = Math.max(b.y, Math.min(b.y + b.h, pt.cy));
                return (
                  <g key={`pat-pt-${idx}`}>
                    {pt.displaced && (
                      <line
                        x1={pt.cx}
                        y1={pt.cy}
                        x2={nearestX}
                        y2={nearestY}
                        stroke="#A78BFA"
                        strokeWidth="1"
                        strokeDasharray="2 2"
                        opacity="0.55"
                      />
                    )}
                    <circle
                      cx={pt.cx}
                      cy={pt.cy}
                      r="6.8"
                      fill={pt.isFuture ? '#10B981' : '#A78BFA'}
                      fillOpacity="0.22"
                    />
                    <circle
                      cx={pt.cx}
                      cy={pt.cy}
                      r="3.8"
                      fill={pt.isFuture ? '#34D399' : '#C084FC'}
                      stroke="#090D14"
                      strokeWidth="1.4"
                    />
                    <rect
                      x={b.x}
                      y={b.y}
                      width={b.w}
                      height={b.h}
                      rx={3.5}
                      fill="#090D14"
                      fillOpacity="0.94"
                      stroke={pt.isFuture ? '#10B981' : '#8B5CF6'}
                      strokeWidth="0.9"
                    />
                    <text
                      x={b.x + b.w / 2}
                      y={b.y + 10.5}
                      textAnchor="middle"
                      fill={pt.isFuture ? '#A7F3D0' : '#EDE9FE'}
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          {/* De-overlapped Right-Axis Price Badges */}
          {projVisible && projSl && projTp && !hasNearOpenPosition && (() => {
            const tpBoxY = rightTagPositions.get('proj-tp') ?? yForPrice(projTp) - 8.5;
            const slBoxY = rightTagPositions.get('proj-sl') ?? yForPrice(projSl) - 8.5;
            return (
              <g pointerEvents="none">
                <rect x={width - padRight + 3} y={tpBoxY} width={79} height={17} rx={3} fill="#064E3B" stroke="#10B981" strokeWidth="0.9" />
                <text x={width - padRight + 8} y={tpBoxY + 12} fill="#6EE7B7" fontSize="9.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                  {projTp.toFixed(2)}
                </text>
                <rect x={width - padRight + 3} y={slBoxY} width={79} height={17} rx={3} fill="#431407" stroke="#EA580C" strokeWidth="0.9" />
                <text x={width - padRight + 8} y={slBoxY + 12} fill="#FDBA74" fontSize="9.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                  {projSl.toFixed(2)}
                </text>
              </g>
            );
          })()}

          {btcPositions.map((pos) => {
            const tpBoxY = pos.tpPrice > 0 ? (rightTagPositions.get(`pos-tp-${pos.id}`) ?? yForPrice(pos.tpPrice) - 9) : 0;
            const entryBoxY = rightTagPositions.get(`pos-entry-${pos.id}`) ?? yForPrice(pos.entryPrice) - 9;
            const slBoxY = pos.slPrice > 0 ? (rightTagPositions.get(`pos-sl-${pos.id}`) ?? yForPrice(pos.slPrice) - 9) : 0;
            return (
              <g key={`rtag-${pos.id}`} pointerEvents="none">
                {pos.tpPrice > 0 && (
                  <>
                    <rect x={width - padRight + 3} y={tpBoxY} width={79} height={18} rx={3} fill="#0B0F17" stroke="#10B981" strokeWidth="1.1" />
                    <text x={width - padRight + 8} y={tpBoxY + 12.5} fill="#34D399" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                      {pos.tpPrice.toFixed(2)}
                    </text>
                  </>
                )}
                <rect x={width - padRight + 3} y={entryBoxY} width={79} height={18} rx={3} fill="#0B0F17" stroke="#3B82F6" strokeWidth="1.1" />
                <text x={width - padRight + 8} y={entryBoxY + 12.5} fill="#93C5FD" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                  {pos.entryPrice.toFixed(2)}
                </text>
                {pos.slPrice > 0 && (
                  <>
                    <rect x={width - padRight + 3} y={slBoxY} width={79} height={18} rx={3} fill="#0B0F17" stroke="#EA580C" strokeWidth="1.1" />
                    <text x={width - padRight + 8} y={slBoxY + 12.5} fill="#FDBA74" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                      {pos.slPrice.toFixed(2)}
                    </text>
                  </>
                )}
              </g>
            );
          })}

          {analysis && (() => {
            const liveBoxY = rightTagPositions.get('live') ?? Math.max(padTop, Math.min(priceHeight - 38, liveLineY - 16));
            return (
              <g pointerEvents="none">
                <rect
                  x={width - padRight + 3}
                  y={liveBoxY}
                  width={79}
                  height={32}
                  rx={4}
                  fill={liveColor}
                />
                <text
                  x={width - padRight + 8}
                  y={liveBoxY + 13}
                  fill="#FFFFFF"
                  fontSize="10.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {analysis.price.toFixed(2)}
                </text>
                <text
                  x={width - padRight + 8}
                  y={liveBoxY + 26}
                  fill="#E2E8F0"
                  fontSize="9.5"
                  fontWeight="500"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {countdownText}
                </text>
              </g>
            );
          })()}
        </svg>
      </div>
    </section>
  );
};
