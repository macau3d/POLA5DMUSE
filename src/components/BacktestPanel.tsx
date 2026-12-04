import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Play } from 'lucide-react';
import {
  buildPatternZonePolygon,
  createTimeToX,
  getTimeframeSecondsSafe,
  resolvePatternAnnotations,
} from '../shared/chartOverlayUtils.ts';
import { formatUsdAmount, getEffectiveConfig, PATTERN_CATALOG } from '../shared/indicators.ts';
import type { BacktestResult, BotConfig, PatternId, PatternOverlayLine, SignalMarker } from '../shared/types.ts';

interface BacktestPanelProps {
  config: BotConfig;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onDisablePatterns?: (ids: PatternId[]) => Promise<void>;
}

type PatternSortMode = 'PNL_DESC' | 'PNL_ASC' | 'WR_DESC' | 'TRADES_DESC';

function formatAvgDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  if (sec < 60) return `${Math.round(sec)} dtk`;
  if (sec < 3600) return `${Math.round(sec / 60)} mnt`;
  return `${(sec / 3600).toFixed(1)} jam`;
}

type SliceWindow = 'LAST_120' | 'MID_120' | 'FIRST_120' | 'ALL' | 'FOCUS';

function lineStrokeForKind(kind: PatternOverlayLine['kind']): {
  stroke: string;
  width: string;
  dash?: string;
} {
  switch (kind) {
    case 'RESISTANCE':
      return { stroke: '#38BDF8', width: '1.4', dash: '4 3' };
    case 'SUPPORT':
      return { stroke: '#F59E0B', width: '1.4', dash: '4 3' };
    case 'PROJECTION':
      return { stroke: '#34D399', width: '1.3', dash: '5 3' };
    case 'TARGET_LINE':
      return { stroke: '#10B981', width: '1.4', dash: '3 3' };
    case 'PATTERN':
    default:
      return { stroke: '#A78BFA', width: '1.75' };
  }
}

