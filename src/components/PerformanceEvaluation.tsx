import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Archive, Check, Download, Eye, Image as ImageIcon, Search, Trash2 } from 'lucide-react';
import {
  formatUsdAmount,
  getEffectiveConfig,
  PATTERN_BY_ID,
  PATTERN_CATALOG,
  PATTERN_CATEGORY_LABELS,
} from '../shared/indicators.ts';
import type {
  BotConfig,
  PatternCategory,
  PatternHistoryEntry,
  PatternId,
  SkippedSignalEntry,
  Timeframe,
  TradeLogEntry,
} from '../shared/types.ts';
import { BacktestPanel } from './BacktestPanel.tsx';
import { PatternHistoryModal } from './PatternHistoryModal.tsx';
import { TradeInspectModal } from './TradeInspectModal.tsx';

interface PerformanceEvaluationProps {
  config: BotConfig;
  tradeLogs: TradeLogEntry[];
  archivedLogsCount?: number;
  skippedSignals?: SkippedSignalEntry[];
  patternHistory?: PatternHistoryEntry[];
  initialBalanceUsd: number;
  currentBalanceUsd: number;
  mt5BalanceUsd?: number;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onDisablePatterns?: (ids: PatternId[]) => Promise<void>;
  onClearLogs: () => Promise<void>;
  onClearPatternHistory?: () => Promise<void>;
  onResendPatternDiscord?: (id: string) => Promise<{ ok: boolean; message: string }>;
  onGoToTerminal: () => void;
}

type LogFilter = 'ALL' | 'TP_HIT' | 'SL_HIT' | 'AUTO_BOT' | 'MANUAL' | 'MT5_EXNESS';

