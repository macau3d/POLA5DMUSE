import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CandlestickChart,
  Lock,
  LogOut,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Square,
  TrendingDown,
  TrendingUp,
  User,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AuthScreen } from './components/AuthScreen.tsx';
import { BrandLogo } from './components/BrandLogo.tsx';
import { Mt5ExnessSync } from './components/Mt5ExnessSync.tsx';
import { PatternGuide } from './components/PatternGuide.tsx';
import { PerformanceEvaluation } from './components/PerformanceEvaluation.tsx';
import { PreEntryChecklist } from './components/PreEntryChecklist.tsx';
import { SystemToolsModal, type SystemToolTab } from './components/SystemToolsModal.tsx';
import { TradingChart } from './components/TradingChart.tsx';
import { playAlertSound } from './shared/audioAlerts.ts';
import {
  formatUsdAmount,
  getEffectiveConfig,
  PATTERN_CATALOG,
  SUPPORTED_TIMEFRAMES,
} from './shared/indicators.ts';
import type {
  BotConfig,
  BotRuntimeState,
  Candle,
  GlobalUpdateStatus,
  MarketAnalysis,
  MT5BridgeState,
  PatternHistoryEntry,
  PatternId,
  RadarTimeframeSummary,
  StreamTickDelta,
  Timeframe,
  UserPublicProfile,
} from './shared/types.ts';

