import React, { useEffect, useRef, useState } from 'react';
import { Bell, Check, Database, Download, Lock, RefreshCw, Send, Shield, Unlock, Upload, X } from 'lucide-react';
import { motion } from 'motion/react';
import { getEffectiveConfig, PATTERN_CATALOG, SUPPORTED_TIMEFRAMES } from '../shared/indicators.ts';
import type {
  BotConfig,
  BotRuntimeState,
  GlobalUpdateConfigPatch,
  GlobalUpdateStatus,
  NotificationConfig,
  Timeframe,
  UserPublicProfile,
} from '../shared/types.ts';

interface AuthStatusInfo {
  lockEnabled: boolean;
  authenticated: boolean;
  usingEnvPasscode: boolean;
}

export type SystemToolTab = 'security' | 'notifications' | 'backup' | 'updates';

interface SystemToolsModalProps {
  isOpen: boolean;
  initialTab?: SystemToolTab;
  onClose: () => void;
  authStatus: AuthStatusInfo;
  notifications?: NotificationConfig;
  currentUser?: UserPublicProfile | null;
  currentConfig?: BotConfig;
  updateStatus?: GlobalUpdateStatus | null;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onAuthUpdated: (status: { lockEnabled: boolean; authenticated: boolean }) => void;
  onStateRestored: (state: BotRuntimeState) => void;
  onNotificationsUpdated: (notif: NotificationConfig) => void;
  onGlobalUpdatePublished?: (status: GlobalUpdateStatus) => void;
}

type ToolTab = SystemToolTab;