export const PerformanceEvaluation: React.FC<PerformanceEvaluationProps> = ({
  config,
  tradeLogs,
  archivedLogsCount = 0,
  skippedSignals = [],
  patternHistory = [],
  initialBalanceUsd,
  currentBalanceUsd,
  mt5BalanceUsd,
  authFetch,
  onDisablePatterns,
  onClearLogs,
  onClearPatternHistory,
  onResendPatternDiscord,
  onGoToTerminal,
}) => {
  const [subView, setSubView] = useState<'logs' | 'patterns' | 'backtest'>('logs');
  const [filter, setFilter] = useState<LogFilter>('ALL');
  const [patternFilter, setPatternFilter] = useState<PatternId | 'ALL'>('ALL');
  const [logCategoryFilter, setLogCategoryFilter] = useState<'ALL' | PatternCategory>('ALL');
  const [search, setSearch] = useState('');
  const [exportStatus, setExportStatus] = useState<number | null>(null);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [eqHoverIdx, setEqHoverIdx] = useState<number | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const [archiveLogs, setArchiveLogs] = useState<TradeLogEntry[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [inspectTrade, setInspectTrade] = useState<TradeLogEntry | null>(null);

  // Pattern History filter & inspect state
  const [patPhaseFilter, setPatPhaseFilter] = useState<'ALL' | 'FORMING' | 'TRIGGERED'>('ALL');
  const [patDirFilter, setPatDirFilter] = useState<'ALL' | 'BUY' | 'SELL' | 'NETRAL'>('ALL');
  const [patCategoryFilter, setPatCategoryFilter] = useState<'ALL' | PatternCategory>('ALL');
  const [patTfFilter, setPatTfFilter] = useState<'ALL' | Timeframe>('ALL');
  const [patSearch, setPatSearch] = useState('');
  const [confirmClearPatterns, setConfirmClearPatterns] = useState(false);
  const [clearingPatterns, setClearingPatterns] = useState(false);
  const [inspectPattern, setInspectPattern] = useState<PatternHistoryEntry | null>(null);
  const [showAllLivePatterns, setShowAllLivePatterns] = useState(false);

  const eff = getEffectiveConfig(config);

  useEffect(() => {
    if (exportStatus === null) return;
    const timer = window.setTimeout(() => setExportStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [exportStatus]);

  useEffect(() => {
    if (!confirmClearLogs) return;
    const timer = window.setTimeout(() => setConfirmClearLogs(false), 4500);
    return () => window.clearTimeout(timer);
  }, [confirmClearLogs]);

  useEffect(() => {
    if (!confirmClearPatterns) return;
    const timer = window.setTimeout(() => setConfirmClearPatterns(false), 4500);
    return () => window.clearTimeout(timer);
  }, [confirmClearPatterns]);

  const filteredPatterns = useMemo(() => {
    return patternHistory.filter((p) => {
      const catMeta = PATTERN_BY_ID.get(p.patternId);
      if (patPhaseFilter !== 'ALL' && p.phase !== patPhaseFilter) return false;
      if (patDirFilter === 'NETRAL') {
        if (catMeta?.bias !== 'NETRAL') return false;
      } else if (patDirFilter !== 'ALL' && p.direction !== patDirFilter) {
        return false;
      }
      if (patCategoryFilter !== 'ALL' && catMeta?.category !== patCategoryFilter) return false;
      if (patTfFilter !== 'ALL' && p.timeframe !== patTfFilter) return false;
      if (patSearch.trim()) {
        const q = patSearch.trim().toLowerCase();
        return (
          p.patternName.toLowerCase().includes(q) ||
          p.videoRef.toLowerCase().includes(q) ||
          p.confidenceNote.toLowerCase().includes(q) ||
          p.timeframe.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [patternHistory, patPhaseFilter, patDirFilter, patCategoryFilter, patTfFilter, patSearch]);

  const patternStatsSummary = useMemo(() => {
    let triggered = 0;
    let forming = 0;
    let discordSent = 0;
    for (const p of patternHistory) {
      if (p.phase === 'TRIGGERED') triggered += 1;
      else forming += 1;
      if (p.discordSent) discordSent += 1;
    }
    return { total: patternHistory.length, triggered, forming, discordSent };
  }, [patternHistory]);

  const exportPatternsCsv = () => {
    if (filteredPatterns.length === 0) return;
    const escapeCsv = (raw: string) => {
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const headers = [
      'Waktu_Terbaca',
      'Update_Terakhir',
      'Symbol',
      'Timeframe',
      'Pola',
      'VideoRef',
      'Status',
      'Arah',
      'Skor',
      'Harga_Pasar',
      'Trigger',
      'SL',
      'TP',
      'Discord_Terkirim',
      'Catatan',
    ];
    const rows = filteredPatterns.map((p) => [
      new Date(p.detectedAt).toISOString(),
      new Date(p.updatedAt).toISOString(),
      p.symbol,
      p.timeframe.toUpperCase(),
      escapeCsv(p.patternName),
      escapeCsv(p.videoRef),
      p.phase,
      p.direction,
      p.confidenceScore,
      p.marketPrice.toFixed(2),
      p.triggerPrice.toFixed(2),
      p.slPrice.toFixed(2),
      p.tpPrice.toFixed(2),
      p.discordSent ? 'YA' : 'TIDAK',
      escapeCsv(p.confidenceNote),
    ]);
    const csv = `\uFEFF${[headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pola4d_histori_pola_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleToggleArchive = async () => {
    if (showArchive) {
      setShowArchive(false);
      return;
    }
    setLoadingArchive(true);
    try {
      const res = await authFetch('/api/logs/archive');
      if (res.ok) {
        const data = (await res.json()) as { logs: TradeLogEntry[] };
        setArchiveLogs(data.logs || []);
        setShowArchive(true);
      }
    } finally {
      setLoadingArchive(false);
    }
  };

  const btcLogs = useMemo(() => {
    const merged = showArchive && archiveLogs.length > 0 ? [...tradeLogs, ...archiveLogs] : tradeLogs;
    const seen = new Set<string>();
    return merged.filter((t) => {
      if (t.symbol !== 'BTCUSDm' || seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
  }, [tradeLogs, archiveLogs, showArchive]);

  const livePatternStats = useMemo(() => {
    return PATTERN_CATALOG.map((pat) => {
      const matched = btcLogs.filter(
        (t) =>
          t.patternId === pat.id ||
          (t.patternName && t.patternName.toLowerCase().includes(pat.name.toLowerCase()))
      );
      const wins = matched.filter((t) => t.pnlUsd > 0).length;
      const netUsd = Number(matched.reduce((s, t) => s + t.pnlUsd, 0).toFixed(2));
      return {
        ...pat,
        trades: matched.length,
        wins,
        winRate: matched.length > 0 ? (wins / matched.length) * 100 : 0,
        netUsd,
      };
    });
  }, [btcLogs]);

  const scopeBalances = useMemo(() => {
    const netUsd = btcLogs.reduce((s, t) => s + t.pnlUsd, 0);
    if (btcLogs.length === 0) {
      return { start: currentBalanceUsd, end: currentBalanceUsd };
    }
    const hasOnlyMt5 = btcLogs.every((t) => t.source === 'MT5_EXNESS');
    if (hasOnlyMt5 && (mt5BalanceUsd ?? 0) > 0) {
      const end = mt5BalanceUsd ?? currentBalanceUsd;
      const start = Math.max(0, Number((end - netUsd).toFixed(2)));
      return { start, end };
    }
    return { start: initialBalanceUsd, end: Number((initialBalanceUsd + netUsd).toFixed(2)) };
  }, [btcLogs, initialBalanceUsd, currentBalanceUsd, mt5BalanceUsd]);

  const metrics = useMemo(() => {
    const total = btcLogs.length;
    const wins = btcLogs.filter((t) => t.pnlUsd > 0);
    const losses = btcLogs.filter((t) => t.pnlUsd < 0);
    const grossProfitUsd = wins.reduce((s, t) => s + t.pnlUsd, 0);
    const grossLossUsd = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
    const netPnlUsd = btcLogs.reduce((s, t) => s + t.pnlUsd, 0);
    const winRate = total > 0 ? (wins.length / total) * 100 : 0;
    const profitFactor = grossLossUsd > 0 ? grossProfitUsd / grossLossUsd : grossProfitUsd > 0 ? 99.9 : 0;
    const expectancyUsd = total > 0 ? netPnlUsd / total : 0;

    const chronological = [...btcLogs].reverse();
    let peak = scopeBalances.start;
    let running = scopeBalances.start;
    let maxDdUsd = 0;
    const equityPoints: { idx: number; balance: number; label: string }[] = [
      { idx: 0, balance: scopeBalances.start, label: 'Modal Awal' },
    ];

    chronological.forEach((t, i) => {
      running += t.pnlUsd;
      if (running > peak) peak = running;
      const dd = peak - running;
      if (dd > maxDdUsd) maxDdUsd = dd;
      equityPoints.push({
        idx: i + 1,
        balance: Number(running.toFixed(2)),
        label: `${t.entryOrderNumber ? `Entry #${t.entryOrderNumber} · ` : ''}#${t.ticket} (${formatUsdAmount(t.pnlUsd, true)})`,
      });
    });

    const maxDdPct = peak > 0 ? (maxDdUsd / peak) * 100 : 0;
    const roiPct = scopeBalances.start > 0 ? (netPnlUsd / scopeBalances.start) * 100 : 0;

    return {
      total,
      winsCount: wins.length,
      lossesCount: losses.length,
      grossProfitUsd,
      grossLossUsd,
      netPnlUsd,
      winRate,
      profitFactor,
      expectancyUsd,
      maxDdUsd,
      maxDdPct,
      roiPct,
      equityPoints,
    };
  }, [btcLogs, scopeBalances]);

  const dailyBreakdown = useMemo(() => {
    const groups = new Map<
      string,
      { dateKey: string; count: number; wins: number; losses: number; netPoints: number; netUsd: number }
    >();
    for (const t of btcLogs) {
      const dateKey = new Date(t.closedAt).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const existing = groups.get(dateKey) || {
        dateKey,
        count: 0,
        wins: 0,
        losses: 0,
        netPoints: 0,
        netUsd: 0,
      };
      existing.count += 1;
      if (t.pnlUsd > 0) existing.wins += 1;
      else if (t.pnlUsd < 0) existing.losses += 1;
      existing.netPoints += t.pointsCaptured;
      existing.netUsd += t.pnlUsd;
      groups.set(dateKey, existing);
    }
    return Array.from(groups.values());
  }, [btcLogs]);

  const filteredLogs = useMemo(() => {
    return btcLogs.filter((t) => {
      if (filter === 'TP_HIT' && t.closeReason !== 'TP_HIT' && t.closeReason !== 'PARTIAL_TP') return false;
      if (filter === 'SL_HIT' && t.closeReason !== 'SL_HIT') return false;
      if (filter === 'AUTO_BOT' && t.source !== 'AUTO_BOT') return false;
      if (filter === 'MANUAL' && t.source !== 'MANUAL') return false;
      if (filter === 'MT5_EXNESS' && t.source !== 'MT5_EXNESS') return false;
      if (logCategoryFilter !== 'ALL') {
        const meta = t.patternId ? PATTERN_BY_ID.get(t.patternId) : undefined;
        if (!meta || meta.category !== logCategoryFilter) return false;
      }
      if (patternFilter !== 'ALL') {
        const patMeta = PATTERN_CATALOG.find((p) => p.id === patternFilter);
        const matchesId = t.patternId === patternFilter;
        const matchesName =
          patMeta && t.patternName && t.patternName.toLowerCase().includes(patMeta.name.toLowerCase());
        if (!matchesId && !matchesName) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const entryTag = t.entryOrderNumber ? `entry #${t.entryOrderNumber}` : '';
        return (
          String(t.ticket).includes(q) ||
          (t.entryOrderNumber !== undefined && (String(t.entryOrderNumber) === q || `#${t.entryOrderNumber}` === q || entryTag.includes(q))) ||
          (t.symbol || '').toLowerCase().includes(q) ||
          (t.patternName || '').toLowerCase().includes(q) ||
          (t.videoRef || '').toLowerCase().includes(q) ||
          t.side.toLowerCase().includes(q) ||
          t.entryReason.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [btcLogs, filter, logCategoryFilter, patternFilter, search]);

  const filteredSummary = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let profitUsd = 0;
    let lossUsd = 0;
    let netUsd = 0;
    for (const t of filteredLogs) {
      if (t.pnlUsd > 0) {
        wins += 1;
        profitUsd += t.pnlUsd;
      } else if (t.pnlUsd < 0) {
        losses += 1;
        lossUsd += Math.abs(t.pnlUsd);
      }
      netUsd += t.pnlUsd;
    }
    return { count: filteredLogs.length, wins, losses, profitUsd, lossUsd, netUsd };
  }, [filteredLogs]);

  const exportCsv = (logsToExport: TradeLogEntry[] = tradeLogs) => {
    if (logsToExport.length === 0) return;

    const pad = (n: number) => String(n).padStart(2, '0');
    const formatDateTime = (ms: number) => {
      const d = new Date(ms);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    };

    const escapeCsvText = (raw: string) => {
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const headers = [
      'No_Entry',
      'Ticket',
      'Symbol',
      'Type',
      'PatternName',
      'VideoRef',
      'Volume',
      'OpenTime',
      'OpenPrice',
      'SL_Price',
      'TP_Price',
      'CloseTime',
      'ClosePrice',
      'Points',
      'Commission_USD',
      'Profit_USD',
      'BalanceAfter_USD',
      'DurationSec',
      'CloseReason',
      'Source',
      'TpRule',
      'SlRule',
      'Comment',
    ];

    const rows = logsToExport.map((t, idx) => [
      t.entryOrderNumber ?? logsToExport.length - idx,
      t.ticket,
      t.symbol,
      t.side,
      escapeCsvText(t.patternName ?? '-'),
      escapeCsvText(t.videoRef ?? '-'),
      t.lotSize.toFixed(2),
      formatDateTime(t.openedAt),
      t.entryPrice.toFixed(2),
      t.slPrice.toFixed(2),
      t.tpPrice.toFixed(2),
      formatDateTime(t.closedAt),
      t.exitPrice.toFixed(2),
      t.pointsCaptured.toFixed(1),
      (t.commissionUsd ?? 0).toFixed(2),
      t.pnlUsd.toFixed(2),
      t.balanceAfterUsd.toFixed(2),
      t.durationSec,
      t.closeReason,
      t.source,
      escapeCsvText(t.tpRule ?? '-'),
      escapeCsvText(t.slRule ?? '-'),
      escapeCsvText(t.entryReason),
    ]);

    const csvContent = `\uFEFF${[headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `btcusdm_pola_pdf_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus(logsToExport.length);
  };

  const eqWidth = 760;
  const eqHeight = 190;
  const eqPadX = 16;
  const eqPadY = 18;
  const { eqPath, eqCoords } = useMemo(() => {
    const pts = metrics.equityPoints;
    if (pts.length <= 1) return { eqPath: '', eqCoords: [] as { x: number; y: number; balance: number; label: string }[] };
    const vals = pts.map((p) => p.balance);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const span = Math.max(100, hi - lo);
    const coords = pts.map((p, i) => {
      const x = eqPadX + (i / (pts.length - 1)) * (eqWidth - eqPadX * 2);
      const y = eqPadY + (1 - (p.balance - lo) / span) * (eqHeight - eqPadY * 2);
      return { x, y, balance: p.balance, label: p.label };
    });
    const path = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    return { eqPath: path, eqCoords: coords };
  }, [metrics.equityPoints]);

  return (
    <div className="space-y-6">
      {/* Sub-view Segmented Control */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setSubView('logs')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subView === 'logs' ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Evaluasi Live &amp; Log Transaksi
          </button>
          <button
            type="button"
            onClick={() => setSubView('patterns')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subView === 'patterns' ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Histori Pola ({patternHistory.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('backtest')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subView === 'backtest' ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Backtest Historis (3.000 Candle)
          </button>
        </div>

        {subView === 'logs' && (
          <div className="flex flex-wrap items-center gap-2.5">
            {archivedLogsCount > 0 && (
              <button
                type="button"
                disabled={loadingArchive}
                onClick={handleToggleArchive}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  showArchive
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-[#111827] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                {loadingArchive
                  ? 'Memuat Arsip...'
                  : showArchive
                  ? `Sembunyikan Arsip (${archivedLogsCount})`
                  : `Muat Arsip (${archivedLogsCount})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => exportCsv(btcLogs)}
              disabled={btcLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg hover:bg-amber-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
            >
              {exportStatus !== null ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">CSV Terekspor ({exportStatus})</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  Ekspor CSV ({btcLogs.length})
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {subView === 'backtest' ? (
        <BacktestPanel config={config} authFetch={authFetch} onDisablePatterns={onDisablePatterns} />
      ) : subView === 'patterns' ? (
        <div className="space-y-5">
          {/* Pattern History Summary KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Total Pola Terbaca</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-100 mt-1">
                {patternStatsSummary.total}
              </div>
              <div className="text-xs text-slate-500 mt-1">Semua timeframe yang dipindai</div>
            </div>
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Terbentuk (Kurang Jadi)</div>
              <div className="text-xl font-semibold font-mono-tabular text-amber-400 mt-1">
                {patternStatsSummary.forming}
              </div>
              <div className="text-xs text-slate-500 mt-1">Struktur muncul sebelum breakout</div>
            </div>
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Terpicu (Breakout)</div>
              <div className="text-xl font-semibold font-mono-tabular text-emerald-400 mt-1">
                {patternStatsSummary.triggered}
              </div>
              <div className="text-xs text-slate-500 mt-1">Konfirmasi pemicu valid</div>
            </div>
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Notifikasi Discord</div>
              <div className="text-xl font-semibold font-mono-tabular text-sky-400 mt-1">
                {patternStatsSummary.discordSent}
              </div>
              <div className="text-xs text-slate-500 mt-1">Terkirim dengan screenshot PNG</div>
            </div>
          </div>

          {/* Pattern History Table */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Catatan Histori Pola &amp; Screenshot Timeframe
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Otomatis mencatat setiap pola yang terbaca pada grafik — termasuk yang masih terbentuk (kurang jadi) maupun terpicu, lengkap dengan gambar chart.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={patSearch}
                    onChange={(e) => setPatSearch(e.target.value)}
                    placeholder="Cari nama pola / video..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <select
                  value={patTfFilter}
                  onChange={(e) => setPatTfFilter(e.target.value as 'ALL' | Timeframe)}
                  className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-amber-500"
                >
                  <option value="ALL">Semua TF</option>
                  <option value="1m">M1</option>
                  <option value="5m">M5</option>
                  <option value="15m">M15</option>
                  <option value="1h">H1</option>
                </select>

                <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
                  {(
                    [
                      { id: 'ALL', label: 'Semua' },
                      { id: 'FORMING', label: 'Terbentuk' },
                      { id: 'TRIGGERED', label: 'Terpicu' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setPatPhaseFilter(item.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        patPhaseFilter === item.id
                          ? 'bg-slate-800 text-amber-400'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <select
                  value={patCategoryFilter}
                  onChange={(e) => setPatCategoryFilter(e.target.value as 'ALL' | PatternCategory)}
                  className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-amber-500 cursor-pointer"
                >
                  <option value="ALL">Semua Kategori</option>
                  {(Object.keys(PATTERN_CATEGORY_LABELS) as PatternCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {PATTERN_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
                  {(['ALL', 'BUY', 'SELL', 'NETRAL'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setPatDirFilter(dir)}
                      className={`px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        patDirFilter === dir
                          ? 'bg-slate-800 text-amber-400'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {dir === 'ALL' ? 'Arah' : dir}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={exportPatternsCsv}
                  disabled={filteredPatterns.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-800 rounded-lg hover:border-amber-500/50 hover:text-amber-300 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Ekspor CSV
                </button>

                {patternHistory.length > 0 && onClearPatternHistory && (
                  confirmClearPatterns ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={clearingPatterns}
                        onClick={async () => {
                          setClearingPatterns(true);
                          try {
                            await onClearPatternHistory();
                            setConfirmClearPatterns(false);
                          } finally {
                            setClearingPatterns(false);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        {clearingPatterns ? 'Menghapus...' : 'Yakin Hapus?'}
                      </button>
                      <button
                        type="button"
                        disabled={clearingPatterns}
                        onClick={() => setConfirmClearPatterns(false)}
                        className="px-2.5 py-1.5 text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearPatterns(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-400 bg-[#0B0F17] border border-slate-800 rounded-lg hover:border-rose-500/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus Histori
                    </button>
                  )
                )}
              </div>
            </div>

            {filteredPatterns.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="text-sm text-slate-300 font-medium">
                  Belum ada histori pola yang tercatat pada filter ini
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Setiap pola yang muncul pada grafik (terbentuk / kurang jadi maupun terpicu) akan langsung dicatat otomatis di sini beserta screenshot timeframe-nya.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400 text-left">
                      <th className="py-3 px-4 font-medium">Waktu Terbaca</th>
                      <th className="py-3 px-3 font-medium">TF</th>
                      <th className="py-3 px-3 font-medium">Pola &amp; Referensi</th>
                      <th className="py-3 px-3 font-medium">Status</th>
                      <th className="py-3 px-3 font-medium">Arah</th>
                      <th className="py-3 px-3 font-medium text-right">Skor</th>
                      <th className="py-3 px-3 font-medium text-right">Harga / Trigger</th>
                      <th className="py-3 px-3 font-medium text-right">SL / TP</th>
                      <th className="py-3 px-3 font-medium">Discord</th>
                      <th className="py-3 px-4 font-medium text-right">Gambar &amp; Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredPatterns.map((p) => {
                      const clock = new Date(p.detectedAt).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      });
                      const date = new Date(p.detectedAt).toLocaleDateString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                      });
                      return (
                        <tr
                          key={p.id}
                          onClick={() => setInspectPattern(p)}
                          className="hover:bg-slate-800/35 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4 font-mono-tabular whitespace-nowrap">
                            <div className="text-slate-200 font-medium">{clock}</div>
                            <div className="text-[10px] text-slate-500">{date}</div>
                          </td>
                          <td className="py-3 px-3 font-mono-tabular font-semibold text-sky-400 uppercase">
                            {p.timeframe}
                          </td>
                          <td className="py-3 px-3 max-w-xs">
                            <div className="text-violet-300 font-medium truncate">{p.patternName}</div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {p.videoRef} · {p.confidenceNote}
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`text-xs font-medium ${
                                p.phase === 'TRIGGERED' ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              {p.phase === 'TRIGGERED' ? 'Terpicu' : 'Terbentuk (Kurang Jadi)'}
                            </span>
                          </td>
                          <td
                            className={`py-3 px-3 font-mono-tabular font-semibold ${
                              p.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {p.direction}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-amber-300 font-semibold">
                            {p.confidenceScore}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                            <div className="text-slate-200">${p.marketPrice.toFixed(2)}</div>
                            <div className="text-[10px] text-sky-400">Trg {p.triggerPrice.toFixed(2)}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                            <div className="text-orange-400">{p.slPrice.toFixed(2)}</div>
                            <div className="text-[10px] text-emerald-400">{p.tpPrice.toFixed(2)}</div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {p.discordSent ? (
                              <span className="text-emerald-400 font-medium">Terkirim</span>
                            ) : p.discordError ? (
                              <span className="text-rose-400" title={p.discordError}>
                                Gagal
                              </span>
                            ) : (
                              <span className="text-slate-500">Standby</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setInspectPattern(p);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded hover:bg-sky-500/20 cursor-pointer"
                            >
                              <ImageIcon className="w-3 h-3" />
                              Chart &amp; PNG
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Total Profit ({metrics.winsCount}x)</div>
              <div className="text-xl font-semibold font-mono-tabular text-emerald-400 mt-1">
                +{formatUsdAmount(metrics.grossProfitUsd)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                Akumulasi posisi profit (USD)
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Total Loss ({metrics.lossesCount}x)</div>
              <div className="text-xl font-semibold font-mono-tabular text-rose-400 mt-1">
                -{formatUsdAmount(metrics.grossLossUsd)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                Akumulasi posisi rugi (USD)
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Net Profit (USD)</div>
              <div
                className={`text-xl font-semibold font-mono-tabular mt-1 ${
                  metrics.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatUsdAmount(metrics.netPnlUsd, true)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                ROI {metrics.roiPct >= 0 ? '+' : ''}{metrics.roiPct.toFixed(2)}%
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Win Rate</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-100 mt-1">
                {metrics.winRate.toFixed(1)}%
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                {metrics.winsCount} Profit · {metrics.lossesCount} Loss ({metrics.total})
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 col-span-2 md:col-span-1">
              <div className="text-xs text-slate-400">Profit Factor &amp; DD</div>
              <div className="text-xl font-semibold font-mono-tabular text-amber-400 mt-1">
                {metrics.profitFactor.toFixed(2)}
              </div>
              <div className="text-xs font-mono-tabular text-slate-500 mt-1">
                Max DD -{formatUsdAmount(metrics.maxDdUsd)}
              </div>
            </div>
          </div>

          {/* Equity Curve + Periodic Summary Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Kurva Ekuitas Akun (USD)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Modal awal {formatUsdAmount(scopeBalances.start)} · Ekuitas terkini{' '}
                    {formatUsdAmount(scopeBalances.end)}
                  </p>
                </div>
                {eqHoverIdx !== null && eqCoords[eqHoverIdx] && (
                  <div className="text-xs font-mono-tabular text-amber-300">
                    {eqCoords[eqHoverIdx].label} ·{' '}
                    <strong className="text-slate-100">{formatUsdAmount(eqCoords[eqHoverIdx].balance)}</strong>
                  </div>
                )}
              </div>
              {metrics.equityPoints.length > 1 ? (
                <svg
                  viewBox={`0 0 ${eqWidth} ${eqHeight}`}
                  className="w-full h-44 select-none"
                  onMouseLeave={() => setEqHoverIdx(null)}
                  onMouseMove={(e) => {
                    if (eqCoords.length <= 1) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const relX = ((e.clientX - rect.left) / rect.width) * eqWidth;
                    const norm = Math.max(0, Math.min(1, (relX - eqPadX) / Math.max(1, eqWidth - eqPadX * 2)));
                    setEqHoverIdx(Math.round(norm * (eqCoords.length - 1)));
                  }}
                >
                  <line x1={eqPadX} y1={eqHeight / 2} x2={eqWidth - eqPadX} y2={eqHeight / 2} stroke="#1E293B" strokeDasharray="3 3" />
                  <path
                    d={eqPath}
                    fill="none"
                    stroke={metrics.netPnlUsd >= 0 ? '#10B981' : '#EF4444'}
                    strokeWidth="2.2"
                  />
                  {eqHoverIdx !== null && eqCoords[eqHoverIdx] && (
                    <g>
                      <line
                        x1={eqCoords[eqHoverIdx].x}
                        y1={eqPadY}
                        x2={eqCoords[eqHoverIdx].x}
                        y2={eqHeight - eqPadY}
                        stroke="#475569"
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={eqCoords[eqHoverIdx].x}
                        cy={eqCoords[eqHoverIdx].y}
                        r="4"
                        fill="#F59E0B"
                        stroke="#0B0F17"
                        strokeWidth="1.5"
                      />
                    </g>
                  )}
                </svg>
              ) : (
                <div className="h-44 flex flex-col items-center justify-center text-center border border-dashed border-slate-800 rounded-lg px-4">
                  <p className="text-xs text-slate-400">
                    Kurva ekuitas akan terbentuk otomatis setelah posisi pertama ditutup (TP Metode Klip / SL Struktur / Manual).
                  </p>
                  <button
                    type="button"
                    onClick={onGoToTerminal}
                    className="mt-3 px-3 py-1.5 text-xs font-medium text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg hover:bg-amber-500/20 transition-colors cursor-pointer"
                  >
                    Buka Terminal &amp; Entry
                  </button>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col">
              <h3 className="text-sm font-semibold text-slate-100">Evaluasi Performa Berkala</h3>
              <p className="text-xs text-slate-400 mt-0.5 mb-3">
                Rekapitulasi hasil transaksi {PATTERN_CATALOG.length} Pola PDF ({eff.enabledPatterns.length} aktif) per tanggal.
              </p>
              {dailyBreakdown.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg p-4">
                  Belum ada transaksi tertutup pada periode ini.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 text-left">
                        <th className="py-2 font-medium">Tanggal</th>
                        <th className="py-2 font-medium text-right">Trade</th>
                        <th className="py-2 font-medium text-right">W/L</th>
                        <th className="py-2 font-medium text-right">Poin</th>
                        <th className="py-2 font-medium text-right">Net USD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono-tabular">
                      {dailyBreakdown.map((d) => (
                        <tr key={d.dateKey} className="hover:bg-slate-800/30">
                          <td className="py-2.5 font-sans text-slate-200">{d.dateKey}</td>
                          <td className="py-2.5 text-right text-slate-300">{d.count}</td>
                          <td className="py-2.5 text-right text-slate-300">
                            {d.wins}/{d.losses}
                          </td>
                          <td className={`py-2.5 text-right ${d.netPoints >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {d.netPoints >= 0 ? '+' : ''}{d.netPoints.toFixed(1)}
                          </td>
                          <td className={`py-2.5 text-right font-semibold ${d.netUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {formatUsdAmount(d.netUsd, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Live Per-Pattern Performance Breakdown (117 PDF Patterns: 100 Workbook + 21 Videos) */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Ringkasan Per Pola Live ({PATTERN_CATALOG.length} Pola PDF · 100 Workbook + 21 Video)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Klik kartu pola untuk menyaring tabel log transaksi live.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(() => {
                  const activeCount = livePatternStats.filter((ps) => ps.trades > 0).length;
                  return activeCount > 0 && activeCount < livePatternStats.length ? (
                    <button
                      type="button"
                      onClick={() => setShowAllLivePatterns((prev) => !prev)}
                      className="px-2.5 py-1 text-xs font-medium text-sky-300 bg-sky-500/10 border border-sky-500/30 hover:bg-sky-500/20 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      {showAllLivePatterns
                        ? `Hanya Ada Trade (${activeCount})`
                        : `Semua ${livePatternStats.length} Pola`}
                    </button>
                  ) : null;
                })()}
                {patternFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setPatternFilter('ALL')}
                    className="text-xs text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    Reset Filter Pola
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 max-h-80 overflow-y-auto pr-1">
              {(() => {
                const traded = livePatternStats.filter((ps) => ps.trades > 0);
                const list = showAllLivePatterns || traded.length === 0 ? livePatternStats : traded;
                return list.map((ps) => {
                  const selected = patternFilter === ps.id;
                  const biasColor =
                    ps.bias === 'BUY' ? 'text-emerald-400' : ps.bias === 'SELL' ? 'text-rose-400' : 'text-sky-400';
                  return (
                    <button
                      key={ps.id}
                      type="button"
                      onClick={() => setPatternFilter(selected ? 'ALL' : ps.id)}
                      className={`text-left rounded-lg p-3 border transition-colors cursor-pointer space-y-1.5 ${
                        selected
                          ? 'bg-amber-500/10 border-amber-500/50'
                          : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">{ps.name}</span>
                        <span className={`text-[10px] font-mono-tabular font-semibold ${biasColor}`}>
                          {ps.bias}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                        <span className="text-slate-400 truncate">{ps.videoRef}</span>
                        <span className="text-slate-300 shrink-0">
                          {ps.trades}x · WR {ps.winRate.toFixed(0)}%
                        </span>
                      </div>
                      <div
                        className={`text-xs font-mono-tabular font-semibold ${
                          ps.netUsd > 0 ? 'text-emerald-400' : ps.netUsd < 0 ? 'text-rose-400' : 'text-slate-400'
                        }`}
                      >
                        {formatUsdAmount(ps.netUsd, true)} USD
                      </div>
                    </button>
                  );
                });
              })()}
            </div>
          </section>

          {/* Skipped Signals Log (Live Daily Limit / Unavailable Candle) */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Log Sinyal Diabaikan ({skippedSignals.length})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Catatan sinyal yang diabaikan setelah batas {eff.maxTradesPerDay} transaksi/hari ({eff.tradingTimezone}) tercapai atau kondisi tidak memenuhi.
                  </p>
                </div>
              </div>
            </div>
            {skippedSignals.length === 0 ? (
              <div className="py-6 px-5 text-center text-xs text-slate-500">
                Belum ada sinyal breakout yang diabaikan oleh batas transaksi harian.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-56">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400 text-left">
                      <th className="py-2.5 px-4 font-medium">Waktu</th>
                      <th className="py-2.5 px-3 font-medium">Hari ({eff.tradingTimezone})</th>
                      <th className="py-2.5 px-3 font-medium">Sinyal</th>
                      <th className="py-2.5 px-3 font-medium text-right">Harga Close</th>
                      <th className="py-2.5 px-4 font-medium">Alasan Diabaikan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {skippedSignals.map((sk) => (
                      <tr key={sk.id} className="hover:bg-slate-800/30">
                        <td className="py-2 px-4 font-mono-tabular text-slate-300">
                          {new Date(sk.timestamp).toLocaleString('id-ID')}
                        </td>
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

          {/* Auto Trade Log Table */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Log Transaksi Otomatis</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Seluruh eksekusi Bot Auto / Manual (USD) maupun sinkronisasi MT5 Exness tercatat otomatis.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari Entry # / ticket..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <select
                  value={logCategoryFilter}
                  onChange={(e) => setLogCategoryFilter(e.target.value as 'ALL' | PatternCategory)}
                  className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-amber-500 cursor-pointer"
                >
                  <option value="ALL">Semua Kategori</option>
                  {(Object.keys(PATTERN_CATEGORY_LABELS) as PatternCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {PATTERN_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>

                <select
                  value={patternFilter}
                  onChange={(e) => setPatternFilter(e.target.value as PatternId | 'ALL')}
                  className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-amber-500"
                >
                  <option value="ALL">Semua Pola PDF</option>
                  {PATTERN_CATALOG.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
                  {(
                    [
                      { id: 'ALL', label: 'Semua' },
                      { id: 'TP_HIT', label: 'TP Hit' },
                      { id: 'SL_HIT', label: 'SL Hit' },
                      { id: 'AUTO_BOT', label: 'Auto Bot' },
                      { id: 'MANUAL', label: 'Manual' },
                      { id: 'MT5_EXNESS', label: 'MT5' },
                    ] as { id: LogFilter; label: string }[]
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        filter === item.id ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => exportCsv(filteredLogs)}
                  disabled={filteredLogs.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-800 rounded-lg hover:border-amber-500/50 hover:text-amber-300 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Ekspor CSV
                </button>

                {(tradeLogs.length > 0 || skippedSignals.length > 0) && (
                  confirmClearLogs ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={clearingLogs}
                        onClick={async () => {
                          setClearingLogs(true);
                          try {
                            await onClearLogs();
                            setConfirmClearLogs(false);
                          } finally {
                            setClearingLogs(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        {clearingLogs ? 'Menghapus Permanen...' : 'Yakin Hapus Permanen?'}
                      </button>
                      <button
                        type="button"
                        disabled={clearingLogs}
                        onClick={() => setConfirmClearLogs(false)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg hover:text-white cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearLogs(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-400 bg-[#0B0F17] border border-slate-800 rounded-lg hover:border-rose-500/40 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus Log
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 bg-[#0D131F] border-b border-slate-800 text-xs font-mono-tabular">
              <span className="font-sans text-slate-400">
                Rekap Histori ({filteredSummary.count} transaksi):
              </span>
              <div className="flex flex-wrap items-center gap-4">
                <span className="text-slate-300">
                  Total Profit ({filteredSummary.wins}):{' '}
                  <strong className="text-emerald-400">
                    +{formatUsdAmount(filteredSummary.profitUsd)}
                  </strong>
                </span>
                <span className="text-slate-300">
                  Total Loss ({filteredSummary.losses}):{' '}
                  <strong className="text-rose-400">
                    -{formatUsdAmount(filteredSummary.lossUsd)}
                  </strong>
                </span>
                <span className="text-slate-300">
                  Selisih Bersih:{' '}
                  <strong className={filteredSummary.netUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {formatUsdAmount(filteredSummary.netUsd, true)}
                  </strong>
                </span>
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="text-sm text-slate-300 font-medium">Belum ada log transaksi yang cocok</p>
                <p className="text-xs text-slate-500 mt-1">
                  Jalankan bot pada tab Terminal &amp; Bot atau lakukan Entry Manual untuk mencatat riwayat transaksi.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400 text-left">
                      <th className="py-3 px-4 font-medium">No. Entry / Ticket</th>
                      <th className="py-3 px-3 font-medium">Jam Entry</th>
                      <th className="py-3 px-3 font-medium">Pola PDF</th>
                      <th className="py-3 px-3 font-medium">Arah</th>
                      <th className="py-3 px-3 font-medium">Sumber</th>
                      <th className="py-3 px-3 font-medium text-right">Lot</th>
                      <th className="py-3 px-3 font-medium text-right">Entry</th>
                      <th className="py-3 px-3 font-medium text-right">Exit</th>
                      <th className="py-3 px-3 font-medium text-right">Poin</th>
                      <th className="py-3 px-3 font-medium text-right">Komisi</th>
                      <th className="py-3 px-3 font-medium text-right">PnL (USD)</th>
                      <th className="py-3 px-3 font-medium">Status Tutup</th>
                      <th className="py-3 px-3 font-medium">Jam Exit &amp; Analisa</th>
                      <th className="py-3 px-3 font-medium text-right">Replay</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredLogs.map((t, idx) => {
                      const entryNo = t.entryOrderNumber ?? filteredLogs.length - idx;
                      const entryClock = new Date(t.openedAt).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      });
                      const entryDate = new Date(t.openedAt).toLocaleDateString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                      });
                      const exitClock = new Date(t.closedAt).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      });
                      return (
                        <tr
                          key={t.id}
                          onClick={() => setInspectTrade(t)}
                          title="Klik baris untuk memutar replay chart candlestick transaksi ini"
                          className="hover:bg-slate-800/35 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4 font-mono-tabular whitespace-nowrap">
                            <span className="text-amber-300 text-[11px] font-semibold mr-2">
                              Entry #{entryNo}
                            </span>
                            <span className="text-slate-300">#{t.ticket}</span>
                          </td>
                          <td className="py-3 px-3 font-mono-tabular whitespace-nowrap">
                            <div className="text-slate-200 font-medium">{entryClock}</div>
                            <div className="text-[10px] text-slate-500">{entryDate}</div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="text-violet-300 font-medium">{t.patternName ?? 'Struktur S/R'}</div>
                            {t.videoRef && <div className="text-[10px] text-slate-500">{t.videoRef}</div>}
                          </td>
                          <td className={`py-3 px-3 font-semibold ${t.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {t.side}
                          </td>
                          <td className="py-3 px-3 text-slate-400 whitespace-nowrap">
                            {t.source === 'AUTO_BOT' ? 'Auto Bot' : t.source === 'MT5_EXNESS' ? 'MT5 Exness' : 'Entry Manual'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-amber-300 font-medium">{t.lotSize.toFixed(2)}</td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-slate-300">{t.entryPrice.toFixed(2)}</td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-slate-200">{t.exitPrice.toFixed(2)}</td>
                          <td className={`py-3 px-3 text-right font-mono-tabular ${t.pointsCaptured >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {t.pointsCaptured >= 0 ? '+' : ''}{t.pointsCaptured.toFixed(1)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-slate-400">
                            -${(t.commissionUsd ?? 0).toFixed(2)}
                          </td>
                          <td className={`py-3 px-3 text-right font-mono-tabular font-semibold ${t.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {formatUsdAmount(t.pnlUsd, true)}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`text-xs font-medium ${
                                t.closeReason === 'TP_HIT' || t.closeReason === 'PARTIAL_TP'
                                  ? 'text-emerald-400'
                                  : t.closeReason === 'SL_HIT'
                                  ? 'text-rose-400'
                                  : 'text-amber-400'
                              }`}
                            >
                              {t.closeReason === 'TP_HIT'
                                ? 'Take Profit'
                                : t.closeReason === 'PARTIAL_TP'
                                ? 'Partial TP'
                                : t.closeReason === 'SL_HIT'
                                ? 'Stop Loss'
                                : t.closeReason === 'MT5_CLOSED'
                                ? 'MT5 Tutup'
                                : 'Tutup Manual'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-slate-400 max-w-xs truncate" title={t.entryReason}>
                            <span className="font-mono-tabular text-slate-300">{exitClock}</span> · {t.entryReason}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setInspectTrade(t);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded hover:bg-sky-500/20 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              Chart
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <TradeInspectModal trade={inspectTrade} authFetch={authFetch} onClose={() => setInspectTrade(null)} />
      <PatternHistoryModal
        entry={inspectPattern}
        authFetch={authFetch}
        onClose={() => setInspectPattern(null)}
        onResendDiscord={
          onResendPatternDiscord ??
          (async () => ({ ok: false, message: 'Fitur kirim ulang Discord tidak tersedia.' }))
        }
      />
    </div>
  );
};