type ActiveTab = 'terminal' | 'evaluasi' | 'mt5' | 'pola' | 'chart';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('terminal');
  const [botState, setBotState] = useState<BotRuntimeState | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [analysis, setAnalysis] = useState<MarketAnalysis | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmResetAccount, setConfirmResetAccount] = useState(false);
  const [resettingAccount, setResettingAccount] = useState(false);
  const [selectedPatternId, setSelectedPatternId] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsInitialTab, setToolsInitialTab] = useState<SystemToolTab>('security');
  const [patternHistory, setPatternHistory] = useState<PatternHistoryEntry[]>([]);
  const [radarItems, setRadarItems] = useState<RadarTimeframeSummary[]>([]);
  const [updateStatus, setUpdateStatus] = useState<GlobalUpdateStatus | null>(null);
  const [uiBuildUpdateAvailable, setUiBuildUpdateAvailable] = useState(false);
  const [liveUpdateNotice, setLiveUpdateNotice] = useState<string | null>(null);
  const clientBootBuildRef = useRef<string | null>(null);
  const seenGlobalRevRef = useRef<number | null>(null);

  // Inline SL/TP modification state
  const [editingPositionId, setEditingPositionId] = useState<string | null>(null);
  const [editSlInput, setEditSlInput] = useState('');
  const [editTpInput, setEditTpInput] = useState('');
  const [savingModify, setSavingModify] = useState(false);

  // Quick Distance (+/-$) TP/SL inline editor state
  const [editingDistRules, setEditingDistRules] = useState(false);
  const [draftUseDistTp, setDraftUseDistTp] = useState(true);
  const [draftTpDist, setDraftTpDist] = useState('12');
  const [draftUseDistSl, setDraftUseDistSl] = useState(false);
  const [draftSlDist, setDraftSlDist] = useState('12');
  const [savingDistRules, setSavingDistRules] = useState(false);

  // In-memory Multi-User Session & Per-User PIN Lock state (never persisted in localStorage/sessionStorage)
  const [userToken, setUserToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserPublicProfile | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [hasLegacyData, setHasLegacyData] = useState(false);
  const [pinStatus, setPinStatus] = useState<{
    lockEnabled: boolean;
    authenticated: boolean;
    usingEnvPasscode: boolean;
  }>({ lockEnabled: false, authenticated: true, usingEnvPasscode: false });
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('btcusdm_sound_alerts') !== 'false';
    } catch {
      return true;
    }
  });
  const lastBarTimeRef = useRef<number>(0);
  const lastSignalRef = useRef<string>('WAIT');
  const soundEnabledRef = useRef<boolean>(soundEnabled);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem('btcusdm_sound_alerts', String(soundEnabled));
    } catch {
      // ignore
    }
  }, [soundEnabled]);

  const resetClientSessionState = useCallback(() => {
    setUserToken(null);
    setCurrentUser(null);
    setBotState(null);
    setCandles([]);
    setAnalysis(null);
    setPatternHistory([]);
    setRadarItems([]);
    setUpdateStatus(null);
    setLiveUpdateNotice(null);
    seenGlobalRevRef.current = null;
    setSelectedPatternId(null);
    setActionError(null);
    setErrorMsg(null);
    setStreamConnected(false);
    setToolsOpen(false);
    setConfirmResetAccount(false);
    setEditingPositionId(null);
    setUnlockPin('');
    setUnlockError(null);
  }, []);

  const checkUserSession = useCallback(
    async (tokenOverride?: string | null) => {
      try {
        const tok = tokenOverride !== undefined ? tokenOverride : userToken;
        const res = await fetch('/api/auth/session', {
          headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
        });
        if (res.ok) {
          const data = (await res.json()) as {
            authenticated: boolean;
            user: UserPublicProfile | null;
            needsBootstrap: boolean;
            hasLegacyData: boolean;
            pinLock: { lockEnabled: boolean; authenticated: boolean; usingEnvPasscode: boolean };
          };
          setNeedsBootstrap(Boolean(data.needsBootstrap));
          setHasLegacyData(Boolean(data.hasLegacyData));
          if (data.authenticated && data.user && tok) {
            setCurrentUser(data.user);
            setPinStatus(data.pinLock);
          } else {
            resetClientSessionState();
            setPinStatus(
              data.pinLock ?? { lockEnabled: false, authenticated: true, usingEnvPasscode: false }
            );
          }
        }
      } catch {
        // ignore transient startup failure
      } finally {
        setSessionChecked(true);
      }
    },
    [userToken, resetClientSessionState]
  );

  useEffect(() => {
    void checkUserSession();
  }, [checkUserSession]);

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (userToken) {
        headers.set('Authorization', `Bearer ${userToken}`);
      }
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        const errBody = (await res
          .clone()
          .json()
          .catch(() => ({}))) as { pinLocked?: boolean; sessionRequired?: boolean };
        if (errBody.pinLocked) {
          setPinStatus((prev) => ({ ...prev, lockEnabled: true, authenticated: false }));
        } else {
          resetClientSessionState();
          void checkUserSession(null);
        }
      }
      return res;
    },
    [userToken, resetClientSessionState, checkUserSession]
  );

  const activeTimeframe: Timeframe = botState?.config?.timeframe ?? '5m';

  const fetchAll = useCallback(
    async (tfOverride?: Timeframe) => {
      if (!userToken || !currentUser) return;
      try {
        const stateRes = await authFetch('/api/state');
        if (!stateRes.ok) {
          if (stateRes.status === 401) return;
          throw new Error('Gagal memuat status bot');
        }
        const nextState = (await stateRes.json()) as BotRuntimeState;
        setBotState(nextState);

        const tf = tfOverride ?? nextState.config?.timeframe ?? '5m';
        const marketRes = await authFetch(`/api/market/live?timeframe=${tf}`);
        if (!marketRes.ok) {
          if (marketRes.status === 401) return;
          throw new Error('Gagal memuat data pasar live');
        }
        const marketData = (await marketRes.json()) as {
          candles: Candle[];
          analysis: MarketAnalysis;
        };
        setCandles(marketData.candles);
        if (marketData.candles.length > 0) {
          lastBarTimeRef.current = marketData.candles[marketData.candles.length - 1].time;
        }
        setAnalysis(marketData.analysis);

        try {
          const patRes = await authFetch('/api/patterns/history');
          if (patRes.ok) {
            const patData = (await patRes.json()) as { entries: PatternHistoryEntry[] };
            if (Array.isArray(patData.entries)) {
              setPatternHistory(patData.entries);
            }
          }
        } catch {
          // ignore pattern history fetch failure
        }

        try {
          const updRes = await authFetch('/api/updates/status');
          if (updRes.ok) {
            const updData = (await updRes.json()) as GlobalUpdateStatus;
            setUpdateStatus(updData);
            if (!clientBootBuildRef.current) {
              clientBootBuildRef.current = updData.appBuildId;
            } else if (updData.appBuildId && updData.appBuildId !== clientBootBuildRef.current) {
              setUiBuildUpdateAvailable(true);
            }
            if (seenGlobalRevRef.current === null) {
              seenGlobalRevRef.current = updData.latestRevision;
            }
          }
        } catch {
          // ignore update status poll failure
        }

        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Koneksi server terputus');
      } finally {
        setLoading(false);
      }
    },
    [userToken, currentUser, authFetch]
  );

  useEffect(() => {
    if (userToken && currentUser) {
      void fetchAll();
    }
  }, [userToken, currentUser, fetchAll]);

  useEffect(() => {
    if (!userToken || !currentUser || streamConnected) return;
    const timer = window.setInterval(() => {
      void fetchAll();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [userToken, currentUser, streamConnected, fetchAll]);

  useEffect(() => {
    if (!userToken || !currentUser || (activeTab !== 'terminal' && activeTab !== 'chart')) return;
    let cancelled = false;
    const fetchRadar = async () => {
      try {
        const res = await authFetch('/api/market/radar');
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { items?: RadarTimeframeSummary[] };
        if (!cancelled && Array.isArray(data.items)) {
          setRadarItems(data.items);
        }
      } catch {
        // ignore radar poll failure
      }
    };
    void fetchRadar();
    const timer = window.setInterval(() => {
      void fetchRadar();
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [userToken, currentUser, activeTab, authFetch]);

  useEffect(() => {
    if (!confirmResetAccount) return;
    const timer = window.setTimeout(() => setConfirmResetAccount(false), 4500);
    return () => window.clearTimeout(timer);
  }, [confirmResetAccount]);

  useEffect(() => {
    if (!botState || editingDistRules) return;
    const e = getEffectiveConfig(botState.config);
    setDraftUseDistTp(e.useDistanceTpEnabled);
    setDraftTpDist(String(e.tpDistanceUsd));
    setDraftUseDistSl(e.useDistanceSlEnabled);
    setDraftSlDist(String(e.slDistanceUsd));
  }, [botState, editingDistRules]);

  const applyTickDelta = useCallback(
    (delta: StreamTickDelta) => {
      if (delta.timeframe && delta.timeframe !== activeTimeframe) return;
      const lc = delta.lastCandle;
      if (lc && lc.time >= lastBarTimeRef.current) {
        lastBarTimeRef.current = lc.time;
      }

      setCandles((prev) => {
        if (!lc) return prev;
        if (prev.length === 0) return [lc];
        const last = prev[prev.length - 1];
        if (last.time === lc.time) {
          const next = prev.slice();
          next[next.length - 1] = lc;
          return next;
        }
        if (last.time < lc.time) {
          const next = [...prev, lc];
          return next.length > 140 ? next.slice(next.length - 140) : next;
        }
        return prev;
      });

      setAnalysis((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          symbol: delta.symbol ?? prev.symbol,
          timeframe: delta.timeframe ?? prev.timeframe,
          timestamp: Date.now(),
          lastTickAt: delta.lastTickAt,
          exchangeTimeMs: delta.exchangeTimeMs,
          tickIntervalMs: delta.tickIntervalMs,
          tickCount: delta.tickCount,
          candleCloseAt: delta.candleCloseAt,
          candleRemainingSec: delta.candleRemainingSec,
          candleDeltaUsd: delta.candleDeltaUsd,
          price: delta.price,
          priceDirection: delta.priceDirection,
          bid: delta.bid,
          ask: delta.ask,
          spreadUsd: delta.spreadUsd,
          source: delta.source,
          mt5FeedSymbol: delta.mt5FeedSymbol,
          activePattern: delta.activePattern,
          detectedPatterns: delta.detectedPatterns,
          supportLevel: delta.supportLevel,
          resistanceLevel: delta.resistanceLevel,
          volumeRegime: delta.volumeRegime,
          htfTrendBias: delta.htfTrendBias,
          sessionActive: delta.sessionActive,
          sessionLabel: delta.sessionLabel,
          lastClosedBarTime: delta.lastClosedBarTime,
          lastClosedClose: delta.lastClosedClose,
          hasEnoughData: delta.hasEnoughData,
          hasNextCandleForSignal: delta.hasNextCandleForSignal,
          projectedSlBuy: delta.projectedSlBuy,
          projectedTpBuy: delta.projectedTpBuy,
          projectedSlSell: delta.projectedSlSell,
          projectedTpSell: delta.projectedTpSell,
          suggestedLotBuy: delta.suggestedLotBuy,
          suggestedLotSell: delta.suggestedLotSell,
          estimatedRiskPctBuy: delta.estimatedRiskPctBuy,
          estimatedRiskPctSell: delta.estimatedRiskPctSell,
          minLotRiskWarning: delta.minLotRiskWarning,
          atr: delta.atr,
          trendBias: delta.trendBias,
          signal: delta.signal,
          signalBarTime: delta.signalBarTime,
          nextEntryOpenPrice: delta.nextEntryOpenPrice,
          todayTradeCount: delta.todayTradeCount,
          todayRealizedPnlUsd: delta.todayRealizedPnlUsd,
          consecutiveLossesToday: delta.consecutiveLossesToday,
          dailyLossLimitReached: delta.dailyLossLimitReached,
          consecutiveLossLimitReached: delta.consecutiveLossLimitReached,
          tradingDayKey: delta.tradingDayKey,
          dailyLimitReached: delta.dailyLimitReached,
          recentSignals: delta.recentSignals,
          confluencePassed: delta.confluencePassed,
          confluenceTotal: delta.confluenceTotal,
          conflictNote: delta.conflictNote,
          summaryReason: delta.summaryReason,
          gates: delta.gates,
        };
      });

      setBotState((prev) => {
        if (!prev) return prev;
        const incomingClosed =
          delta.latestClosedLogs && delta.latestClosedLogs.length > 0
            ? delta.latestClosedLogs
            : delta.latestClosedLog
            ? [delta.latestClosedLog]
            : [];
        let nextLogs = prev.tradeLogs;
        const newlyAdded: typeof incomingClosed = [];
        for (const item of incomingClosed) {
          if (!nextLogs.some((l) => l.id === item.id)) {
            nextLogs = [item, ...nextLogs];
            newlyAdded.push(item);
          }
        }
        if (newlyAdded.length > 0) {
          nextLogs = nextLogs.slice(0, 500);
          if (soundEnabledRef.current) {
            const hasWin = newlyAdded.some((l) => l.closeReason === 'TP_HIT' || l.closeReason === 'PARTIAL_TP');
            playAlertSound(hasWin ? 'TP_HIT' : 'SL_HIT');
          }
        }
        return {
          ...prev,
          botRunning: delta.botRunning,
          balanceUsd: delta.balanceUsd,
          lastActionNote: delta.lastActionNote,
          archivedLogsCount: delta.archivedLogsCount ?? prev.archivedLogsCount,
          config: delta.config ?? prev.config,
          mt5: delta.mt5 ?? prev.mt5,
          notifications: delta.notifications ?? prev.notifications,
          openPositions: delta.openPositions,
          skippedSignals: delta.skippedSignals ?? prev.skippedSignals,
          tradeLogs: nextLogs,
        };
      });

      if (delta.latestPatternHistory) {
        const incomingPat = delta.latestPatternHistory;
        setPatternHistory((prev) => {
          const idx = prev.findIndex((p) => p.id === incomingPat.id);
          if (idx === -1) {
            return [incomingPat, ...prev].slice(0, 200);
          }
          const next = prev.slice();
          next[idx] = incomingPat;
          return next;
        });
      }

      if (delta.appBuildId) {
        if (!clientBootBuildRef.current) {
          clientBootBuildRef.current = delta.appBuildId;
        } else if (delta.appBuildId !== clientBootBuildRef.current) {
          setUiBuildUpdateAvailable(true);
        }
      }
      if (typeof delta.latestUpdateRev === 'number') {
        if (seenGlobalRevRef.current !== null && delta.latestUpdateRev > seenGlobalRevRef.current) {
          seenGlobalRevRef.current = delta.latestUpdateRev;
          setLiveUpdateNotice(
            `Update #${delta.latestUpdateRev}${delta.latestUpdateTitle ? ` (${delta.latestUpdateTitle})` : ''} otomatis diterapkan tanpa menghentikan bot atau mengubah saldo demo.`
          );
          void authFetch('/api/updates/status')
            .then((r) => (r.ok ? r.json() : null))
            .then((u: GlobalUpdateStatus | null) => {
              if (u) setUpdateStatus(u);
            })
            .catch(() => {});
        } else if (seenGlobalRevRef.current === null) {
          seenGlobalRevRef.current = delta.latestUpdateRev;
        }
      }

      if (
        soundEnabledRef.current &&
        (delta.signal === 'BUY' || delta.signal === 'SELL') &&
        lastSignalRef.current !== delta.signal
      ) {
        playAlertSound('SIGNAL');
      }
      lastSignalRef.current = delta.signal;

      setStreamConnected(true);
      setLoading(false);
      setErrorMsg(null);
    },
    [activeTimeframe, authFetch]
  );

  // Authenticated fetch-based SSE reader for per-user isolated bot streams
  useEffect(() => {
    if (!userToken || !currentUser) {
      setStreamConnected(false);
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    lastBarTimeRef.current = 0;

    const connectStream = async () => {
      if (cancelled) return;
      const controller = new AbortController();
      activeController = controller;
      try {
        const res = await fetch(`/api/stream?timeframe=${activeTimeframe}`, {
          headers: { Authorization: `Bearer ${userToken}` },
          signal: controller.signal,
        });

        if (res.status === 401) {
          resetClientSessionState();
          void checkUserSession(null);
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }

        setStreamConnected(true);
        setErrorMsg(null);

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          buffer = buffer.replace(/\r\n/g, '\n');

          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const rawFrame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf('\n\n');

            if (!rawFrame.trim() || rawFrame.startsWith(':')) continue;
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of rawFrame.split('\n')) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }
            if (dataLines.length === 0) continue;
            const jsonText = dataLines.join('\n');

            try {
              if (eventName === 'snapshot') {
                const data = JSON.parse(jsonText) as {
                  state: BotRuntimeState;
                  timeframe: Timeframe;
                  candles: Candle[];
                  analysis: MarketAnalysis;
                  appBuildId?: string;
                  latestUpdateRev?: number;
                  latestUpdateTitle?: string;
                };
                setBotState(data.state);
                setCandles(data.candles);
                if (data.candles.length > 0) {
                  lastBarTimeRef.current = data.candles[data.candles.length - 1].time;
                }
                setAnalysis(data.analysis);
                if (data.appBuildId) {
                  if (!clientBootBuildRef.current) {
                    clientBootBuildRef.current = data.appBuildId;
                  } else if (data.appBuildId !== clientBootBuildRef.current) {
                    setUiBuildUpdateAvailable(true);
                  }
                }
                if (typeof data.latestUpdateRev === 'number') {
                  if (seenGlobalRevRef.current !== null && data.latestUpdateRev > seenGlobalRevRef.current) {
                    seenGlobalRevRef.current = data.latestUpdateRev;
                    setLiveUpdateNotice(
                      `Update #${data.latestUpdateRev}${data.latestUpdateTitle ? ` (${data.latestUpdateTitle})` : ''} otomatis diterapkan tanpa menghentikan bot atau mengubah saldo demo.`
                    );
                    void authFetch('/api/updates/status')
                      .then((r) => (r.ok ? r.json() : null))
                      .then((u: GlobalUpdateStatus | null) => {
                        if (u) setUpdateStatus(u);
                      })
                      .catch(() => {});
                  } else if (seenGlobalRevRef.current === null) {
                    seenGlobalRevRef.current = data.latestUpdateRev;
                  }
                }
                setStreamConnected(true);
                setLoading(false);
                setErrorMsg(null);
              } else if (eventName === 'tick') {
                const delta = JSON.parse(jsonText) as StreamTickDelta;
                applyTickDelta(delta);
              }
            } catch {
              // ignore malformed SSE frame
            }
          }
        }
      } catch {
        // connection closed or aborted
      } finally {
        if (!cancelled) {
          setStreamConnected(false);
          reconnectTimer = window.setTimeout(() => {
            void connectStream();
          }, 2200);
        }
      }
    };

    void connectStream();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (activeController) activeController.abort();
      setStreamConnected(false);
    };
  }, [activeTimeframe, userToken, currentUser, applyTickDelta, resetClientSessionState, checkUserSession]);

  const readApiError = async (res: Response, fallback: string) => {
    try {
      const data = (await res.json()) as { error?: string };
      return data?.error || fallback;
    } catch {
      return fallback;
    }
  };

  const handleUnlockApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    setUnlocking(true);
    try {
      const res = await authFetch('/api/auth/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: unlockPin }),
      });
      if (!res.ok) {
        setUnlockError(await readApiError(res, 'PIN akses salah.'));
        return;
      }
      setUnlockPin('');
      setPinStatus((prev) => ({ ...prev, authenticated: true }));
    } catch {
      setUnlockError('Koneksi gagal saat memverifikasi PIN.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: userToken ? { Authorization: `Bearer ${userToken}` } : undefined,
      });
    } catch {
      // ignore network failure during logout
    } finally {
      resetClientSessionState();
      void checkUserSession(null);
    }
  };

  const handleToggleBot = async () => {
    if (!botState) return;
    try {
      setActionError(null);
      const res = await authFetch('/api/bot/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ running: !botState.botRunning }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal mengubah status bot.'));
        return;
      }
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat mengubah status bot.');
    }
  };

  const handleUpdateConfig = async (
    partial: Partial<BotConfig> & { applySymbolDefaults?: boolean }
  ): Promise<boolean> => {
    try {
      setActionError(null);
      const res = await authFetch('/api/bot/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal menyimpan konfigurasi strategi.'));
        return false;
      }
      const updated = (await res.json()) as BotRuntimeState;
      setBotState(updated);
      setSelectedPatternId(null);
      await fetchAll(updated.config.timeframe);
      return true;
    } catch {
      setActionError('Koneksi gagal saat menyimpan konfigurasi strategi.');
      return false;
    }
  };

  const handleTogglePattern = async (id: PatternId) => {
    if (!botState) return;
    const current = getEffectiveConfig(botState.config).enabledPatterns;
    const exists = current.includes(id);
    if (exists && current.length <= 1) return;
    const next = exists ? current.filter((p) => p !== id) : [...current, id];
    await handleUpdateConfig({ enabledPatterns: next });
  };

  const handleDisablePatterns = async (ids: PatternId[]) => {
    if (!botState || ids.length === 0) return;
    const current = getEffectiveConfig(botState.config).enabledPatterns;
    const toRemove = new Set(ids);
    const remaining = current.filter((id) => !toRemove.has(id));
    if (remaining.length === 0 && current.length > 0) {
      remaining.push(current[0]);
    }
    if (remaining.length === current.length) return;
    await handleUpdateConfig({ enabledPatterns: remaining });
  };

  const handleManualTrade = async (side: 'BUY' | 'SELL') => {
    try {
      setActionError(null);
      const res = await authFetch('/api/trade/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: side }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, `Gagal membuka posisi manual ${side}.`));
        return;
      }
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat mengirim order manual.');
    }
  };

  const handleClosePosition = async (positionId: string) => {
    try {
      setActionError(null);
      const res = await authFetch('/api/trade/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CLOSE', positionId }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal menutup posisi aktif.'));
        return;
      }
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat menutup posisi.');
    }
  };

  const handleModifyPosition = async (positionId: string) => {
    const slPrice = Number(editSlInput);
    const tpPrice = Number(editTpInput);
    if (!Number.isFinite(slPrice) || !Number.isFinite(tpPrice) || slPrice < 0 || tpPrice < 0) {
      setActionError('Masukkan angka SL dan TP yang valid.');
      return;
    }
    setSavingModify(true);
    try {
      setActionError(null);
      const res = await authFetch('/api/trade/modify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positionId, slPrice, tpPrice }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal mengubah SL / TP posisi.'));
        return;
      }
      setEditingPositionId(null);
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat mengubah SL / TP.');
    } finally {
      setSavingModify(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      setActionError(null);
      const res = await authFetch('/api/logs', { method: 'DELETE' });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal membersihkan riwayat log transaksi.'));
        return;
      }
      const updated = (await res.json()) as BotRuntimeState;
      setBotState(updated);
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat membersihkan riwayat log transaksi.');
    }
  };

  const handleClearPatternHistory = async () => {
    try {
      setActionError(null);
      const res = await authFetch('/api/patterns/history', { method: 'DELETE' });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal menghapus histori pola.'));
        return;
      }
      setPatternHistory([]);
    } catch {
      setActionError('Koneksi gagal saat menghapus histori pola.');
    }
  };

  const handleResendPatternDiscord = async (
    id: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const res = await authFetch(`/api/patterns/history/${encodeURIComponent(id)}/notify`, {
        method: 'POST',
      });
      if (!res.ok) {
        return {
          ok: false,
          message: await readApiError(res, 'Gagal mengirim notifikasi pola ke Discord.'),
        };
      }
      const data = (await res.json()) as { entry: PatternHistoryEntry };
      if (data.entry) {
        setPatternHistory((prev) => prev.map((p) => (p.id === data.entry.id ? data.entry : p)));
      }
      return {
        ok: true,
        message: 'Detail pola & screenshot PNG berhasil dikirim ke Discord/Telegram!',
      };
    } catch {
      return { ok: false, message: 'Koneksi gagal saat mengirim notifikasi.' };
    }
  };

  const handleResetAccount = async () => {
    try {
      setActionError(null);
      setResettingAccount(true);
      const res = await authFetch('/api/account/reset', { method: 'POST' });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal mereset saldo akun.'));
        return;
      }
      const updated = (await res.json()) as BotRuntimeState;
      setBotState(updated);
      setConfirmResetAccount(false);
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat mereset saldo akun.');
    } finally {
      setResettingAccount(false);
    }
  };

  const handleTestMt5Sync = async (payload: {
    serverName: string;
    accountLogin: string;
    accountType: MT5BridgeState['accountType'];
  }) => {
    try {
      setActionError(null);
      const res = await authFetch('/api/mt5/test-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal melakukan simulasi sinkronisasi MT5.'));
        return;
      }
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat sinkronisasi MT5.');
    }
  };

  const handleDisconnectMt5 = async () => {
    try {
      setActionError(null);
      const res = await authFetch('/api/mt5/disconnect', { method: 'POST' });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal memutuskan koneksi MT5.'));
        return;
      }
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat memutuskan bridge MT5.');
    }
  };

  const handleRegenerateToken = async () => {
    try {
      setActionError(null);
      const res = await authFetch('/api/mt5/regenerate-token', { method: 'POST' });
      if (!res.ok) {
        setActionError(await readApiError(res, 'Gagal memperbarui token MT5.'));
        return;
      }
      await fetchAll();
    } catch {
      setActionError('Koneksi gagal saat memperbarui token MT5.');
    }
  };

  if (!sessionChecked) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          className="text-center space-y-3 flex flex-col items-center"
        >
          <BrandLogo size="lg" />
          <div className="text-sm font-semibold text-slate-200">Memeriksa Sesi Akun...</div>
          <div className="text-xs text-slate-500">Menyiapkan ruang kerja &amp; bot terisolasi multi-user</div>
        </motion.div>
      </div>
    );
  }

  if (!userToken || !currentUser) {
    return (
      <AuthScreen
        needsBootstrap={needsBootstrap}
        hasLegacyData={hasLegacyData}
        onAuthenticated={(payload) => {
          setUserToken(payload.token);
          setCurrentUser(payload.user);
          setPinStatus(payload.pinLock);
          setLoading(true);
          setErrorMsg(null);
          setActionError(null);
          setNeedsBootstrap(false);
          setHasLegacyData(false);
        }}
      />
    );
  }

  if (loading && !botState) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          className="text-center space-y-3 flex flex-col items-center"
        >
          <BrandLogo size="lg" />
          <div className="text-sm font-semibold text-slate-200">Menghubungkan Stream Real-Time...</div>
          <div className="text-xs text-slate-500">Menyiapkan bot pribadi @{currentUser.username} · {PATTERN_CATALOG.length} Pola PDF</div>
        </motion.div>
      </div>
    );
  }

  if (!botState) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-6">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 max-w-md text-center space-y-3">
          <h2 className="text-sm font-semibold text-rose-400">Koneksi Server Bermasalah</h2>
          <p className="text-xs text-slate-400">{errorMsg || 'Tidak dapat terhubung ke server bot.'}</p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => fetchAll()}
              className="px-4 py-2 text-xs font-semibold bg-amber-400 text-slate-950 rounded-lg cursor-pointer"
            >
              Muat Ulang
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 text-xs font-medium text-slate-300 bg-[#0B0F17] border border-slate-700 rounded-lg cursor-pointer"
            >
              Keluar Akun
            </button>
          </div>
        </div>
      </div>
    );
  }

  const eff = getEffectiveConfig(botState.config);
  const isMt5Active = botState.mt5.connected;
  const localOpenPositions = botState.openPositions.filter((p) => p.source !== 'MT5_EXNESS');
  const mt5OpenPositions = botState.openPositions.filter((p) => p.source === 'MT5_EXNESS');
  const scopedPositions = isMt5Active ? mt5OpenPositions : localOpenPositions;
  const unrealizedTotalUsd = scopedPositions.reduce((s, p) => s + p.unrealizedPnlUsd, 0);
  const activeBalanceUsd = isMt5Active ? botState.mt5.mt5BalanceUsd : botState.balanceUsd;
  const activeEquityUsd = isMt5Active
    ? botState.mt5.mt5EquityUsd
    : Number((activeBalanceUsd + unrealizedTotalUsd).toFixed(2));

  const todayCount = analysis?.todayTradeCount ?? 0;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-slate-800">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="#terminal"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('terminal');
            }}
            className="inline-flex items-center whitespace-nowrap shrink-0 focus:outline-none"
            aria-label="POLA4D-BTCMT5 Terminal"
          >
            <BrandLogo size="sm" />
          </a>

          <nav className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-medium overflow-x-auto">
            {(
              [
                { id: 'terminal', label: 'Terminal & Bot' },
                { id: 'evaluasi', label: `Evaluasi & Log (${botState.tradeLogs.length})` },
                { id: 'mt5', label: 'Sinkron MT5' },
                { id: 'pola', label: 'Panduan Pola' },
                { id: 'chart', label: 'Chart Live' },
              ] as const
            ).map((navItem) => {
              const isActive = activeTab === navItem.id;
              return (
                <button
                  key={navItem.id}
                  type="button"
                  onClick={() => setActiveTab(navItem.id)}
                  className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive ? 'text-amber-400' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {navItem.label}
                  {isActive && (
                    <motion.span
                      layoutId="pola4dActiveNav"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute left-0 right-0 bottom-0 h-0.5 bg-amber-400 rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <div
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-200 max-w-[170px]"
              title={`Login sebagai @${currentUser.username} (Ruang Bot & Data Terisolasi)`}
            >
              <User className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate font-medium">{currentUser.displayName}</span>
            </div>
            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              transition={{ duration: 0.14 }}
              onClick={handleToggleBot}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                botState.botRunning
                  ? 'bg-rose-500 hover:bg-rose-400 text-white'
                  : 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
              }`}
            >
              {botState.botRunning ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Hentikan Bot
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Jalankan Bot
                </>
              )}
            </motion.button>
            <button
              type="button"
              onClick={() => {
                setToolsInitialTab('updates');
                setToolsOpen(true);
              }}
              title={
                currentUser.role === 'admin'
                  ? 'Kelola & Kirim Update Global Tanpa Hentikan Bot User'
                  : 'Pengaturan Keamanan, Notifikasi & Update Sistem'
              }
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currentUser.role === 'admin'
                  ? 'text-amber-300 bg-amber-500/10 border-amber-500/35 hover:border-amber-400'
                  : 'text-slate-300 bg-[#111827] border-slate-800 hover:border-slate-700'
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">
                {currentUser.role === 'admin' ? 'Update Global' : 'Update'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title={`Keluar dari akun @${currentUser.username}`}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-300 hover:text-white bg-[#111827] border border-slate-800 hover:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden md:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Sidebar (hidden on wide Chart Live page so chart gets full screen) */}
        {activeTab !== 'chart' && (
        <aside className="lg:col-span-3 space-y-4">
          {/* Active Positions Card */}
          <section className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-100">
                  Posisi Aktif
                </h3>
                <span className="text-xs font-mono-tabular font-semibold text-amber-400 whitespace-nowrap shrink-0">
                  {scopedPositions.length} / {eff.enforceMaxOpenPositions ? eff.maxOpenPositions : '∞'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                {eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola PDF ·{' '}
                {eff.lotMode === 'RANDOM'
                  ? `Lot Random ${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}`
                  : `Risiko ${eff.riskPercentPerTrade}%`}
              </p>
              {/* Quick Distance (+/-$) Auto-Close Control Strip */}
              <div className="mt-2 pt-2 border-t border-slate-800/80">
                {editingDistRules ? (
                  <div className="space-y-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draftUseDistTp}
                          onChange={(e) => setDraftUseDistTp(e.target.checked)}
                          className="w-3.5 h-3.5 accent-emerald-500"
                        />
                        <span>Profit Jarak (+$)</span>
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={1}
                        max={5000}
                        disabled={!draftUseDistTp}
                        value={draftTpDist}
                        onChange={(e) => setDraftTpDist(e.target.value)}
                        className="w-20 px-2 py-0.5 bg-[#0B0F17] border border-slate-700 rounded text-emerald-300 font-mono-tabular text-right disabled:opacity-45"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draftUseDistSl}
                          onChange={(e) => setDraftUseDistSl(e.target.checked)}
                          className="w-3.5 h-3.5 accent-rose-500"
                        />
                        <span>Rugi Jarak (-$)</span>
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={1}
                        max={5000}
                        disabled={!draftUseDistSl}
                        value={draftSlDist}
                        onChange={(e) => setDraftSlDist(e.target.value)}
                        className="w-20 px-2 py-0.5 bg-[#0B0F17] border border-slate-700 rounded text-rose-300 font-mono-tabular text-right disabled:opacity-45"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={savingDistRules}
                        onClick={() => setEditingDistRules(false)}
                        className="px-2 py-0.5 text-[10px] text-slate-400 hover:text-white cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={savingDistRules}
                        onClick={async () => {
                          const tpVal = Number(draftTpDist);
                          const slVal = Number(draftSlDist);
                          if (!Number.isFinite(tpVal) || tpVal < 1 || tpVal > 5000 || !Number.isFinite(slVal) || slVal < 1 || slVal > 5000) {
                            setActionError('Jarak Profit/Rugi ($) harus di antara $1 sampai $5.000.');
                            return;
                          }
                          setSavingDistRules(true);
                          try {
                            const ok = await handleUpdateConfig({
                              useDistanceTpEnabled: draftUseDistTp,
                              tpDistanceUsd: Number(tpVal.toFixed(2)),
                              useDistanceSlEnabled: draftUseDistSl,
                              slDistanceUsd: Number(slVal.toFixed(2)),
                            });
                            if (ok) setEditingDistRules(false);
                          } finally {
                            setSavingDistRules(false);
                          }
                        }}
                        className="px-2.5 py-0.5 text-[10px] font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded cursor-pointer disabled:opacity-50"
                      >
                        {savingDistRules ? 'Menyimpan...' : 'Simpan'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="font-mono-tabular truncate">
                      <span className={eff.useDistanceTpEnabled ? 'text-emerald-400' : 'text-slate-400'}>
                        {eff.useDistanceTpEnabled ? `TP +$${eff.tpDistanceUsd.toFixed(0)}` : 'TP Klip'}
                      </span>
                      <span className="text-slate-600 mx-1">·</span>
                      <span className={eff.useDistanceSlEnabled ? 'text-rose-400' : 'text-slate-400'}>
                        {eff.useDistanceSlEnabled ? `SL -$${eff.slDistanceUsd.toFixed(0)}` : 'SL Struktur'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingDistRules(true)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 hover:text-amber-200 bg-[#0B0F17] border border-slate-700/80 rounded cursor-pointer shrink-0"
                    >
                      <SlidersHorizontal className="w-2.5 h-2.5" />
                      Atur +/-$
                    </button>
                  </div>
                )}
              </div>
            </div>

            {scopedPositions.length === 0 ? (
              <div className="py-5 px-4 text-center text-xs text-slate-500 leading-relaxed">
                Tidak ada posisi terbuka.{' '}
                {botState.botRunning
                  ? `Memindai ${PATTERN_CATALOG.length} Pola Chart PDF (100 Workbook + 21 Video) pada candle ${eff.timeframe.toUpperCase()}.`
                  : 'Klik Jalankan Bot atau Entry BUY / SELL untuk memulai.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto">
                {scopedPositions.map((pos, idx) => {
                  const entryNo = pos.entryOrderNumber ?? scopedPositions.length - idx;
                  const entryClock = new Date(pos.openedAt).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  });
                  const isEditingThis = editingPositionId === pos.id;
                  return (
                    <div key={pos.id} className="px-4 py-3 space-y-2 hover:bg-slate-800/25 transition-colors">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs min-w-0 truncate">
                          <span className="text-amber-300 font-mono-tabular text-[11px] font-semibold shrink-0">
                            Entry #{entryNo}
                          </span>
                          <span className="font-mono-tabular text-slate-400 text-[11px]">#{pos.ticket}</span>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className={`font-semibold ${pos.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {pos.side}
                          </span>
                          {pos.breakevenApplied && (
                            <span className="text-[10px] font-mono-tabular text-sky-400">· BE</span>
                          )}
                          {pos.partialClosed && (
                            <span className="text-[10px] font-mono-tabular text-emerald-400">· 50% TP</span>
                          )}
                        </div>
                        <span
                          className={`text-xs font-mono-tabular font-semibold whitespace-nowrap shrink-0 ${
                            pos.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatUsdAmount(pos.unrealizedPnlUsd, true)}
                        </span>
                      </div>

                      <div className="text-[11px] text-violet-300 truncate">
                        {pos.patternName ?? (pos.source === 'MT5_EXNESS' ? 'MT5 Exness' : pos.source === 'AUTO_BOT' ? 'Auto Bot' : 'Manual')}
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono-tabular">
                        <div>
                          <span className="font-sans text-[10px] text-slate-500 block">Lot / Entry</span>
                          <span className="text-slate-200">
                            {pos.lotSize.toFixed(2)} @ {pos.entryPrice.toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-[10px] text-slate-500 block">TP Klip / SL</span>
                          <span className="text-slate-300 block">
                            <span className="text-emerald-400">{pos.tpPrice.toFixed(2)}</span>
                            {' / '}
                            <span className="text-rose-400">{pos.slPrice.toFixed(2)}</span>
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="font-sans text-[10px] text-slate-500 block">Jarak ($)</span>
                          {(() => {
                            const deltaUsd = pos.currentPointsDelta * 0.01;
                            return (
                              <span className={deltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                {deltaUsd >= 0 ? '+' : '-'}${Math.abs(deltaUsd).toFixed(2)}
                              </span>
                            );
                          })()}
                        </div>
                      </div>

                      {isEditingThis ? (
                        <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5 space-y-2 text-[11px]">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="block">
                              <span className="text-[10px] text-slate-400 block mb-0.5">SL Baru ($)</span>
                              <input
                                type="number"
                                step="0.01"
                                value={editSlInput}
                                onChange={(e) => setEditSlInput(e.target.value)}
                                className="w-full px-2 py-1 bg-[#111827] border border-slate-700 rounded text-orange-300 font-mono-tabular"
                              />
                            </label>
                            <label className="block">
                              <span className="text-[10px] text-slate-400 block mb-0.5">TP Baru ($)</span>
                              <input
                                type="number"
                                step="0.01"
                                value={editTpInput}
                                onChange={(e) => setEditTpInput(e.target.value)}
                                className="w-full px-2 py-1 bg-[#111827] border border-slate-700 rounded text-emerald-300 font-mono-tabular"
                              />
                            </label>
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={savingModify}
                              onClick={() => setEditingPositionId(null)}
                              className="px-2 py-1 text-[10px] text-slate-400 hover:text-white cursor-pointer"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={savingModify}
                              onClick={() => handleModifyPosition(pos.id)}
                              className="px-2.5 py-1 text-[10px] font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded cursor-pointer disabled:opacity-50"
                            >
                              {savingModify ? 'Menyimpan...' : 'Simpan SL/TP'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between pt-0.5 text-[11px] gap-2">
                          <span className="text-slate-400 font-mono-tabular truncate">
                            {entryClock}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPositionId(pos.id);
                                setEditSlInput(pos.slPrice.toFixed(2));
                                setEditTpInput(pos.tpPrice.toFixed(2));
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-[#0B0F17] border border-slate-700 hover:border-amber-500/60 hover:text-amber-300 rounded-md cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              SL/TP
                            </button>
                            <button
                              type="button"
                              onClick={() => handleClosePosition(pos.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-[#0B0F17] border border-slate-700 hover:border-rose-500/60 hover:text-rose-300 rounded-md cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              Tutup
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Account Balance Card */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span>Saldo Akun ({isMt5Active ? 'MT5 Sync' : 'Akun USD'})</span>
                {!isMt5Active &&
                (botState.balanceUsd !== 10000 ||
                  localOpenPositions.length > 0 ||
                  botState.tradeLogs.length > 0) ? (
                  confirmResetAccount ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={resettingAccount}
                        onClick={handleResetAccount}
                        className="px-2 py-0.5 text-[10px] font-semibold bg-amber-400 text-slate-950 rounded hover:bg-amber-300 cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        {resettingAccount ? 'Mereset...' : 'Reset $10,000?'}
                      </button>
                      <button
                        type="button"
                        disabled={resettingAccount}
                        onClick={() => setConfirmResetAccount(false)}
                        className="px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmResetAccount(true)}
                      title="Reset saldo Web Engine ke $10,000.00 USD"
                      className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-amber-400 hover:text-amber-300 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset $10k
                    </button>
                  )
                ) : (
                  <span className="text-[11px] font-mono-tabular text-amber-400">USD</span>
                )}
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-slate-100 mt-1">
                {formatUsdAmount(activeBalanceUsd)}{' '}
                <span className="text-xs font-medium text-amber-400">USD</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-800/80 text-xs">
              <div>
                <span className="text-slate-400 block">Ekuitas Live</span>
                <span className="font-mono-tabular font-semibold text-slate-200">
                  {formatUsdAmount(activeEquityUsd)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Floating PnL</span>
                <span
                  className={`font-mono-tabular font-semibold ${
                    unrealizedTotalUsd > 0
                      ? 'text-emerald-400'
                      : unrealizedTotalUsd < 0
                      ? 'text-rose-400'
                      : 'text-slate-300'
                  }`}
                >
                  {formatUsdAmount(unrealizedTotalUsd, true)}
                </span>
              </div>
            </div>
          </div>

          {/* Market & Strategy Summary Card */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3 text-xs">
            <div>
              <div className="flex items-center justify-between text-slate-400 mb-1.5">
                <span>Pasaran Aktif</span>
                <span className="text-[11px] font-mono-tabular text-amber-400/90">
                  Standard USD
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg">
                <span className="text-xs font-semibold text-amber-400 font-mono-tabular">BTCUSDm</span>
                <span className="text-[11px] text-slate-400">1.00 lot = 1 BTC ($1/$1)</span>
              </div>
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-slate-400">Harga BTCUSDm</span>
              <span
                className={`font-mono-tabular font-semibold transition-colors ${
                  analysis?.priceDirection === 'UP'
                    ? 'text-emerald-400'
                    : analysis?.priceDirection === 'DOWN'
                    ? 'text-rose-400'
                    : 'text-slate-100'
                }`}
              >
                ${analysis ? analysis.price.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Bid / Ask Live</span>
              <span className="font-mono-tabular text-slate-300">
                {analysis ? `${analysis.bid.toFixed(2)} / ${analysis.ask.toFixed(2)}` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Sumber Grafik</span>
              <span className={`font-medium ${analysis?.source === 'mt5-live' ? 'text-emerald-400' : 'text-slate-300'}`}>
                {analysis?.source === 'mt5-live'
                  ? `MT5 Real (${analysis.mt5FeedSymbol ?? 'BTCUSDm'})`
                  : analysis?.source === 'coinbase'
                  ? 'Coinbase Live'
                  : analysis?.source === 'binance'
                  ? 'Binance REST'
                  : analysis?.source === 'simulated-stream'
                  ? 'Simulasi Stream'
                  : 'Binance WS Live'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">
                Spread ({analysis?.source === 'mt5-live' ? 'MT5 Real' : eff.simulatedSpreadUsd > 0 ? 'Sim Exness' : 'Raw WS'})
              </span>
              <span className="font-mono-tabular text-slate-300">
                ${analysis ? analysis.spreadUsd.toFixed(2) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Strategi</span>
              <span className="font-mono-tabular font-semibold text-sky-400">
                {eff.enabledPatterns.length}/{PATTERN_CATALOG.length} Pola PDF
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Zona Waktu Hari</span>
              <span className="font-mono-tabular text-slate-300">{eff.tradingTimezone}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Notifikasi Suara</span>
              <button
                type="button"
                onClick={() => {
                  const next = !soundEnabled;
                  setSoundEnabled(next);
                  if (next) playAlertSound('SIGNAL');
                }}
                className={`inline-flex items-center gap-1.5 font-medium cursor-pointer ${
                  soundEnabled ? 'text-emerald-400' : 'text-slate-500'
                }`}
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                {soundEnabled ? 'Aktif' : 'Bisukan'}
              </button>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <span className="text-slate-400">Engine Eksekusi</span>
              <button
                type="button"
                onClick={() => setActiveTab('mt5')}
                className={`font-medium cursor-pointer hover:underline ${
                  botState.mt5.connected ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {botState.mt5.connected ? `EA MT5 (${botState.mt5.serverName})` : 'Web Engine · Sync MT5'}
              </button>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <span className="text-slate-400">Sistem &amp; Update</span>
              <button
                type="button"
                onClick={() => {
                  setToolsInitialTab('security');
                  setToolsOpen(true);
                }}
                className="inline-flex items-center gap-1.5 font-medium text-slate-200 hover:text-amber-300 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-amber-400" />
                PIN, Alert &amp; Update
              </button>
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 text-xs">
            <div className="font-medium text-slate-300 mb-1">Catatan Eksekusi Terbaru</div>
            <p className="text-slate-400 leading-relaxed">{botState.lastActionNote}</p>
          </div>
        </aside>
        )}

        {/* Main Workspace */}
        <main className={`${activeTab === 'chart' ? 'lg:col-span-12' : 'lg:col-span-9'} space-y-5 min-w-0`}>
          {uiBuildUpdateAvailable && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-sky-500/10 border border-sky-500/35 text-xs text-sky-200">
              <span>
                Versi tampilan baru tersedia di server. Muat ulang tampilan kapan saja — bot aktif, saldo demo, dan posisi terbuka tetap aman di server.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-3 py-1 font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Muat Ulang UI
                </button>
                <button
                  type="button"
                  onClick={() => setUiBuildUpdateAvailable(false)}
                  className="text-sky-300 hover:text-white font-medium cursor-pointer"
                >
                  Nanti
                </button>
              </div>
            </div>
          )}

          {liveUpdateNotice && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-200">
              <span>{liveUpdateNotice}</span>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setToolsInitialTab('updates');
                    setToolsOpen(true);
                  }}
                  className="font-semibold text-emerald-300 hover:text-white underline cursor-pointer"
                >
                  Lihat Detail
                </button>
                <button
                  type="button"
                  onClick={() => setLiveUpdateNotice(null)}
                  className="text-emerald-300 hover:text-white font-medium cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {actionError && (
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="text-rose-300 hover:text-white font-medium shrink-0 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}

          <AnimatePresence mode="wait">
            {activeTab === 'terminal' && (
              <motion.div
                key="tab-terminal"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-5"
              >
                {/* 4-Column Strategy KPI Strip */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: 0.02, ease: [0.16, 1, 0.3, 1] }}
                    className="bg-[#111827] border border-slate-800 hover:border-slate-700 transition-colors rounded-xl p-4"
                  >
                    <div className="text-xs text-slate-400">Sinyal Pola Chart</div>
                    <div
                      className={`text-lg font-bold font-mono-tabular mt-1 ${
                        !botState.botRunning
                          ? 'text-slate-400'
                          : analysis?.signal === 'BUY'
                          ? 'text-emerald-400'
                          : analysis?.signal === 'SELL'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {!botState.botRunning
                        ? 'DIHENTIKAN'
                        : analysis?.signal === 'BUY'
                        ? 'ENTRY BUY'
                        : analysis?.signal === 'SELL'
                        ? 'ENTRY SELL'
                        : 'MENUNGGU'}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                      {!botState.botRunning
                        ? 'Bot standby · Tidak entry baru'
                        : analysis?.dailyLimitReached
                        ? `Batas ${eff.maxTradesPerDay}/hari tercapai`
                        : `Langkah ${analysis?.confluencePassed ?? 0}/${analysis?.confluenceTotal ?? 5}`}
                    </div>
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
                    className="bg-[#111827] border border-slate-800 hover:border-slate-700 transition-colors rounded-xl p-4"
                  >
                    <div className="text-xs text-slate-400">Pola Terdeteksi</div>
                    <div
                      className={`text-sm font-semibold mt-1.5 truncate ${
                        analysis?.activePattern
                          ? analysis.activePattern.direction === 'BUY'
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                          : 'text-slate-200'
                      }`}
                      title={analysis?.activePattern?.patternName}
                    >
                      {analysis?.activePattern ? analysis.activePattern.patternName : `Memindai ${PATTERN_CATALOG.length} Pola`}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-500 mt-1 truncate">
                      {analysis?.activePattern
                        ? `${analysis.activePattern.videoRef} · ${analysis.activePattern.phase === 'TRIGGERED' ? 'TERPICU' : 'TERBENTUK'}`
                        : `Bias: ${analysis?.trendBias ?? 'NEUTRAL'} · Vol ${analysis?.volumeRegime ?? 'NEUTRAL'}`}
                    </div>
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
                    className="bg-[#111827] border border-slate-800 hover:border-slate-700 transition-colors rounded-xl p-4"
                  >
                    <div className="text-xs text-slate-400">Pemicu &amp; Target Klip</div>
                    <div className="text-sm font-bold font-mono-tabular text-slate-100 mt-1.5">
                      {analysis?.activePattern ? (
                        <>
                          <span className="text-sky-400">{analysis.activePattern.triggerPrice.toFixed(2)}</span>
                          <span className="text-slate-600 mx-1">→</span>
                          <span className="text-emerald-400">{analysis.activePattern.tpPrice.toFixed(2)}</span>
                        </>
                      ) : (
                        <>
                          <span className="text-sky-400">
                            {analysis?.resistanceLevel !== null && analysis?.resistanceLevel !== undefined
                              ? analysis.resistanceLevel.toFixed(2)
                              : '—'}
                          </span>
                          <span className="text-slate-600 mx-1">/</span>
                          <span className="text-amber-400">
                            {analysis?.supportLevel !== null && analysis?.supportLevel !== undefined
                              ? analysis.supportLevel.toFixed(2)
                              : '—'}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 truncate">
                      {analysis?.activePattern ? analysis.activePattern.tpRule : 'Resistance / Support 20 bar'}
                    </div>
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
                    className="bg-[#111827] border border-slate-800 hover:border-slate-700 transition-colors rounded-xl p-4"
                  >
                    <div className="text-xs text-slate-400">
                      {eff.enforceDailyLimit ? `Batas Harian (${eff.tradingTimezone})` : 'Mode Transaksi (Jalan Terus)'}
                    </div>
                    <div
                      className={`text-lg font-bold font-mono-tabular mt-1 ${
                        analysis?.dailyLimitReached ? 'text-amber-400' : 'text-slate-100'
                      }`}
                    >
                      {todayCount} / {eff.enforceDailyLimit ? eff.maxTradesPerDay : '∞'}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                      {analysis?.tradingDayKey ?? '—'} · Posisi {scopedPositions.length}/{eff.enforceMaxOpenPositions ? eff.maxOpenPositions : '∞'}
                    </div>
                  </motion.div>
                </div>

                {/* Multi-Timeframe Radar (M1 · M5 · M15 · H1) */}
                {radarItems.length > 0 && (
                  <section className="bg-[#111827] border border-slate-800 rounded-xl p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                      <span className="text-xs font-semibold text-slate-200">
                        Radar Multi-Timeframe (M1 · M5 · M15 · H1)
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Klik kartu timeframe untuk berpindah cepat
                      </span>
                    </div>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {radarItems.map((item) => {
                        const isActiveTf = item.timeframe === eff.timeframe;
                        const sigColor =
                          item.signal === 'BUY'
                            ? 'text-emerald-400'
                            : item.signal === 'SELL'
                            ? 'text-rose-400'
                            : item.activePatternDirection === 'BUY'
                            ? 'text-emerald-300'
                            : item.activePatternDirection === 'SELL'
                            ? 'text-rose-300'
                            : 'text-slate-400';
                        return (
                          <button
                            key={item.timeframe}
                            type="button"
                            onClick={() => {
                              if (!isActiveTf) {
                                void handleUpdateConfig({ timeframe: item.timeframe });
                              }
                            }}
                            className={`text-left rounded-lg px-3 py-2.5 border transition-colors cursor-pointer space-y-1 ${
                              isActiveTf
                                ? 'bg-[#0B0F17] border-amber-500/60'
                                : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-mono-tabular font-bold text-slate-100">
                                {item.label}
                                {isActiveTf && <span className="ml-1.5 text-[10px] text-amber-400">· AKTIF</span>}
                              </span>
                              <span className={`text-[11px] font-mono-tabular font-semibold ${sigColor}`}>
                                {item.signal !== 'WAIT'
                                  ? item.signal
                                  : item.activePatternPhase === 'TRIGGERED'
                                  ? 'TERPICU'
                                  : item.activePatternPhase === 'FORMING'
                                  ? 'FORMING'
                                  : item.trendBias}
                              </span>
                            </div>
                            <div className="text-[11px] font-medium text-violet-300 truncate">
                              {item.activePatternName ?? 'Belum ada pola aktif'}
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-slate-400">
                              <span>
                                {item.activePatternName
                                  ? `Skor ${item.confidenceScore} · ${item.detectedCount} pola`
                                  : `HTF ${item.htfTrendBias} · Vol ${item.volumeRegime}`}
                              </span>
                              {item.conflictNote && (
                                <span className="text-amber-400 font-semibold" title={item.conflictNote}>
                                  Konflik!
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Active Pattern Summary & Quick Open Full Chart Bar */}
                <section className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-100">
                        {analysis?.activePattern
                          ? `${analysis.activePattern.patternName} (${analysis.activePattern.videoRef})`
                          : `Pemindai ${PATTERN_CATALOG.length} Pola PDF Aktif`}
                      </span>
                      {analysis?.activePattern && (
                        <span
                          className={`font-mono-tabular font-semibold ${
                            analysis.activePattern.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {analysis.activePattern.direction} · {analysis.activePattern.phase === 'TRIGGERED' ? 'TERPICU' : 'TERBENTUK'} · Skor {analysis.activePattern.confidenceScore}/100
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {analysis?.activePattern
                        ? PATTERN_CATALOG.find((p) => p.id === analysis.activePattern?.patternId)?.clipNote ?? analysis.summaryReason
                        : analysis?.summaryReason ?? 'Menunggu struktur pola terbentuk pada candle BTCUSDm.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('chart')}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CandlestickChart className="w-4 h-4" />
                    Buka Chart Live Besar
                  </button>
                </section>

                {/* Pre-Entry 5-Step Strategy Checklist & Config */}
                <PreEntryChecklist
                  analysis={analysis}
                  config={botState.config}
                  balanceUsd={activeBalanceUsd}
                  botRunning={botState.botRunning}
                  skippedSignals={botState.skippedSignals}
                  selectedPatternId={selectedPatternId}
                  onSelectPattern={setSelectedPatternId}
                  onUpdateConfig={handleUpdateConfig}
                  onManualTrade={handleManualTrade}
                />
              </motion.div>
            )}

            {activeTab === 'evaluasi' && (
              <motion.div
                key="tab-evaluasi"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                <PerformanceEvaluation
                  config={botState.config}
                  tradeLogs={botState.tradeLogs}
                  archivedLogsCount={botState.archivedLogsCount}
                  skippedSignals={botState.skippedSignals}
                  patternHistory={patternHistory}
                  initialBalanceUsd={botState.initialBalanceUsd}
                  currentBalanceUsd={botState.balanceUsd}
                  mt5BalanceUsd={botState.mt5.mt5BalanceUsd}
                  authFetch={authFetch}
                  onDisablePatterns={handleDisablePatterns}
                  onClearLogs={handleClearLogs}
                  onClearPatternHistory={handleClearPatternHistory}
                  onResendPatternDiscord={handleResendPatternDiscord}
                  onGoToTerminal={() => setActiveTab('terminal')}
                />
              </motion.div>
            )}

            {activeTab === 'mt5' && (
              <motion.div
                key="tab-mt5"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                <Mt5ExnessSync
                  config={botState.config}
                  mt5={botState.mt5}
                  onTestSync={handleTestMt5Sync}
                  onDisconnect={handleDisconnectMt5}
                  onRegenerateToken={handleRegenerateToken}
                />
              </motion.div>
            )}

            {activeTab === 'pola' && (
              <motion.div
                key="tab-pola"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                <PatternGuide
                  config={botState.config}
                  onTogglePattern={handleTogglePattern}
                  onUpdatePatterns={async (ids) => {
                    await handleUpdateConfig({ enabledPatterns: ids });
                  }}
                  onGoToTerminal={() => setActiveTab('terminal')}
                />
              </motion.div>
            )}

            {activeTab === 'chart' && (
              <motion.div
                key="tab-chart"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-4"
              >
                {/* Wide Chart Live Toolbar */}
                <div className="bg-[#111827] border border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="inline-flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
                      {SUPPORTED_TIMEFRAMES.map((tf) => {
                        const isTf = eff.timeframe === tf.value;
                        return (
                          <button
                            key={tf.value}
                            type="button"
                            onClick={() => {
                              if (!isTf) void handleUpdateConfig({ timeframe: tf.value });
                            }}
                            className={`px-2.5 py-1 text-xs font-mono-tabular rounded-md transition-colors cursor-pointer ${
                              isTf
                                ? 'bg-amber-400 text-slate-950 font-semibold'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {tf.value.toUpperCase()}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono-tabular">
                      <span className="text-slate-300">
                        Saldo: <strong className="text-slate-100">{formatUsdAmount(activeBalanceUsd)}</strong>
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-300">
                        Floating:{' '}
                        <strong className={unrealizedTotalUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {formatUsdAmount(unrealizedTotalUsd, true)}
                        </strong>
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-300">
                        Auto:{' '}
                        <strong className="text-emerald-400">
                          {eff.useDistanceTpEnabled ? `+$${eff.tpDistanceUsd.toFixed(0)}` : 'TP Klip'}
                        </strong>
                        {' / '}
                        <strong className={eff.useDistanceSlEnabled ? 'text-rose-400' : 'text-slate-400'}>
                          {eff.useDistanceSlEnabled ? `-$${eff.slDistanceUsd.toFixed(0)}` : 'SL Struktur'}
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleManualTrade('BUY')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <TrendingUp className="w-3.5 h-3.5" />
                      Entry BUY
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleManualTrade('SELL')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-950 bg-rose-400 hover:bg-rose-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <TrendingDown className="w-3.5 h-3.5" />
                      Entry SELL
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('terminal')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-800 hover:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                      Atur Bot &amp; Jarak
                    </button>
                  </div>
                </div>

                {/* Full-Width Large Live Chart */}
                <TradingChart
                  wideMode
                  candles={candles}
                  analysis={analysis}
                  config={botState.config}
                  openPositions={scopedPositions}
                  recentLogs={botState.tradeLogs}
                  streamConnected={streamConnected}
                  selectedPatternId={selectedPatternId}
                  onSelectPattern={setSelectedPatternId}
                />

                {/* Compact Open Positions Strip under Wide Chart */}
                {scopedPositions.length > 0 && (
                  <section className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-100">
                        Posisi Terbuka ({scopedPositions.length})
                      </span>
                      <span className="text-[11px] font-mono-tabular text-slate-400">
                        {eff.useDistanceTpEnabled ? `Auto Profit Jarak +$${eff.tpDistanceUsd.toFixed(0)}` : 'TP Klip Pola'} ·{' '}
                        {eff.useDistanceSlEnabled ? `Auto Rugi Jarak -$${eff.slDistanceUsd.toFixed(0)}` : 'SL Struktur'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                      {scopedPositions.map((pos, idx) => {
                        const distUsd = pos.currentPointsDelta * 0.01;
                        return (
                          <div
                            key={pos.id}
                            className="flex items-center justify-between gap-3 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 font-mono-tabular">
                                <span className="text-amber-300 font-semibold">
                                  #{pos.entryOrderNumber ?? scopedPositions.length - idx}
                                </span>
                                <span className={`font-semibold ${pos.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                                  {pos.side}
                                </span>
                                <span className="text-slate-400">{pos.lotSize.toFixed(2)} lot</span>
                              </div>
                              <div className="text-[11px] font-mono-tabular text-slate-400 truncate">
                                Jarak:{' '}
                                <span className={distUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                  {distUsd >= 0 ? '+' : '-'}${Math.abs(distUsd).toFixed(2)}
                                </span>{' '}
                                · PnL:{' '}
                                <span className={pos.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                  {formatUsdAmount(pos.unrealizedPnlUsd, true)}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleClosePosition(pos.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-200 bg-[#111827] border border-slate-700 hover:border-rose-500/60 hover:text-rose-300 rounded-md cursor-pointer shrink-0"
                            >
                              <XCircle className="w-3 h-3" />
                              Tutup
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      <SystemToolsModal
        isOpen={toolsOpen}
        initialTab={toolsInitialTab}
        onClose={() => setToolsOpen(false)}
        authStatus={pinStatus}
        notifications={botState.notifications}
        currentUser={currentUser}
        currentConfig={botState.config}
        updateStatus={updateStatus}
        authFetch={authFetch}
        onAuthUpdated={(next) => {
          setPinStatus((prev) => ({
            ...prev,
            lockEnabled: next.lockEnabled,
            authenticated: next.authenticated,
          }));
        }}
        onStateRestored={(restored) => {
          setBotState(restored);
          void fetchAll(restored.config.timeframe);
        }}
        onNotificationsUpdated={(notif) => {
          setBotState((prev) => (prev ? { ...prev, notifications: notif } : prev));
        }}
        onGlobalUpdatePublished={(status) => {
          setUpdateStatus(status);
          seenGlobalRevRef.current = status.latestRevision;
          void fetchAll();
        }}
      />

      {/* PIN Access Gate Overlay */}
      {pinStatus.lockEnabled && !pinStatus.authenticated && (
        <div className="fixed inset-0 z-50 bg-[#0B0F17]/90 backdrop-blur-sm flex items-center justify-center p-4">
          <motion.form
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onSubmit={handleUnlockApp}
            className="w-full max-w-sm bg-[#111827] border border-slate-700 rounded-xl p-6 space-y-4 shadow-2xl"
          >
            <div className="pb-1">
              <BrandLogo size="md" />
            </div>
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-amber-400/15 text-amber-400">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Akses Kontrol Terkunci</h2>
                <p className="text-xs text-slate-400">Masukkan PIN untuk mengendalikan bot &amp; order.</p>
              </div>
            </div>
            <input
              type="password"
              autoFocus
              value={unlockPin}
              onChange={(e) => setUnlockPin(e.target.value)}
              placeholder="Masukkan PIN akses"
              className="w-full px-3 py-2.5 text-sm bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
            />
            {unlockError && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                {unlockError}
              </div>
            )}
            <button
              type="submit"
              disabled={unlocking || unlockPin.length === 0}
              className="w-full py-2.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg cursor-pointer disabled:opacity-50"
            >
              {unlocking ? 'Memverifikasi...' : 'Buka Kunci'}
            </button>
          </motion.form>
        </div>
      )}
    </div>
  );
}
