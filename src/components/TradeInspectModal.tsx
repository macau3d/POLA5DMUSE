import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { motion } from 'motion/react';
import {
  buildPatternZonePolygon,
  createTimeToX,
  getTimeframeSecondsSafe,
  resolvePatternAnnotations,
} from '../shared/chartOverlayUtils.ts';
import { formatUsdAmount } from '../shared/indicators.ts';
import type { Candle, PatternOverlayLine, TradeLogEntry } from '../shared/types.ts';

interface TradeInspectModalProps {
  trade: TradeLogEntry | null;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
}

function lineStrokeForKind(kind: PatternOverlayLine['kind']): {
  stroke: string;
  width: string;
  dash?: string;
} {
  switch (kind) {
    case 'RESISTANCE':
      return { stroke: '#38BDF8', width: '1.5', dash: '4 3' };
    case 'SUPPORT':
      return { stroke: '#F59E0B', width: '1.5', dash: '4 3' };
    case 'PROJECTION':
      return { stroke: '#34D399', width: '1.4', dash: '5 3' };
    case 'TARGET_LINE':
      return { stroke: '#10B981', width: '1.5', dash: '3 3' };
    case 'PATTERN':
    default:
      return { stroke: '#A78BFA', width: '1.9' };
  }
}

export const TradeInspectModal: React.FC<TradeInspectModalProps> = ({ trade, authFetch, onClose }) => {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!trade) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trade, onClose]);

  useEffect(() => {
    if (!trade) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setHoverIdx(null);

    const tf = trade.timeframe ?? '5m';
    const startSec = Math.floor(trade.openedAt / 1000);
    const endSec = Math.floor(trade.closedAt / 1000);

    authFetch(`/api/trade/candles?timeframe=${encodeURIComponent(tf)}&start=${startSec}&end=${endSec}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Gagal memuat data candle historis.');
        const data = (await res.json()) as { candles: Candle[] };
        if (!cancelled) {
          setCandles(data.candles || []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal memuat candle replay.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [trade, authFetch]);

  const width = 920;
  const height = 340;
  const padLeft = 14;
  const padRight = 84;
  const padTop = 20;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const { minPrice, maxPrice } = useMemo(() => {
    if (!trade) return { minPrice: 0, maxPrice: 1 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of candles) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
    }
    const levels = [trade.entryPrice, trade.exitPrice, trade.slPrice, trade.tpPrice];
    for (const lv of levels) {
      if (Number.isFinite(lv) && lv > 0) {
        lo = Math.min(lo, lv);
        hi = Math.max(hi, lv);
      }
    }
    for (const pt of trade.points ?? []) {
      if (Number.isFinite(pt.price) && pt.price > 0) {
        lo = Math.min(lo, pt.price);
        hi = Math.max(hi, pt.price);
      }
    }
    for (const ln of trade.lines ?? []) {
      if (Number.isFinite(ln.fromPrice) && ln.fromPrice > 0) {
        lo = Math.min(lo, ln.fromPrice);
        hi = Math.max(hi, ln.fromPrice);
      }
      if (Number.isFinite(ln.toPrice) && ln.toPrice > 0) {
        lo = Math.min(lo, ln.toPrice);
        hi = Math.max(hi, ln.toPrice);
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      return { minPrice: trade.entryPrice - 100, maxPrice: trade.entryPrice + 100 };
    }
    const span = Math.max(15, hi - lo);
    return { minPrice: lo - span * 0.1, maxPrice: hi + span * 0.1 };
  }, [candles, trade]);

  if (!trade) return null;

  const cw = Math.max(2, Math.min(10, (plotW / Math.max(1, candles.length)) * 0.62));
  const yFor = (p: number) => {
    const ratio = (p - minPrice) / Math.max(0.01, maxPrice - minPrice);
    return padTop + plotH - ratio * plotH;
  };
  const { timeToX, xForIndex: xFor } = createTimeToX({
    candles,
    padLeft,
    plotW,
    totalSlots: Math.max(1, candles.length),
    timeframeSec: getTimeframeSecondsSafe(trade.timeframe),
  });

  const replayOverlay = (() => {
    const lines = trade.lines ?? [];
    const points = trade.points ?? [];
    if (lines.length === 0 && points.length === 0) return null;
    const zone = buildPatternZonePolygon(lines, timeToX, yFor, trade.side);
    const { placedPoints, placedLines } = resolvePatternAnnotations({
      lines,
      points,
      candles,
      timeToX,
      yForPrice: yFor,
      bounds: {
        left: padLeft + 4,
        right: width - padRight - 4,
        top: padTop + 4,
        bottom: height - padBottom - 4,
      },
      minLineLenForLabel: 46,
    });
    return { zone, placedPoints, placedLines };
  })();

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => minPrice + (maxPrice - minPrice) * f);
  const inspectedBar =
    hoverIdx !== null && hoverIdx < candles.length
      ? candles[hoverIdx]
      : candles[candles.length - 1];

  const openSec = Math.floor(trade.openedAt / 1000);
  const closeSec = Math.floor(trade.closedAt / 1000);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-5xl bg-[#111827] border border-slate-700 rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Replay Trade #{trade.entryOrderNumber ?? trade.ticket} · {trade.patternName ?? 'Struktur S/R'}
              </h3>
              <span
                className={`text-xs font-mono-tabular font-semibold ${
                  trade.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {trade.side}
              </span>
              <span className="text-xs font-mono-tabular text-slate-400">
                ({(trade.timeframe ?? '5m').toUpperCase()} · {trade.videoRef ?? trade.source})
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
              {new Date(trade.openedAt).toLocaleString('id-ID')} →{' '}
              {new Date(trade.closedAt).toLocaleString('id-ID')} ({trade.durationSec}d)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            title="Tutup replay (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {/* KPI Metadata Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Entry / Exit</div>
              <div className="font-mono-tabular text-slate-100 mt-0.5 font-medium">
                {trade.entryPrice.toFixed(2)} → {trade.exitPrice.toFixed(2)}
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">SL / TP</div>
              <div className="font-mono-tabular mt-0.5">
                <span className="text-orange-400">{trade.slPrice.toFixed(2)}</span>
                {' / '}
                <span className="text-emerald-400">{trade.tpPrice.toFixed(2)}</span>
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Lot / Poin</div>
              <div className="font-mono-tabular text-amber-300 mt-0.5">
                {trade.lotSize.toFixed(2)} · {trade.pointsCaptured >= 0 ? '+' : ''}
                {trade.pointsCaptured.toFixed(1)}
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Komisi</div>
              <div className="font-mono-tabular text-slate-300 mt-0.5">
                -${(trade.commissionUsd ?? 0).toFixed(2)}
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Net PnL</div>
              <div
                className={`font-mono-tabular font-semibold mt-0.5 ${
                  trade.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatUsdAmount(trade.pnlUsd, true)}
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Status Tutup</div>
              <div className="font-medium text-slate-200 mt-0.5">{trade.closeReason}</div>
            </div>
          </div>

          {/* Replay Candlestick Chart */}
          <div className="bg-[#090D14] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-slate-400">
              <span>
                {inspectedBar
                  ? `${new Date(inspectedBar.time * 1000).toLocaleString('id-ID')} · O ${inspectedBar.open.toFixed(2)} · H ${inspectedBar.high.toFixed(2)} · L ${inspectedBar.low.toFixed(2)} · C ${inspectedBar.close.toFixed(2)}`
                  : 'Memuat OHLC...'}
              </span>
              <span className="font-sans">
                Garis: <span className="text-blue-400">Entry</span> · <span className="text-amber-400">Exit</span> ·{' '}
                <span className="text-emerald-400">TP</span> · <span className="text-orange-400">SL</span> ·{' '}
                <span className="text-violet-400">Pola PDF</span>
              </span>
            </div>

            {loading ? (
              <div className="h-72 flex items-center justify-center text-xs text-slate-400">
                Mengambil data candlestick historis untuk replay trade...
              </div>
            ) : error ? (
              <div className="h-72 flex items-center justify-center text-xs text-rose-400 px-4 text-center">
                {error}
              </div>
            ) : candles.length === 0 ? (
              <div className="h-72 flex items-center justify-center text-xs text-slate-500">
                Data candlestick pada rentang waktu tersebut tidak tersedia.
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="w-full h-auto block select-none"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = ((e.clientX - rect.left) / rect.width) * width;
                  const idx = Math.floor(((relX - padLeft) / plotW) * candles.length);
                  if (idx >= 0 && idx < candles.length) setHoverIdx(idx);
                }}
              >
                <defs>
                  <clipPath id="rp-plot-clip">
                    <rect x={padLeft} y={padTop} width={plotW} height={plotH} rx="2" />
                  </clipPath>
                </defs>

                {ticks.map((t, idx) => {
                  const y = yFor(t);
                  return (
                    <g key={idx}>
                      <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#1E293B" strokeDasharray="2 4" />
                      <text x={width - padRight + 6} y={y + 3.5} fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
                        {t.toFixed(2)}
                      </text>
                    </g>
                  );
                })}

                <g clipPath="url(#rp-plot-clip)">
                  {/* Entry & Exit vertical markers */}
                  <line
                    x1={timeToX(openSec)}
                    y1={padTop}
                    x2={timeToX(openSec)}
                    y2={height - padBottom}
                    stroke="#3B82F6"
                    strokeWidth="1.2"
                    strokeDasharray="3 3"
                    opacity="0.7"
                  />
                  <line
                    x1={timeToX(closeSec)}
                    y1={padTop}
                    x2={timeToX(closeSec)}
                    y2={height - padBottom}
                    stroke="#F59E0B"
                    strokeWidth="1.2"
                    strokeDasharray="3 3"
                    opacity="0.7"
                  />

                  {replayOverlay?.zone && (
                    <polygon
                      points={replayOverlay.zone.pointsAttr}
                      fill={replayOverlay.zone.fill}
                      fillOpacity="0.065"
                    />
                  )}

                  {/* Candles */}
                  {candles.map((c, i) => {
                    const x = xFor(i);
                    const isUp = c.close >= c.open;
                    const col = isUp ? '#10B981' : '#EF4444';
                    return (
                      <g key={c.time}>
                        <line x1={x} y1={yFor(c.high)} x2={x} y2={yFor(c.low)} stroke={col} strokeWidth="1" />
                        <rect
                          x={x - cw / 2}
                          y={Math.min(yFor(c.open), yFor(c.close))}
                          width={cw}
                          height={Math.max(1.2, Math.abs(yFor(c.close) - yFor(c.open)))}
                          fill={col}
                        />
                      </g>
                    );
                  })}

                  {/* Saved Pattern Overlay Lines */}
                  {replayOverlay?.placedLines.map((ln, idx) => {
                    const st = lineStrokeForKind(ln.kind);
                    return (
                      <g key={`rp-ln-${idx}`}>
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

                {replayOverlay && (
                  <g pointerEvents="none">
                    {replayOverlay.placedPoints.map((pt, idx) => {
                      const b = pt.box;
                      const nearestX = Math.max(b.x, Math.min(b.x + b.w, pt.cx));
                      const nearestY = Math.max(b.y, Math.min(b.y + b.h, pt.cy));
                      return (
                        <g key={`rp-pt-${idx}`}>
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
                          <circle cx={pt.cx} cy={pt.cy} r="3.3" fill="#C084FC" stroke="#090D14" strokeWidth="1.2" />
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

                {/* Trade Horizontal Price Levels */}
                {trade.tpPrice > 0 && (
                  <g>
                    <line x1={padLeft} y1={yFor(trade.tpPrice)} x2={width - padRight} y2={yFor(trade.tpPrice)} stroke="#10B981" strokeWidth="1.2" strokeDasharray="5 3" />
                    <text x={padLeft + 6} y={yFor(trade.tpPrice) - 4} fill="#34D399" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                      TP {trade.tpPrice.toFixed(2)}
                    </text>
                  </g>
                )}
                <g>
                  <line x1={padLeft} y1={yFor(trade.entryPrice)} x2={width - padRight} y2={yFor(trade.entryPrice)} stroke="#3B82F6" strokeWidth="1.3" />
                  <text x={padLeft + 6} y={yFor(trade.entryPrice) - 4} fill="#60A5FA" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                    ENTRY {trade.entryPrice.toFixed(2)}
                  </text>
                </g>
                <g>
                  <line x1={padLeft} y1={yFor(trade.exitPrice)} x2={width - padRight} y2={yFor(trade.exitPrice)} stroke="#F59E0B" strokeWidth="1.2" strokeDasharray="3 2" />
                  <text x={width - padRight - 108} y={yFor(trade.exitPrice) - 4} fill="#FCD34D" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                    EXIT {trade.exitPrice.toFixed(2)}
                  </text>
                </g>
                {trade.slPrice > 0 && (
                  <g>
                    <line x1={padLeft} y1={yFor(trade.slPrice)} x2={width - padRight} y2={yFor(trade.slPrice)} stroke="#EA580C" strokeWidth="1.2" strokeDasharray="5 3" />
                    <text x={padLeft + 6} y={yFor(trade.slPrice) - 4} fill="#FB923C" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                      SL {trade.slPrice.toFixed(2)}
                    </text>
                  </g>
                )}

                {hoverIdx !== null && inspectedBar && (
                  <line
                    x1={xFor(hoverIdx)}
                    y1={padTop}
                    x2={xFor(hoverIdx)}
                    y2={height - padBottom}
                    stroke="#475569"
                    strokeDasharray="3 3"
                  />
                )}
              </svg>
            )}
          </div>

          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-2.5 text-xs text-slate-300 leading-relaxed">
            <strong className="text-slate-100">Catatan Eksekusi:</strong> {trade.entryReason}
            {trade.tpRule ? ` · Target: ${trade.tpRule}` : ''}
            {trade.slRule ? ` · SL: ${trade.slRule}` : ''}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
