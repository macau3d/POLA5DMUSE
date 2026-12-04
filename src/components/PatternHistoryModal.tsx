import React, { useEffect, useMemo, useState } from 'react';
import { Check, Download, Image as ImageIcon, Send, X } from 'lucide-react';
import { motion } from 'motion/react';
import {
  buildPatternZonePolygon,
  createTimeToX,
  getTimeframeSecondsSafe,
  resolvePatternAnnotations,
} from '../shared/chartOverlayUtils.ts';
import type { PatternHistoryEntry, PatternOverlayLine } from '../shared/types.ts';

interface PatternHistoryModalProps {
  entry: PatternHistoryEntry | null;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onResendDiscord: (id: string) => Promise<{ ok: boolean; message: string }>;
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

export const PatternHistoryModal: React.FC<PatternHistoryModalProps> = ({
  entry,
  authFetch,
  onClose,
  onResendDiscord,
}) => {
  const [viewMode, setViewMode] = useState<'interactive' | 'png'>('interactive');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [pngBlobUrl, setPngBlobUrl] = useState<string | null>(null);
  const [pngLoading, setPngLoading] = useState(false);
  const [pngError, setPngError] = useState<string | null>(null);

  useEffect(() => {
    if (!entry) return;
    setHoverIdx(null);
    setSendFeedback(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [entry, onClose]);

  useEffect(() => {
    if (!entry) {
      setPngBlobUrl(null);
      setPngError(null);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    setPngLoading(true);
    setPngError(null);

    const url = `/api/patterns/history/${encodeURIComponent(entry.id)}/screenshot.png?v=${entry.updatedAt}`;
    authFetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error('Gagal memuat gambar PNG.');
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setPngBlobUrl(createdUrl);
        } else {
          URL.revokeObjectURL(createdUrl);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPngBlobUrl(null);
          setPngError(err instanceof Error ? err.message : 'Gagal memuat gambar PNG.');
        }
      })
      .finally(() => {
        if (!cancelled) setPngLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [entry, authFetch]);

  const width = 920;
  const height = 350;
  const padLeft = 14;
  const padRight = 84;
  const padTop = 20;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const candles = entry?.candles ?? [];

  const { minPrice, maxPrice } = useMemo(() => {
    if (!entry) return { minPrice: 0, maxPrice: 1 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of candles) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
    }
    for (const lv of [entry.marketPrice, entry.triggerPrice, entry.entryPrice, entry.slPrice, entry.tpPrice]) {
      if (Number.isFinite(lv) && lv > 0) {
        lo = Math.min(lo, lv);
        hi = Math.max(hi, lv);
      }
    }
    for (const pt of entry.points ?? []) {
      if (Number.isFinite(pt.price) && pt.price > 0) {
        lo = Math.min(lo, pt.price);
        hi = Math.max(hi, pt.price);
      }
    }
    for (const ln of entry.lines ?? []) {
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
      return { minPrice: entry.marketPrice - 100, maxPrice: entry.marketPrice + 100 };
    }
    const span = Math.max(15, hi - lo);
    return { minPrice: lo - span * 0.1, maxPrice: hi + span * 0.1 };
  }, [candles, entry]);

  if (!entry) return null;

  const tfSec = getTimeframeSecondsSafe(entry.timeframe);
  const lastTime = candles[candles.length - 1]?.time ?? 0;
  let maxFutureBars = 2;
  for (const pt of entry.points) {
    if (lastTime > 0 && pt.time > lastTime) {
      maxFutureBars = Math.max(maxFutureBars, (pt.time - lastTime) / tfSec);
    }
  }
  for (const ln of entry.lines) {
    if (lastTime > 0 && ln.toTime > lastTime) {
      maxFutureBars = Math.max(maxFutureBars, (ln.toTime - lastTime) / tfSec);
    }
  }
  const futureSlots = Math.min(10, Math.max(3, Math.ceil(maxFutureBars) + 1));
  const totalSlots = Math.max(1, candles.length + futureSlots);

  const cw = Math.max(2, Math.min(10, (plotW / totalSlots) * 0.62));
  const yFor = (p: number) => {
    const ratio = (p - minPrice) / Math.max(0.01, maxPrice - minPrice);
    return padTop + plotH - ratio * plotH;
  };
  const { timeToX, xForIndex: xFor } = createTimeToX({
    candles,
    padLeft,
    plotW,
    totalSlots,
    timeframeSec: tfSec,
    maxFutureBarsFromLast: maxFutureBars,
  });

  const overlay = (() => {
    const zone = buildPatternZonePolygon(entry.lines, timeToX, yFor, entry.direction);
    const { placedPoints, placedLines } = resolvePatternAnnotations({
      lines: entry.lines,
      points: entry.points,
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

  const handleDownloadPng = async () => {
    if (!entry) return;
    const filename = `pola4d-${entry.timeframe}-${entry.patternId.toLowerCase()}-${entry.detectedAt}.png`;
    if (pngBlobUrl) {
      const a = document.createElement('a');
      a.href = pngBlobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    const url = `/api/patterns/history/${encodeURIComponent(entry.id)}/screenshot.png?v=${entry.updatedAt}`;
    const res = await authFetch(url);
    if (!res.ok) return;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
  };

  const handleSend = async () => {
    setSending(true);
    setSendFeedback(null);
    try {
      const res = await onResendDiscord(entry.id);
      setSendFeedback({ ok: res.ok, text: res.message });
    } finally {
      setSending(false);
    }
  };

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
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <h3 className="font-semibold text-slate-100">
                {entry.patternName}
              </h3>
              <span className="text-slate-600">·</span>
              <span
                className={`font-mono-tabular font-semibold ${
                  entry.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {entry.direction}
              </span>
              <span className="text-slate-600">·</span>
              <span
                className={`font-mono-tabular text-xs font-semibold ${
                  entry.phase === 'TRIGGERED' ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {entry.phase === 'TRIGGERED' ? 'TERPICU' : 'TERBENTUK (KURANG JADI)'}
              </span>
              <span className="text-xs font-mono-tabular text-slate-400">
                ({entry.timeframe.toUpperCase()} · {entry.videoRef})
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
              Terbaca: {new Date(entry.detectedAt).toLocaleString('id-ID')}
              {entry.updatedAt !== entry.detectedAt
                ? ` · Update: ${new Date(entry.updatedAt).toLocaleString('id-ID')}`
                : ''}{' '}
              · Skor {entry.confidenceScore}/100 · {entry.discordSent ? 'Discord Terkirim' : 'Belum Terkirim ke Discord'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={pngLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg hover:bg-amber-500/20 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {pngLoading ? 'Memuat PNG...' : 'Unduh PNG'}
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={handleSend}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-300 bg-sky-500/10 border border-sky-500/35 rounded-lg hover:bg-sky-500/20 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? 'Mengirim...' : 'Kirim ke Discord'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              title="Tutup (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {sendFeedback && (
            <div
              className={`px-3.5 py-2 rounded-lg border text-xs ${
                sendFeedback.ok
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/35 text-rose-300'
              }`}
            >
              {sendFeedback.text}
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Harga Saat Terbaca</div>
              <div className="font-mono-tabular text-slate-100 mt-0.5 font-medium">
                ${entry.marketPrice.toFixed(2)}
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Trigger / Entry</div>
              <div className="font-mono-tabular text-sky-400 mt-0.5">
                {entry.triggerPrice.toFixed(2)} / {entry.entryPrice.toFixed(2)}
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">SL Struktur</div>
              <div className="font-mono-tabular text-orange-400 mt-0.5">${entry.slPrice.toFixed(2)}</div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">TP Metode Klip</div>
              <div className="font-mono-tabular text-emerald-400 mt-0.5">${entry.tpPrice.toFixed(2)}</div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Volume / HTF</div>
              <div className="font-mono-tabular text-slate-200 mt-0.5">
                {entry.volumeRegime} · {entry.htfTrendBias ?? 'NEUTRAL'}
              </div>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5">
              <div className="text-[11px] text-slate-400">Skor Kualitas</div>
              <div className="font-mono-tabular font-semibold text-amber-300 mt-0.5">
                {entry.confidenceScore} / 100
              </div>
            </div>
          </div>

          {/* Chart / PNG View */}
          <div className="bg-[#090D14] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1 p-0.5 bg-[#111827] border border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setViewMode('interactive')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    viewMode === 'interactive'
                      ? 'bg-slate-800 text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Grafik Interaktif ({candles.length} Candle {entry.timeframe.toUpperCase()})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('png')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    viewMode === 'png'
                      ? 'bg-slate-800 text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ImageIcon className="w-3 h-3" />
                  Screenshot PNG (Lampiran Discord)
                </button>
              </div>

              {viewMode === 'interactive' && inspectedBar && (
                <span className="font-mono-tabular text-slate-400">
                  {new Date(inspectedBar.time * 1000).toLocaleString('id-ID')} · O {inspectedBar.open.toFixed(2)} · H{' '}
                  {inspectedBar.high.toFixed(2)} · L {inspectedBar.low.toFixed(2)} · C {inspectedBar.close.toFixed(2)}
                </span>
              )}
            </div>

            {viewMode === 'png' ? (
              <div className="p-3 bg-[#090D14] flex flex-col items-center">
                {pngLoading ? (
                  <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                    Merender screenshot PNG chart...
                  </div>
                ) : pngError || !pngBlobUrl ? (
                  <div className="h-64 flex items-center justify-center text-xs text-rose-400">
                    {pngError || 'Gambar PNG tidak tersedia.'}
                  </div>
                ) : (
                  <img
                    src={pngBlobUrl}
                    alt={`Screenshot pola ${entry.patternName} (${entry.timeframe.toUpperCase()})`}
                    className="w-full max-w-[920px] h-auto rounded-lg border border-slate-800"
                  />
                )}
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="w-full h-auto block select-none"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  if (candles.length === 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = ((e.clientX - rect.left) / rect.width) * width;
                  const slotIdx = Math.floor(((relX - padLeft) / plotW) * totalSlots);
                  if (slotIdx >= 0 && slotIdx < candles.length) setHoverIdx(slotIdx);
                }}
              >
                <defs>
                  <clipPath id="pat-hist-clip">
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

                <g clipPath="url(#pat-hist-clip)">
                  {overlay.zone && (
                    <polygon
                      points={overlay.zone.pointsAttr}
                      fill={overlay.zone.fill}
                      fillOpacity="0.07"
                    />
                  )}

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

                  {overlay.placedLines.map((ln, idx) => {
                    const st = lineStrokeForKind(ln.kind);
                    return (
                      <g key={`ph-ln-${idx}`}>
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

                {/* Points & Labels */}
                <g pointerEvents="none">
                  {overlay.placedPoints.map((pt, idx) => {
                    const b = pt.box;
                    const nearestX = Math.max(b.x, Math.min(b.x + b.w, pt.cx));
                    const nearestY = Math.max(b.y, Math.min(b.y + b.h, pt.cy));
                    return (
                      <g key={`ph-pt-${idx}`}>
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

                {/* Key Price Levels */}
                {entry.tpPrice > 0 && (
                  <g>
                    <line x1={padLeft} y1={yFor(entry.tpPrice)} x2={width - padRight} y2={yFor(entry.tpPrice)} stroke="#10B981" strokeWidth="1.2" strokeDasharray="5 3" />
                    <text x={padLeft + 6} y={yFor(entry.tpPrice) - 4} fill="#34D399" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                      TP {entry.tpPrice.toFixed(2)}
                    </text>
                  </g>
                )}
                {entry.triggerPrice > 0 && (
                  <g>
                    <line x1={padLeft} y1={yFor(entry.triggerPrice)} x2={width - padRight} y2={yFor(entry.triggerPrice)} stroke="#38BDF8" strokeWidth="1.2" strokeDasharray="4 3" />
                    <text x={padLeft + 6} y={yFor(entry.triggerPrice) - 4} fill="#38BDF8" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                      TRIGGER {entry.triggerPrice.toFixed(2)}
                    </text>
                  </g>
                )}
                {entry.slPrice > 0 && (
                  <g>
                    <line x1={padLeft} y1={yFor(entry.slPrice)} x2={width - padRight} y2={yFor(entry.slPrice)} stroke="#EA580C" strokeWidth="1.2" strokeDasharray="5 3" />
                    <text x={padLeft + 6} y={yFor(entry.slPrice) - 4} fill="#FB923C" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                      SL {entry.slPrice.toFixed(2)}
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

          {/* Detail Factors + Rules */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
              <div className="font-semibold text-slate-200">Rincian Struktur &amp; Aturan Pola</div>
              <p className="text-slate-400 leading-relaxed">{entry.confidenceNote}</p>
              <div className="text-[11px] text-slate-300 space-y-1 pt-1 border-t border-slate-800">
                <div>
                  <span className="text-emerald-400 font-medium">Target (TP):</span> {entry.tpRule}
                </div>
                <div>
                  <span className="text-orange-400 font-medium">Batas Stop (SL):</span> {entry.slRule}
                </div>
                {entry.volumeNote && (
                  <div>
                    <span className="text-sky-400 font-medium">Volume:</span> {entry.volumeNote}
                  </div>
                )}
              </div>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
              <div className="font-semibold text-slate-200">Faktor Kualitas Terbaca</div>
              {entry.qualityFactors.length === 0 ? (
                <p className="text-slate-500">Tidak ada faktor tambahan tercatat.</p>
              ) : (
                <ul className="space-y-1.5 text-slate-300">
                  {entry.qualityFactors.map((q, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{q}</span>
                    </li>
                  ))}
                </ul>
              )}
              {entry.discordError && (
                <div className="text-[11px] text-rose-400 pt-1 border-t border-slate-800">
                  Catatan Discord terakhir: {entry.discordError}
                </div>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