export const SystemToolsModal: React.FC<SystemToolsModalProps> = ({
  isOpen,
  initialTab,
  onClose,
  authStatus,
  notifications,
  currentUser,
  currentConfig,
  updateStatus,
  authFetch,
  onAuthUpdated,
  onStateRestored,
  onNotificationsUpdated,
  onGlobalUpdatePublished,
}) => {
  const [tab, setTab] = useState<ToolTab>(initialTab ?? 'security');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // PIN Security state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  // Notifications state
  const [notifDraft, setNotifDraft] = useState<NotificationConfig>({
    telegramEnabled: false,
    telegramChatId: '',
    telegramBotToken: '',
    telegramBotTokenConfigured: false,
    discordEnabled: false,
    discordWebhookUrl: '',
    discordWebhookConfigured: false,
    notifyOnSignal: true,
    notifyOnFormingPattern: true,
    notifyOnEntry: true,
    notifyOnClose: true,
  });
  const [savingNotif, setSavingNotif] = useState(false);
  const [testingNotif, setTestingNotif] = useState(false);

  // Backup state
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);

  // Global Admin Update state
  const [updTitle, setUpdTitle] = useState('');
  const [updNote, setUpdNote] = useState('');
  const [includeDistRules, setIncludeDistRules] = useState(true);
  const [includeQualityRules, setIncludeQualityRules] = useState(true);
  const [includeLotRules, setIncludeLotRules] = useState(false);
  const [includeTimeframe, setIncludeTimeframe] = useState(false);
  const [patternSyncMode, setPatternSyncMode] = useState<'none' | 'new_only' | 'all_mine'>('new_only');
  const [draftDistTpEnabled, setDraftDistTpEnabled] = useState(true);
  const [draftDistTpUsd, setDraftDistTpUsd] = useState('12');
  const [draftDistSlEnabled, setDraftDistSlEnabled] = useState(false);
  const [draftDistSlUsd, setDraftDistSlUsd] = useState('12');
  const [draftMinConf, setDraftMinConf] = useState('55');
  const [draftMinRr, setDraftMinRr] = useState('1');
  const [draftTf, setDraftTf] = useState<Timeframe>('5m');
  const [publishingUpdate, setPublishingUpdate] = useState(false);
  const wasOpenRef = useRef(false);

  const loadDraftFromCurrentConfig = () => {
    if (!currentConfig) return;
    const eff = getEffectiveConfig(currentConfig);
    setDraftDistTpEnabled(eff.useDistanceTpEnabled);
    setDraftDistTpUsd(String(eff.tpDistanceUsd));
    setDraftDistSlEnabled(eff.useDistanceSlEnabled);
    setDraftDistSlUsd(String(eff.slDistanceUsd));
    setDraftMinConf(String(eff.minConfidenceScore));
    setDraftMinRr(String(eff.minRiskReward));
    setDraftTf(eff.timeframe);
  };

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (isOpen && !wasOpen) {
      setFeedback(null);
      if (initialTab) {
        setTab(initialTab);
      }
      loadDraftFromCurrentConfig();
      if (notifications) {
        setNotifDraft({
          telegramEnabled: notifications.telegramEnabled,
          telegramChatId: notifications.telegramChatId || '',
          telegramBotToken: '',
          telegramBotTokenConfigured: notifications.telegramBotTokenConfigured,
          discordEnabled: notifications.discordEnabled,
          discordWebhookUrl: '',
          discordWebhookConfigured: notifications.discordWebhookConfigured,
          notifyOnSignal: notifications.notifyOnSignal,
          notifyOnFormingPattern: notifications.notifyOnFormingPattern !== false,
          notifyOnEntry: notifications.notifyOnEntry,
          notifyOnClose: notifications.notifyOnClose,
        });
      }
    }
  }, [isOpen, initialTab, notifications]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const readError = async (res: Response, fallback: string) => {
    try {
      const data = (await res.json()) as { error?: string };
      return data.error || fallback;
    } catch {
      return fallback;
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingPin(true);
    try {
      const res = await authFetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SET',
          currentPasscode: authStatus.lockEnabled ? currentPin : undefined,
          newPasscode: newPin,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'Gagal menyimpan PIN akses.') });
        return;
      }
      const data = (await res.json()) as { lockEnabled: boolean };
      setCurrentPin('');
      setNewPin('');
      onAuthUpdated({ lockEnabled: data.lockEnabled, authenticated: true });
      setFeedback({ type: 'ok', text: 'PIN keamanan akses berhasil diaktifkan & diperbarui.' });
    } catch {
      setFeedback({ type: 'err', text: 'Koneksi gagal saat menyimpan PIN.' });
    } finally {
      setSavingPin(false);
    }
  };

  const handleDisablePin = async () => {
    setFeedback(null);
    setSavingPin(true);
    try {
      const res = await authFetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DISABLE',
          currentPasscode: currentPin,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'Gagal menonaktifkan PIN akses.') });
        return;
      }
      setCurrentPin('');
      setNewPin('');
      onAuthUpdated({ lockEnabled: false, authenticated: true });
      setFeedback({ type: 'ok', text: 'Kunci PIN akses telah dinonaktifkan.' });
    } catch {
      setFeedback({ type: 'err', text: 'Koneksi gagal saat menonaktifkan PIN.' });
    } finally {
      setSavingPin(false);
    }
  };

  const handleLockNow = async () => {
    await authFetch('/api/auth/lock', { method: 'POST' });
    onAuthUpdated({ lockEnabled: true, authenticated: false });
    onClose();
  };

  const handleClearSecret = async (target: 'telegram' | 'discord') => {
    setFeedback(null);
    setSavingNotif(true);
    try {
      const payload =
        target === 'telegram'
          ? { clearTelegramToken: true, telegramEnabled: false }
          : { clearDiscordWebhook: true, discordEnabled: false };
      const res = await authFetch('/api/notifications/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'Gagal menghapus kredensial notifikasi.') });
        return;
      }
      const data = (await res.json()) as { notifications: NotificationConfig };
      onNotificationsUpdated(data.notifications);
      setNotifDraft((prev) => ({
        ...prev,
        telegramEnabled: data.notifications.telegramEnabled,
        telegramBotToken: '',
        telegramBotTokenConfigured: data.notifications.telegramBotTokenConfigured,
        discordEnabled: data.notifications.discordEnabled,
        discordWebhookUrl: '',
        discordWebhookConfigured: data.notifications.discordWebhookConfigured,
      }));
      setFeedback({
        type: 'ok',
        text: target === 'telegram' ? 'Token Bot Telegram dihapus.' : 'URL Webhook Discord dihapus.',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Koneksi gagal saat menghapus kredensial notifikasi.' });
    } finally {
      setSavingNotif(false);
    }
  };

  const handleSaveNotif = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingNotif(true);
    try {
      const payload: Partial<NotificationConfig> = {
        telegramEnabled: notifDraft.telegramEnabled,
        telegramChatId: notifDraft.telegramChatId,
        discordEnabled: notifDraft.discordEnabled,
        notifyOnSignal: notifDraft.notifyOnSignal,
        notifyOnFormingPattern: notifDraft.notifyOnFormingPattern !== false,
        notifyOnEntry: notifDraft.notifyOnEntry,
        notifyOnClose: notifDraft.notifyOnClose,
      };
      if (notifDraft.telegramBotToken?.trim()) {
        payload.telegramBotToken = notifDraft.telegramBotToken.trim();
      }
      if (notifDraft.discordWebhookUrl?.trim()) {
        payload.discordWebhookUrl = notifDraft.discordWebhookUrl.trim();
      }
      const res = await authFetch('/api/notifications/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'Gagal menyimpan konfigurasi notifikasi.') });
        return;
      }
      const data = (await res.json()) as { notifications: NotificationConfig };
      onNotificationsUpdated(data.notifications);
      setNotifDraft((prev) => ({
        ...prev,
        telegramBotToken: '',
        discordWebhookUrl: '',
        telegramBotTokenConfigured: data.notifications.telegramBotTokenConfigured,
        discordWebhookConfigured: data.notifications.discordWebhookConfigured,
      }));
      setFeedback({ type: 'ok', text: 'Konfigurasi notifikasi Telegram & Discord tersimpan.' });
    } catch {
      setFeedback({ type: 'err', text: 'Koneksi gagal saat menyimpan notifikasi.' });
    } finally {
      setSavingNotif(false);
    }
  };

  const handleTestNotif = async () => {
    setFeedback(null);
    setTestingNotif(true);
    try {
      const hasDraftChanges =
        !notifications ||
        notifDraft.telegramEnabled !== notifications.telegramEnabled ||
        notifDraft.telegramChatId !== (notifications.telegramChatId || '') ||
        notifDraft.discordEnabled !== notifications.discordEnabled ||
        notifDraft.notifyOnSignal !== notifications.notifyOnSignal ||
        (notifDraft.notifyOnFormingPattern !== false) !== (notifications.notifyOnFormingPattern !== false) ||
        notifDraft.notifyOnEntry !== notifications.notifyOnEntry ||
        notifDraft.notifyOnClose !== notifications.notifyOnClose ||
        Boolean(notifDraft.telegramBotToken?.trim()) ||
        Boolean(notifDraft.discordWebhookUrl?.trim());

      if (hasDraftChanges) {
        const payload: Partial<NotificationConfig> = {
          telegramEnabled: notifDraft.telegramEnabled,
          telegramChatId: notifDraft.telegramChatId,
          discordEnabled: notifDraft.discordEnabled,
          notifyOnSignal: notifDraft.notifyOnSignal,
          notifyOnFormingPattern: notifDraft.notifyOnFormingPattern !== false,
          notifyOnEntry: notifDraft.notifyOnEntry,
          notifyOnClose: notifDraft.notifyOnClose,
        };
        if (notifDraft.telegramBotToken?.trim()) {
          payload.telegramBotToken = notifDraft.telegramBotToken.trim();
        }
        if (notifDraft.discordWebhookUrl?.trim()) {
          payload.discordWebhookUrl = notifDraft.discordWebhookUrl.trim();
        }
        const saveRes = await authFetch('/api/notifications/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!saveRes.ok) {
          setFeedback({ type: 'err', text: await readError(saveRes, 'Gagal menyimpan konfigurasi sebelum tes.') });
          return;
        }
        const saveData = (await saveRes.json()) as { notifications: NotificationConfig };
        onNotificationsUpdated(saveData.notifications);
        setNotifDraft((prev) => ({
          ...prev,
          telegramBotToken: '',
          discordWebhookUrl: '',
          telegramBotTokenConfigured: saveData.notifications.telegramBotTokenConfigured,
          discordWebhookConfigured: saveData.notifications.discordWebhookConfigured,
        }));
      }

      const res = await authFetch('/api/notifications/test', { method: 'POST' });
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'Gagal mengirim tes notifikasi.') });
        return;
      }
      setFeedback({ type: 'ok', text: 'Tes notifikasi berhasil dikirim ke kanal aktif!' });
    } catch {
      setFeedback({ type: 'err', text: 'Koneksi gagal saat mengirim tes notifikasi.' });
    } finally {
      setTestingNotif(false);
    }
  };

  const handleExportBackup = async () => {
    setFeedback(null);
    setExporting(true);
    try {
      const res = await authFetch('/api/backup/export');
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'Gagal mengekspor backup.') });
        return;
      }
      const json = await res.json();
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pola4d-btcmt5-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setFeedback({ type: 'ok', text: 'File backup JSON berhasil diunduh.' });
    } catch {
      setFeedback({ type: 'err', text: 'Koneksi gagal saat mengekspor backup.' });
    } finally {
      setExporting(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setImporting(true);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as unknown;
      const res = await authFetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'File backup JSON tidak valid.') });
        return;
      }
      const data = (await res.json()) as { state: BotRuntimeState };
      onStateRestored(data.state);
      setFeedback({ type: 'ok', text: 'Backup konfigurasi & riwayat log berhasil dipulihkan.' });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal membaca file JSON backup.' });
    } finally {
      setImporting(false);
    }
  };

  const handlePublishGlobalUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const patch: GlobalUpdateConfigPatch = {};
    const eff = currentConfig ? getEffectiveConfig(currentConfig) : null;

    if (includeDistRules) {
      const tpVal = Number(draftDistTpUsd);
      const slVal = Number(draftDistSlUsd);
      if (!Number.isFinite(tpVal) || tpVal < 1 || tpVal > 5000 || !Number.isFinite(slVal) || slVal < 1 || slVal > 5000) {
        setFeedback({ type: 'err', text: 'Jarak Profit (+$) dan Rugi (-$) harus antara $1 sampai $5.000.' });
        return;
      }
      patch.useDistanceTpEnabled = draftDistTpEnabled;
      patch.tpDistanceUsd = Number(tpVal.toFixed(2));
      patch.useDistanceSlEnabled = draftDistSlEnabled;
      patch.slDistanceUsd = Number(slVal.toFixed(2));
    }

    if (includeQualityRules) {
      const mcVal = Number(draftMinConf);
      const rrVal = Number(draftMinRr);
      if (!Number.isFinite(mcVal) || mcVal < 35 || mcVal > 95) {
        setFeedback({ type: 'err', text: 'Min Skor Konfidensi harus antara 35 sampai 95.' });
        return;
      }
      if (!Number.isFinite(rrVal) || rrVal < 0.5 || rrVal > 5) {
        setFeedback({ type: 'err', text: 'Minimal R:R harus antara 0.5 sampai 5.0.' });
        return;
      }
      patch.minConfidenceScore = Math.round(mcVal);
      patch.minRiskReward = Number(rrVal.toFixed(2));
      if (eff) {
        patch.useVolumeFilter = eff.useVolumeFilter;
        patch.requireCandleClose = eff.requireCandleClose;
        patch.htfConfirmationEnabled = eff.htfConfirmationEnabled;
        patch.slBufferUsd = eff.slBufferUsd;
      }
    }

    if (includeLotRules && eff) {
      patch.lotMode = eff.lotMode;
      patch.randomLotMin = eff.randomLotMin;
      patch.randomLotMax = eff.randomLotMax;
      patch.riskPercentPerTrade = eff.riskPercentPerTrade;
      patch.autoBreakevenEnabled = eff.autoBreakevenEnabled;
      patch.breakevenTriggerRr = eff.breakevenTriggerRr;
      patch.trailingStopEnabled = eff.trailingStopEnabled;
      patch.trailingAtrMultiplier = eff.trailingAtrMultiplier;
      patch.partialTpEnabled = eff.partialTpEnabled;
      patch.partialTpRr = eff.partialTpRr;
    }

    if (includeTimeframe) {
      patch.timeframe = draftTf;
    }

    if (patternSyncMode === 'new_only') {
      patch.syncNewPatternsOnly = true;
    } else if (patternSyncMode === 'all_mine' && eff) {
      patch.enabledPatterns = eff.enabledPatterns;
    }

    if (Object.keys(patch).length === 0) {
      setFeedback({ type: 'err', text: 'Centang minimal 1 kelompok pengaturan atau sinkronisasi pola.' });
      return;
    }

    setPublishingUpdate(true);
    try {
      const res = await authFetch('/api/admin/updates/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: updTitle.trim() || undefined,
          note: updNote.trim() || undefined,
          configPatch: patch,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: await readError(res, 'Gagal mempublikasikan update global.') });
        return;
      }
      const data = (await res.json()) as {
        appliedUsersCount: number;
        runningBotsPreserved: number;
        status: GlobalUpdateStatus;
      };
      onGlobalUpdatePublished?.(data.status);
      setUpdTitle('');
      setUpdNote('');
      setFeedback({
        type: 'ok',
        text: `Update #${data.status.latestRevision} diterapkan ke ${data.appliedUsersCount} akun (${data.runningBotsPreserved} bot tetap berjalan, saldo demo & posisi tetap aman).`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Koneksi gagal saat mempublikasikan update global.' });
    } finally {
      setPublishingUpdate(false);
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
        className="w-full max-w-2xl bg-[#111827] border border-slate-700 rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Pengaturan Keamanan, Notifikasi &amp; Backup
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Lindungi kontrol bot dengan PIN, kirim alert Telegram/Discord, atau ekspor/pulihkan state JSON.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="px-5 pt-3 border-b border-slate-800 flex items-center gap-5 text-xs font-medium overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              setTab('security');
              setFeedback(null);
            }}
            className={`pb-2.5 border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              tab === 'security' ? 'border-amber-400 text-amber-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Kunci PIN Akses
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('notifications');
              setFeedback(null);
            }}
            className={`pb-2.5 border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              tab === 'notifications' ? 'border-amber-400 text-amber-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            Telegram &amp; Discord
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('backup');
              setFeedback(null);
            }}
            className={`pb-2.5 border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              tab === 'backup' ? 'border-amber-400 text-amber-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            Backup &amp; Restore
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('updates');
              setFeedback(null);
            }}
            className={`pb-2.5 border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              tab === 'updates' ? 'border-amber-400 text-amber-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Update Sistem
            {updateStatus && updateStatus.latestRevision > 0 && (
              <span className="text-[10px] font-mono-tabular text-emerald-400">
                #{updateStatus.latestRevision}
              </span>
            )}
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {feedback && (
            <div
              className={`px-3.5 py-2.5 rounded-lg border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/35 text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg">
                <div>
                  <div className="text-slate-200 font-medium">Status Kunci Akses</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {authStatus.usingEnvPasscode
                      ? 'Diatur melalui environment variable APP_ACCESS_PASSCODE.'
                      : authStatus.lockEnabled
                      ? 'Aktif (PIN terenkripsi salted scrypt di server).'
                      : 'Nonaktif — aksi bot & order terbuka langsung.'}
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 font-semibold ${
                    authStatus.lockEnabled ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {authStatus.lockEnabled ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                  {authStatus.lockEnabled ? 'Terkunci' : 'Bebas'}
                </span>
              </div>

              {!authStatus.usingEnvPasscode && (
                <form onSubmit={handleSavePin} className="space-y-3 bg-[#0B0F17] border border-slate-800 rounded-lg p-4">
                  {authStatus.lockEnabled && (
                    <label className="block">
                      <span className="text-slate-400 block mb-1">PIN Saat Ini</span>
                      <input
                        type="password"
                        value={currentPin}
                        onChange={(e) => setCurrentPin(e.target.value)}
                        placeholder="Masukkan PIN saat ini"
                        className="w-full px-3 py-2 bg-[#111827] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                      />
                    </label>
                  )}
                  <label className="block">
                    <span className="text-slate-400 block mb-1">
                      {authStatus.lockEnabled ? 'PIN Baru (4–64 karakter)' : 'Buat PIN Akses (4–64 karakter)'}
                    </span>
                    <input
                      type="password"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      placeholder="Minimal 4 karakter"
                      className="w-full px-3 py-2 bg-[#111827] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {authStatus.lockEnabled ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingPin}
                          onClick={handleDisablePin}
                          className="px-3 py-2 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/35 hover:bg-rose-500/20 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Nonaktifkan PIN
                        </button>
                        <button
                          type="button"
                          onClick={handleLockNow}
                          className="px-3 py-2 text-xs font-medium text-slate-200 bg-[#111827] border border-slate-700 hover:border-amber-500/50 rounded-lg cursor-pointer"
                        >
                          Kunci Sesi Sekarang
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-500">Token sesi hanya disimpan di memori browser.</span>
                    )}

                    <button
                      type="submit"
                      disabled={savingPin || newPin.trim().length < 4}
                      className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {savingPin ? 'Menyimpan...' : authStatus.lockEnabled ? 'Perbarui PIN' : 'Aktifkan Kunci PIN'}
                    </button>
                  </div>
                </form>
              )}

              {authStatus.usingEnvPasscode && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleLockNow}
                    className="px-4 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-700 hover:border-amber-500/50 rounded-lg cursor-pointer"
                  >
                    Kunci Sesi Sekarang
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'notifications' && (
            <form onSubmit={handleSaveNotif} className="space-y-4">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
                <label className="flex items-center justify-between cursor-pointer select-none">
                  <span className="font-semibold text-slate-100">Aktifkan Telegram Bot Alert</span>
                  <span className="relative inline-flex items-center">
                    <input
                      type="checkbox"
                      checked={notifDraft.telegramEnabled}
                      onChange={(e) => setNotifDraft((prev) => ({ ...prev, telegramEnabled: e.target.checked }))}
                      className="sr-only peer"
                    />
                    <span className="w-4 h-4 rounded border border-slate-600 bg-[#111827] peer-checked:bg-amber-400 peer-checked:border-amber-400 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400/50 inline-flex items-center justify-center transition-colors">
                      {notifDraft.telegramEnabled && <Check className="w-3 h-3 text-slate-950 stroke-[3]" />}
                    </span>
                  </span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-slate-400">
                        Bot Token {notifDraft.telegramBotTokenConfigured ? '(Tersimpan)' : ''}
                      </span>
                      {notifDraft.telegramBotTokenConfigured && (
                        <button
                          type="button"
                          disabled={savingNotif}
                          onClick={() => handleClearSecret('telegram')}
                          className="text-[10px] text-rose-400 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                        >
                          Hapus Token
                        </button>
                      )}
                    </div>
                    <input
                      type="password"
                      value={notifDraft.telegramBotToken ?? ''}
                      onChange={(e) => setNotifDraft((prev) => ({ ...prev, telegramBotToken: e.target.value }))}
                      placeholder={notifDraft.telegramBotTokenConfigured ? '•••••••• (tersimpan di server)' : '123456:ABC...'}
                      className="w-full px-3 py-2 bg-[#111827] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-400 block mb-1">Chat ID Tujuan</span>
                    <input
                      type="text"
                      value={notifDraft.telegramChatId}
                      onChange={(e) => setNotifDraft((prev) => ({ ...prev, telegramChatId: e.target.value }))}
                      placeholder="-100123456789"
                      className="w-full px-3 py-2 bg-[#111827] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                    />
                  </label>
                </div>
              </div>

              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
                <label className="flex items-center justify-between cursor-pointer select-none">
                  <span className="font-semibold text-slate-100">Aktifkan Discord Webhook</span>
                  <span className="relative inline-flex items-center">
                    <input
                      type="checkbox"
                      checked={notifDraft.discordEnabled}
                      onChange={(e) => setNotifDraft((prev) => ({ ...prev, discordEnabled: e.target.checked }))}
                      className="sr-only peer"
                    />
                    <span className="w-4 h-4 rounded border border-slate-600 bg-[#111827] peer-checked:bg-amber-400 peer-checked:border-amber-400 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400/50 inline-flex items-center justify-center transition-colors">
                      {notifDraft.discordEnabled && <Check className="w-3 h-3 text-slate-950 stroke-[3]" />}
                    </span>
                  </span>
                </label>
                <label className="block">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-slate-400">
                      Webhook URL (HTTPS discord.com) {notifDraft.discordWebhookConfigured ? '· Tersimpan' : ''}
                    </span>
                    {notifDraft.discordWebhookConfigured && (
                      <button
                        type="button"
                        disabled={savingNotif}
                        onClick={() => handleClearSecret('discord')}
                        className="text-[10px] text-rose-400 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                      >
                        Hapus Webhook
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    value={notifDraft.discordWebhookUrl ?? ''}
                    onChange={(e) => setNotifDraft((prev) => ({ ...prev, discordWebhookUrl: e.target.value }))}
                    placeholder={
                      notifDraft.discordWebhookConfigured
                        ? '•••••••• (tersimpan di server — kosongkan jika tetap)'
                        : 'https://discord.com/api/webhooks/...'
                    }
                    className="w-full px-3 py-2 bg-[#111827] border border-slate-800 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-amber-500"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <label className="flex items-center gap-2 cursor-pointer text-slate-200 select-none">
                  <span className="relative inline-flex items-center shrink-0">
                    <input
                      type="checkbox"
                      checked={notifDraft.notifyOnFormingPattern !== false}
                      onChange={(e) =>
                        setNotifDraft((prev) => ({ ...prev, notifyOnFormingPattern: e.target.checked }))
                      }
                      className="sr-only peer"
                    />
                    <span className="w-4 h-4 rounded border border-slate-600 bg-[#111827] peer-checked:bg-amber-400 peer-checked:border-amber-400 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400/50 inline-flex items-center justify-center transition-colors">
                      {notifDraft.notifyOnFormingPattern !== false && (
                        <Check className="w-3 h-3 text-slate-950 stroke-[3]" />
                      )}
                    </span>
                  </span>
                  Pola Terbentuk (+ Screenshot PNG)
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-200 select-none">
                  <span className="relative inline-flex items-center shrink-0">
                    <input
                      type="checkbox"
                      checked={notifDraft.notifyOnSignal}
                      onChange={(e) => setNotifDraft((prev) => ({ ...prev, notifyOnSignal: e.target.checked }))}
                      className="sr-only peer"
                    />
                    <span className="w-4 h-4 rounded border border-slate-600 bg-[#111827] peer-checked:bg-amber-400 peer-checked:border-amber-400 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400/50 inline-flex items-center justify-center transition-colors">
                      {notifDraft.notifyOnSignal && <Check className="w-3 h-3 text-slate-950 stroke-[3]" />}
                    </span>
                  </span>
                  Sinyal Terpicu
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-200 select-none">
                  <span className="relative inline-flex items-center shrink-0">
                    <input
                      type="checkbox"
                      checked={notifDraft.notifyOnEntry}
                      onChange={(e) => setNotifDraft((prev) => ({ ...prev, notifyOnEntry: e.target.checked }))}
                      className="sr-only peer"
                    />
                    <span className="w-4 h-4 rounded border border-slate-600 bg-[#111827] peer-checked:bg-amber-400 peer-checked:border-amber-400 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400/50 inline-flex items-center justify-center transition-colors">
                      {notifDraft.notifyOnEntry && <Check className="w-3 h-3 text-slate-950 stroke-[3]" />}
                    </span>
                  </span>
                  Order Entry
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-200 select-none">
                  <span className="relative inline-flex items-center shrink-0">
                    <input
                      type="checkbox"
                      checked={notifDraft.notifyOnClose}
                      onChange={(e) => setNotifDraft((prev) => ({ ...prev, notifyOnClose: e.target.checked }))}
                      className="sr-only peer"
                    />
                    <span className="w-4 h-4 rounded border border-slate-600 bg-[#111827] peer-checked:bg-amber-400 peer-checked:border-amber-400 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400/50 inline-flex items-center justify-center transition-colors">
                      {notifDraft.notifyOnClose && <Check className="w-3 h-3 text-slate-950 stroke-[3]" />}
                    </span>
                  </span>
                  Posisi Tutup
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={testingNotif}
                  onClick={handleTestNotif}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-300 bg-sky-500/10 border border-sky-500/35 hover:bg-sky-500/20 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {testingNotif ? 'Mengirim...' : 'Kirim Tes Notifikasi'}
                </button>
                <button
                  type="submit"
                  disabled={savingNotif}
                  className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {savingNotif ? 'Menyimpan...' : 'Simpan Pengaturan Notifikasi'}
                </button>
              </div>
            </form>
          )}

          {tab === 'backup' && (
            <div className="space-y-4">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-100">Ekspor Backup JSON</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Mengunduh konfigurasi {PATTERN_CATALOG.length} pola, saldo, riwayat log transaksi, dan catatan sinyal terabaikan (tanpa kredensial token).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={handleExportBackup}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exporting ? 'Mengekspor...' : 'Unduh Backup JSON'}
                </button>
              </div>

              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-100">Pulihkan dari File JSON</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Pilih file backup JSON yang diekspor sebelumnya untuk memulihkan konfigurasi &amp; riwayat transaksi.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-200 bg-[#111827] border border-slate-700 hover:border-amber-500/50 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  {importing ? 'Memulihkan...' : 'Pilih File Backup'}
                  <input
                    type="file"
                    accept="application/json,.json"
                    disabled={importing}
                    onChange={handleImportFile}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'updates' && (
            <div className="space-y-4">
              {/* Sync Guarantee & Build Summary */}
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">Sinkronisasi Update Tanpa Hentikan Bot</span>
                  <span className="text-[11px] font-mono-tabular text-emerald-400">
                    Revisi #{updateStatus?.appliedRevision ?? 0} / #{updateStatus?.latestRevision ?? 0} · Build {updateStatus?.appBuildId ?? '—'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Pembaruan pengaturan dan penambahan pola berjalan otomatis di latar belakang: bot aktif{' '}
                  <strong className="text-slate-200">tidak berhenti</strong>, saldo demo &amp; posisi aktif{' '}
                  <strong className="text-slate-200">tidak berubah</strong>, dan akun yang sedang logout otomatis menerima pembaruan terbaru.
                </p>
              </div>

              {/* Admin Global Update Publisher */}
              {currentUser?.role === 'admin' && (
                <form onSubmit={handlePublishGlobalUpdate} className="bg-[#0B0F17] border border-amber-500/35 rounded-lg p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-amber-300">Kirim Update Pengaturan ke Semua User (Admin)</div>
                      <div className="text-[11px] text-slate-400">
                        {updateStatus?.totalUsersCount ?? 1} User terdaftar · {updateStatus?.runningBotsCount ?? 0} Bot sedang aktif berjalan
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={loadDraftFromCurrentConfig}
                      className="px-2.5 py-1 text-[11px] font-medium text-amber-300 bg-[#111827] border border-slate-700 hover:border-amber-500/50 rounded-md cursor-pointer"
                    >
                      Salin dari Setingan Saya
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-slate-400 block mb-1">Judul Update</span>
                      <input
                        type="text"
                        value={updTitle}
                        onChange={(e) => setUpdTitle(e.target.value)}
                        placeholder={`Update Pengaturan #${(updateStatus?.latestRevision ?? 0) + 1}`}
                        maxLength={80}
                        className="w-full px-3 py-2 bg-[#111827] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                      />
                    </label>
                    <label className="block">
                      <span className="text-slate-400 block mb-1">Catatan Perubahan (Opsional)</span>
                      <input
                        type="text"
                        value={updNote}
                        onChange={(e) => setUpdNote(e.target.value)}
                        placeholder="misal: Penyesuaian target +$12 & filter skor"
                        maxLength={500}
                        className="w-full px-3 py-2 bg-[#111827] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                      />
                    </label>
                  </div>

                  <div className="space-y-2.5 pt-1 border-t border-slate-800">
                    {/* Group 1: Distance TP/SL */}
                    <div className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-2">
                      <label className="flex items-center gap-2 font-medium text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeDistRules}
                          onChange={(e) => setIncludeDistRules(e.target.checked)}
                          className="w-3.5 h-3.5 accent-amber-400"
                        />
                        <span>Target Jarak Profit (+$) &amp; Stop Rugi (-$)</span>
                      </label>
                      {includeDistRules && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pl-5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={draftDistTpEnabled}
                                onChange={(e) => setDraftDistTpEnabled(e.target.checked)}
                                className="w-3.5 h-3.5 accent-emerald-500"
                              />
                              <span>Stop Profit (+$)</span>
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={5000}
                              step="0.5"
                              value={draftDistTpUsd}
                              onChange={(e) => setDraftDistTpUsd(e.target.value)}
                              className="w-20 px-2 py-1 bg-[#0B0F17] border border-slate-700 rounded text-emerald-300 font-mono-tabular text-right"
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={draftDistSlEnabled}
                                onChange={(e) => setDraftDistSlEnabled(e.target.checked)}
                                className="w-3.5 h-3.5 accent-rose-500"
                              />
                              <span>Stop Rugi (-$)</span>
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={5000}
                              step="0.5"
                              value={draftDistSlUsd}
                              onChange={(e) => setDraftDistSlUsd(e.target.value)}
                              className="w-20 px-2 py-1 bg-[#0B0F17] border border-slate-700 rounded text-rose-300 font-mono-tabular text-right"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Group 2: Quality Filters */}
                    <div className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-2">
                      <label className="flex items-center gap-2 font-medium text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeQualityRules}
                          onChange={(e) => setIncludeQualityRules(e.target.checked)}
                          className="w-3.5 h-3.5 accent-amber-400"
                        />
                        <span>Filter Kualitas Sinyal &amp; Konfirmasi</span>
                      </label>
                      {includeQualityRules && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pl-5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">Min Skor (35–95)</span>
                            <input
                              type="number"
                              min={35}
                              max={95}
                              value={draftMinConf}
                              onChange={(e) => setDraftMinConf(e.target.value)}
                              className="w-20 px-2 py-1 bg-[#0B0F17] border border-slate-700 rounded text-slate-100 font-mono-tabular text-right"
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">Minimal R:R (1:x)</span>
                            <input
                              type="number"
                              min={0.5}
                              max={5}
                              step="0.1"
                              value={draftMinRr}
                              onChange={(e) => setDraftMinRr(e.target.value)}
                              className="w-20 px-2 py-1 bg-[#0B0F17] border border-slate-700 rounded text-slate-100 font-mono-tabular text-right"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Group 3: Lot, Timeframe & Patterns */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="flex items-center gap-2 bg-[#111827] border border-slate-800 rounded-lg p-2.5 cursor-pointer text-slate-200">
                        <input
                          type="checkbox"
                          checked={includeLotRules}
                          onChange={(e) => setIncludeLotRules(e.target.checked)}
                          className="w-3.5 h-3.5 accent-amber-400"
                        />
                        <span>Manajemen Lot &amp; Proteksi Posisi</span>
                      </label>
                      <div className="flex items-center justify-between gap-2 bg-[#111827] border border-slate-800 rounded-lg p-2.5">
                        <label className="flex items-center gap-2 cursor-pointer text-slate-200">
                          <input
                            type="checkbox"
                            checked={includeTimeframe}
                            onChange={(e) => setIncludeTimeframe(e.target.checked)}
                            className="w-3.5 h-3.5 accent-amber-400"
                          />
                          <span>Timeframe</span>
                        </label>
                        <select
                          disabled={!includeTimeframe}
                          value={draftTf}
                          onChange={(e) => setDraftTf(e.target.value as Timeframe)}
                          className="px-2 py-1 bg-[#0B0F17] border border-slate-700 rounded text-slate-100 font-mono-tabular text-[11px] disabled:opacity-45"
                        >
                          {SUPPORTED_TIMEFRAMES.map((tf) => (
                            <option key={tf.value} value={tf.value}>
                              {tf.value.toUpperCase()}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#111827] border border-slate-800 rounded-lg p-2.5 text-[11px]">
                      <span className="text-slate-300 font-medium">Sinkronisasi Pola PDF ({PATTERN_CATALOG.length}):</span>
                      <select
                        value={patternSyncMode}
                        onChange={(e) => setPatternSyncMode(e.target.value as 'none' | 'new_only' | 'all_mine')}
                        className="px-2 py-1 bg-[#0B0F17] border border-slate-700 rounded text-slate-100"
                      >
                        <option value="new_only">Aktifkan semua pola baru tanpa ubah pilihan user</option>
                        <option value="all_mine">Samakan dengan pola aktif saya ({currentConfig?.enabledPatterns.length ?? PATTERN_CATALOG.length})</option>
                        <option value="none">Jangan ubah daftar pola user</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={publishingUpdate}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${publishingUpdate ? 'animate-spin' : ''}`} />
                      {publishingUpdate ? 'Menyebarkan Update...' : 'Publikasikan Update ke Semua User'}
                    </button>
                  </div>
                </form>
              )}

              {/* Update History List */}
              <div className="space-y-2">
                <div className="text-slate-300 font-semibold">Riwayat Pembaruan Sistem</div>
                {!updateStatus || updateStatus.history.length === 0 ? (
                  <div className="px-3.5 py-3 bg-[#0B0F17] border border-slate-800 rounded-lg text-[11px] text-slate-500">
                    Belum ada pembaruan pengaturan global yang dipublikasikan. Akun Anda selalu tersinkron otomatis dengan versi build terbaru.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto">
                    {updateStatus.history.map((item) => (
                      <div key={item.revision} className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">
                            #{item.revision} · {item.title}
                          </span>
                          <span className="text-[10px] font-mono-tabular text-slate-500">
                            {new Date(item.publishedAt).toLocaleString('id-ID')}
                          </span>
                        </div>
                        {item.note && <p className="text-[11px] text-slate-400">{item.note}</p>}
                        <div className="text-[10px] font-mono-tabular text-emerald-400/90">
                          Oleh @{item.publishedBy} ·{' '}
                          {item.configPatch.useDistanceTpEnabled !== undefined &&
                            `TP ${item.configPatch.useDistanceTpEnabled ? `+$${item.configPatch.tpDistanceUsd}` : 'Klip'} · `}
                          {item.configPatch.useDistanceSlEnabled !== undefined &&
                            `SL ${item.configPatch.useDistanceSlEnabled ? `-$${item.configPatch.slDistanceUsd}` : 'Struktur'} · `}
                          {item.configPatch.minConfidenceScore !== undefined && `Skor ≥${item.configPatch.minConfidenceScore}`}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
