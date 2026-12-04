import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, RotateCcw, Search, SlidersHorizontal, TrendingDown, TrendingUp } from 'lucide-react';
import {
  ALL_PATTERN_IDS,
  calculatePatternTradeSetup,
  formatUsdAmount,
  getEffectiveConfig,
  getSymbolPresetDefaults,
  PATTERN_CATALOG,
  PATTERN_CATEGORY_LABELS,
  PATTERN_STRATEGY_PRESETS,
  SUPPORTED_TIMEFRAMES,
  SUPPORTED_TIMEZONES,
} from '../shared/indicators.ts';
import type {
  BotConfig,
  MarketAnalysis,
  PatternCategory,
  PatternId,
  SkippedSignalEntry,
} from '../shared/types.ts';

interface PreEntryChecklistProps {
  analysis: MarketAnalysis | null;
  config: BotConfig;
  balanceUsd: number;
  botRunning: boolean;
  skippedSignals?: SkippedSignalEntry[];
  selectedPatternId?: string | null;
  onSelectPattern?: (id: string | null) => void;
  onUpdateConfig: (partial: Partial<BotConfig> & { applySymbolDefaults?: boolean }) => Promise<boolean | void>;
  onManualTrade: (side: 'BUY' | 'SELL') => Promise<void>;
}