export const BacktestPanel: React.FC<BacktestPanelProps> = ({ config, authFetch, onDisablePatterns }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [barsCount, setBarsCount] = useState<number>(3000);
  const [sliceWindow, setSliceWindow] = useState<SliceWindow>('LAST_120');
  const [focusSignalTime, setFocusSignalTime] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showAllPatternStats, setShowAllPatternStats] = useState<boolean>(false);
  const [patternSort, setPatternSort] = useState<PatternSortMode>('PNL_DESC');
  const [disablingLosers, setDisablingLosers] = useState(false);
  const chartSectionRef = useRef<HTMLElement | null>(null);

  const eff = getEffectiveConfig(config);

  const handleRunBacktest = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/backtest?timeframe=${eff.timeframe}&bars=${barsCount}`);
      if (!res.ok) throw new Error('Gagal menjalankan simulasi backtest');
      const data = (await res.json()) as BacktestResult;
      setResult(data);
      if (data.trades.length > 0) {
        setFocusSignalTime(data.trades[0].signalTime);
        setSliceWindow('FOCUS');
      } else {
        setFocusSignalTime(null);
        setSliceWindow('LAST_120');
      }
      setHoverIdx(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat backtest');
    } finally {
      setLoading(false);
    }
  };

  const handleJumpToSignal = (sigTime: number) => {
    setFocusSignalTime(sigTime);
    setSliceWindow('FOCUS');
    setHoverIdx(null);
    chartSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleExportCsv = () => {
    if (!result) return;
    const escapeText = (raw: string) => {
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const headers = [
      'Type',
      'No_Entry',
      'Pola_PDF',
      'Video_Ref',
      'Side',
      'SignalTime',
      'EntryTime',
      'ExitTime',
      'LotSize',
      'EntryPrice',
      'SLPrice',
      'TPPrice',
      'ExitPrice',
      'CommissionUSD',
      'PnlUSD',
      'Metode_Target',
      'Aturan_SL',
      'StatusOrReason',
    ];
    const rows: string[] = [headers.join(',')];
    for (let i = 0; i < result.trades.length; i++) {
      const t = result.trades[i];
      rows.push(
        [
          'TRADE',
          String(t.entryOrderNumber ?? result.trades.length - i),
          escapeText(t.patternName),
          escapeText(t.videoRef),
          t.side,
          new Date(t.signalTime * 1000).toISOString(),
          new Date(t.entryTime * 1000).toISOString(),
          new Date(t.exitTime * 1000).toISOString(),
          t.lotSize.toFixed(2),
          t.entryPrice.toFixed(2),
          t.slPrice.toFixed(2),
          t.tpPrice.toFixed(2),
          t.exitPrice.toFixed(2),
          (t.commissionUsd ?? 0).toFixed(2),
          t.pnlUsd.toFixed(2),
          escapeText(t.tpRule),
          escapeText(t.slRule),
          t.closeReason,
        ].join(',')
      );
    }
    for (const sk of result.skippedSignals) {
      rows.push(
        [
          'SKIPPED',
          '',
          escapeText(sk.patternName ?? '-'),
          escapeText(sk.videoRef ?? '-'),
          sk.side,
          new Date(sk.signalTime * 1000).toISOString(),
          '',
          '',
          '',
          sk.signalPrice.toFixed(2),
          '',
          '',
          '',
          '0.00',
          '0.00',
          '',
          '',
          escapeText(sk.reason),
        ].join(',')
      );
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backtest-${config.symbol}-${eff.timeframe}-pola-pdf-${result.candleCount}bars.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const focusedTrade = useMemo(() => {
    if (!result || focusSignalTime === null) return null;
    return result.trades.find((t) => t.signalTime === focusSignalTime) ?? null;
  }, [result, focusSignalTime]);

  // Backtest Strategy Candlestick Chart (Pattern Geometry Lines/Points, Signal Candles, Entry Price)
  const btChart = useMemo(() => {
    if (!result || result.candles.length === 0) return null;
    const total = result.candles.length;
    let start = 0;
    let end = total;
    if (sliceWindow === 'FOCUS' && focusSignalTime !== null) {
      const targetIdx = result.candles.findIndex((c) => c.time === focusSignalTime);
      if (targetIdx >= 0) {
        start = Math.max(0, targetIdx - 55);
        end = Math.min(total, start + 115);
        if (end - start < 115) start = Math.max(0, end - 115);
      } else {
        start = Math.max(0, total - 120);
      }
    } else if (sliceWindow === 'LAST_120') {
      start = Math.max(0, total - 120);
    } else if (sliceWindow === 'MID_120') {
      start = Math.max(0, Math.floor(total / 2) - 60);
      end = Math.min(total, start + 120);
    } else if (sliceWindow === 'FIRST_120') {
      start = Math.min(28, Math.max(0, total - 120));
      end = Math.min(total, start + 120);
      if (end - start < 40) start = 0;
    }

    const slice = result.candles.slice(start, end);
    const timeToIdx = new Map<number, number>();
    slice.forEach((c, idx) => timeToIdx.set(c.time, idx));
    const visibleMarkers: { marker: SignalMarker; sigIdx: number; entryIdx: number | null }[] = [];
    for (const m of result.signalMarkers) {
      const sigIdx = timeToIdx.get(m.signalTime);
      if (sigIdx === undefined) continue;
      visibleMarkers.push({
        marker: m,
        sigIdx,
        entryIdx: timeToIdx.get(m.entryTime) ?? null,
      });
    }

    let lo = Infinity;
    let hi = -Infinity;
    for (const c of slice) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
    }
    if (focusedTrade && sliceWindow === 'FOCUS') {
      for (const pt of focusedTrade.points ?? []) {
        if (Number.isFinite(pt.price) && pt.price > 0) {
          lo = Math.min(lo, pt.price);
          hi = Math.max(hi, pt.price);
        }
      }
      for (const ln of focusedTrade.lines ?? []) {
        if (Number.isFinite(ln.fromPrice) && ln.fromPrice > 0) {
          lo = Math.min(lo, ln.fromPrice);
          hi = Math.max(hi, ln.fromPrice);
        }
        if (Number.isFinite(ln.toPrice) && ln.toPrice > 0) {
          lo = Math.min(lo, ln.toPrice);
          hi = Math.max(hi, ln.toPrice);
        }
      }
      if (focusedTrade.slPrice > 0) {
        lo = Math.min(lo, focusedTrade.slPrice);
        hi = Math.max(hi, focusedTrade.slPrice);
      }
      if (focusedTrade.tpPrice > 0) {
        lo = Math.min(lo, focusedTrade.tpPrice);
        hi = Math.max(hi, focusedTrade.tpPrice);
      }
    }

    const span = Math.max(15, hi - lo);
    return {
      slice,
      visibleMarkers,
      minPrice: lo - span * 0.11,
      maxPrice: hi + span * 0.11,
    };
  }, [result, sliceWindow, focusSignalTime, focusedTrade]);

  const chartWidth = 920;
  const chartHeight = 320;
  const padLeft = 12;
  const padRight = 78;
  const padTop = 20;
  const padBottom = 32;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const eqWidth = 760;
  const eqHeight = 180;
  const eqPadX = 16;
  const eqPadY = 18;
  const eqPath = useMemo(() => {
    if (!result || result.equityCurve.length <= 1) return '';
    const pts = result.equityCurve;
    const lo = Math.min(...pts);
    const hi = Math.max(...pts);
    const span = Math.max(100, hi - lo);
    return pts
      .map((val, i) => {
        const x = eqPadX + (i / (pts.length - 1)) * (eqWidth - eqPadX * 2);
        const y = eqPadY + (1 - (val - lo) / span) * (eqHeight - eqPadY * 2);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [result]);

  const activeHoverIdx =
    btChart && hoverIdx !== null && hoverIdx < btChart.slice.length
      ? hoverIdx
      : btChart
      ? Math.max(0, btChart.slice.length - 1)
      : 0;
  const inspectedBar = btChart?.slice[activeHoverIdx];
  const hoveredSignal = btChart?.visibleMarkers.find(
    (m) => m.sigIdx === hoverIdx || m.entryIdx === hoverIdx
  );

  return (
    <div className="space-y-5">
      {/* Control Header */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            Backtest Historis {config.symbol} ({eff.timeframe.toUpperCase()} · {barsCount.toLocaleString('id-ID')} Candle / Multi-Hari)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola PDF (100 Workbook + 21 Video) · Window {eff.patternWindowBars} bar ·{' '}
            {eff.useVolumeFilter ? 'Volume Selektif ON' : 'Volume OFF'} · Buffer SL ${eff.slBufferUsd.toFixed(1)} ·{' '}
            {eff.lotMode === 'RANDOM'
              ? `Lot Random ${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}`
              : `Risiko ${eff.riskPercentPerTrade}% modal`}{' '}
            ·{' '}
            {eff.enforceDailyLimit
              ? `Maks ${eff.maxTradesPerDay} trade/hari (${eff.tradingTimezone})`
              : 'Mode Jalan Terus (Tanpa batas)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
            {[500, 1500, 3000, 5000].map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBarsCount(b)}
                className={`px-2 py-1 rounded-md font-mono-tabular cursor-pointer transition-colors ${
                  barsCount === b ? 'bg-slate-800 text-amber-300 font-semibold' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {b}
              </button>
            ))}
          </div>
          {result && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-800 hover:border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor CSV
            </button>
          )}
          <button
            type="button"
            onClick={handleRunBacktest}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {loading ? 'Mensimulasikan...' : 'Jalankan Backtest'}
          </button>
        </div>
      </section>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-xs text-rose-300">
          {error}
        </div>
      )}

      {!result ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl py-12 px-6 text-center">
          <p className="text-sm font-medium text-slate-200">
            Siap Menguji Strategi {PATTERN_CATALOG.length} Pola Chart PDF ({eff.enabledPatterns.length} Aktif)
          </p>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl mx-auto">
            Pilih rentang candle (500 s/d 5.000 bar {eff.timeframe.toUpperCase()}) lalu klik <strong>Jalankan Backtest</strong> untuk mengevaluasi seluruh {PATTERN_CATALOG.length} pola (100 Workbook Teknikal: Chart Pattern, Candlestick, Harmonik, Wave/Swing, &amp; Wyckoff + 17 Pola Strategi 21 Video).
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Net Profit Simulasi</div>
              <div className={`text-xl font-semibold font-mono-tabular mt-1 ${result.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {formatUsdAmount(result.netPnlUsd, true)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                ROI {result.roiPct >= 0 ? '+' : ''}{result.roiPct.toFixed(2)}%
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Win Rate Backtest</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-100 mt-1">
                {result.winRate.toFixed(1)}%
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                {result.wins} Win · {result.losses} Loss ({result.totalTrades} Trade)
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Profit Factor</div>
              <div className="text-xl font-semibold font-mono-tabular text-amber-400 mt-1">
                {result.profitFactor.toFixed(2)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                {result.candleCount} candle · {result.skippedSignals.length} sinyal diabaikan
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Max Drawdown</div>
              <div className="text-xl font-semibold font-mono-tabular text-rose-400 mt-1">
                -{formatUsdAmount(Math.abs(result.maxDrawdownUsd))}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                {result.maxDrawdownPct.toFixed(2)}% puncak ekuitas
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Expectancy / Trade</div>
              <div className={`text-xl font-semibold font-mono-tabular mt-1 ${result.expectancyUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {formatUsdAmount(result.expectancyUsd, true)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                Rata-rata bersih per transaksi
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Avg R-Multiple</div>
              <div className={`text-xl font-semibold font-mono-tabular mt-1 ${result.avgRMultiple >= 0 ? 'text-sky-400' : 'text-rose-400'}`}>
                {result.avgRMultiple >= 0 ? '+' : ''}{result.avgRMultiple.toFixed(2)}R
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                Rasio realisasi terhadap risiko
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Max Loss Beruntun</div>
              <div className="text-xl font-semibold font-mono-tabular text-amber-300 mt-1">
                {result.maxConsecutiveLosses}x
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                Batas pause: {eff.enforceConsecutiveLossStop ? `${eff.maxConsecutiveLosses}x` : 'Nonaktif'}
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Rata-rata Durasi</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-100 mt-1">
                {formatAvgDuration(result.avgDurationSec)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                Timeframe {eff.timeframe.toUpperCase()}
              </div>
            </div>
          </div>

          {/* Per-Pattern Breakdown Grid */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-slate-100">
                  Ringkasan Per Pola ({PATTERN_CATALOG.length} Pola PDF · 100 Workbook + 21 Video)
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Performa historis tiap pola lengkap dengan expectancy, rata-rata R, dan opsi nonaktifkan pola merugi.
                </p>
              </div>
              {(() => {
                const activeCount = result.patternStats.filter((ps) => ps.trades > 0).length;
                const losingIds = result.patternStats
                  .filter((ps) => ps.trades > 0 && ps.netPnlUsd < 0 && eff.enabledPatterns.includes(ps.patternId))
                  .map((ps) => ps.patternId);
                const canDisableLosers =
                  Boolean(onDisablePatterns) &&
                  losingIds.length > 0 &&
                  eff.enabledPatterns.length - losingIds.length >= 1;
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={patternSort}
                      onChange={(e) => setPatternSort(e.target.value as PatternSortMode)}
                      className="px-2.5 py-1 text-xs bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-amber-500 cursor-pointer"
                    >
                      <option value="PNL_DESC">Urut: PnL Tertinggi</option>
                      <option value="PNL_ASC">Urut: PnL Terendah</option>
                      <option value="WR_DESC">Urut: Win Rate</option>
                      <option value="TRADES_DESC">Urut: Jumlah Trade</option>
                    </select>
                    {canDisableLosers && (
                      <button
                        type="button"
                        disabled={disablingLosers}
                        onClick={async () => {
                          if (!onDisablePatterns) return;
                          setDisablingLosers(true);
                          try {
                            await onDisablePatterns(losingIds);
                          } finally {
                            setDisablingLosers(false);
                          }
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/35 hover:bg-rose-500/20 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        {disablingLosers ? 'Menyimpan...' : `Nonaktifkan ${losingIds.length} Pola Merugi`}
                      </button>
                    )}
                    {activeCount > 0 && activeCount < result.patternStats.length && (
                      <button
                        type="button"
                        onClick={() => setShowAllPatternStats((prev) => !prev)}
                        className="px-2.5 py-1 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        {showAllPatternStats
                          ? `Hanya Ada Trade (${activeCount})`
                          : `Tampilkan Semua (${result.patternStats.length})`}
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 max-h-80 overflow-y-auto pr-1">
              {(() => {
                const traded = result.patternStats.filter((ps) => ps.trades > 0);
                const baseList = showAllPatternStats || traded.length === 0 ? result.patternStats : traded;
                const list = [...baseList].sort((a, b) => {
                  if (patternSort === 'PNL_ASC') return a.netPnlUsd - b.netPnlUsd;
                  if (patternSort === 'WR_DESC') {
                    const wrA = a.trades > 0 ? a.wins / a.trades : -1;
                    const wrB = b.trades > 0 ? b.wins / b.trades : -1;
                    return wrB - wrA || b.netPnlUsd - a.netPnlUsd;
                  }
                  if (patternSort === 'TRADES_DESC') return b.trades - a.trades || b.netPnlUsd - a.netPnlUsd;
                  return b.netPnlUsd - a.netPnlUsd;
                });
                return list.map((ps) => {
                  const wr = ps.trades > 0 ? ((ps.wins / ps.trades) * 100).toFixed(0) : '0';
                  const labelBias = ps.bias ?? ps.direction;
                  const biasColor =
                    labelBias === 'BUY' ? 'text-emerald-400' : labelBias === 'SELL' ? 'text-rose-400' : 'text-sky-400';
                  return (
                    <div
                      key={ps.patternId}
                      className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {ps.patternName}
                        </span>
                        <span className={`text-[10px] font-mono-tabular font-semibold ${biasColor}`}>
                          {labelBias}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                        <span className="text-slate-400 truncate">{ps.videoRef}</span>
                        <span className="text-slate-300 shrink-0">
                          {ps.trades}x · WR {wr}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs font-mono-tabular">
                        <span className={`font-semibold ${ps.netPnlUsd > 0 ? 'text-emerald-400' : ps.netPnlUsd < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                          {formatUsdAmount(ps.netPnlUsd, true)}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          Exp {formatUsdAmount(ps.expectancyUsd ?? 0, true)} · {(ps.avgRMultiple ?? 0) >= 0 ? '+' : ''}{(ps.avgRMultiple ?? 0).toFixed(2)}R
                        </span>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </section>

          {/* Interactive Strategy Chart on Backtest Candles */}
          {btChart && btChart.slice.length > 0 && (
            <section ref={chartSectionRef} className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Grafik Simulasi Pola PDF: Garis Struktur, Titik Pola &amp; Harga Entry
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
                    {inspectedBar && (
                      <>
                        {new Date(inspectedBar.time * 1000).toLocaleString('id-ID', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        · O {inspectedBar.open.toFixed(2)} · H {inspectedBar.high.toFixed(2)} · L {inspectedBar.low.toFixed(2)} · C {inspectedBar.close.toFixed(2)}
                      </>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
                  {focusSignalTime !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setSliceWindow('FOCUS');
                        setHoverIdx(null);
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                        sliceWindow === 'FOCUS' ? 'bg-sky-400 text-slate-950 font-semibold' : 'text-sky-400 hover:text-sky-300'
                      }`}
                    >
                      Fokus Trade
                    </button>
                  )}
                  {(
                    [
                      { id: 'FIRST_120', label: '120 Awal' },
                      { id: 'MID_120', label: 'Tengah' },
                      { id: 'LAST_120', label: '120 Terakhir' },
                      { id: 'ALL', label: `Semua (${result.candles.length})` },
                    ] as { id: SliceWindow; label: string }[]
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSliceWindow(item.id);
                        setHoverIdx(null);
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                        sliceWindow === item.id ? 'bg-amber-400 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2 border-b border-slate-800/70 bg-[#0E1420] text-xs font-mono-tabular">
                <div className="flex flex-wrap items-center gap-4">
                  {focusedTrade && sliceWindow === 'FOCUS' ? (
                    <>
                      <span className="text-violet-300 font-sans font-semibold">
                        Fokus: {focusedTrade.patternName} ({focusedTrade.videoRef})
                      </span>
                      <span className="text-emerald-400">TP: {focusedTrade.tpPrice.toFixed(2)}</span>
                      <span className="text-rose-400">SL: {focusedTrade.slPrice.toFixed(2)}</span>
                    </>
                  ) : (
                    <span className="text-slate-400 font-sans">
                      Klik baris di Daftar Trade di bawah untuk melihat geometri pola &amp; target klip pada grafik.
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 font-sans">
                  ▲▼ Pemicu Pola · <span className="text-blue-400">● Entry Open +1</span> ·{' '}
                  <span className="text-amber-300">LIMIT = Diabaikan</span>
                </div>
              </div>

              {hoveredSignal && (
                <div className="px-5 py-1.5 bg-[#0B1220] border-b border-slate-800/80 text-[11px] font-mono-tabular flex flex-wrap items-center justify-between gap-2">
                  <span className={hoveredSignal.marker.side === 'BUY' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {hoveredSignal.marker.patternName} ({hoveredSignal.marker.videoRef}) · {hoveredSignal.marker.side} (
                    {hoveredSignal.marker.status === 'EXECUTED' ? 'Dieksekusi' : hoveredSignal.marker.reason})
                  </span>
                  <span className="text-slate-300">
                    Entry Open: {hoveredSignal.marker.entryPrice.toFixed(2)} · SL: {hoveredSignal.marker.slPrice.toFixed(2)} · TP: {hoveredSignal.marker.tpPrice.toFixed(2)}
                  </span>
                </div>
              )}

              <svg
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                className="w-full h-auto block select-none"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = ((e.clientX - rect.left) / rect.width) * chartWidth;
                  const idx = Math.floor(((relX - padLeft) / plotW) * btChart.slice.length);
                  if (idx >= 0 && idx < btChart.slice.length) {
                    setHoverIdx(idx);
                  }
                }}
              >
                {(() => {
                  const tfSec = getTimeframeSecondsSafe(eff.timeframe);
                  const count = Math.max(1, btChart.slice.length);
                  const cw = Math.max(1.2, Math.min(7, (plotW / count) * 0.62));
                  const { timeToX: timeX, xForIndex: xFor } = createTimeToX({
                    candles: btChart.slice,
                    padLeft,
                    plotW,
                    totalSlots: count,
                    timeframeSec: tfSec,
                  });
                  const yFor = (p: number) => {
                    const ratio = (p - btChart.minPrice) / Math.max(0.01, btChart.maxPrice - btChart.minPrice);
                    return padTop + plotH - ratio * plotH;
                  };

                  const ticks = [0, 0.25, 0.5, 0.75, 1].map(
                    (f) => btChart.minPrice + (btChart.maxPrice - btChart.minPrice) * f
                  );

                  const focusOverlay =
                    focusedTrade && sliceWindow === 'FOCUS'
                      ? (() => {
                          const lines = focusedTrade.lines ?? [];
                          const points = focusedTrade.points ?? [];
                          const zone = buildPatternZonePolygon(
                            lines,
                            timeX,
                            yFor,
                            focusedTrade.side
                          );
                          const { placedPoints, placedLines } = resolvePatternAnnotations({
                            lines,
                            points,
                            candles: btChart.slice,
                            timeToX: timeX,
                            yForPrice: yFor,
                            bounds: {
                              left: padLeft + 4,
                              right: chartWidth - padRight - 4,
                              top: padTop + 4,
                              bottom: chartHeight - padBottom - 4,
                            },
                            minLineLenForLabel: 46,
                          });
                          return { zone, placedPoints, placedLines };
                        })()
                      : null;

                  return (
                    <>
                      <defs>
                        <clipPath id="bt-plot-clip">
                          <rect x={padLeft} y={padTop} width={plotW} height={plotH} rx="2" />
                        </clipPath>
                      </defs>

                      {ticks.map((t, idx) => {
                        const y = yFor(t);
                        return (
                          <g key={idx}>
                            <line x1={padLeft} y1={y} x2={chartWidth - padRight} y2={y} stroke="#1E293B" strokeDasharray="2 4" />
                            <text x={chartWidth - padRight + 6} y={y + 3.5} fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
                              {t.toFixed(1)}
                            </text>
                          </g>
                        );
                      })}

                      <g clipPath="url(#bt-plot-clip)">
                        {/* Focused trade SL / TP lines */}
                        {focusedTrade && sliceWindow === 'FOCUS' && (
                          <g opacity="0.85">
                            <line
                              x1={padLeft}
                              y1={yFor(focusedTrade.tpPrice)}
                              x2={chartWidth - padRight}
                              y2={yFor(focusedTrade.tpPrice)}
                              stroke="#10B981"
                              strokeWidth="1.15"
                              strokeDasharray="5 3"
                            />
                            <line
                              x1={padLeft}
                              y1={yFor(focusedTrade.slPrice)}
                              x2={chartWidth - padRight}
                              y2={yFor(focusedTrade.slPrice)}
                              stroke="#EA580C"
                              strokeWidth="1.15"
                              strokeDasharray="5 3"
                            />
                          </g>
                        )}

                        {/* Highlight signal candles */}
                        {btChart.visibleMarkers.map(({ marker, sigIdx }) => {
                          const isFocused = focusSignalTime === marker.signalTime && sliceWindow === 'FOCUS';
                          return (
                            <rect
                              key={`hl-${marker.id}`}
                              x={xFor(sigIdx) - Math.max(2.5, cw * 0.65)}
                              y={padTop}
                              width={Math.max(5, cw * 1.3)}
                              height={plotH}
                              fill={isFocused ? '#38BDF8' : marker.status !== 'EXECUTED' ? '#F59E0B' : marker.side === 'BUY' ? '#10B981' : '#EF4444'}
                              opacity={isFocused ? 0.18 : marker.status !== 'EXECUTED' ? 0.05 : 0.07}
                              rx="1.5"
                            />
                          );
                        })}

                        {focusOverlay?.zone && (
                          <polygon
                            points={focusOverlay.zone.pointsAttr}
                            fill={focusOverlay.zone.fill}
                            fillOpacity="0.065"
                          />
                        )}

                        {/* Candles */}
                        {btChart.slice.map((c, i) => {
                          const x = xFor(i);
                          const isUp = c.close >= c.open;
                          const col = isUp ? '#10B981' : '#EF4444';
                          const yH = yFor(c.high);
                          const yL = yFor(c.low);
                          const yO = yFor(c.open);
                          const yC = yFor(c.close);
                          return (
                            <g key={c.time}>
                              <line x1={x} y1={yH} x2={x} y2={yL} stroke={col} strokeWidth="1" />
                              <rect
                                x={x - cw / 2}
                                y={Math.min(yO, yC)}
                                width={cw}
                                height={Math.max(1.2, Math.abs(yC - yO))}
                                fill={col}
                              />
                            </g>
                          );
                        })}

                        {/* Focused trade clipped pattern geometry lines with dark halo */}
                        {focusOverlay && (
                          <g>
                            {focusOverlay.placedLines.map((ln, idx) => {
                              const st = lineStrokeForKind(ln.kind);
                              return (
                                <g key={`bt-ln-${idx}`}>
                                  <line
                                    x1={ln.x1}
                                    y1={ln.y1}
                                    x2={ln.x2}
                                    y2={ln.y2}
                                    stroke="#090D14"
                                    strokeWidth={Number(st.width) + 2.4}
                                    strokeLinecap="round"
                                    opacity="0.75"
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
                                    opacity="0.95"
                                  />
                                </g>
                              );
                            })}
                          </g>
                        )}
                      </g>

                      {/* Collision-free point & line labels outside clip */}
                      {focusOverlay && (
                        <g pointerEvents="none">
                          {focusOverlay.placedLines.map((ln, idx) => {
                            if (!ln.label || !ln.labelBox) return null;
                            const st = lineStrokeForKind(ln.kind);
                            const b = ln.labelBox;
                            return (
                              <g key={`bt-ln-lbl-${idx}`}>
                                <rect
                                  x={b.x}
                                  y={b.y}
                                  width={b.w}
                                  height={b.h}
                                  rx={3}
                                  fill="#090D14"
                                  fillOpacity="0.9"
                                  stroke={st.stroke}
                                  strokeOpacity="0.4"
                                  strokeWidth="0.75"
                                />
                                <text
                                  x={b.x + b.w / 2}
                                  y={b.y + 10}
                                  textAnchor="middle"
                                  fill={st.stroke}
                                  fontSize="8"
                                  fontWeight="600"
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  {ln.label}
                                </text>
                              </g>
                            );
                          })}
                          {focusOverlay.placedPoints.map((pt, idx) => {
                            const b = pt.box;
                            const nearestX = Math.max(b.x, Math.min(b.x + b.w, pt.cx));
                            const nearestY = Math.max(b.y, Math.min(b.y + b.h, pt.cy));
                            return (
                              <g key={`bt-pt-${idx}`}>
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
                                <circle cx={pt.cx} cy={pt.cy} r="5.5" fill="#A78BFA" fillOpacity="0.2" />
                                <circle cx={pt.cx} cy={pt.cy} r="3.2" fill="#C084FC" stroke="#090D14" strokeWidth="1.2" />
                                <rect
                                  x={b.x}
                                  y={b.y}
                                  width={b.w}
                                  height={b.h}
                                  rx={3}
                                  fill="#090D14"
                                  fillOpacity="0.92"
                                  stroke="#8B5CF6"
                                  strokeWidth="0.8"
                                />
                                <text
                                  x={b.x + b.w / 2}
                                  y={b.y + 10.5}
                                  textAnchor="middle"
                                  fill="#EDE9FE"
                                  fontSize="8"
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

                      {/* Signal Triangles & Next-Bar Entry Dots */}
                      {btChart.visibleMarkers.map(({ marker, sigIdx, entryIdx }) => {
                        const sx = xFor(sigIdx);
                        const bar = btChart.slice[sigIdx];
                        const isBuy = marker.side === 'BUY';
                        const skipped = marker.status !== 'EXECUTED';
                        const sy = isBuy ? yFor(bar.low) + 11 : yFor(bar.high) - 11;
                        const pts = isBuy
                          ? `${sx},${sy - 6} ${sx - 4},${sy} ${sx + 4},${sy}`
                          : `${sx},${sy + 6} ${sx - 4},${sy} ${sx + 4},${sy}`;
                        return (
                          <g key={`bt-m-${marker.id}`}>
                            <polygon
                              points={pts}
                              fill={skipped ? '#F59E0B' : isBuy ? '#10B981' : '#EF4444'}
                              stroke="#0B0F17"
                              strokeWidth="0.8"
                            />
                            {entryIdx !== null && !skipped && (
                              <g>
                                <line
                                  x1={xFor(entryIdx) - Math.max(4, cw)}
                                  y1={yFor(marker.entryPrice)}
                                  x2={xFor(entryIdx) + Math.max(6, cw * 1.4)}
                                  y2={yFor(marker.entryPrice)}
                                  stroke="#60A5FA"
                                  strokeWidth="1.5"
                                />
                                <circle
                                  cx={xFor(entryIdx)}
                                  cy={yFor(marker.entryPrice)}
                                  r="3"
                                  fill="#3B82F6"
                                  stroke="#EFF6FF"
                                  strokeWidth="0.9"
                                />
                              </g>
                            )}
                          </g>
                        );
                      })}

                      {hoverIdx !== null && inspectedBar && (
                        <line
                          x1={xFor(hoverIdx)}
                          y1={padTop}
                          x2={xFor(hoverIdx)}
                          y2={chartHeight - padBottom}
                          stroke="#475569"
                          strokeDasharray="3 3"
                        />
                      )}
                    </>
                  );
                })()}
              </svg>
            </section>
          )}

          {/* Equity Curve */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-sm font-semibold text-slate-100">
                  Kurva Ekuitas Simulasi Backtest ({result.symbol ?? config.symbol} · USD)
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  {new Date(result.startTime * 1000).toLocaleString('id-ID')} — {new Date(result.endTime * 1000).toLocaleString('id-ID')}
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-slate-400">
                Saldo Akhir: <strong className="text-slate-100">{formatUsdAmount(result.finalBalanceUsd)} USD</strong>
              </span>
            </div>
            {result.equityCurve.length > 1 ? (
              <svg viewBox={`0 0 ${eqWidth} ${eqHeight}`} className="w-full h-44">
                <line x1={eqPadX} y1={eqHeight / 2} x2={eqWidth - eqPadX} y2={eqHeight / 2} stroke="#1E293B" strokeDasharray="3 3" />
                <path d={eqPath} fill="none" stroke={result.netPnlUsd >= 0 ? '#10B981' : '#EF4444'} strokeWidth="2.2" />
              </svg>
            ) : (
              <div className="h-32 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                Belum ada trade pola PDF yang terpicu pada rentang candle ini — coba perluas ke 3.000 atau 5.000 bar.
              </div>
            )}
          </section>

          {/* Executed Trades Table */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800">
              <h4 className="text-sm font-semibold text-slate-100">
                Daftar Simulasi Trade Backtest ({result.trades.length})
              </h4>
            </div>
            {result.trades.length === 0 ? (
              <div className="py-8 px-5 text-center text-xs text-slate-500">
                Belum ada sinyal pola PDF yang terpicu pada rentang candle ini.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400 text-left">
                      <th className="py-2.5 px-4 font-medium">No. Entry</th>
                      <th className="py-2.5 px-3 font-medium">Pola PDF</th>
                      <th className="py-2.5 px-3 font-medium">Arah</th>
                      <th className="py-2.5 px-3 font-medium">Jam Entry (Open +1)</th>
                      <th className="py-2.5 px-3 font-medium text-right">
                        Lot ({eff.lotMode === 'RANDOM' ? 'Random' : `${eff.riskPercentPerTrade}%`})
                      </th>
                      <th className="py-2.5 px-3 font-medium text-right">Entry</th>
                      <th className="py-2.5 px-3 font-medium text-right">SL Struktur</th>
                      <th className="py-2.5 px-3 font-medium text-right">TP Klip</th>
                      <th className="py-2.5 px-3 font-medium text-right">Exit</th>
                      <th className="py-2.5 px-3 font-medium text-right">Komisi</th>
                      <th className="py-2.5 px-3 font-medium text-right">PnL (USD)</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono-tabular">
                    {result.trades.map((t, idx) => {
                      const entryNo = t.entryOrderNumber ?? result.trades.length - idx;
                      return (
                        <tr
                          key={t.id}
                          onClick={() => handleJumpToSignal(t.signalTime)}
                          title="Klik untuk melihat pola geometri & candle sinyal ini pada grafik simulasi"
                          className={`cursor-pointer transition-colors ${
                            focusSignalTime === t.signalTime && sliceWindow === 'FOCUS'
                              ? 'bg-sky-500/10'
                              : 'hover:bg-slate-800/35'
                          }`}
                        >
                          <td className="py-2.5 px-4 text-amber-300 font-semibold whitespace-nowrap">
                            Entry #{entryNo}
                          </td>
                          <td className="py-2.5 px-3 font-sans whitespace-nowrap">
                            <div className="text-violet-300 font-medium">{t.patternName}</div>
                            <div className="text-[10px] text-slate-500">{t.videoRef}</div>
                          </td>
                          <td className={`py-2.5 px-3 font-sans font-semibold ${t.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {t.side}
                          </td>
                          <td className="py-2.5 px-3 font-sans text-slate-300 whitespace-nowrap">
                            {new Date(t.entryTime * 1000).toLocaleString('id-ID', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </td>
                          <td className="py-2.5 px-3 text-right text-amber-300">{t.lotSize.toFixed(2)}</td>
                          <td className="py-2.5 px-3 text-right text-slate-200">{t.entryPrice.toFixed(2)}</td>
                          <td className="py-2.5 px-3 text-right text-rose-400" title={t.slRule}>{t.slPrice.toFixed(2)}</td>
                          <td className="py-2.5 px-3 text-right text-emerald-400" title={t.tpRule}>{t.tpPrice.toFixed(2)}</td>
                          <td className="py-2.5 px-3 text-right text-slate-200">{t.exitPrice.toFixed(2)}</td>
                          <td className="py-2.5 px-3 text-right text-slate-400">
                            -${(t.commissionUsd ?? 0).toFixed(2)}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-semibold ${t.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {formatUsdAmount(t.pnlUsd, true)}
                          </td>
                          <td className="py-2.5 px-4 font-sans whitespace-nowrap">
                            <span
                              className={
                                t.closeReason === 'TP_HIT' || t.closeReason === 'PARTIAL_TP'
                                  ? 'text-emerald-400'
                                  : t.closeReason === 'SL_HIT'
                                  ? 'text-rose-400'
                                  : 'text-amber-400'
                              }
                            >
                              {t.closeReason === 'TP_HIT'
                                ? 'Take Profit'
                                : t.closeReason === 'PARTIAL_TP'
                                ? 'Partial TP'
                                : t.closeReason === 'SL_HIT'
                                ? 'Stop Loss'
                                : 'Akhir Data'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Skipped Signals Log (Daily Trade Limit / Open Limit / Spread) */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <h4 className="text-sm font-semibold text-slate-100">
                  Sinyal Diabaikan &amp; Alasan Tercatat ({result.skippedSignals.length})
                </h4>
              </div>
              <span className="text-xs text-slate-400">
                Zona Waktu: <strong className="text-slate-200">{eff.tradingTimezone}</strong>
              </span>
            </div>
            {result.skippedSignals.length === 0 ? (
              <div className="py-6 px-5 text-center text-xs text-slate-500">
                Tidak ada sinyal yang diabaikan karena batas transaksi harian atau filter spread pada rentang data ini.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400 text-left">
                      <th className="py-2.5 px-4 font-medium">Waktu Sinyal</th>
                      <th className="py-2.5 px-3 font-medium">Pola</th>
                      <th className="py-2.5 px-3 font-medium">Hari Trading</th>
                      <th className="py-2.5 px-3 font-medium">Sinyal</th>
                      <th className="py-2.5 px-3 font-medium text-right">Harga Close</th>
                      <th className="py-2.5 px-4 font-medium">Alasan Diabaikan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {result.skippedSignals.map((sk) => (
                      <tr
                        key={sk.id}
                        onClick={() => handleJumpToSignal(sk.signalTime)}
                        title="Klik untuk melihat posisi sinyal yang diabaikan pada grafik simulasi"
                        className={`cursor-pointer transition-colors ${
                          focusSignalTime === sk.signalTime && sliceWindow === 'FOCUS'
                            ? 'bg-sky-500/10'
                            : 'hover:bg-slate-800/35'
                        }`}
                      >
                        <td className="py-2 px-4 font-mono-tabular text-slate-300">
                          {new Date(sk.signalTime * 1000).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-2 px-3 text-violet-300">{sk.patternName ?? '-'}</td>
                        <td className="py-2 px-3 font-mono-tabular text-slate-400">{sk.tradingDay}</td>
                        <td className={`py-2 px-3 font-semibold ${sk.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {sk.side}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-tabular text-slate-200">{sk.signalPrice.toFixed(2)}</td>
                        <td className="py-2 px-4 text-amber-300/90">{sk.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
