import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, RefreshCw, ShieldCheck, Unplug } from 'lucide-react';
import { formatUsdAmount, generateMql5Script, getEffectiveConfig, PATTERN_CATALOG } from '../shared/indicators.ts';
import type { BotConfig, MT5BridgeState } from '../shared/types.ts';

interface Mt5ExnessSyncProps {
  config: BotConfig;
  mt5: MT5BridgeState;
  onTestSync: (payload: {
    serverName: string;
    accountLogin: string;
    accountType: MT5BridgeState['accountType'];
  }) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onRegenerateToken: () => Promise<void>;
}

export const Mt5ExnessSync: React.FC<Mt5ExnessSyncProps> = ({
  config,
  mt5,
  onTestSync,
  onDisconnect,
  onRegenerateToken,
}) => {
  const [serverName, setServerName] = useState(mt5.serverName);
  const [accountLogin, setAccountLogin] = useState(mt5.accountLogin);
  const [accountType, setAccountType] = useState<MT5BridgeState['accountType']>(mt5.accountType);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const eff = getEffectiveConfig(config);

  useEffect(() => {
    setServerName(mt5.serverName);
    setAccountLogin(mt5.accountLogin);
    setAccountType(mt5.accountType);
  }, [mt5.serverName, mt5.accountLogin, mt5.accountType]);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://your-app-url';
  const mql5Code = useMemo(
    () => generateMql5Script(config, originUrl, mt5.token),
    [config, originUrl, mt5.token]
  );

  const handleVerifySync = async (e: React.FormEvent) => {
    e.preventDefault();
    setSyncing(true);
    setSyncFeedback(null);
    try {
      await onTestSync({ serverName, accountLogin, accountType });
      setSyncFeedback(
        mt5.connected
          ? `Konfigurasi tersimpan (${serverName} · #${accountLogin}) — EA MT5 aktif mengirim heartbeat.`
          : `Konfigurasi tersimpan (${serverName} · #${accountLogin}). Menunggu EA MQL5 mengirim POST ke /api/mt5/sync — Web Engine tetap berjalan aktif.`
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await onDisconnect();
    } finally {
      setDisconnecting(false);
    }
  };

  const copyTextSafe = async (text: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fall through to textarea fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  };

  const handleCopyCode = async () => {
    const ok = await copyTextSafe(mql5Code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const handleCopyUrl = async () => {
    const ok = await copyTextSafe(`${originUrl}/api/mt5/sync`);
    if (ok) {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    }
  };

  const handleDownloadMq5 = () => {
    const blob = new Blob([mql5Code], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'BTCUSDm_MultiPolaPDF_Exness.mq5';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Exness MT5 Account & Bridge Form */}
        <section className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-100">
                Bridge Akun MT5 / Exness
              </h2>
              <span className={`text-xs font-medium ${mt5.connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                {mt5.connected ? 'EA MT5 Aktif' : 'Menunggu EA (Web Engine Aktif)'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Hubungkan terminal MetaTrader 5 Exness (akun Standard <strong className="text-slate-200">USD</strong>) agar EA MQL5 v5.40 mengeksekusi sinyal {eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola PDF (100 Workbook + 21 Video · {eff.timeframe.toUpperCase()}), perintah remote Web → MT5, &amp; sinkronisasi riwayat transaksi.
            </p>

            <form onSubmit={handleVerifySync} className="mt-4 space-y-3.5 text-xs">
              <label className="block">
                <span className="text-slate-400 block mb-1">Tipe Akun Exness</span>
                <select
                  value={accountType}
                  onChange={(e) => setAccountType(e.target.value as MT5BridgeState['accountType'])}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                >
                  <option value="Exness Standard (Demo)">Exness Standard (Demo / Trial)</option>
                  <option value="Exness Standard (Real)">Exness Standard (Real)</option>
                  <option value="Exness Pro / Raw (USD)">Exness Pro / Raw (USD)</option>
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-slate-400 block mb-1">Server MT5 Exness</span>
                  <input
                    type="text"
                    value={serverName}
                    onChange={(e) => setServerName(e.target.value)}
                    placeholder="Exness-MT5Trial9"
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-400 block mb-1">No. Akun Login MT5</span>
                  <input
                    type="text"
                    value={accountLogin}
                    onChange={(e) => setAccountLogin(e.target.value)}
                    placeholder="104829510"
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                  />
                </label>
              </div>

              <div className="pt-1">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span>URL WebRequest MT5</span>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="text-amber-400 hover:text-amber-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedUrl ? 'Disalin' : 'Salin URL'}
                  </button>
                </div>
                <div className="px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg font-mono-tabular text-[11px] text-slate-300 truncate">
                  {originUrl}/api/mt5/sync
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span>Token Sinkronisasi MQL5</span>
                  <button
                    type="button"
                    onClick={onRegenerateToken}
                    className="text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Buat Baru
                  </button>
                </div>
                <div className="px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg font-mono-tabular text-[11px] text-amber-300 truncate">
                  {mt5.token}
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="submit"
                  disabled={syncing}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {syncing ? 'Memverifikasi Konfigurasi...' : 'Simpan & Cek Bridge MT5'}
                </button>
                {mt5.connected && (
                  <button
                    type="button"
                    disabled={disconnecting}
                    onClick={handleDisconnect}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/35 hover:bg-rose-500/20 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Unplug className="w-4 h-4" />
                    {disconnecting ? 'Memutuskan...' : 'Putuskan Bridge MT5 (Kembali ke Engine Web)'}
                  </button>
                )}
                {syncFeedback && (
                  <div className="px-3 py-2 rounded-lg bg-[#0B0F17] border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                    {syncFeedback}
                  </div>
                )}
              </div>
            </form>
          </div>

          <div className="border-t border-slate-800 pt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-slate-400 block">Saldo MT5 (USD)</span>
              <span className="font-mono-tabular font-semibold text-slate-100">
                {formatUsdAmount(mt5.mt5BalanceUsd)}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Status Algo MT5</span>
              <span className={mt5.algoTradingAllowed ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                {mt5.algoTradingAllowed ? 'MQL5 Ready' : 'Nonaktif'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Feed Chart MT5</span>
              {(() => {
                const syncAgeSec = mt5.lastChartSyncAt
                  ? Math.max(0, Math.round((Date.now() - mt5.lastChartSyncAt) / 1000))
                  : null;
                const isFresh = Boolean(mt5.liveFeedActive) && (syncAgeSec === null || syncAgeSec <= 45);
                return (
                  <span className={isFresh ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                    {isFresh
                      ? `Live (${syncAgeSec ?? 0}s)`
                      : mt5.lastChartSyncAt
                      ? `Stale (${syncAgeSec}s) · Fallback`
                      : 'Fallback Global'}
                  </span>
                );
              })()}
            </div>
            <div>
              <span className="text-slate-400 block">Antrean Remote</span>
              <span className="font-mono-tabular font-semibold text-amber-300">
                {mt5.pendingCommandCount ?? 0} Perintah
              </span>
            </div>
          </div>
        </section>

        {/* Right: Step-by-Step Exness MT5 Algo Setup Guide */}
        <section className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Panduan Sinkronisasi MetaTrader 5 &amp; Exness Algo Trading
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Ikuti 4 langkah ini untuk menjalankan EA Multi-Pola PDF ({eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola · 100 Workbook + 21 Video) pada akun Standard (USD) Exness.
            </p>

            <ol className="mt-5 divide-y divide-slate-800/80 text-xs">
              <li className="py-3 first:pt-0">
                <div className="font-semibold text-slate-100">01. Login Akun Standard Exness &amp; Buka Chart BTCUSDm</div>
                <p className="text-slate-400 mt-1 leading-relaxed">
                  Login ke MetaTrader 5 Exness Standard Anda. Pastikan Market Watch menampilkan simbol <span className="font-mono-tabular text-amber-300">BTCUSDm</span>.
                </p>
              </li>
              <li className="py-3">
                <div className="font-semibold text-slate-100">02. Aktifkan Izin WebRequest &amp; Algo Trading di MT5</div>
                <p className="text-slate-400 mt-1 leading-relaxed">
                  Tekan <span className="font-mono-tabular text-slate-200">Ctrl+O</span> di MT5, buka tab <strong className="text-slate-200">Expert Advisors</strong>, centang <strong className="text-slate-200">Allow algorithmic trading</strong> dan <strong className="text-slate-200">Allow WebRequest for listed URL</strong>, lalu tambahkan domain dasar: <span className="font-mono-tabular text-amber-300">{originUrl}</span>.
                  {originUrl.includes('ais-dev-') && (
                    <span className="block mt-1 text-amber-300/90">
                      Catatan: URL <span className="font-mono-tabular">ais-dev-*</span> biasanya membutuhkan login Google di browser sehingga WebRequest dari MT5 luar bisa tertolak (<span className="font-mono-tabular">HTTP 302/401</span>). Gunakan URL <strong>Shared / Deployed App</strong> publik jika koneksi dari MT5 gagal.
                    </span>
                  )}
                </p>
              </li>
              <li className="py-3">
                <div className="font-semibold text-slate-100">03. Unduh &amp; Compile Script MQL5 v5.40 di MetaEditor</div>
                <p className="text-slate-400 mt-1 leading-relaxed">
                  Klik tombol <strong className="text-slate-200">Unduh .mq5</strong> di bawah, salin file ke folder <span className="font-mono-tabular text-slate-300">MQL5/Experts/</span>, buka di MetaEditor, dan tekan <span className="font-mono-tabular text-slate-200">F7 (Compile)</span> hingga 0 error.
                </p>
              </li>
              <li className="py-3 last:pb-0">
                <div className="font-semibold text-slate-100">04. Pasang EA ke Chart BTCUSDm ({eff.timeframe.toUpperCase()})</div>
                <p className="text-slate-400 mt-1 leading-relaxed">
                  Tarik <span className="font-mono-tabular text-slate-200">BTCUSDm_MultiPolaPDF_Exness</span> ke chart {eff.timeframe.toUpperCase()}, lalu aktifkan <strong className="text-slate-200">Algo Trading</strong>. EA <strong className="text-amber-300">v5.40</strong> mendukung eksekusi remote Web → MT5 (Open/Close/Modify SL-TP), Auto Break-Even &amp; Trailing Stop, batas loss harian, filter sesi, dan pemindai {PATTERN_CATALOG.length} pola PDF ({eff.enabledPatterns.length} aktif).
                </p>
              </li>
            </ol>
          </div>
        </section>
      </div>

      {/* Generated MQL5 Code Viewer */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Script Expert Advisor MQL5 (BTCUSDm_MultiPolaPDF_Exness.mq5)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Tersinkron dengan {eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola PDF (Window {eff.patternWindowBars} bar, Buffer SL ${eff.slBufferUsd.toFixed(1)}, Fallback RR 1:{eff.fallbackRiskReward}, {eff.lotMode === 'RANDOM' ? `Lot Random ${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}` : `Risiko ${eff.riskPercentPerTrade}%`}).
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-800 rounded-lg hover:border-slate-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCode ? 'Kode Disalin' : 'Salin Kode MQL5'}
            </button>
            <button
              type="button"
              onClick={handleDownloadMq5}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh .mq5
            </button>
          </div>
        </div>
        <pre className="p-5 text-xs font-mono-tabular text-slate-300 bg-[#090D14] overflow-x-auto max-h-[420px] leading-relaxed">
          <code>{mql5Code}</code>
        </pre>
      </section>
    </div>
  );
};