export const PreEntryChecklist: React.FC<PreEntryChecklistProps> = ({
  analysis,
  config,
  balanceUsd,
  botRunning,
  skippedSignals = [],
  selectedPatternId,
  onSelectPattern,
  onUpdateConfig,
  onManualTrade,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<BotConfig>(() => getEffectiveConfig(config));
  const [draftPatSearch, setDraftPatSearch] = useState('');
  const [draftPatCat, setDraftPatCat] = useState<'ALL' | 'WORKBOOK_100' | PatternCategory>('ALL');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const eff = getEffectiveConfig(config);

  useEffect(() => {
    if (!editing) {
      setDraft(getEffectiveConfig(config));
    }
  }, [config, editing]);

  const filteredCatalog = useMemo(() => {
    const q = draftPatSearch.trim().toLowerCase();
    return PATTERN_CATALOG.filter((p) => {
      if (draftPatCat === 'WORKBOOK_100' && p.sourcePack !== 'WORKBOOK_100') return false;
      if (draftPatCat !== 'ALL' && draftPatCat !== 'WORKBOOK_100' && p.category !== draftPatCat) return false;
      if (q) {
        const hay = `${p.name} ${p.videoRef} ${p.id} ${p.workbookNumber ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [draftPatSearch, draftPatCat]);

  const openEditor = () => {
    setDraft(getEffectiveConfig(config));
    setFormError(null);
    setEditing(!editing);
  };

  const handleApplyPreset = () => {
    const preset = getSymbolPresetDefaults();
    setDraft((prev) => ({ ...prev, ...preset }));
    setFormError(null);
  };

  const toggleDraftPattern = (id: PatternId) => {
    setDraft((prev) => {
      const exists = prev.enabledPatterns.includes(id);
      const next = exists
        ? prev.enabledPatterns.filter((p) => p !== id)
        : [...prev.enabledPatterns, id];
      return { ...prev, enabledPatterns: next };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.enabledPatterns || draft.enabledPatterns.length === 0) {
      setFormError(`Pilih minimal 1 pola dari daftar ${PATTERN_CATALOG.length} pola PDF.`);
      return;
    }
    if (!Number.isFinite(draft.patternWindowBars) || draft.patternWindowBars < 24 || draft.patternWindowBars > 120) {
      setFormError('Window Scan Pola harus di antara 24 sampai 120 candle.');
      return;
    }
    if (!Number.isFinite(draft.pivotLookback) || draft.pivotLookback < 1 || draft.pivotLookback > 5) {
      setFormError('Pivot Lookback harus di antara 1 sampai 5 candle.');
      return;
    }
    if (!Number.isFinite(draft.slBufferUsd) || draft.slBufferUsd < 0.5 || draft.slBufferUsd > 50) {
      setFormError('Buffer Stop Loss ($) harus di antara 0.5 sampai 50.');
      return;
    }
    if (!Number.isFinite(draft.fallbackRiskReward) || draft.fallbackRiskReward < 1 || draft.fallbackRiskReward > 5) {
      setFormError('Fallback RR (Asumsi Pelengkap) harus di antara 1 sampai 5.');
      return;
    }
    if (!Number.isFinite(draft.riskPercentPerTrade) || draft.riskPercentPerTrade < 0.1 || draft.riskPercentPerTrade > 10) {
      setFormError('Risiko per Transaksi (%) harus di antara 0.1% sampai 10%.');
      return;
    }
    if (!Number.isFinite(draft.maxTradesPerDay) || draft.maxTradesPerDay < 1 || draft.maxTradesPerDay > 20) {
      setFormError('Maksimal Transaksi per Hari harus di antara 1 sampai 20.');
      return;
    }
    if (!Number.isFinite(draft.maxOpenPositions) || draft.maxOpenPositions < 1 || draft.maxOpenPositions > 20) {
      setFormError('Maks Posisi Sekaligus harus di antara 1 sampai 20.');
      return;
    }
    if (!Number.isFinite(draft.simulatedSpreadUsd) || draft.simulatedSpreadUsd < 0 || draft.simulatedSpreadUsd > 40) {
      setFormError('Simulasi Spread ($) harus di antara 0 sampai 40.');
      return;
    }
    if (!Number.isFinite(draft.maxSpreadUsd) || draft.maxSpreadUsd < 0.2 || draft.maxSpreadUsd > 100) {
      setFormError('Maks Spread Aman ($) harus di antara 0.2 sampai 100.');
      return;
    }
    const minLotVal = Number(draft.randomLotMin ?? 0.3);
    const maxLotVal = Number(draft.randomLotMax ?? 1);
    if (!Number.isFinite(minLotVal) || minLotVal < 0.01 || minLotVal > 100) {
      setFormError('Lot Random Min harus di antara 0.01 sampai 100.');
      return;
    }
    if (!Number.isFinite(maxLotVal) || maxLotVal < minLotVal || maxLotVal > 100) {
      setFormError('Lot Random Max harus >= Lot Min dan maksimal 100.');
      return;
    }

    if (!Number.isFinite(draft.commissionPerLotUsd) || draft.commissionPerLotUsd < 0 || draft.commissionPerLotUsd > 50) {
      setFormError('Komisi per Lot ($) harus di antara 0 sampai 50.');
      return;
    }
    if (!Number.isFinite(draft.slippageUsd) || draft.slippageUsd < 0 || draft.slippageUsd > 30) {
      setFormError('Simulasi Slippage ($) harus di antara 0 sampai 30.');
      return;
    }
    if (!Number.isFinite(draft.maxDailyLossUsd) || draft.maxDailyLossUsd < 10 || draft.maxDailyLossUsd > 50000) {
      setFormError('Batas Rugi Harian ($) harus di antara 10 sampai 50.000.');
      return;
    }
    if (!Number.isFinite(draft.maxConsecutiveLosses) || draft.maxConsecutiveLosses < 1 || draft.maxConsecutiveLosses > 15) {
      setFormError('Maksimal Loss Beruntun harus di antara 1 sampai 15.');
      return;
    }
    if (!Number.isFinite(draft.minConfidenceScore) || draft.minConfidenceScore < 35 || draft.minConfidenceScore > 95) {
      setFormError('Min Skor Konfidensi harus di antara 35 sampai 95.');
      return;
    }
    if (!Number.isFinite(draft.minRiskReward) || draft.minRiskReward < 0.5 || draft.minRiskReward > 5) {
      setFormError('Minimal R:R (1:x) harus di antara 0.5 sampai 5.0.');
      return;
    }
    if (!Number.isFinite(draft.tpDistanceUsd) || draft.tpDistanceUsd < 1 || draft.tpDistanceUsd > 5000) {
      setFormError('Jarak Auto Stop Profit (+$) harus di antara $1 sampai $5.000.');
      return;
    }
    if (!Number.isFinite(draft.slDistanceUsd) || draft.slDistanceUsd < 1 || draft.slDistanceUsd > 5000) {
      setFormError('Jarak Auto Stop Rugi (-$) harus di antara $1 sampai $5.000.');
      return;
    }

    setFormError(null);
    setSaving(true);
    try {
      const ok = await onUpdateConfig({
        symbol: 'BTCUSDm',
        timeframe: draft.timeframe,
        enabledPatterns: draft.enabledPatterns,
        patternWindowBars: Math.round(draft.patternWindowBars),
        pivotLookback: Math.round(draft.pivotLookback),
        requireCandleClose: draft.requireCandleClose,
        useVolumeFilter: draft.useVolumeFilter,
        htfConfirmationEnabled: draft.htfConfirmationEnabled,
        slBufferUsd: Number(draft.slBufferUsd.toFixed(2)),
        fallbackRiskReward: Number(draft.fallbackRiskReward.toFixed(2)),
        riskPercentPerTrade: Number(draft.riskPercentPerTrade.toFixed(2)),
        lotMode: draft.lotMode === 'RISK_PCT' ? 'RISK_PCT' : 'RANDOM',
        randomLotMin: Number(minLotVal.toFixed(2)),
        randomLotMax: Number(maxLotVal.toFixed(2)),
        enforceDailyLimit: draft.enforceDailyLimit,
        maxTradesPerDay: Math.round(draft.maxTradesPerDay),
        tradingTimezone: draft.tradingTimezone,
        enforceMaxOpenPositions: draft.enforceMaxOpenPositions,
        maxOpenPositions: Math.round(draft.maxOpenPositions),
        simulatedSpreadUsd: Number(draft.simulatedSpreadUsd.toFixed(2)),
        maxSpreadUsd: Number(draft.maxSpreadUsd.toFixed(2)),
        commissionPerLotUsd: Number(draft.commissionPerLotUsd.toFixed(2)),
        slippageUsd: Number(draft.slippageUsd.toFixed(2)),
        autoBreakevenEnabled: draft.autoBreakevenEnabled,
        breakevenTriggerRr: Number(draft.breakevenTriggerRr.toFixed(2)),
        trailingStopEnabled: draft.trailingStopEnabled,
        trailingAtrMultiplier: Number(draft.trailingAtrMultiplier.toFixed(2)),
        partialTpEnabled: draft.partialTpEnabled,
        partialTpRr: Number(draft.partialTpRr.toFixed(2)),
        enforceDailyLossLimit: draft.enforceDailyLossLimit,
        maxDailyLossUsd: Number(draft.maxDailyLossUsd.toFixed(2)),
        enforceConsecutiveLossStop: draft.enforceConsecutiveLossStop,
        maxConsecutiveLosses: Math.round(draft.maxConsecutiveLosses),
        sessionFilterEnabled: draft.sessionFilterEnabled,
        sessionStartHour: Math.max(0, Math.min(23, Math.round(draft.sessionStartHour))),
        sessionEndHour: Math.max(0, Math.min(23, Math.round(draft.sessionEndHour))),
        minConfidenceScore: Math.round(draft.minConfidenceScore),
        minRiskReward: Number(draft.minRiskReward.toFixed(2)),
        useDistanceTpEnabled: draft.useDistanceTpEnabled,
        tpDistanceUsd: Number(draft.tpDistanceUsd.toFixed(2)),
        useDistanceSlEnabled: draft.useDistanceSlEnabled,
        slDistanceUsd: Number(draft.slDistanceUsd.toFixed(2)),
        lotSize: 0.01,
      });
      if (ok !== false) {
        setEditing(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const activePat = analysis?.activePattern ?? null;
  const previewSide = activePat?.direction ?? 'BUY';
  const previewEntry = analysis?.nextEntryOpenPrice ?? analysis?.price ?? 60000;
  const previewAtr = analysis?.atr ?? 30;
  const previewRawSl =
    previewSide === 'BUY'
      ? (analysis?.projectedSlBuy ?? previewEntry - previewAtr * 1.2)
      : (analysis?.projectedSlSell ?? previewEntry + previewAtr * 1.2);
  const previewRawTp =
    previewSide === 'BUY'
      ? (analysis?.projectedTpBuy ?? previewEntry + previewAtr * 2.4)
      : (analysis?.projectedTpSell ?? previewEntry - previewAtr * 2.4);

  const previewSetup = calculatePatternTradeSetup(
    previewSide,
    previewEntry,
    previewRawSl,
    previewRawTp,
    eff,
    balanceUsd,
    previewAtr
  );
  const riskTargetUsd = Number(((Math.max(10, balanceUsd) * eff.riskPercentPerTrade) / 100).toFixed(2));
  const draftRiskUsd = Number(((Math.max(10, balanceUsd) * (draft.riskPercentPerTrade || 1)) / 100).toFixed(2));

  return (
    <aside className="bg-[#111827] border border-slate-800 rounded-xl flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            {editing
              ? `Bot Config — ${PATTERN_CATALOG.length} Pola PDF`
              : 'Alur 5 Langkah Pola PDF'}
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {editing
              ? 'Pilih pola aktif, filter volume selektif, buffer stop & lot'
              : analysis
              ? `${analysis.confluencePassed}/${analysis.confluenceTotal} syarat lolos · ${eff.enabledPatterns.length}/${PATTERN_CATALOG.length} pola aktif`
              : 'Memuat pemindai pola...'}
          </p>
        </div>
        <button
          type="button"
          onClick={openEditor}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
            editing
              ? 'bg-amber-400/15 border-amber-500/50 text-amber-300'
              : 'text-slate-300 bg-[#0B0F17] border-slate-800 hover:text-white hover:border-slate-700'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          {editing ? 'Tutup Config' : 'Bot Config'}
        </button>
      </div>

      {editing ? (
        <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
          <div className="space-y-2 px-3 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-[11px] text-slate-400 block">Pasaran / Timeframe</span>
                <span className="text-xs font-semibold text-amber-300 font-mono-tabular">
                  BTCUSDm · {draft.timeframe.toUpperCase()}
                </span>
              </div>
              <button
                type="button"
                onClick={handleApplyPreset}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-300 bg-amber-400/10 border border-amber-500/30 rounded-md hover:bg-amber-400/20 transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                Default Strategi
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 bg-[#111827] border border-slate-800 rounded-md">
              {SUPPORTED_TIMEFRAMES.map((tf) => (
                <button
                  key={tf.value}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, timeframe: tf.value }))}
                  className={`py-1 text-[11px] font-mono-tabular rounded cursor-pointer transition-colors ${
                    draft.timeframe === tf.value
                      ? 'bg-amber-400 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tf.value.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {/* 117 Patterns Selector (100 Workbook + 21 Video) */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-100">
                Pola Chart Aktif ({draft.enabledPatterns.length}/{PATTERN_CATALOG.length})
              </span>
              <div className="flex items-center gap-2">
                {filteredCatalog.length > 0 && filteredCatalog.length < PATTERN_CATALOG.length && (
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        enabledPatterns: Array.from(new Set([...prev.enabledPatterns, ...filteredCatalog.map((p) => p.id)])),
                      }))
                    }
                    className="text-[11px] text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    + {filteredCatalog.length} Terfilter
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, enabledPatterns: [...ALL_PATTERN_IDS] }))}
                  className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer"
                >
                  Semua ({PATTERN_CATALOG.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, enabledPatterns: [ALL_PATTERN_IDS[0]] }))}
                  className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Reset 1 Pola
                </button>
              </div>
            </div>

            {/* 1-Click Strategy Presets */}
            <div className="flex flex-wrap gap-1.5">
              {PATTERN_STRATEGY_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.description}
                  onClick={() => setDraft((prev) => ({ ...prev, enabledPatterns: [...preset.patternIds] }))}
                  className="px-2 py-1 text-[10px] font-medium bg-[#111827] border border-slate-800 hover:border-amber-500/50 text-slate-300 hover:text-amber-300 rounded-md transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <div className="relative">
                <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={draftPatSearch}
                  onChange={(e) => setDraftPatSearch(e.target.value)}
                  placeholder="Cari pola / #nomor..."
                  className="w-full pl-7 pr-2 py-1 text-[11px] bg-[#111827] border border-slate-800 rounded-md text-slate-200 placeholder:text-slate-500 outline-none focus:border-amber-500/50"
                />
              </div>
              <select
                value={draftPatCat}
                onChange={(e) => setDraftPatCat(e.target.value as 'ALL' | 'WORKBOOK_100' | PatternCategory)}
                className="px-2 py-1 text-[11px] bg-[#111827] border border-slate-800 rounded-md text-slate-200 outline-none cursor-pointer"
              >
                <option value="ALL">Semua Kategori ({PATTERN_CATALOG.length})</option>
                <option value="WORKBOOK_100">PDF Workbook (100)</option>
                {(Object.keys(PATTERN_CATEGORY_LABELS) as PatternCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {PATTERN_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
              {filteredCatalog.length === 0 ? (
                <div className="py-4 text-center text-[11px] text-slate-500">
                  Tidak ada pola yang cocok dengan pencarian.
                </div>
              ) : (
                filteredCatalog.map((pat) => {
                  const checked = draft.enabledPatterns.includes(pat.id);
                  const biasColor =
                    pat.bias === 'BUY' ? 'text-emerald-400' : pat.bias === 'SELL' ? 'text-rose-400' : 'text-sky-400';
                  return (
                    <label
                      key={pat.id}
                      className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#111827] border-slate-700'
                          : 'bg-[#090D14] border-slate-800/60 opacity-60'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDraftPattern(pat.id)}
                        className="w-3.5 h-3.5 mt-0.5 accent-amber-500 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] font-semibold text-slate-100 truncate">
                            {pat.name}
                          </span>
                          <span className={`text-[10px] font-mono-tabular shrink-0 ${biasColor}`}>
                            {pat.bias} · {pat.videoRef}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 block leading-snug">
                          {pat.usesVolume ? 'Volume selektif aktif · ' : 'Tanpa syarat volume · '}
                          {pat.targetRule}
                        </span>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Scanner & PDF Synthesis Controls */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3 space-y-2.5">
            <div className="text-xs font-semibold text-slate-100">
              Parameter Pemindai &amp; Filter Klip
            </div>

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="text-[11px] font-medium text-slate-200 block">
                  Konfirmasi Candle Close
                </span>
                <span className="text-[10px] text-slate-400">
                  Mencegah false breakout (entry di close menembus garis)
                </span>
              </div>
              <input
                type="checkbox"
                checked={draft.requireCandleClose}
                onChange={(e) => setDraft((prev) => ({ ...prev, requireCandleClose: e.target.checked }))}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer pt-1.5 border-t border-slate-800/70">
              <div>
                <span className="text-[11px] font-medium text-slate-200 block">
                  Volume Selektif (Flag, Cup/Handle, Wedge)
                </span>
                <span className="text-[10px] text-slate-400">
                  Langkah 5 PDF: Hanya diterapkan pada pola yang menyebut volume
                </span>
              </div>
              <input
                type="checkbox"
                checked={draft.useVolumeFilter}
                onChange={(e) => setDraft((prev) => ({ ...prev, useVolumeFilter: e.target.checked }))}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer pt-1.5 border-t border-slate-800/70">
              <div>
                <span className="text-[11px] font-medium text-slate-200 block">
                  Konfirmasi Tren Timeframe Lebih Tinggi (HTF)
                </span>
                <span className="text-[10px] text-slate-400">
                  Tolak entry jika melawan bias tren agregasi HTF
                </span>
              </div>
              <input
                type="checkbox"
                checked={draft.htfConfirmationEnabled}
                onChange={(e) => setDraft((prev) => ({ ...prev, htfConfirmationEnabled: e.target.checked }))}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Window Scan (bar)</span>
                <input
                  type="number"
                  min={24}
                  max={120}
                  value={draft.patternWindowBars}
                  onChange={(e) => setDraft((prev) => ({ ...prev, patternWindowBars: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-sky-300 font-mono-tabular focus:outline-none focus:border-amber-500"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Pivot Lookback</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={draft.pivotLookback}
                  onChange={(e) => setDraft((prev) => ({ ...prev, pivotLookback: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-violet-300 font-mono-tabular focus:outline-none focus:border-amber-500"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Buffer SL ($)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={50}
                  value={draft.slBufferUsd}
                  onChange={(e) => setDraft((prev) => ({ ...prev, slBufferUsd: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Fallback RR (Asumsi Crab)</span>
                <input
                  type="number"
                  step="0.5"
                  min={1}
                  max={5}
                  value={draft.fallbackRiskReward}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fallbackRiskReward: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-emerald-300 font-mono-tabular focus:outline-none focus:border-amber-500"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Min Skor (35–95)</span>
                <input
                  type="number"
                  min={35}
                  max={95}
                  value={draft.minConfidenceScore}
                  onChange={(e) => setDraft((prev) => ({ ...prev, minConfidenceScore: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-amber-300 font-mono-tabular focus:outline-none focus:border-amber-500"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Min R:R (1 : x)</span>
                <input
                  type="number"
                  step="0.1"
                  min={0.5}
                  max={5}
                  value={draft.minRiskReward}
                  onChange={(e) => setDraft((prev) => ({ ...prev, minRiskReward: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-emerald-300 font-mono-tabular focus:outline-none focus:border-amber-500"
                />
              </label>
            </div>
          </div>

          {/* Fixed Distance ($) Auto Stop Profit & Loss */}
          <div className="rounded-xl bg-[#0B0F17] border border-emerald-500/30 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-100">
                Auto Stop Profit &amp; Rugi per Jarak ($)
              </span>
              <span className="text-[10px] font-mono-tabular text-emerald-400">
                {draft.useDistanceTpEnabled ? `+$${draft.tpDistanceUsd.toFixed(0)}` : 'TP Klip'} · {draft.useDistanceSlEnabled ? `-$${draft.slDistanceUsd.toFixed(0)}` : 'SL Struktur'}
              </span>
            </div>

            <div className="grid grid-cols-12 gap-2 items-center">
              <label className="col-span-7 flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.useDistanceTpEnabled}
                  onChange={(e) => setDraft((prev) => ({ ...prev, useDistanceTpEnabled: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-emerald-500"
                />
                <span>Stop Profit Jarak (+$)</span>
              </label>
              <div className="col-span-5 relative">
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono-tabular text-emerald-400 pointer-events-none">
                  +$
                </span>
                <input
                  type="number"
                  step="0.5"
                  min={1}
                  max={5000}
                  disabled={!draft.useDistanceTpEnabled}
                  value={draft.tpDistanceUsd}
                  onChange={(e) => setDraft((prev) => ({ ...prev, tpDistanceUsd: Number(e.target.value) }))}
                  className="w-full pl-6 pr-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-emerald-300 font-mono-tabular disabled:opacity-45 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2 items-center">
              <label className="col-span-7 flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.useDistanceSlEnabled}
                  onChange={(e) => setDraft((prev) => ({ ...prev, useDistanceSlEnabled: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-rose-500"
                />
                <span>Stop Rugi Jarak (-$)</span>
              </label>
              <div className="col-span-5 relative">
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono-tabular text-rose-400 pointer-events-none">
                  -$
                </span>
                <input
                  type="number"
                  step="0.5"
                  min={1}
                  max={5000}
                  disabled={!draft.useDistanceSlEnabled}
                  value={draft.slDistanceUsd}
                  onChange={(e) => setDraft((prev) => ({ ...prev, slDistanceUsd: Number(e.target.value) }))}
                  className="w-full pl-6 pr-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-rose-300 font-mono-tabular disabled:opacity-45 focus:outline-none focus:border-rose-500"
                />
              </div>
            </div>

            <p className="text-[10px] text-slate-400 leading-snug">
              Otomatis menutup posisi profit begitu Jarak ($) menyentuh <strong className="text-emerald-300">+${draft.tpDistanceUsd}</strong>{draft.useDistanceSlEnabled ? <> dan cut loss jika menyentuh <strong className="text-rose-300">-${draft.slDistanceUsd}</strong></> : ' (SL masih mengikuti struktur pola kecuali Stop Rugi Jarak dicentang)'}.
            </p>
          </div>

          {/* Lot Sizing Mode (Random 0.30-1.00 vs Risk %) */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-100">Ukuran Taruhan Lot</span>
              <span className="text-[10px] font-mono-tabular text-amber-300">
                {draft.lotMode === 'RISK_PCT'
                  ? `Otomatis ${draft.riskPercentPerTrade}% Modal (${formatUsdAmount(draftRiskUsd)})`
                  : `Random ${Number(draft.randomLotMin ?? 0.3).toFixed(2)}–${Number(draft.randomLotMax ?? 1).toFixed(2)} Lot`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#111827] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, lotMode: 'RANDOM' }))}
                className={`py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                  draft.lotMode !== 'RISK_PCT'
                    ? 'bg-amber-400 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Random (0.3 – 1.00 Lot)
              </button>
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, lotMode: 'RISK_PCT' }))}
                className={`py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                  draft.lotMode === 'RISK_PCT'
                    ? 'bg-amber-400 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Otomatis Risiko %
              </button>
            </div>
            {draft.lotMode !== 'RISK_PCT' ? (
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[11px] text-slate-400 block mb-1">Lot Minimum</span>
                  <input
                    type="number"
                    step="0.05"
                    min={0.01}
                    max={100}
                    value={draft.randomLotMin ?? 0.3}
                    onChange={(e) => setDraft((prev) => ({ ...prev, randomLotMin: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-amber-300 font-mono-tabular focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400 block mb-1">Lot Maksimum</span>
                  <input
                    type="number"
                    step="0.05"
                    min={0.01}
                    max={100}
                    value={draft.randomLotMax ?? 1}
                    onChange={(e) => setDraft((prev) => ({ ...prev, randomLotMax: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-amber-300 font-mono-tabular focus:outline-none focus:border-amber-500"
                  />
                </label>
              </div>
            ) : (
              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Risiko / Trade (%)</span>
                <input
                  type="number"
                  step="0.1"
                  min={0.1}
                  max={10}
                  value={draft.riskPercentPerTrade}
                  onChange={(e) => setDraft((prev) => ({ ...prev, riskPercentPerTrade: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                />
              </label>
            )}
          </div>

          {/* Daily Trade Limit & Continuous Unlimited Mode */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3 space-y-2.5">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="text-xs font-semibold text-slate-100 block">
                  Batasi Transaksi / Hari
                </span>
                <span className="text-[10px] text-slate-400">
                  Mati = Bot jalan terus tanpa batas transaksi harian
                </span>
              </div>
              <input
                type="checkbox"
                checked={draft.enforceDailyLimit}
                onChange={(e) => setDraft((prev) => ({ ...prev, enforceDailyLimit: e.target.checked }))}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer pt-1.5 border-t border-slate-800/70">
              <div>
                <span className="text-xs font-semibold text-slate-100 block">
                  Batasi Posisi Terbuka Bersamaan
                </span>
                <span className="text-[10px] text-slate-400">
                  Mati = Bebas buka posisi baru tiap sinyal pola PDF
                </span>
              </div>
              <input
                type="checkbox"
                checked={draft.enforceMaxOpenPositions}
                onChange={(e) => setDraft((prev) => ({ ...prev, enforceMaxOpenPositions: e.target.checked }))}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Maks Transaksi / Hari</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  disabled={!draft.enforceDailyLimit}
                  value={draft.maxTradesPerDay}
                  onChange={(e) => setDraft((prev) => ({ ...prev, maxTradesPerDay: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500 disabled:opacity-45"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Zona Waktu Hari Trading</span>
                <select
                  value={draft.tradingTimezone}
                  onChange={(e) => setDraft((prev) => ({ ...prev, tradingTimezone: e.target.value }))}
                  className="w-full px-2 py-1.5 bg-[#111827] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-amber-500"
                >
                  {SUPPORTED_TIMEZONES.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="block">
              <span className="text-slate-400 block mb-1">Maks Posisi</span>
              <input
                type="number"
                min={1}
                max={20}
                disabled={!draft.enforceMaxOpenPositions}
                value={draft.maxOpenPositions}
                onChange={(e) => setDraft((prev) => ({ ...prev, maxOpenPositions: Number(e.target.value) }))}
                className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500 disabled:opacity-45"
              />
            </label>
            <label className="block">
              <span className="text-slate-400 block mb-1">Spread Sim ($)</span>
              <input
                type="number"
                step="0.1"
                min={0}
                max={40}
                value={draft.simulatedSpreadUsd}
                onChange={(e) => setDraft((prev) => ({ ...prev, simulatedSpreadUsd: Number(e.target.value) }))}
                title="0 = ikuti spread live tanpa tambahan simulasi"
                className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
              />
            </label>
            <label className="block">
              <span className="text-slate-400 block mb-1">Maks Spread ($)</span>
              <input
                type="number"
                step="0.5"
                min={0.2}
                max={100}
                value={draft.maxSpreadUsd}
                onChange={(e) => setDraft((prev) => ({ ...prev, maxSpreadUsd: Number(e.target.value) }))}
                className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
              />
            </label>
          </div>

          {/* Advanced Position Management (Auto BE, Trailing, Partial TP) */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3 space-y-2.5">
            <div className="text-xs font-semibold text-slate-100">Manajemen Posisi Lanjutan</div>

            <div className="grid grid-cols-12 gap-2 items-center">
              <label className="col-span-7 flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.autoBreakevenEnabled}
                  onChange={(e) => setDraft((prev) => ({ ...prev, autoBreakevenEnabled: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-amber-500"
                />
                Auto Break-Even (RR ≥)
              </label>
              <input
                type="number"
                step="0.25"
                min={0.5}
                max={5}
                disabled={!draft.autoBreakevenEnabled}
                value={draft.breakevenTriggerRr}
                onChange={(e) => setDraft((prev) => ({ ...prev, breakevenTriggerRr: Number(e.target.value) }))}
                className="col-span-5 px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular disabled:opacity-45"
              />
            </div>

            <div className="grid grid-cols-12 gap-2 items-center">
              <label className="col-span-7 flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.trailingStopEnabled}
                  onChange={(e) => setDraft((prev) => ({ ...prev, trailingStopEnabled: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-amber-500"
                />
                Trailing Stop (× ATR)
              </label>
              <input
                type="number"
                step="0.25"
                min={0.5}
                max={5}
                disabled={!draft.trailingStopEnabled}
                value={draft.trailingAtrMultiplier}
                onChange={(e) => setDraft((prev) => ({ ...prev, trailingAtrMultiplier: Number(e.target.value) }))}
                className="col-span-5 px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular disabled:opacity-45"
              />
            </div>

            <div className="grid grid-cols-12 gap-2 items-center">
              <label className="col-span-7 flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.partialTpEnabled}
                  onChange={(e) => setDraft((prev) => ({ ...prev, partialTpEnabled: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-amber-500"
                />
                Partial TP 50% (RR ≥)
              </label>
              <input
                type="number"
                step="0.25"
                min={0.5}
                max={5}
                disabled={!draft.partialTpEnabled}
                value={draft.partialTpRr}
                onChange={(e) => setDraft((prev) => ({ ...prev, partialTpRr: Number(e.target.value) }))}
                className="col-span-5 px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular disabled:opacity-45"
              />
            </div>
          </div>

          {/* Circuit Breakers, Commissions & Session Hours */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3 space-y-2.5">
            <div className="text-xs font-semibold text-slate-100">
              Circuit Breaker, Biaya &amp; Jam Sesi
            </div>

            <div className="grid grid-cols-12 gap-2 items-center">
              <label className="col-span-7 flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.enforceDailyLossLimit}
                  onChange={(e) => setDraft((prev) => ({ ...prev, enforceDailyLossLimit: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-amber-500"
                />
                Max Rugi Harian ($)
              </label>
              <input
                type="number"
                step="10"
                min={10}
                max={50000}
                disabled={!draft.enforceDailyLossLimit}
                value={draft.maxDailyLossUsd}
                onChange={(e) => setDraft((prev) => ({ ...prev, maxDailyLossUsd: Number(e.target.value) }))}
                className="col-span-5 px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-rose-300 font-mono-tabular disabled:opacity-45"
              />
            </div>

            <div className="grid grid-cols-12 gap-2 items-center">
              <label className="col-span-7 flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.enforceConsecutiveLossStop}
                  onChange={(e) => setDraft((prev) => ({ ...prev, enforceConsecutiveLossStop: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-amber-500"
                />
                Pause Loss Beruntun (x)
              </label>
              <input
                type="number"
                min={1}
                max={15}
                disabled={!draft.enforceConsecutiveLossStop}
                value={draft.maxConsecutiveLosses}
                onChange={(e) => setDraft((prev) => ({ ...prev, maxConsecutiveLosses: Number(e.target.value) }))}
                className="col-span-5 px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-rose-300 font-mono-tabular disabled:opacity-45"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-slate-800/70">
              <label className="block">
                <span className="text-[10px] text-slate-400 block mb-1">Komisi ($/Lot)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={50}
                  value={draft.commissionPerLotUsd}
                  onChange={(e) => setDraft((prev) => ({ ...prev, commissionPerLotUsd: Number(e.target.value) }))}
                  className="w-full px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400 block mb-1">Slippage Sim ($)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={30}
                  value={draft.slippageUsd}
                  onChange={(e) => setDraft((prev) => ({ ...prev, slippageUsd: Number(e.target.value) }))}
                  className="w-full px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular"
                />
              </label>
            </div>

            <div className="pt-1 border-t border-slate-800/70 space-y-2">
              <label className="flex items-center justify-between cursor-pointer text-[11px] text-slate-200">
                <span>Filter Jam Sesi Trading ({draft.tradingTimezone})</span>
                <input
                  type="checkbox"
                  checked={draft.sessionFilterEnabled}
                  onChange={(e) => setDraft((prev) => ({ ...prev, sessionFilterEnabled: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-amber-500"
                />
              </label>
              {draft.sessionFilterEnabled && (
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-[10px] text-slate-400 block mb-1">Jam Mulai (0–23)</span>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      value={draft.sessionStartHour}
                      onChange={(e) => setDraft((prev) => ({ ...prev, sessionStartHour: Number(e.target.value) }))}
                      className="w-full px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-400 block mb-1">Jam Selesai (0–23)</span>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      value={draft.sessionEndHour}
                      onChange={(e) => setDraft((prev) => ({ ...prev, sessionEndHour: Number(e.target.value) }))}
                      className="w-full px-2 py-1 bg-[#111827] border border-slate-800 rounded-md text-slate-100 font-mono-tabular"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>

          {formError && (
            <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {formError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Bot Config'}
            </button>
          </div>
        </form>
      ) : (
        <div className="p-5 flex-1 flex flex-col justify-between gap-4">
          {/* Active Strategy Parameters Summary Strip */}
          <div className="grid grid-cols-3 divide-x divide-slate-800 bg-[#0B0F17] border border-slate-800 rounded-lg py-2.5">
            <div className="px-3">
              <div className="text-[11px] text-slate-400">Scanner Pola</div>
              <div className="text-sm font-semibold font-mono-tabular text-sky-400">
                {eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola
              </div>
              <div className="text-[10px] text-slate-500">
                {eff.patternWindowBars} bar {eff.timeframe.toUpperCase()}
              </div>
            </div>
            <div className="px-3">
              <div className="text-[11px] text-slate-400">Target &amp; Jarak</div>
              <div className="text-sm font-semibold font-mono-tabular text-emerald-400">
                {eff.useDistanceTpEnabled ? `+$${eff.tpDistanceUsd.toFixed(0)} Profit` : `R:R ≥ 1:${eff.minRiskReward}`}
                {' · '}
                <span className={eff.useDistanceSlEnabled ? 'text-rose-400' : 'text-slate-400'}>
                  {eff.useDistanceSlEnabled ? `-$${eff.slDistanceUsd.toFixed(0)} SL` : 'SL Struktur'}
                </span>
              </div>
              <div className="text-[10px] text-amber-300/90">
                Skor ≥ {eff.minConfidenceScore} · Buf ${eff.slBufferUsd.toFixed(1)} · HTF {analysis?.htfTrendBias ?? 'NEUTRAL'}
              </div>
            </div>
            <div className="px-3">
              <div className="text-[11px] text-slate-400">Taruhan Lot</div>
              <div className="text-sm font-semibold font-mono-tabular text-amber-300">
                {eff.lotMode === 'RANDOM'
                  ? `${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}`
                  : `${eff.riskPercentPerTrade}%`}
              </div>
              <div className="text-[10px] text-slate-500 truncate" title={eff.tradingTimezone}>
                {eff.sessionFilterEnabled
                  ? analysis?.sessionActive === false
                    ? 'Luar Sesi'
                    : 'Sesi Aktif'
                  : eff.enforceDailyLimit
                  ? `${analysis?.todayTradeCount ?? 0}/${eff.maxTradesPerDay}/hari`
                  : 'Jalan Terus (∞)'}
              </div>
            </div>
          </div>

          {/* 5 Strict PDF Synthesis Gates */}
          <div className="divide-y divide-slate-800/80">
            {(analysis?.gates ?? []).map((gate) => (
              <div key={gate.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5">
                {gate.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Clock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-medium ${gate.passed ? 'text-slate-100' : 'text-slate-300'}`}>
                      {gate.label}
                    </span>
                    <span className={`text-[11px] font-mono-tabular shrink-0 ${gate.passed ? 'text-emerald-400' : 'text-slate-500'}`}>
                      {gate.passed ? 'Lolos' : 'Menunggu'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
                    {gate.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {/* Ranked Detected Patterns & Chart Overlay Preview */}
          {analysis && analysis.detectedPatterns.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-300">
                  Pola Terdeteksi ({analysis.detectedPatterns.length}) — Klik untuk Preview
                </span>
                {selectedPatternId && onSelectPattern && (
                  <button
                    type="button"
                    onClick={() => onSelectPattern(null)}
                    className="text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    Reset Fokus
                  </button>
                )}
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {analysis.detectedPatterns.map((pat) => {
                  const isSelected = selectedPatternId
                    ? selectedPatternId === pat.id
                    : activePat?.id === pat.id;
                  return (
                    <button
                      key={pat.id}
                      type="button"
                      onClick={() => onSelectPattern?.(selectedPatternId === pat.id ? null : pat.id)}
                      className={`w-full text-left rounded-lg px-3 py-2 text-[11px] border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#0B0F17] border-violet-500/60'
                          : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-violet-300 truncate">
                          {pat.patternName} ({pat.videoRef})
                        </span>
                        <span
                          className={`font-mono-tabular font-semibold shrink-0 ${
                            pat.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pat.direction} · {pat.phase === 'TRIGGERED' ? 'TERPICU' : 'TERBENTUK'} · {pat.confidenceScore}/100
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                        TP ${pat.tpPrice.toFixed(2)} · SL ${pat.slPrice.toFixed(2)}
                        {pat.qualityFactors?.length ? ` · ${pat.qualityFactors.join(' · ')}` : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Pattern Rule Detail */}
          {activePat && (
            <div className="rounded-lg bg-[#0B0F17] border border-violet-500/35 px-3 py-2.5 space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-violet-300">
                  {activePat.patternName} ({activePat.videoRef})
                </span>
                <span className={`font-mono-tabular font-semibold ${activePat.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {activePat.direction} · Skor {activePat.confidenceScore}/100
                </span>
              </div>
              <div className="text-slate-300">
                Target: <span className="text-emerald-300">{activePat.tpRule}</span> (${activePat.tpPrice.toFixed(2)})
              </div>
              <div className="text-slate-300">
                Stop: <span className="text-orange-300">{activePat.slRule}</span> (${activePat.slPrice.toFixed(2)})
              </div>
              {activePat.tpRule.includes('Asumsi') && (
                <div className="text-[10px] text-amber-300/90 pt-0.5">
                  Catatan PDF §4: Klip ini tidak menyertakan target/stop eksplisit, sehingga simulasi menggunakan pelengkap struktur &amp; fallback 1:{eff.fallbackRiskReward}.
                </div>
              )}
            </div>
          )}

          {/* Multi-Pattern Conflict Warning */}
          {analysis?.conflictNote && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2 leading-relaxed">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{analysis.conflictNote}</span>
            </div>
          )}

          {/* Minimum Lot Risk Warning */}
          {(analysis?.minLotRiskWarning || previewSetup.minLotRiskWarning) && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2 leading-relaxed">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{analysis?.minLotRiskWarning || previewSetup.minLotRiskWarning}</span>
            </div>
          )}

          {/* Skipped Signals Log Preview */}
          {skippedSignals.length > 0 && (
            <div className="rounded-lg bg-amber-500/5 border border-amber-500/25 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                Sinyal Diabaikan Terbaru ({skippedSignals.length})
              </div>
              <div className="space-y-1 max-h-24 overflow-y-auto">
                {skippedSignals.slice(0, 4).map((sk) => (
                  <div key={sk.id} className="text-[10px] text-slate-300 leading-snug">
                    <span className="font-mono-tabular text-amber-300">
                      {sk.patternName ? `${sk.patternName} ` : ''}{sk.side}
                    </span>{' '}
                    @ <span className="font-mono-tabular">{sk.signalPrice.toFixed(2)}</span> ({sk.tradingDay}):{' '}
                    <span className="text-slate-400">{sk.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Decision Status & Manual Entry */}
          <div className="pt-3 border-t border-slate-800 space-y-3">
            <div className="text-xs text-slate-300 leading-relaxed">
              <span className={`font-semibold ${botRunning ? 'text-emerald-400' : 'text-amber-300'}`}>
                Keputusan Bot ({botRunning ? 'Aktif' : 'Dihentikan'}):
              </span>{' '}
              {botRunning
                ? analysis?.summaryReason ??
                  `Memindai ${PATTERN_CATALOG.length} pola chart PDF (100 Workbook + 21 Video) pada ${eff.symbol} ${eff.timeframe.toUpperCase()}...`
                : 'Bot sedang berhenti — tidak membuka posisi otomatis baru di Web maupun MT5.'}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onManualTrade('BUY')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <TrendingUp className="w-3.5 h-3.5" />
                Entry BUY
              </button>
              <button
                type="button"
                onClick={() => onManualTrade('SELL')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-950 bg-rose-400 hover:bg-rose-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <TrendingDown className="w-3.5 h-3.5" />
                Entry SELL
              </button>
            </div>

            {eff.lotMode !== 'RANDOM' && (
              <div className="text-[10px] text-slate-500 text-right font-mono-tabular">
                Risiko target: {formatUsdAmount(riskTargetUsd)} USD ({eff.riskPercentPerTrade}%)
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
