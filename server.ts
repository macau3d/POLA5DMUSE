import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  ALL_PATTERN_IDS,
  analyzeMarket,
  calculatePatternTradeSetup,
  calculatePnlUsd,
  computeATR,
  formatUsdAmount,
  getEffectiveConfig,
  getPatternMt5Comment,
  getSymbolPresetDefaults,
  getTimeframeSeconds,
  getTradingDayKey,
  getUsdPerDollarMovePerLot,
  pickRandomLot,
  resolvePatternFromComment,
  runBacktest,
  SUPPORTED_TIMEFRAMES,
  SUPPORTED_TIMEZONES,
} from './src/shared/indicators.ts';
import { renderPatternChartPng } from './src/shared/chartSnapshotPng.ts';
import type {
  BotConfig,
  BotRuntimeState,
  Candle,
  GlobalUpdateConfigPatch,
  GlobalUpdateRecord,
  GlobalUpdateStatus,
  MarketAnalysis,
  Mt5PendingCommand,
  NotificationConfig,
  OpenPosition,
  PatternHistoryEntry,
  PatternId,
  RadarTimeframeSummary,
  SkippedSignalEntry,
  StreamTickDelta,
  Timeframe,
  TradeLogEntry,
  TradeSide,
  UserPublicProfile,
} from './src/shared/types.ts';

const PORT = 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const USERS_DIR = path.join(DATA_DIR, 'users');
const USERS_INDEX_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const GLOBAL_UPDATES_FILE = path.join(DATA_DIR, 'global-updates.json');
const RATE_LIMITS_FILE = path.join(DATA_DIR, 'rate-limits.json');

function computeAppBuildId(): string {
  try {
    const hash = crypto.createHash('sha256');
    const probes = [
      path.resolve(process.cwd(), 'package.json'),
      path.resolve(process.cwd(), 'server.ts'),
      path.resolve(process.cwd(), 'src/shared/indicators.ts'),
      path.resolve(process.cwd(), 'src/App.tsx'),
      path.resolve(process.cwd(), 'dist/index.html'),
    ];
    for (const p of probes) {
      if (fs.existsSync(p)) {
        const st = fs.statSync(p);
        hash.update(`${p}:${st.size}:${Math.floor(st.mtimeMs)};`);
      }
    }
    return hash.digest('hex').slice(0, 10);
  } catch {
    return Date.now().toString(36);
  }
}

const APP_BUILD_ID = computeAppBuildId();

// Legacy single-user paths (used only for explicit claim by the very first registered user)
const LEGACY_STATE_FILE = path.join(DATA_DIR, 'bot-state.json');
const LEGACY_ARCHIVE_FILE = path.join(DATA_DIR, 'trade-archive.json');
const LEGACY_NOTIF_FILE = path.join(DATA_DIR, 'notifications.json');
const LEGACY_AUTH_FILE = path.join(DATA_DIR, 'auth.json');
const LEGACY_PATTERN_HISTORY_FILE = path.join(DATA_DIR, 'pattern-history.json');

const ALL_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PATTERN_HISTORY_ENTRIES = 200;
const MT5_HEARTBEAT_TTL_MS = 30000;

function normalizeTimeframe(raw: unknown): Timeframe {
  if (raw === '1m' || raw === '5m' || raw === '15m' || raw === '1h') return raw;
  return '5m';
}

const DEFAULT_CONFIG: BotConfig = {
  symbol: 'BTCUSDm',
  timeframe: '5m',
  ...getSymbolPresetDefaults(),
};

const DEFAULT_NOTIFICATIONS: NotificationConfig = {
  telegramEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  discordEnabled: false,
  discordWebhookUrl: '',
  notifyOnSignal: false,
  notifyOnFormingPattern: true,
  notifyOnEntry: true,
  notifyOnClose: true,
};

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  const tmpFile = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, filePath);
}

function getUserDir(userId: string): string {
  if (!UUID_RE.test(userId)) {
    throw new Error('ID user tidak valid.');
  }
  ensureDir(USERS_DIR);
  const resolved = path.resolve(USERS_DIR, userId);
  if (!resolved.startsWith(USERS_DIR + path.sep)) {
    throw new Error('Path direktori user tidak diizinkan.');
  }
  ensureDir(resolved);
  return resolved;
}

// ============================================================================
// Password & PIN Salted Scrypt Helpers
// ============================================================================
function hashSecretWithSalt(secret: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(secret, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyHashedSecret(candidate: string, salt: string, expectedHashHex: string): boolean {
  if (!candidate || !salt || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(candidate, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// ============================================================================
// Persisted Brute-Force Rate Limiting
// ============================================================================
interface RateLimitEntry {
  count: number;
  resetAt: number;
}

function loadRateLimits(): Map<string, RateLimitEntry> {
  const map = new Map<string, RateLimitEntry>();
  try {
    ensureDir(DATA_DIR);
    if (fs.existsSync(RATE_LIMITS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(RATE_LIMITS_FILE, 'utf-8')) as Record<string, RateLimitEntry>;
      const now = Date.now();
      if (raw && typeof raw === 'object') {
        for (const [key, entry] of Object.entries(raw)) {
          if (
            entry &&
            typeof entry.count === 'number' &&
            typeof entry.resetAt === 'number' &&
            entry.resetAt > now
          ) {
            map.set(key, { count: entry.count, resetAt: entry.resetAt });
          }
        }
      }
    }
  } catch {
    // ignore corrupt rate limit store
  }
  return map;
}

const rateLimitStore = loadRateLimits();

function saveRateLimits(): void {
  try {
    const now = Date.now();
    const obj: Record<string, RateLimitEntry> = {};
    for (const [k, v] of rateLimitStore.entries()) {
      if (v.resetAt > now) {
        obj[k] = v;
      } else {
        rateLimitStore.delete(k);
      }
    }
    writeJsonAtomic(RATE_LIMITS_FILE, obj);
  } catch {
    // ignore
  }
}

function isRateLimited(bucketKey: string, maxAttempts: number): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = rateLimitStore.get(bucketKey);
  if (!entry || now >= entry.resetAt) {
    if (entry) {
      rateLimitStore.delete(bucketKey);
      saveRateLimits();
    }
    return { limited: false, retryAfterSec: 0 };
  }
  if (entry.count >= maxAttempts) {
    return { limited: true, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { limited: false, retryAfterSec: 0 };
}

function recordFailedRateAttempt(bucketKey: string, windowMs: number): void {
  const now = Date.now();
  const existing = rateLimitStore.get(bucketKey);
  const nextCount = existing && now < existing.resetAt ? existing.count + 1 : 1;
  const resetAt = existing && now < existing.resetAt ? existing.resetAt : now + windowMs;
  rateLimitStore.set(bucketKey, { count: nextCount, resetAt });
  saveRateLimits();
}

function clearRateLimit(bucketKey: string): void {
  if (rateLimitStore.delete(bucketKey)) {
    saveRateLimits();
  }
}

// ============================================================================
// Multi-User Registry & Session Management
// ============================================================================
interface UserRecord {
  id: string;
  username: string;
  normalizedUsername: string;
  displayName: string;
  email?: string;
  role?: 'admin' | 'user';
  passwordSalt: string;
  passwordHash: string;
  mt5Token: string;
  createdAt: number;
}

interface UserSession {
  tokenHash: string;
  userId: string;
  expiresAt: number;
  pinUnlocked: boolean;
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function loadUsersIndex(): UserRecord[] {
  try {
    ensureDir(DATA_DIR);
    if (!fs.existsSync(USERS_INDEX_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(USERS_INDEX_FILE, 'utf-8'));
    if (!Array.isArray(raw)) return [];
    const list = raw.filter(
      (u): u is UserRecord =>
        Boolean(
          u &&
            typeof u === 'object' &&
            typeof u.id === 'string' &&
            UUID_RE.test(u.id) &&
            typeof u.username === 'string' &&
            typeof u.passwordSalt === 'string' &&
            typeof u.passwordHash === 'string'
        )
    );
    if (list.length > 0 && !list.some((u) => u.role === 'admin')) {
      list[0].role = 'admin';
      try {
        writeJsonAtomic(USERS_INDEX_FILE, list);
      } catch {
        // ignore
      }
    }
    return list;
  } catch {
    return [];
  }
}

let usersIndex: UserRecord[] = loadUsersIndex();

function saveUsersIndex(): void {
  try {
    writeJsonAtomic(USERS_INDEX_FILE, usersIndex);
  } catch (err) {
    console.error('Failed to persist users index:', err);
  }
}

const mt5TokenIndex = new Map<string, string>();
for (const u of usersIndex) {
  if (u.mt5Token) {
    mt5TokenIndex.set(u.mt5Token, u.id);
  }
}

function loadSessionsStore(): Map<string, UserSession> {
  const map = new Map<string, UserSession>();
  try {
    ensureDir(DATA_DIR);
    if (!fs.existsSync(SESSIONS_FILE)) return map;
    const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8'));
    const now = Date.now();
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (
          item &&
          typeof item === 'object' &&
          typeof item.tokenHash === 'string' &&
          typeof item.userId === 'string' &&
          typeof item.expiresAt === 'number' &&
          item.expiresAt > now &&
          usersIndex.some((u) => u.id === item.userId)
        ) {
          map.set(item.tokenHash, {
            tokenHash: item.tokenHash,
            userId: item.userId,
            expiresAt: item.expiresAt,
            pinUnlocked: Boolean(item.pinUnlocked),
          });
        }
      }
    }
  } catch {
    // ignore corrupt sessions file
  }
  return map;
}

const activeUserSessions = loadSessionsStore();

function saveSessionsStore(): void {
  try {
    const now = Date.now();
    const list: UserSession[] = [];
    for (const [key, sess] of activeUserSessions.entries()) {
      if (sess.expiresAt > now) {
        list.push(sess);
      } else {
        activeUserSessions.delete(key);
      }
    }
    writeJsonAtomic(SESSIONS_FILE, list);
  } catch (err) {
    console.error('Failed to persist sessions store:', err);
  }
}

interface GlobalUpdatesStore {
  latestRevision: number;
  history: GlobalUpdateRecord[];
}

function loadGlobalUpdatesStore(): GlobalUpdatesStore {
  try {
    ensureDir(DATA_DIR);
    if (fs.existsSync(GLOBAL_UPDATES_FILE)) {
      const raw = JSON.parse(fs.readFileSync(GLOBAL_UPDATES_FILE, 'utf-8')) as Partial<GlobalUpdatesStore>;
      const history = Array.isArray(raw.history)
        ? raw.history.filter(
            (r): r is GlobalUpdateRecord =>
              Boolean(r && typeof r === 'object' && typeof r.revision === 'number' && r.configPatch && typeof r.configPatch === 'object')
          )
        : [];
      const maxRev = history.reduce((m, r) => Math.max(m, r.revision), 0);
      return {
        latestRevision: Math.max(maxRev, typeof raw.latestRevision === 'number' ? raw.latestRevision : 0),
        history: history.sort((a, b) => a.revision - b.revision).slice(-30),
      };
    }
  } catch {
    // ignore corrupt global updates file
  }
  return { latestRevision: 0, history: [] };
}

const globalUpdatesStore: GlobalUpdatesStore = loadGlobalUpdatesStore();

function saveGlobalUpdatesStore(): void {
  try {
    writeJsonAtomic(GLOBAL_UPDATES_FILE, globalUpdatesStore);
  } catch (err) {
    console.error('Failed to persist global updates store:', err);
  }
}

function sanitizeGlobalConfigPatch(raw: unknown): { patch: GlobalUpdateConfigPatch; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { patch: {}, error: 'Format patch pengaturan tidak valid.' };
  }
  const b = raw as Record<string, unknown>;
  const patch: GlobalUpdateConfigPatch = {};

  if (b.timeframe === '1m' || b.timeframe === '5m' || b.timeframe === '15m' || b.timeframe === '1h') {
    patch.timeframe = b.timeframe;
  }
  if (typeof b.useDistanceTpEnabled === 'boolean') patch.useDistanceTpEnabled = b.useDistanceTpEnabled;
  if (b.tpDistanceUsd !== undefined) {
    const v = Number(b.tpDistanceUsd);
    if (!Number.isFinite(v) || v < 1 || v > 5000) {
      return { patch, error: 'Jarak Profit (+$) harus di antara $1 sampai $5.000.' };
    }
    patch.tpDistanceUsd = Number(v.toFixed(2));
  }
  if (typeof b.useDistanceSlEnabled === 'boolean') patch.useDistanceSlEnabled = b.useDistanceSlEnabled;
  if (b.slDistanceUsd !== undefined) {
    const v = Number(b.slDistanceUsd);
    if (!Number.isFinite(v) || v < 1 || v > 5000) {
      return { patch, error: 'Jarak Rugi (-$) harus di antara $1 sampai $5.000.' };
    }
    patch.slDistanceUsd = Number(v.toFixed(2));
  }
  if (b.minConfidenceScore !== undefined) {
    const v = Number(b.minConfidenceScore);
    if (!Number.isFinite(v) || v < 35 || v > 95) {
      return { patch, error: 'Min Skor Konfidensi harus antara 35 sampai 95.' };
    }
    patch.minConfidenceScore = Math.round(v);
  }
  if (b.minRiskReward !== undefined) {
    const v = Number(b.minRiskReward);
    if (!Number.isFinite(v) || v < 0.5 || v > 5) {
      return { patch, error: 'Minimal R:R harus antara 0.5 sampai 5.0.' };
    }
    patch.minRiskReward = Number(v.toFixed(2));
  }
  if (b.slBufferUsd !== undefined) {
    const v = Number(b.slBufferUsd);
    if (Number.isFinite(v) && v >= 0.5 && v <= 50) patch.slBufferUsd = Number(v.toFixed(2));
  }
  if (typeof b.useVolumeFilter === 'boolean') patch.useVolumeFilter = b.useVolumeFilter;
  if (typeof b.requireCandleClose === 'boolean') patch.requireCandleClose = b.requireCandleClose;
  if (typeof b.htfConfirmationEnabled === 'boolean') patch.htfConfirmationEnabled = b.htfConfirmationEnabled;
  if (b.lotMode === 'RANDOM' || b.lotMode === 'RISK_PCT') patch.lotMode = b.lotMode;
  if (b.randomLotMin !== undefined) {
    const v = Number(b.randomLotMin);
    if (Number.isFinite(v) && v >= 0.01 && v <= 100) patch.randomLotMin = Number(v.toFixed(2));
  }
  if (b.randomLotMax !== undefined) {
    const v = Number(b.randomLotMax);
    if (Number.isFinite(v) && v >= 0.01 && v <= 100) patch.randomLotMax = Number(v.toFixed(2));
  }
  if (b.riskPercentPerTrade !== undefined) {
    const v = Number(b.riskPercentPerTrade);
    if (Number.isFinite(v) && v >= 0.1 && v <= 10) patch.riskPercentPerTrade = Number(v.toFixed(2));
  }
  if (typeof b.enforceDailyLimit === 'boolean') patch.enforceDailyLimit = b.enforceDailyLimit;
  if (b.maxTradesPerDay !== undefined) {
    const v = Number(b.maxTradesPerDay);
    if (Number.isFinite(v) && v >= 1 && v <= 20) patch.maxTradesPerDay = Math.round(v);
  }
  if (typeof b.enforceMaxOpenPositions === 'boolean') patch.enforceMaxOpenPositions = b.enforceMaxOpenPositions;
  if (b.maxOpenPositions !== undefined) {
    const v = Number(b.maxOpenPositions);
    if (Number.isFinite(v) && v >= 1 && v <= 20) patch.maxOpenPositions = Math.round(v);
  }
  if (typeof b.autoBreakevenEnabled === 'boolean') patch.autoBreakevenEnabled = b.autoBreakevenEnabled;
  if (b.breakevenTriggerRr !== undefined) {
    const v = Number(b.breakevenTriggerRr);
    if (Number.isFinite(v) && v >= 0.5 && v <= 5) patch.breakevenTriggerRr = Number(v.toFixed(2));
  }
  if (typeof b.trailingStopEnabled === 'boolean') patch.trailingStopEnabled = b.trailingStopEnabled;
  if (b.trailingAtrMultiplier !== undefined) {
    const v = Number(b.trailingAtrMultiplier);
    if (Number.isFinite(v) && v >= 0.5 && v <= 5) patch.trailingAtrMultiplier = Number(v.toFixed(2));
  }
  if (typeof b.partialTpEnabled === 'boolean') patch.partialTpEnabled = b.partialTpEnabled;
  if (b.partialTpRr !== undefined) {
    const v = Number(b.partialTpRr);
    if (Number.isFinite(v) && v >= 0.5 && v <= 5) patch.partialTpRr = Number(v.toFixed(2));
  }
  if (typeof b.syncNewPatternsOnly === 'boolean') patch.syncNewPatternsOnly = b.syncNewPatternsOnly;
  if (Array.isArray(b.enabledPatterns)) {
    const filtered = b.enabledPatterns.filter((p): p is PatternId => ALL_PATTERN_IDS.includes(p as PatternId));
    if (filtered.length > 0) {
      patch.enabledPatterns = Array.from(new Set(filtered));
    }
  }

  return { patch };
}

function toPublicUser(u: UserRecord): UserPublicProfile {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    email: u.email,
    role: u.role === 'admin' ? 'admin' : 'user',
    createdAt: u.createdAt,
  };
}

function hasLegacySingleUserData(): boolean {
  return fs.existsSync(LEGACY_STATE_FILE);
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

function getAuthenticatedSession(req: Request): UserSession | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const session = activeUserSessions.get(tokenHash);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeUserSessions.delete(tokenHash);
    saveSessionsStore();
    return null;
  }
  return session;
}

// ============================================================================
// Notification SSRF Validation & Per-User Runtime Types
// ============================================================================
interface PinAuthStore {
  salt: string;
  hash: string;
  v?: number;
}

interface SseClient {
  id: string;
  sessionTokenHash: string;
  res: Response;
  timeframe: Timeframe;
}

interface Mt5FeedBucket {
  symbol: 'BTCUSDm';
  bid: number;
  ask: number;
  spreadUsd: number;
  updatedAt: number;
  candles: Record<Timeframe, Candle[]>;
}

interface UserBotRuntime {
  userId: string;
  dir: string;
  stateFile: string;
  archiveFile: string;
  notifFile: string;
  authFile: string;
  patternHistoryFile: string;
  state: BotRuntimeState;
  notificationConfig: NotificationConfig;
  patternHistory: PatternHistoryEntry[];
  authStore: PinAuthStore;
  pendingMt5Commands: Mt5PendingCommand[];
  mt5RealFeed: Mt5FeedBucket;
  sseClients: Map<string, SseClient>;
  nextTicketSeq: number;
  lastProcessedSignalBarTime: number;
  lastNotifiedSignalBarTime: number;
  lastLatestAnalysis: MarketAnalysis | null;
  lastBroadcastAt: number;
  pendingTimer: ReturnType<typeof setTimeout> | null;
  isProcessing: boolean;
  patternHistorySaveTimer: ReturnType<typeof setTimeout> | null;
}

const userRuntimes = new Map<string, UserBotRuntime>();

function validateDiscordWebhookUrl(rawUrl: string): { valid: boolean; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: false, error: 'URL webhook Discord kosong.' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { valid: false, error: 'Webhook Discord wajib menggunakan protokol HTTPS.' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, error: 'Webhook URL tidak boleh mengandung kredensial URL.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'discord.com' && host !== 'discordapp.com') {
      return { valid: false, error: 'Host webhook harus discord.com atau discordapp.com.' };
    }
    if (!parsed.pathname.startsWith('/api/webhooks/')) {
      return { valid: false, error: 'Path webhook harus diawali /api/webhooks/.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, error: 'Format URL webhook Discord tidak valid.' };
  }
}

function validateTelegramToken(token: string): boolean {
  return /^\d+:[A-Za-z0-9_-]{20,}$/.test(token.trim());
}

function getMaskedNotificationConfig(rt: UserBotRuntime): NotificationConfig {
  const nc = rt.notificationConfig;
  return {
    telegramEnabled: nc.telegramEnabled,
    telegramBotToken: '',
    telegramBotTokenConfigured: Boolean(nc.telegramBotToken?.trim()),
    telegramChatId: nc.telegramChatId,
    discordEnabled: nc.discordEnabled,
    discordWebhookUrl: '',
    discordWebhookConfigured: Boolean(nc.discordWebhookUrl?.trim()),
    notifyOnSignal: nc.notifyOnSignal,
    notifyOnFormingPattern: nc.notifyOnFormingPattern !== false,
    notifyOnEntry: nc.notifyOnEntry,
    notifyOnClose: nc.notifyOnClose,
  };
}

function loadUserNotificationConfig(notifFile: string): NotificationConfig {
  try {
    if (fs.existsSync(notifFile)) {
      const raw = JSON.parse(fs.readFileSync(notifFile, 'utf-8')) as Partial<NotificationConfig>;
      return {
        telegramEnabled: Boolean(raw.telegramEnabled),
        telegramBotToken: typeof raw.telegramBotToken === 'string' ? raw.telegramBotToken : '',
        telegramChatId: typeof raw.telegramChatId === 'string' ? raw.telegramChatId : '',
        discordEnabled: Boolean(raw.discordEnabled),
        discordWebhookUrl: typeof raw.discordWebhookUrl === 'string' ? raw.discordWebhookUrl : '',
        notifyOnSignal: Boolean(raw.notifyOnSignal),
        notifyOnFormingPattern: raw.notifyOnFormingPattern !== false,
        notifyOnEntry: raw.notifyOnEntry !== false,
        notifyOnClose: raw.notifyOnClose !== false,
      };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_NOTIFICATIONS };
}

function saveUserNotificationConfig(rt: UserBotRuntime): void {
  try {
    writeJsonAtomic(rt.notifFile, rt.notificationConfig);
  } catch (err) {
    console.error(`Failed to persist notification config for user ${rt.userId}:`, err);
  }
}

function loadUserPinAuthStore(authFile: string): PinAuthStore {
  try {
    if (fs.existsSync(authFile)) {
      const raw = JSON.parse(fs.readFileSync(authFile, 'utf-8')) as Partial<PinAuthStore>;
      if (raw.v === 2 && typeof raw.salt === 'string' && typeof raw.hash === 'string' && raw.salt && raw.hash) {
        return { salt: raw.salt, hash: raw.hash, v: 2 };
      }
      writeJsonAtomic(authFile, { salt: '', hash: '', v: 2 });
    }
  } catch {
    // ignore
  }
  return { salt: '', hash: '', v: 2 };
}

function saveUserPinAuthStore(rt: UserBotRuntime): void {
  try {
    writeJsonAtomic(rt.authFile, rt.authStore);
  } catch (err) {
    console.error(`Failed to persist PIN auth store for user ${rt.userId}:`, err);
  }
}

function isUserPinLockEnabled(rt: UserBotRuntime): boolean {
  return rt.authStore.hash.length > 0;
}

function verifyUserPasscode(rt: UserBotRuntime, candidate: string): boolean {
  return verifyHashedSecret(candidate, rt.authStore.salt, rt.authStore.hash);
}

function loadUserPatternHistory(patternHistoryFile: string): PatternHistoryEntry[] {
  try {
    if (!fs.existsSync(patternHistoryFile)) return [];
    const raw = JSON.parse(fs.readFileSync(patternHistoryFile, 'utf-8'));
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e): e is PatternHistoryEntry => Boolean(e && typeof e === 'object' && typeof e.id === 'string'))
      .slice(0, MAX_PATTERN_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

function saveUserPatternHistoryNow(rt: UserBotRuntime): void {
  try {
    if (rt.patternHistorySaveTimer) {
      clearTimeout(rt.patternHistorySaveTimer);
      rt.patternHistorySaveTimer = null;
    }
    writeJsonAtomic(rt.patternHistoryFile, rt.patternHistory);
  } catch (err) {
    console.error(`Failed to persist pattern history for user ${rt.userId}:`, err);
  }
}

function scheduleUserPatternHistorySave(rt: UserBotRuntime): void {
  if (rt.patternHistorySaveTimer) return;
  rt.patternHistorySaveTimer = setTimeout(() => {
    rt.patternHistorySaveTimer = null;
    try {
      writeJsonAtomic(rt.patternHistoryFile, rt.patternHistory);
    } catch (err) {
      console.error(`Failed debounced save pattern history for user ${rt.userId}:`, err);
    }
  }, 1500);
}

function readUserArchiveLogs(archiveFile: string): TradeLogEntry[] {
  try {
    if (!fs.existsSync(archiveFile)) return [];
    const raw = JSON.parse(fs.readFileSync(archiveFile, 'utf-8'));
    return Array.isArray(raw) ? (raw as TradeLogEntry[]) : [];
  } catch {
    return [];
  }
}

function appendUserArchiveLogs(archiveFile: string, entries: TradeLogEntry[]): number {
  if (entries.length === 0) return readUserArchiveLogs(archiveFile).length;
  try {
    const existing = readUserArchiveLogs(archiveFile);
    const combined = [...entries, ...existing].slice(0, 5000);
    writeJsonAtomic(archiveFile, combined);
    return combined.length;
  } catch (err) {
    console.error('Failed to append trade archive:', err);
    return 0;
  }
}

function clearUserArchiveLogs(archiveFile: string): void {
  try {
    if (fs.existsSync(archiveFile)) {
      writeJsonAtomic(archiveFile, []);
    }
  } catch {
    // ignore
  }
}

function createInitialState(mt5TokenOverride?: string): BotRuntimeState {
  return {
    botRunning: false,
    initialBalanceUsd: 10000,
    balanceUsd: 10000,
    lastBotEvalAt: Date.now(),
    lastTradeOpenedAt: 0,
    lastActionNote:
      `Siap memindai ${ALL_PATTERN_IDS.length} Pola Chart PDF (100 Workbook + 21 Video · BTCUSDm M5 · USD). Klik Jalankan Bot untuk memulai.`,
    nextEntryOrderNumber: 1,
    logsClearedAt: 0,
    deletedTradeTickets: [],
    archivedLogsCount: 0,
    config: { ...DEFAULT_CONFIG },
    notifications: { ...DEFAULT_NOTIFICATIONS },
    openPositions: [],
    tradeLogs: [],
    skippedSignals: [],
    appliedUpdateRev: 0,
    knownPatternIds: [...ALL_PATTERN_IDS],
    mt5: {
      connected: false,
      token: mt5TokenOverride || 'exness-' + crypto.randomBytes(8).toString('hex'),
      brokerName: 'Exness Technologies Ltd',
      serverName: 'Exness-MT5Trial9',
      accountLogin: '104829510',
      accountCurrency: 'USD',
      accountType: 'Exness Standard (Real)',
      mt5BalanceUsd: 10000,
      mt5EquityUsd: 10000,
      lastHeartbeatAt: null,
      algoTradingAllowed: true,
      lastSyncedTicketCount: 0,
      pendingCommandCount: 0,
    },
  };
}

function loadUserBotState(
  stateFile: string,
  archiveFile: string,
  preferredMt5Token?: string
): BotRuntimeState {
  const base = createInitialState(preferredMt5Token);
  try {
    if (fs.existsSync(stateFile)) {
      const raw = fs.readFileSync(stateFile, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<BotRuntimeState> & Record<string, unknown>;
      const rawCfg = { ...((parsed.config || {}) as Record<string, unknown>) };
      const legacyKeys = [
        'fastEmaPeriod',
        'slowEmaPeriod',
        'trendEmaPeriod',
        'rsiPeriod',
        'rsiBuyMin',
        'rsiBuyMax',
        'rsiSellMin',
        'rsiSellMax',
        'strategyMode',
        'countdownTriggerSec',
        'exitCountdownSec',
        'minCandleBodyUsd',
        'riskMode',
        'tpPercent',
        'slPercent',
        'autoBreakeven',
        'strictTrendFilter',
        'allowPullbackEntry',
        'cooldownSeconds',
        'channelLength',
        'smaPeriod',
        'swingLookback',
        'riskRewardRatio',
      ];
      for (const k of legacyKeys) {
        delete rawCfg[k];
      }

      const mergedCfg: BotConfig = getEffectiveConfig({
        ...base.config,
        ...(rawCfg as Partial<BotConfig>),
        symbol: 'BTCUSDm',
      });

      const LEGACY_8_PATTERNS = new Set<string>([
        'BEARISH_FLAG',
        'THREE_VALLEYS_ABCD',
        'BEARISH_CUP_HANDLE',
        'BEARISH_BAT',
        'BULLISH_CRAB',
        'FALLING_WEDGE',
        'BULLISH_CUP',
        'BULLISH_WOLFE_WAVE',
      ]);
      const LEGACY_17_PATTERNS = new Set<string>([
        'BEARISH_FLAG',
        'THREE_VALLEYS_ABCD',
        'BEARISH_CUP_HANDLE',
        'BEARISH_BAT',
        'BULLISH_CRAB',
        'FALLING_WEDGE',
        'BULLISH_CUP',
        'BULLISH_WOLFE_WAVE',
        'RISING_WEDGE',
        'BULLISH_FLAG',
        'BULLISH_DRAGON',
        'THREE_INSIDE_DOWN',
        'TRIPLE_BOTTOM',
        'BEARISH_WOLFE_WAVE',
        'THREE_VALLEYS_RIVER',
        'DESCENDING_TRIANGLE',
        'BULL_PENNANT',
      ]);
      if (
        Array.isArray(rawCfg.enabledPatterns) &&
        ((rawCfg.enabledPatterns.length === 8 &&
          rawCfg.enabledPatterns.every((p) => typeof p === 'string' && LEGACY_8_PATTERNS.has(p))) ||
          (rawCfg.enabledPatterns.length === 17 &&
            rawCfg.enabledPatterns.every((p) => typeof p === 'string' && LEGACY_17_PATTERNS.has(p))))
      ) {
        mergedCfg.enabledPatterns = [...ALL_PATTERN_IDS];
      } else if (Array.isArray(parsed.knownPatternIds)) {
        const knownSet = new Set(
          parsed.knownPatternIds.filter((p): p is PatternId => typeof p === 'string')
        );
        const newlyAddedPatterns = ALL_PATTERN_IDS.filter((id) => !knownSet.has(id));
        if (newlyAddedPatterns.length > 0) {
          mergedCfg.enabledPatterns = Array.from(
            new Set([...mergedCfg.enabledPatterns, ...newlyAddedPatterns])
          );
        }
      }

      const isMatchingBtcUsd = (sym: unknown) => sym === 'BTCUSDm';

      const loadedOpen = Array.isArray(parsed.openPositions)
        ? parsed.openPositions
            .filter((p) => p && isMatchingBtcUsd(p.symbol))
            .map((p): OpenPosition => {
              const rawP = p as unknown as Record<string, unknown>;
              const src: OpenPosition['source'] =
                p.source === 'MT5_EXNESS' ? 'MT5_EXNESS' : p.source === 'AUTO_BOT' ? 'AUTO_BOT' : 'MANUAL';
              return {
                id: p.id,
                ticket: p.ticket,
                entryOrderNumber: p.entryOrderNumber,
                symbol: 'BTCUSDm',
                timeframe: normalizeTimeframe(p.timeframe),
                side: p.side,
                patternId: p.patternId,
                patternName: p.patternName,
                videoRef: p.videoRef,
                tpRule: p.tpRule,
                slRule: p.slRule,
                lotSize: p.lotSize,
                entryPrice: p.entryPrice,
                tpPrice: p.tpPrice,
                slPrice: p.slPrice,
                initialSlPrice: typeof p.initialSlPrice === 'number' ? p.initialSlPrice : p.slPrice,
                breakevenApplied: Boolean(p.breakevenApplied),
                partialClosed: Boolean(p.partialClosed),
                riskUsd: typeof p.riskUsd === 'number' ? p.riskUsd : typeof rawP.riskUsc === 'number' ? rawP.riskUsc / 100 : undefined,
                signalBarTime: p.signalBarTime,
                entryBarTime: p.entryBarTime,
                openedAt: p.openedAt,
                source: src,
                entryReason: p.entryReason,
                unrealizedPnlUsd: typeof p.unrealizedPnlUsd === 'number' ? p.unrealizedPnlUsd : typeof rawP.unrealizedPnlUsc === 'number' ? rawP.unrealizedPnlUsc / 100 : 0,
                currentPointsDelta: p.currentPointsDelta,
                points: Array.isArray(p.points) ? p.points : undefined,
                lines: Array.isArray(p.lines) ? p.lines : undefined,
              };
            })
        : [];

      const loadedLogs = Array.isArray(parsed.tradeLogs)
        ? parsed.tradeLogs
            .filter((l) => l && isMatchingBtcUsd(l.symbol))
            .map((l): TradeLogEntry => {
              const rawL = l as unknown as Record<string, unknown>;
              const closeReason: TradeLogEntry['closeReason'] =
                l.closeReason === 'TP_HIT' ||
                l.closeReason === 'SL_HIT' ||
                l.closeReason === 'MT5_CLOSED' ||
                l.closeReason === 'PARTIAL_TP'
                  ? l.closeReason
                  : 'MANUAL_CLOSE';
              const src: TradeLogEntry['source'] =
                l.source === 'MT5_EXNESS' ? 'MT5_EXNESS' : l.source === 'AUTO_BOT' ? 'AUTO_BOT' : 'MANUAL';
              return {
                id: l.id,
                ticket: l.ticket,
                entryOrderNumber: l.entryOrderNumber,
                symbol: 'BTCUSDm',
                timeframe: normalizeTimeframe(l.timeframe),
                side: l.side,
                patternId: l.patternId,
                patternName: l.patternName,
                videoRef: l.videoRef,
                tpRule: l.tpRule,
                slRule: l.slRule,
                lotSize: l.lotSize,
                entryPrice: l.entryPrice,
                exitPrice: l.exitPrice,
                tpPrice: l.tpPrice,
                slPrice: l.slPrice,
                pointsCaptured: l.pointsCaptured,
                commissionUsd: typeof l.commissionUsd === 'number' ? l.commissionUsd : 0,
                pnlUsd: typeof l.pnlUsd === 'number' ? l.pnlUsd : Number(rawL.pnlUsdEq ?? 0),
                balanceAfterUsd: typeof l.balanceAfterUsd === 'number' ? l.balanceAfterUsd : base.balanceUsd,
                closeReason,
                source: src,
                entryReason: l.entryReason,
                signalBarTime: typeof l.signalBarTime === 'number' ? l.signalBarTime : undefined,
                openedAt: l.openedAt,
                closedAt: l.closedAt,
                durationSec: l.durationSec,
                points: Array.isArray(l.points) ? l.points : undefined,
                lines: Array.isArray(l.lines) ? l.lines : undefined,
              };
            })
        : [];

      const loadedSkipped = Array.isArray(parsed.skippedSignals) ? parsed.skippedSignals.slice(0, 200) : [];
      const loadedDeletedTickets = Array.isArray(parsed.deletedTradeTickets)
        ? parsed.deletedTradeTickets.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(-2000)
        : [];
      const loadedClearedAt =
        typeof parsed.logsClearedAt === 'number' && Number.isFinite(parsed.logsClearedAt)
          ? parsed.logsClearedAt
          : 0;

      const existingSeqs = [
        ...loadedOpen.map((p) => p.entryOrderNumber ?? 0),
        ...loadedLogs.map((l) => l.entryOrderNumber ?? 0),
      ].filter((n) => n > 0);
      let maxSeq = existingSeqs.length > 0 ? Math.max(...existingSeqs) : 0;
      const missingChrono = [
        ...loadedLogs.filter((l) => !l.entryOrderNumber).map((l) => ({ openedAt: l.openedAt, ref: l })),
        ...loadedOpen.filter((p) => !p.entryOrderNumber).map((p) => ({ openedAt: p.openedAt, ref: p })),
      ].sort((a, b) => a.openedAt - b.openedAt);
      for (const item of missingChrono) {
        maxSeq += 1;
        item.ref.entryOrderNumber = maxSeq;
      }

      const rawNextSeq =
        typeof parsed.nextEntryOrderNumber === 'number' && Number.isFinite(parsed.nextEntryOrderNumber)
          ? Math.round(parsed.nextEntryOrderNumber)
          : 1;
      const nextEntryOrderNumber = Math.max(1, rawNextSeq, maxSeq + 1);

      const initialBalanceUsd =
        typeof parsed.initialBalanceUsd === 'number' && Number.isFinite(parsed.initialBalanceUsd) && parsed.initialBalanceUsd > 0
          ? parsed.initialBalanceUsd
          : base.initialBalanceUsd;
      const balanceUsd =
        typeof parsed.balanceUsd === 'number' && Number.isFinite(parsed.balanceUsd) && parsed.balanceUsd >= 0
          ? parsed.balanceUsd
          : base.balanceUsd;

      const parsedMt5 = (parsed.mt5 || {}) as Record<string, unknown>;
      const mt5AccountType: BotRuntimeState['mt5']['accountType'] =
        parsedMt5.accountType === 'Exness Pro / Raw (USD)'
          ? 'Exness Pro / Raw (USD)'
          : parsedMt5.accountType === 'Exness Standard (Demo)'
          ? 'Exness Standard (Demo)'
          : 'Exness Standard (Real)';

      return {
        botRunning: Boolean(parsed.botRunning),
        initialBalanceUsd,
        balanceUsd,
        lastBotEvalAt: typeof parsed.lastBotEvalAt === 'number' ? parsed.lastBotEvalAt : base.lastBotEvalAt,
        lastTradeOpenedAt: typeof parsed.lastTradeOpenedAt === 'number' ? parsed.lastTradeOpenedAt : 0,
        lastActionNote:
          typeof parsed.lastActionNote === 'string' && parsed.lastActionNote.trim()
            ? parsed.lastActionNote
            : base.lastActionNote,
        nextEntryOrderNumber,
        logsClearedAt: loadedClearedAt,
        deletedTradeTickets: loadedDeletedTickets,
        archivedLogsCount: readUserArchiveLogs(archiveFile).length,
        config: mergedCfg,
        notifications: { ...DEFAULT_NOTIFICATIONS },
        mt5: {
          connected: Boolean(parsedMt5.connected),
          token:
            typeof parsedMt5.token === 'string' && parsedMt5.token
              ? parsedMt5.token
              : base.mt5.token,
          brokerName:
            typeof parsedMt5.brokerName === 'string' && parsedMt5.brokerName
              ? parsedMt5.brokerName
              : base.mt5.brokerName,
          serverName:
            typeof parsedMt5.serverName === 'string' && parsedMt5.serverName
              ? parsedMt5.serverName
              : base.mt5.serverName,
          accountLogin:
            typeof parsedMt5.accountLogin === 'string' && parsedMt5.accountLogin
              ? parsedMt5.accountLogin
              : base.mt5.accountLogin,
          accountCurrency: 'USD',
          accountType: mt5AccountType,
          mt5BalanceUsd: typeof parsedMt5.mt5BalanceUsd === 'number' ? parsedMt5.mt5BalanceUsd : balanceUsd,
          mt5EquityUsd: typeof parsedMt5.mt5EquityUsd === 'number' ? parsedMt5.mt5EquityUsd : balanceUsd,
          lastHeartbeatAt: typeof parsedMt5.lastHeartbeatAt === 'number' ? parsedMt5.lastHeartbeatAt : null,
          algoTradingAllowed: parsedMt5.algoTradingAllowed !== false,
          lastSyncedTicketCount:
            typeof parsedMt5.lastSyncedTicketCount === 'number' ? parsedMt5.lastSyncedTicketCount : 0,
          liveFeedActive: Boolean(parsedMt5.liveFeedActive),
          liveSymbol: 'BTCUSDm',
          lastChartSyncAt: typeof parsedMt5.lastChartSyncAt === 'number' ? parsedMt5.lastChartSyncAt : null,
          pendingCommandCount: 0,
        },
        openPositions: loadedOpen,
        tradeLogs: loadedLogs,
        skippedSignals: loadedSkipped,
        appliedUpdateRev:
          typeof parsed.appliedUpdateRev === 'number' && Number.isFinite(parsed.appliedUpdateRev)
            ? parsed.appliedUpdateRev
            : 0,
        knownPatternIds: [...ALL_PATTERN_IDS],
        lastGlobalUpdateNote:
          typeof parsed.lastGlobalUpdateNote === 'string' ? parsed.lastGlobalUpdateNote : undefined,
        lastGlobalUpdateAt:
          typeof parsed.lastGlobalUpdateAt === 'number' ? parsed.lastGlobalUpdateAt : undefined,
      };
    }
  } catch {
    // fallback to clean state
  }
  return base;
}

function saveUserState(rt: UserBotRuntime): void {
  try {
    const toSave: BotRuntimeState = {
      ...rt.state,
      notifications: undefined,
    };
    writeJsonAtomic(rt.stateFile, toSave);
  } catch (err) {
    console.error(`Failed to persist bot state for user ${rt.userId}:`, err);
  }
}

function applyGlobalUpdatesToRuntime(rt: UserBotRuntime): boolean {
  let changed = false;
  const knownBefore = new Set(rt.state.knownPatternIds ?? ALL_PATTERN_IDS);
  const newPatternIds = ALL_PATTERN_IDS.filter((id) => !knownBefore.has(id));
  if (newPatternIds.length > 0) {
    rt.state.config.enabledPatterns = Array.from(
      new Set([...rt.state.config.enabledPatterns, ...newPatternIds])
    );
    rt.state.knownPatternIds = [...ALL_PATTERN_IDS];
    changed = true;
  }

  const currentRev = typeof rt.state.appliedUpdateRev === 'number' ? rt.state.appliedUpdateRev : 0;
  const pendingUpdates = globalUpdatesStore.history
    .filter((rec) => rec.revision > currentRev)
    .sort((a, b) => a.revision - b.revision);

  if (pendingUpdates.length > 0) {
    for (const rec of pendingUpdates) {
      const p = rec.configPatch;
      const cfg = rt.state.config;
      if (p.timeframe) cfg.timeframe = p.timeframe;
      if (typeof p.useDistanceTpEnabled === 'boolean') cfg.useDistanceTpEnabled = p.useDistanceTpEnabled;
      if (typeof p.tpDistanceUsd === 'number') cfg.tpDistanceUsd = p.tpDistanceUsd;
      if (typeof p.useDistanceSlEnabled === 'boolean') cfg.useDistanceSlEnabled = p.useDistanceSlEnabled;
      if (typeof p.slDistanceUsd === 'number') cfg.slDistanceUsd = p.slDistanceUsd;
      if (typeof p.minConfidenceScore === 'number') cfg.minConfidenceScore = p.minConfidenceScore;
      if (typeof p.minRiskReward === 'number') cfg.minRiskReward = p.minRiskReward;
      if (typeof p.slBufferUsd === 'number') cfg.slBufferUsd = p.slBufferUsd;
      if (typeof p.useVolumeFilter === 'boolean') cfg.useVolumeFilter = p.useVolumeFilter;
      if (typeof p.requireCandleClose === 'boolean') cfg.requireCandleClose = p.requireCandleClose;
      if (typeof p.htfConfirmationEnabled === 'boolean') cfg.htfConfirmationEnabled = p.htfConfirmationEnabled;
      if (p.lotMode) cfg.lotMode = p.lotMode;
      if (typeof p.randomLotMin === 'number') cfg.randomLotMin = p.randomLotMin;
      if (typeof p.randomLotMax === 'number') cfg.randomLotMax = p.randomLotMax;
      if (typeof p.riskPercentPerTrade === 'number') cfg.riskPercentPerTrade = p.riskPercentPerTrade;
      if (typeof p.enforceDailyLimit === 'boolean') cfg.enforceDailyLimit = p.enforceDailyLimit;
      if (typeof p.maxTradesPerDay === 'number') cfg.maxTradesPerDay = p.maxTradesPerDay;
      if (typeof p.enforceMaxOpenPositions === 'boolean') cfg.enforceMaxOpenPositions = p.enforceMaxOpenPositions;
      if (typeof p.maxOpenPositions === 'number') cfg.maxOpenPositions = p.maxOpenPositions;
      if (typeof p.autoBreakevenEnabled === 'boolean') cfg.autoBreakevenEnabled = p.autoBreakevenEnabled;
      if (typeof p.breakevenTriggerRr === 'number') cfg.breakevenTriggerRr = p.breakevenTriggerRr;
      if (typeof p.trailingStopEnabled === 'boolean') cfg.trailingStopEnabled = p.trailingStopEnabled;
      if (typeof p.trailingAtrMultiplier === 'number') cfg.trailingAtrMultiplier = p.trailingAtrMultiplier;
      if (typeof p.partialTpEnabled === 'boolean') cfg.partialTpEnabled = p.partialTpEnabled;
      if (typeof p.partialTpRr === 'number') cfg.partialTpRr = p.partialTpRr;
      if (Array.isArray(p.enabledPatterns) && p.enabledPatterns.length > 0) {
        cfg.enabledPatterns = Array.from(
          new Set(p.enabledPatterns.filter((id) => ALL_PATTERN_IDS.includes(id)))
        );
      } else if (p.syncNewPatternsOnly) {
        cfg.enabledPatterns = [...ALL_PATTERN_IDS];
      }
      rt.state.config = getEffectiveConfig({ ...cfg, symbol: 'BTCUSDm' });
      rt.state.appliedUpdateRev = rec.revision;
      rt.state.lastGlobalUpdateNote = `${rec.title}${rec.note ? ` — ${rec.note}` : ''}`;
      rt.state.lastGlobalUpdateAt = rec.publishedAt;
      rt.state.lastActionNote = `Update Sistem #${rec.revision} (${rec.title}) otomatis diterapkan — ${
        rt.state.botRunning ? 'Bot tetap berjalan' : 'Siap dijalankan'
      } & saldo/posisi aman.`;
      changed = true;
    }
  } else if (currentRev < globalUpdatesStore.latestRevision) {
    rt.state.appliedUpdateRev = globalUpdatesStore.latestRevision;
    changed = true;
  }

  if (changed) {
    saveUserState(rt);
  }
  return changed;
}

function ensureUserRuntime(userId: string): UserBotRuntime {
  const existing = userRuntimes.get(userId);
  if (existing) {
    applyGlobalUpdatesToRuntime(existing);
    return existing;
  }

  const user = usersIndex.find((u) => u.id === userId);
  const dir = getUserDir(userId);
  const stateFile = path.join(dir, 'bot-state.json');
  const archiveFile = path.join(dir, 'trade-archive.json');
  const notifFile = path.join(dir, 'notifications.json');
  const authFile = path.join(dir, 'auth.json');
  const patternHistoryFile = path.join(dir, 'pattern-history.json');

  const state = loadUserBotState(stateFile, archiveFile, user?.mt5Token);
  if (user && state.mt5.token !== user.mt5Token) {
    if (user.mt5Token && mt5TokenIndex.get(user.mt5Token) === userId) {
      mt5TokenIndex.delete(user.mt5Token);
    }
    user.mt5Token = state.mt5.token;
    mt5TokenIndex.set(state.mt5.token, userId);
    saveUsersIndex();
  } else if (user && state.mt5.token) {
    mt5TokenIndex.set(state.mt5.token, userId);
  }

  const notificationConfig = loadUserNotificationConfig(notifFile);
  const patternHistory = loadUserPatternHistory(patternHistoryFile);
  const authStore = loadUserPinAuthStore(authFile);

  const nextTicketSeq =
    Math.max(
      500010,
      ...state.openPositions.map((p) => p.ticket),
      ...state.tradeLogs.map((t) => t.ticket)
    ) + 1;

  const lastProcessedSignalBarTime = Math.max(
    0,
    ...state.openPositions.map((p) => p.signalBarTime ?? 0),
    ...state.tradeLogs.map((l) => l.signalBarTime ?? 0)
  );

  const rt: UserBotRuntime = {
    userId,
    dir,
    stateFile,
    archiveFile,
    notifFile,
    authFile,
    patternHistoryFile,
    state,
    notificationConfig,
    patternHistory,
    authStore,
    pendingMt5Commands: [],
    mt5RealFeed: {
      symbol: 'BTCUSDm',
      bid: 0,
      ask: 0,
      spreadUsd: 0,
      updatedAt: 0,
      candles: { '1m': [], '5m': [], '15m': [], '1h': [] },
    },
    sseClients: new Map(),
    nextTicketSeq,
    lastProcessedSignalBarTime,
    lastNotifiedSignalBarTime: 0,
    lastLatestAnalysis: null,
    lastBroadcastAt: 0,
    pendingTimer: null,
    isProcessing: false,
    patternHistorySaveTimer: null,
  };

  if (!fs.existsSync(stateFile)) {
    saveUserState(rt);
  }
  applyGlobalUpdatesToRuntime(rt);
  userRuntimes.set(userId, rt);
  return rt;
}

function preloadActiveUserRuntimes(): void {
  for (const user of usersIndex) {
    try {
      const dir = getUserDir(user.id);
      const stateFile = path.join(dir, 'bot-state.json');
      if (!fs.existsSync(stateFile)) continue;
      const raw = JSON.parse(fs.readFileSync(stateFile, 'utf-8')) as Partial<BotRuntimeState>;
      const hasOpen = Array.isArray(raw.openPositions) && raw.openPositions.length > 0;
      if (raw.botRunning || hasOpen || raw.mt5?.connected) {
        ensureUserRuntime(user.id);
      }
    } catch {
      // ignore corrupted peek
    }
  }
}

function copyLegacyDataToFirstUser(userId: string): string | null {
  const dir = getUserDir(userId);
  const copyIfPresent = (src: string, dstName: string) => {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(dir, dstName));
    }
  };
  copyIfPresent(LEGACY_STATE_FILE, 'bot-state.json');
  copyIfPresent(LEGACY_ARCHIVE_FILE, 'trade-archive.json');
  copyIfPresent(LEGACY_NOTIF_FILE, 'notifications.json');
  copyIfPresent(LEGACY_AUTH_FILE, 'auth.json');
  copyIfPresent(LEGACY_PATTERN_HISTORY_FILE, 'pattern-history.json');

  const rt = ensureUserRuntime(userId);
  return rt.state.mt5.token;
}

// ============================================================================
// Per-User Notification Senders
// ============================================================================
async function sendExternalNotification(
  rt: UserBotRuntime,
  event: 'SIGNAL' | 'ENTRY' | 'CLOSE' | 'BREAKER' | 'TEST',
  title: string,
  message: string
): Promise<{ sentTelegram: boolean; sentDiscord: boolean; errors: string[] }> {
  const nc = rt.notificationConfig;
  const result = { sentTelegram: false, sentDiscord: false, errors: [] as string[] };
  if (event === 'SIGNAL' && !nc.notifyOnSignal) return result;
  if (event === 'ENTRY' && !nc.notifyOnEntry) return result;
  if (event === 'CLOSE' && !nc.notifyOnClose) return result;

  const formattedText = `${title}\n${message}`;

  if (nc.telegramEnabled && nc.telegramBotToken?.trim() && nc.telegramChatId.trim()) {
    const tgToken = nc.telegramBotToken.trim();
    if (validateTelegramToken(tgToken)) {
      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: nc.telegramChatId.trim(),
            text: formattedText,
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (tgRes.ok) {
          result.sentTelegram = true;
        } else {
          result.errors.push(`Telegram HTTP ${tgRes.status}`);
        }
      } catch (err) {
        result.errors.push(err instanceof Error ? err.message : 'Telegram request gagal');
      }
    } else {
      result.errors.push('Format token bot Telegram tidak valid');
    }
  }

  if (nc.discordEnabled && nc.discordWebhookUrl?.trim()) {
    const check = validateDiscordWebhookUrl(nc.discordWebhookUrl);
    if (check.valid) {
      try {
        const dcRes = await fetch(nc.discordWebhookUrl.trim(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: `**${title}**\n${message}`,
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (dcRes.ok) {
          result.sentDiscord = true;
        } else {
          result.errors.push(`Discord HTTP ${dcRes.status}`);
        }
      } catch (err) {
        result.errors.push(err instanceof Error ? err.message : 'Discord webhook gagal');
      }
    } else if (check.error) {
      result.errors.push(check.error);
    }
  }

  return result;
}

async function sendPatternHistoryNotifications(
  rt: UserBotRuntime,
  entry: PatternHistoryEntry,
  pngBuffer: Buffer,
  force = false
): Promise<{ sentDiscord: boolean; sentTelegram: boolean; errors: string[] }> {
  const nc = rt.notificationConfig;
  const result = { sentDiscord: false, sentTelegram: false, errors: [] as string[] };
  const allowForming = nc.notifyOnFormingPattern !== false;
  const allowTriggered = nc.notifyOnSignal || allowForming;

  if (!force) {
    if (entry.phase === 'FORMING' && !allowForming) return result;
    if (entry.phase === 'TRIGGERED' && !allowTriggered) return result;
  }

  const phaseLabel =
    entry.phase === 'TRIGGERED'
      ? 'TERPICU (Breakout Valid)'
      : 'TERBENTUK (Kurang Jadi / Belum Penuh)';

  if (nc.discordEnabled && nc.discordWebhookUrl?.trim()) {
    const check = validateDiscordWebhookUrl(nc.discordWebhookUrl);
    if (check.valid) {
      try {
        const embedColor =
          entry.phase === 'FORMING'
            ? 0xf59e0b
            : entry.direction === 'BUY'
            ? 0x10b981
            : 0xef4444;

        const qualityText =
          entry.qualityFactors.length > 0
            ? entry.qualityFactors.slice(0, 6).map((q) => `• ${q}`).join('\n')
            : entry.confidenceNote || '-';

        const embedPayload = {
          username: 'POLA4D-BTCMT5 Scanner',
          embeds: [
            {
              title: `[${entry.timeframe.toUpperCase()}] ${entry.patternName} · ${entry.direction}`,
              description: `${phaseLabel}\n${entry.videoRef} · ${entry.confidenceNote}`,
              color: embedColor,
              fields: [
                { name: 'Status Pola', value: phaseLabel, inline: true },
                { name: 'Arah & Skor', value: `${entry.direction} (${entry.confidenceScore}/100)`, inline: true },
                { name: 'Harga Saat Terbaca', value: `$${entry.marketPrice.toFixed(2)}`, inline: true },
                { name: 'Trigger / Entry', value: `$${entry.triggerPrice.toFixed(2)} / $${entry.entryPrice.toFixed(2)}`, inline: true },
                { name: 'Stop Loss', value: `$${entry.slPrice.toFixed(2)}`, inline: true },
                { name: 'Take Profit', value: `$${entry.tpPrice.toFixed(2)}`, inline: true },
                { name: 'Aturan SL / TP', value: `SL: ${entry.slRule}\nTP: ${entry.tpRule}`, inline: false },
                {
                  name: 'Detail Faktor & Volume',
                  value: `${qualityText}${entry.volumeNote ? `\nVol: ${entry.volumeNote}` : ''}`.slice(0, 1000),
                  inline: false,
                },
              ],
              image: { url: 'attachment://pola-chart.png' },
              footer: {
                text: `POLA4D-BTCMT5 · BTCUSDm ${entry.timeframe.toUpperCase()} · Spread $${entry.spreadUsd.toFixed(2)}`,
              },
              timestamp: new Date(entry.updatedAt || entry.detectedAt).toISOString(),
            },
          ],
        };

        const form = new FormData();
        form.append('payload_json', JSON.stringify(embedPayload));
        form.append('files[0]', new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }), 'pola-chart.png');

        const dcRes = await fetch(nc.discordWebhookUrl.trim(), {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(7000),
        });
        if (dcRes.ok) {
          result.sentDiscord = true;
          entry.discordSent = true;
          entry.discordError = null;
        } else {
          const errText = `Discord HTTP ${dcRes.status}`;
          result.errors.push(errText);
          entry.discordSent = false;
          entry.discordError = errText;
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Discord webhook gagal';
        result.errors.push(errMsg);
        entry.discordSent = false;
        entry.discordError = errMsg;
      }
    } else if (check.error) {
      result.errors.push(check.error);
      entry.discordError = check.error;
    }
  }

  if (nc.telegramEnabled && nc.telegramBotToken?.trim() && nc.telegramChatId.trim()) {
    const tgToken = nc.telegramBotToken.trim();
    if (validateTelegramToken(tgToken)) {
      try {
        const caption = [
          `POLA4D-BTCMT5 · ${entry.symbol} ${entry.timeframe.toUpperCase()}`,
          `${entry.patternName} (${entry.direction})`,
          `Status: ${phaseLabel}`,
          `${entry.videoRef} | Skor ${entry.confidenceScore}/100`,
          `Harga: $${entry.marketPrice.toFixed(2)} | Trigger: $${entry.triggerPrice.toFixed(2)}`,
          `SL: $${entry.slPrice.toFixed(2)} | TP: $${entry.tpPrice.toFixed(2)}`,
        ].join('\n');

        const tgForm = new FormData();
        tgForm.append('chat_id', nc.telegramChatId.trim());
        tgForm.append('caption', caption);
        tgForm.append('photo', new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }), 'pola-chart.png');

        const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendPhoto`, {
          method: 'POST',
          body: tgForm,
          signal: AbortSignal.timeout(7000),
        });
        if (tgRes.ok) {
          result.sentTelegram = true;
          entry.telegramSent = true;
        } else {
          result.errors.push(`Telegram HTTP ${tgRes.status}`);
        }
      } catch (err) {
        result.errors.push(err instanceof Error ? err.message : 'Telegram sendPhoto gagal');
      }
    } else {
      result.errors.push('Format token bot Telegram tidak valid');
    }
  }

  if (!force && (result.sentDiscord || result.sentTelegram || result.errors.length > 0)) {
    scheduleUserPatternHistorySave(rt);
  }
  return result;
}

// ============================================================================
// Global Shared Market Data Cache + WebSocket + Coinbase/Kraken Fallbacks
// ============================================================================
interface CandleBucket {
  candles: Candle[];
  fetchedAt: number;
  source: MarketAnalysis['source'];
}

interface QuoteState {
  livePrice: number;
  prevLivePrice: number;
  liveBid: number;
  liveAsk: number;
  liveSpreadUsd: number;
  priceDirection: 'UP' | 'DOWN' | 'FLAT';
  lastTickAt: number;
  prevTickAt: number;
  exchangeTimeMs: number;
  tickIntervalMs: number;
  tickCount: number;
  marketSource: MarketAnalysis['source'];
}

const candleCache: Record<Timeframe, CandleBucket> = {
  '1m': { candles: [], fetchedAt: 0, source: 'binance' },
  '5m': { candles: [], fetchedAt: 0, source: 'binance' },
  '15m': { candles: [], fetchedAt: 0, source: 'binance' },
  '1h': { candles: [], fetchedAt: 0, source: 'binance' },
};

const quoteState: QuoteState = {
  livePrice: 60500.0,
  prevLivePrice: 60500.0,
  liveBid: 60499.9,
  liveAsk: 60500.1,
  liveSpreadUsd: 0.2,
  priceDirection: 'FLAT',
  lastTickAt: Date.now(),
  prevTickAt: Date.now(),
  exchangeTimeMs: Date.now(),
  tickIntervalMs: 0,
  tickCount: 0,
  marketSource: 'binance',
};

let wsConnected = false;
let lastExternalCandleRefreshAt = Date.now();
let globalTickTimer: ReturnType<typeof setTimeout> | null = null;
let lastGlobalTickDispatchAt = 0;

function getKrakenIntervalMinutes(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 1;
    case '5m':
      return 5;
    case '15m':
      return 15;
    case '1h':
      return 60;
  }
}

function generateSeedCandles(tf: Timeframe, anchorPrice: number, count = 120): Candle[] {
  const step = getTimeframeSeconds(tf);
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedNow = nowSec - (nowSec % step);
  const candles: Candle[] = [];
  let price = anchorPrice - 120;

  for (let i = count - 1; i >= 0; i--) {
    const t = alignedNow - i * step;
    const wave = Math.sin((count - i) * 0.16) * 22 + Math.cos((count - i) * 0.05) * 32;
    const noise = (Math.sin(t * 0.013) + Math.cos(t * 0.031)) * 9;
    const open = price;
    const close = Number((open + wave * 0.25 + noise).toFixed(2));
    const wickUp = Math.abs(Math.sin(t * 0.07)) * 18 + 4;
    const wickDown = Math.abs(Math.cos(t * 0.09)) * 18 + 4;
    candles.push({
      time: t,
      open,
      high: Number((Math.max(open, close) + wickUp).toFixed(2)),
      low: Number((Math.min(open, close) - wickDown).toFixed(2)),
      close,
      volume: Number((12 + Math.abs(Math.sin(t * 0.04)) * 30).toFixed(2)),
    });
    price = close;
  }
  return candles;
}

async function fetchExternalCandles(
  tf: Timeframe,
  limit = 120
): Promise<{ candles: Candle[]; source: MarketAnalysis['source'] } | null> {
  try {
    const res = await fetch(`https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${tf}&limit=${limit}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const rows = (await res.json()) as unknown[][];
      if (Array.isArray(rows) && rows.length >= 60) {
        const candles: Candle[] = rows.map((r) => ({
          time: Math.floor(Number(r[0]) / 1000),
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5]),
        }));
        return { candles, source: 'binance' };
      }
    }
  } catch {
    // try Coinbase next
  }

  try {
    const gran = getTimeframeSeconds(tf);
    const res = await fetch(`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=${gran}`, {
      headers: { 'User-Agent': 'BTCUSDm-Bot/1.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const rows = (await res.json()) as number[][];
      if (Array.isArray(rows) && rows.length >= 60) {
        const candles: Candle[] = rows
          .slice(0, limit)
          .reverse()
          .map((r) => ({
            time: Number(r[0]),
            low: Number(r[1]),
            high: Number(r[2]),
            open: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
          }));
        return { candles, source: 'coinbase' };
      }
    }
  } catch {
    // try Kraken next
  }

  try {
    const krInterval = getKrakenIntervalMinutes(tf);
    const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${krInterval}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const payload = (await res.json()) as {
        error?: string[];
        result?: Record<string, unknown>;
      };
      if (payload?.result && (!Array.isArray(payload.error) || payload.error.length === 0)) {
        const pairKey = Object.keys(payload.result).find((k) => k !== 'last');
        const rows = pairKey ? (payload.result[pairKey] as unknown[][]) : [];
        if (Array.isArray(rows) && rows.length >= 60) {
          const candles: Candle[] = rows.slice(-limit).map((r) => ({
            time: Number(r[0]),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[6] ?? 1),
          }));
          return { candles, source: 'kraken' };
        }
      }
    }
  } catch {
    // fall through
  }

  return null;
}

function recordTickTiming(exchMs: number): void {
  const now = Date.now();
  quoteState.prevTickAt = quoteState.lastTickAt;
  quoteState.lastTickAt = now;
  quoteState.tickIntervalMs = Math.max(1, now - quoteState.prevTickAt);
  quoteState.exchangeTimeMs = exchMs > 0 ? exchMs : now;
  quoteState.tickCount += 1;
}

function applyLivePriceToCandleCache(price: number, exchTimeMs: number, tradeQty = 0): void {
  const nowSec = Math.floor(exchTimeMs / 1000);
  const safeQty = Number.isFinite(tradeQty) && tradeQty > 0 ? tradeQty : 0;

  for (const tf of ALL_TIMEFRAMES) {
    const cache = candleCache[tf];
    if (cache.candles.length === 0) continue;
    const step = getTimeframeSeconds(tf);
    const barTime = nowSec - (nowSec % step);
    const last = cache.candles[cache.candles.length - 1];
    if (last.time < barTime) {
      cache.candles.push({
        time: barTime,
        open: last.close,
        high: Math.max(last.close, price),
        low: Math.min(last.close, price),
        close: price,
        volume: Number(safeQty.toFixed(4)),
      });
      if (cache.candles.length > 140) cache.candles.shift();
    } else if (last.time === barTime) {
      last.close = price;
      if (price > last.high) last.high = price;
      if (price < last.low) last.low = price;
      if (safeQty > 0) {
        last.volume = Number(((last.volume || 0) + safeQty).toFixed(4));
      }
    }
  }
}

function applyWsKline(
  tf: Timeframe,
  k: { t: number; o: string; h: string; l: string; c: string; v: string }
): void {
  const cache = candleCache[tf];
  if (cache.candles.length === 0) return;
  const barTime = Math.floor(k.t / 1000);
  const candle: Candle = {
    time: barTime,
    open: Number(k.o),
    high: Number(k.h),
    low: Number(k.l),
    close: Number(k.c),
    volume: Number(k.v),
  };

  const last = cache.candles[cache.candles.length - 1];
  if (last.time === barTime) {
    candle.high = Math.max(candle.high, last.high);
    candle.low = Math.min(candle.low, last.low);
    cache.candles[cache.candles.length - 1] = candle;
  } else if (last.time < barTime) {
    cache.candles.push(candle);
    if (cache.candles.length > 140) cache.candles.shift();
  }
  cache.source = 'binance-ws';
}

async function ensureGlobalCandles(tf: Timeframe, forceRefresh = false): Promise<Candle[]> {
  const cached = candleCache[tf];
  if (cached.candles.length === 0 || forceRefresh) {
    const ext = await fetchExternalCandles(tf);
    if (ext) {
      candleCache[tf] = { candles: ext.candles, fetchedAt: Date.now(), source: ext.source };
      const lastClose = ext.candles[ext.candles.length - 1].close;
      if (!wsConnected || quoteState.tickCount === 0) {
        const half = 0.5;
        quoteState.livePrice = lastClose;
        quoteState.liveBid = Number((lastClose - half).toFixed(2));
        quoteState.liveAsk = Number((lastClose + half).toFixed(2));
        quoteState.liveSpreadUsd = Number((half * 2).toFixed(2));
        quoteState.marketSource = ext.source;
      } else if (quoteState.tickCount > 0) {
        applyLivePriceToCandleCache(quoteState.livePrice, quoteState.lastTickAt);
      }
    } else if (cached.candles.length === 0) {
      const seeded = generateSeedCandles(tf, quoteState.livePrice, 120);
      candleCache[tf] = { candles: seeded, fetchedAt: Date.now(), source: 'simulated-stream' };
      if (!wsConnected || quoteState.tickCount === 0) {
        quoteState.livePrice = seeded[seeded.length - 1].close;
        quoteState.marketSource = 'simulated-stream';
      }
    }
  }
  return candleCache[tf].candles;
}

// ============================================================================
// Per-User Runtime Execution & Analysis Helpers
// ============================================================================
function isMt5FeedFresh(rt: UserBotRuntime): boolean {
  return rt.mt5RealFeed.updatedAt > 0 && Date.now() - rt.mt5RealFeed.updatedAt <= 15000;
}

function getEffectiveCandles(rt: UserBotRuntime, tf: Timeframe = rt.state.config.timeframe): Candle[] {
  const mt5Bars = rt.mt5RealFeed.candles[tf];
  if (isMt5FeedFresh(rt) && mt5Bars.length >= 10) {
    return mt5Bars;
  }
  return candleCache[tf].candles;
}

async function ensureCandlesForRuntime(
  rt: UserBotRuntime,
  tf: Timeframe,
  forceRefresh = false
): Promise<Candle[]> {
  if (isMt5FeedFresh(rt) && rt.mt5RealFeed.candles[tf].length >= 10 && !forceRefresh) {
    return rt.mt5RealFeed.candles[tf];
  }
  await ensureGlobalCandles(tf, forceRefresh);
  return getEffectiveCandles(rt, tf);
}

function syncMt5ConnectionExpiry(rt: UserBotRuntime): boolean {
  const now = Date.now();
  let changed = false;
  if (
    rt.state.mt5.connected &&
    (!rt.state.mt5.lastHeartbeatAt || now - rt.state.mt5.lastHeartbeatAt > MT5_HEARTBEAT_TTL_MS)
  ) {
    rt.state.mt5.connected = false;
    rt.state.mt5.liveFeedActive = false;
    rt.state.lastActionNote =
      'Heartbeat EA MT5 tidak aktif (>30 dtk) — eksekusi otomatis dikembalikan ke Web Engine BTCUSDm.';
    changed = true;
  }
  const feedFresh = isMt5FeedFresh(rt);
  if (Boolean(rt.state.mt5.liveFeedActive) !== feedFresh) {
    rt.state.mt5.liveFeedActive = feedFresh;
  }
  rt.state.mt5.liveSymbol = 'BTCUSDm';
  return changed;
}

function prunePendingCommands(rt: UserBotRuntime): void {
  const cutoff = Date.now() - 5 * 60 * 1000;
  rt.pendingMt5Commands = rt.pendingMt5Commands.filter((c) => c.createdAt >= cutoff);
  rt.state.mt5.pendingCommandCount = rt.pendingMt5Commands.length;
}

function getSanitizedState(rt: UserBotRuntime): BotRuntimeState {
  prunePendingCommands(rt);
  return {
    ...rt.state,
    notifications: getMaskedNotificationConfig(rt),
    mt5: {
      ...rt.state.mt5,
      pendingCommandCount: rt.pendingMt5Commands.length,
    },
  };
}

function getActiveBalanceUsd(rt: UserBotRuntime): number {
  return rt.state.mt5.connected ? rt.state.mt5.mt5BalanceUsd : rt.state.balanceUsd;
}

function getEffectiveQuote(rt: UserBotRuntime): { bid: number; ask: number; spreadUsd: number; livePrice: number } {
  if (isMt5FeedFresh(rt) && rt.mt5RealFeed.bid > 0 && rt.mt5RealFeed.ask > 0) {
    const mid = Number(((rt.mt5RealFeed.bid + rt.mt5RealFeed.ask) / 2).toFixed(2));
    return {
      bid: rt.mt5RealFeed.bid,
      ask: rt.mt5RealFeed.ask,
      spreadUsd: rt.mt5RealFeed.spreadUsd,
      livePrice: mid,
    };
  }
  const simSpread = rt.state.config.simulatedSpreadUsd ?? 0;
  if (simSpread > 0 && simSpread > quoteState.liveSpreadUsd) {
    const half = simSpread / 2;
    return {
      bid: Number((quoteState.livePrice - half).toFixed(2)),
      ask: Number((quoteState.livePrice + half).toFixed(2)),
      spreadUsd: Number(simSpread.toFixed(2)),
      livePrice: quoteState.livePrice,
    };
  }
  return {
    bid: quoteState.liveBid,
    ask: quoteState.liveAsk,
    spreadUsd: quoteState.liveSpreadUsd,
    livePrice: quoteState.livePrice,
  };
}

function getTodayPerformanceStats(
  rt: UserBotRuntime,
  nowMs = Date.now()
): {
  todayTradeCount: number;
  todayRealizedPnlUsd: number;
  consecutiveLossesToday: number;
} {
  const eff = getEffectiveConfig(rt.state.config);
  const todayKey = getTradingDayKey(nowMs, eff.tradingTimezone);
  const isMt5 = rt.state.mt5.connected;

  const openToday = rt.state.openPositions.filter((p) => {
    const matchesScope = isMt5 ? p.source === 'MT5_EXNESS' : p.source === 'AUTO_BOT';
    return matchesScope && getTradingDayKey(p.openedAt, eff.tradingTimezone) === todayKey;
  }).length;

  const closedOpenedToday = rt.state.tradeLogs.filter((l) => {
    const matchesScope = isMt5 ? l.source === 'MT5_EXNESS' : l.source === 'AUTO_BOT';
    return matchesScope && getTradingDayKey(l.openedAt, eff.tradingTimezone) === todayKey;
  });

  const closedTodayByCloseTime = rt.state.tradeLogs.filter((l) => {
    const matchesScope = isMt5 ? l.source === 'MT5_EXNESS' : l.source === 'AUTO_BOT';
    return matchesScope && getTradingDayKey(l.closedAt, eff.tradingTimezone) === todayKey;
  });

  const todayRealizedPnlUsd = Number(
    closedTodayByCloseTime.reduce((sum, l) => sum + l.pnlUsd, 0).toFixed(2)
  );

  let consecutiveLossesToday = 0;
  for (const log of closedTodayByCloseTime) {
    if (log.closeReason === 'PARTIAL_TP') continue;
    if (log.pnlUsd < 0) {
      consecutiveLossesToday += 1;
    } else {
      break;
    }
  }

  return {
    todayTradeCount: openToday + closedOpenedToday.length,
    todayRealizedPnlUsd,
    consecutiveLossesToday,
  };
}

function recordSkippedSignal(
  rt: UserBotRuntime,
  side: TradeSide,
  signalTime: number,
  signalPrice: number,
  reason: string,
  patternMeta?: { patternName?: string; videoRef?: string }
): void {
  const eff = getEffectiveConfig(rt.state.config);
  const signalMs = signalTime > 0 ? signalTime * 1000 : Date.now();
  const tradingDay = getTradingDayKey(signalMs, eff.tradingTimezone);
  if (rt.state.skippedSignals.some((s) => s.signalTime === signalTime && s.side === side)) {
    return;
  }
  const entry: SkippedSignalEntry = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    signalTime,
    tradingDay,
    timezone: eff.tradingTimezone,
    side,
    patternName: patternMeta?.patternName,
    videoRef: patternMeta?.videoRef,
    signalPrice: Number(signalPrice.toFixed(2)),
    reason,
  };
  rt.state.skippedSignals.unshift(entry);
  if (rt.state.skippedSignals.length > 200) {
    rt.state.skippedSignals = rt.state.skippedSignals.slice(0, 200);
  }
  rt.state.lastActionNote = reason;
  saveUserState(rt);
}

function clearAllLogsPermanently(rt: UserBotRuntime): void {
  const ticketSet = new Set<number>(rt.state.deletedTradeTickets ?? []);
  for (const log of rt.state.tradeLogs) {
    if (Number.isFinite(log.ticket)) {
      ticketSet.add(log.ticket);
    }
  }
  rt.state.deletedTradeTickets = Array.from(ticketSet).slice(-2000);
  rt.state.logsClearedAt = Date.now();
  rt.state.tradeLogs = [];
  rt.state.skippedSignals = [];
  rt.state.archivedLogsCount = 0;
  clearUserArchiveLogs(rt.archiveFile);
  rt.state.initialBalanceUsd = rt.state.balanceUsd;
  if (rt.state.openPositions.length === 0) {
    rt.state.nextEntryOrderNumber = 1;
  } else {
    const maxOpenSeq = Math.max(...rt.state.openPositions.map((p) => p.entryOrderNumber ?? 0));
    rt.state.nextEntryOrderNumber = Math.max(1, maxOpenSeq + 1);
  }
}

function recordClosedLogAndArchive(rt: UserBotRuntime, log: TradeLogEntry): void {
  rt.state.tradeLogs.unshift(log);
  if (rt.state.tradeLogs.length > 500) {
    const overflow = rt.state.tradeLogs.slice(500);
    rt.state.tradeLogs = rt.state.tradeLogs.slice(0, 500);
    rt.state.archivedLogsCount = appendUserArchiveLogs(rt.archiveFile, overflow);
  }
}

function openTradePosition(
  rt: UserBotRuntime,
  side: TradeSide,
  source: OpenPosition['source'],
  analysis: MarketAnalysis,
  customReason?: string,
  entryPriceOverride?: number
): OpenPosition {
  const cfg = getEffectiveConfig(rt.state.config);
  const tf: Timeframe = cfg.timeframe;
  const tfCandles = getEffectiveCandles(rt, tf);
  const halfSpread = analysis.spreadUsd / 2;
  const slip = cfg.slippageUsd ?? 0;
  const fallbackEntry = side === 'BUY' ? analysis.ask + slip : analysis.bid - slip;
  const entryPrice =
    typeof entryPriceOverride === 'number' && Number.isFinite(entryPriceOverride) && entryPriceOverride > 0
      ? Number(
          (side === 'BUY' ? entryPriceOverride + halfSpread + slip : entryPriceOverride - halfSpread - slip).toFixed(2)
        )
      : Number(fallbackEntry.toFixed(2));

  const localAtr = computeATR(tfCandles, 14, 30);
  const matchedPattern =
    analysis.detectedPatterns.find((p) => p.direction === side && p.phase === 'TRIGGERED') ??
    analysis.detectedPatterns.find((p) => p.direction === side) ??
    null;

  const fallbackSl =
    side === 'BUY'
      ? (analysis.projectedSlBuy ??
          (analysis.supportLevel !== null
            ? analysis.supportLevel - cfg.slBufferUsd
            : entryPrice - localAtr * 1.2))
      : (analysis.projectedSlSell ??
          (analysis.resistanceLevel !== null
            ? analysis.resistanceLevel + cfg.slBufferUsd
            : entryPrice + localAtr * 1.2));

  const fallbackTp =
    side === 'BUY'
      ? (analysis.projectedTpBuy ??
          (analysis.resistanceLevel !== null && analysis.resistanceLevel > entryPrice + localAtr * 0.5
            ? analysis.resistanceLevel
            : entryPrice + localAtr * 2.4))
      : (analysis.projectedTpSell ??
          (analysis.supportLevel !== null && analysis.supportLevel < entryPrice - localAtr * 0.5
            ? analysis.supportLevel
            : entryPrice - localAtr * 2.4));

  const chosenLot =
    cfg.lotMode === 'RANDOM'
      ? pickRandomLot(cfg.randomLotMin ?? 0.3, cfg.randomLotMax ?? 1)
      : undefined;

  const setup = calculatePatternTradeSetup(
    side,
    entryPrice,
    matchedPattern?.slPrice ?? fallbackSl,
    matchedPattern?.tpPrice ?? fallbackTp,
    cfg,
    getActiveBalanceUsd(rt),
    localAtr,
    chosenLot
  );

  const nowMs = Date.now();
  const entryBarTime =
    tfCandles.length > 0 ? tfCandles[tfCandles.length - 1].time : Math.floor(nowMs / 1000);
  const entryOrderNumber = Math.max(1, rt.state.nextEntryOrderNumber ?? 1);
  rt.state.nextEntryOrderNumber = entryOrderNumber + 1;

  const patternName = matchedPattern?.patternName ?? `Struktur S/R (${side})`;
  const videoRef = matchedPattern?.videoRef ?? 'Manual / S&R';
  const tpRule = matchedPattern?.tpRule ?? `Resistance/Support & Fallback 1:${cfg.fallbackRiskReward}`;
  const slRule = matchedPattern?.slRule ?? `Batas Struktur + Buffer $${cfg.slBufferUsd.toFixed(1)}`;

  const pos: OpenPosition = {
    id: crypto.randomUUID(),
    ticket: rt.nextTicketSeq++,
    entryOrderNumber,
    symbol: cfg.symbol,
    timeframe: tf,
    side,
    patternId: matchedPattern?.patternId,
    patternName,
    videoRef,
    tpRule,
    slRule,
    lotSize: setup.lotSize,
    entryPrice,
    tpPrice: setup.tpPrice,
    slPrice: setup.slPrice,
    initialSlPrice: setup.slPrice,
    breakevenApplied: false,
    partialClosed: false,
    riskUsd: setup.riskUsd,
    signalBarTime: matchedPattern?.signalTime ?? analysis.signalBarTime ?? undefined,
    entryBarTime,
    openedAt: nowMs,
    source,
    entryReason: customReason || `${patternName} (${videoRef}) · ${tpRule}`,
    unrealizedPnlUsd: 0,
    currentPointsDelta: 0,
    points: matchedPattern?.points,
    lines: matchedPattern?.lines,
  };

  const entryClock = new Date(nowMs).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  rt.state.openPositions.unshift(pos);
  rt.state.lastTradeOpenedAt = nowMs;
  rt.state.lastActionNote =
    `[${cfg.symbol} · ${tf.toUpperCase()}] Entry #${entryOrderNumber} (${side} · ${patternName} #${pos.ticket}) jam ${entryClock} @ $${entryPrice.toFixed(2)} | ` +
    `SL $${setup.slPrice.toFixed(2)} | TP $${setup.tpPrice.toFixed(2)} | ` +
    `Lot ${setup.lotSize.toFixed(2)}${cfg.lotMode === 'RANDOM' ? ' (Random)' : ` (Risiko ${cfg.riskPercentPerTrade}% ≈ ${formatUsdAmount(setup.riskUsd)} USD)`}`;
  saveUserState(rt);

  void sendExternalNotification(
    rt,
    'ENTRY',
    `Entry #${entryOrderNumber} ${side} BTCUSDm (${tf.toUpperCase()})`,
    `Pola: ${patternName} (${videoRef})\nHarga: $${entryPrice.toFixed(2)} | Lot: ${setup.lotSize.toFixed(2)}\nSL: $${setup.slPrice.toFixed(2)} | TP: $${setup.tpPrice.toFixed(2)}`
  );

  return pos;
}

function closePosition(
  rt: UserBotRuntime,
  posId: string,
  exitPrice: number,
  reason: TradeLogEntry['closeReason']
): TradeLogEntry | null {
  const idx = rt.state.openPositions.findIndex((p) => p.id === posId);
  if (idx === -1) return null;

  const pos = rt.state.openPositions[idx];
  rt.state.openPositions.splice(idx, 1);

  const cfg = getEffectiveConfig(rt.state.config);
  const { pointsDelta, commissionUsd, pnlUsd } = calculatePnlUsd(
    pos.side,
    pos.entryPrice,
    exitPrice,
    pos.lotSize,
    pos.symbol,
    cfg.commissionPerLotUsd
  );

  rt.state.balanceUsd = Number((rt.state.balanceUsd + pnlUsd).toFixed(2));
  const closedAt = Date.now();

  const log: TradeLogEntry = {
    id: crypto.randomUUID(),
    ticket: pos.ticket,
    entryOrderNumber: pos.entryOrderNumber,
    symbol: pos.symbol,
    timeframe: pos.timeframe,
    side: pos.side,
    patternId: pos.patternId,
    patternName: pos.patternName,
    videoRef: pos.videoRef,
    tpRule: pos.tpRule,
    slRule: pos.slRule,
    lotSize: pos.lotSize,
    entryPrice: pos.entryPrice,
    exitPrice: Number(exitPrice.toFixed(2)),
    tpPrice: pos.tpPrice,
    slPrice: pos.slPrice,
    pointsCaptured: pointsDelta,
    commissionUsd,
    pnlUsd,
    balanceAfterUsd: rt.state.balanceUsd,
    closeReason: reason,
    source: pos.source,
    entryReason: pos.entryReason,
    signalBarTime: pos.signalBarTime,
    openedAt: pos.openedAt,
    closedAt,
    durationSec: Math.max(1, Math.round((closedAt - pos.openedAt) / 1000)),
    points: pos.points,
    lines: pos.lines,
  };

  recordClosedLogAndArchive(rt, log);
  const pnlFormatted = formatUsdAmount(pnlUsd, true);
  const entryTag = log.entryOrderNumber ? `Entry #${log.entryOrderNumber} ` : '';
  const patTag = log.patternName ? ` · ${log.patternName}` : '';
  rt.state.lastActionNote = `${entryTag}#${log.ticket} ${log.symbol} ${log.side}${patTag} ditutup (${reason}): ${pnlFormatted} USD`;
  saveUserState(rt);

  void sendExternalNotification(
    rt,
    'CLOSE',
    `${entryTag}Ditutup (${reason}): ${pnlFormatted}`,
    `${log.side} BTCUSDm · Pola: ${log.patternName || '-'}\nEntry $${log.entryPrice.toFixed(2)} -> Exit $${log.exitPrice.toFixed(2)} | Lot ${log.lotSize.toFixed(2)}\nSaldo Baru: ${formatUsdAmount(rt.state.balanceUsd)}`
  );

  return log;
}

function executePartialTp(
  rt: UserBotRuntime,
  pos: OpenPosition,
  halfLot: number,
  exitPrice: number
): TradeLogEntry {
  const cfg = getEffectiveConfig(rt.state.config);
  const { pointsDelta, commissionUsd, pnlUsd } = calculatePnlUsd(
    pos.side,
    pos.entryPrice,
    exitPrice,
    halfLot,
    pos.symbol,
    cfg.commissionPerLotUsd
  );
  rt.state.balanceUsd = Number((rt.state.balanceUsd + pnlUsd).toFixed(2));
  const closedAt = Date.now();
  const log: TradeLogEntry = {
    id: crypto.randomUUID(),
    ticket: pos.ticket,
    entryOrderNumber: pos.entryOrderNumber,
    symbol: pos.symbol,
    timeframe: pos.timeframe,
    side: pos.side,
    patternId: pos.patternId,
    patternName: pos.patternName,
    videoRef: pos.videoRef,
    tpRule: pos.tpRule,
    slRule: pos.slRule,
    lotSize: halfLot,
    entryPrice: pos.entryPrice,
    exitPrice: Number(exitPrice.toFixed(2)),
    tpPrice: pos.tpPrice,
    slPrice: pos.slPrice,
    pointsCaptured: pointsDelta,
    commissionUsd,
    pnlUsd,
    balanceAfterUsd: rt.state.balanceUsd,
    closeReason: 'PARTIAL_TP',
    source: pos.source,
    entryReason: `${pos.entryReason} (Partial TP 50%)`,
    signalBarTime: pos.signalBarTime,
    openedAt: pos.openedAt,
    closedAt,
    durationSec: Math.max(1, Math.round((closedAt - pos.openedAt) / 1000)),
    points: pos.points,
    lines: pos.lines,
  };
  recordClosedLogAndArchive(rt, log);
  rt.state.lastActionNote = `Partial TP 50% #${pos.ticket} (${halfLot.toFixed(2)} lot) @ $${exitPrice.toFixed(2)}: ${formatUsdAmount(pnlUsd, true)}`;
  return log;
}

function buildAnalysisForTimeframe(
  rt: UserBotRuntime,
  tf: Timeframe = rt.state.config.timeframe
): MarketAnalysis {
  const effCfg = getEffectiveConfig({ ...rt.state.config, timeframe: tf });
  const candles = getEffectiveCandles(rt, tf);
  const quote = getEffectiveQuote(rt);
  const mt5Live = isMt5FeedFresh(rt);
  const effectiveSource: MarketAnalysis['source'] = mt5Live ? 'mt5-live' : quoteState.marketSource;
  const nowMs = Date.now();
  const todayStats = getTodayPerformanceStats(rt, nowMs);

  return analyzeMarket(candles, quote.livePrice, quote.spreadUsd, effectiveSource, effCfg, {
    bid: quote.bid,
    ask: quote.ask,
    priceDirection: quoteState.priceDirection,
    lastTickAt: quoteState.lastTickAt,
    exchangeTimeMs: quoteState.exchangeTimeMs,
    tickIntervalMs: quoteState.tickIntervalMs,
    tickCount: quoteState.tickCount,
    balanceUsd: getActiveBalanceUsd(rt),
    nowMs,
    mt5FeedSymbol: mt5Live ? rt.mt5RealFeed.symbol : undefined,
    todayTradeCount: todayStats.todayTradeCount,
    todayRealizedPnlUsd: todayStats.todayRealizedPnlUsd,
    consecutiveLossesToday: todayStats.consecutiveLossesToday,
    tradingDayKey: getTradingDayKey(nowMs, effCfg.tradingTimezone),
  });
}

function broadcastSnapshotSse(rt: UserBotRuntime): void {
  if (rt.sseClients.size === 0) return;
  rt.state.mt5.liveFeedActive = isMt5FeedFresh(rt);
  rt.state.mt5.liveSymbol = 'BTCUSDm';
  const safeState = getSanitizedState(rt);
  const cacheByTf = new Map<Timeframe, string>();

  for (const client of rt.sseClients.values()) {
    const tf = rt.state.config.timeframe;
    client.timeframe = tf;
    let payload = cacheByTf.get(tf);
    if (!payload) {
      const analysis = buildAnalysisForTimeframe(rt, tf);
      const latestUpdate = globalUpdatesStore.history[globalUpdatesStore.history.length - 1] ?? null;
      payload = JSON.stringify({
        state: safeState,
        timeframe: tf,
        candles: getEffectiveCandles(rt, tf),
        analysis,
        appBuildId: APP_BUILD_ID,
        latestUpdateRev: globalUpdatesStore.latestRevision,
        latestUpdateTitle: latestUpdate?.title,
        latestUpdateNote: latestUpdate?.note,
        latestUpdateAt: latestUpdate?.publishedAt,
      });
      cacheByTf.set(tf, payload);
    }
    try {
      client.res.write(`event: snapshot\ndata: ${payload}\n\n`);
    } catch {
      rt.sseClients.delete(client.id);
    }
  }
}

function broadcastTickDeltaSse(
  rt: UserBotRuntime,
  closedLogs: TradeLogEntry[],
  latestPatternHistory: PatternHistoryEntry | null = null
): void {
  if (rt.sseClients.size === 0) return;
  rt.state.mt5.liveFeedActive = isMt5FeedFresh(rt);
  rt.state.mt5.liveSymbol = 'BTCUSDm';
  const tf = rt.state.config.timeframe;
  const a = buildAnalysisForTimeframe(rt, tf);
  const candles = getEffectiveCandles(rt, tf);
  const lastCandle = candles.length > 0 ? candles[candles.length - 1] : null;
  const latestClosedLog = closedLogs.length > 0 ? closedLogs[closedLogs.length - 1] : null;
  const safeState = getSanitizedState(rt);

  const latestUpdate = globalUpdatesStore.history[globalUpdatesStore.history.length - 1] ?? null;
  const delta: StreamTickDelta = {
    symbol: rt.state.config.symbol,
    timeframe: tf,
    lastCandle,
    price: a.price,
    bid: a.bid,
    ask: a.ask,
    spreadUsd: a.spreadUsd,
    priceDirection: a.priceDirection,
    lastTickAt: a.lastTickAt,
    exchangeTimeMs: a.exchangeTimeMs,
    tickIntervalMs: a.tickIntervalMs,
    tickCount: a.tickCount,
    candleCloseAt: a.candleCloseAt,
    candleRemainingSec: a.candleRemainingSec,
    candleDeltaUsd: a.candleDeltaUsd,
    source: a.source,
    mt5FeedSymbol: a.mt5FeedSymbol,
    activePattern: a.activePattern,
    detectedPatterns: a.detectedPatterns,
    supportLevel: a.supportLevel,
    resistanceLevel: a.resistanceLevel,
    volumeRegime: a.volumeRegime,
    htfTrendBias: a.htfTrendBias,
    sessionActive: a.sessionActive,
    sessionLabel: a.sessionLabel,
    lastClosedBarTime: a.lastClosedBarTime,
    lastClosedClose: a.lastClosedClose,
    hasEnoughData: a.hasEnoughData,
    hasNextCandleForSignal: a.hasNextCandleForSignal,
    projectedSlBuy: a.projectedSlBuy,
    projectedTpBuy: a.projectedTpBuy,
    projectedSlSell: a.projectedSlSell,
    projectedTpSell: a.projectedTpSell,
    suggestedLotBuy: a.suggestedLotBuy,
    suggestedLotSell: a.suggestedLotSell,
    estimatedRiskPctBuy: a.estimatedRiskPctBuy,
    estimatedRiskPctSell: a.estimatedRiskPctSell,
    minLotRiskWarning: a.minLotRiskWarning,
    atr: a.atr,
    trendBias: a.trendBias,
    signal: a.signal,
    signalBarTime: a.signalBarTime,
    nextEntryOpenPrice: a.nextEntryOpenPrice,
    todayTradeCount: a.todayTradeCount,
    todayRealizedPnlUsd: a.todayRealizedPnlUsd,
    consecutiveLossesToday: a.consecutiveLossesToday,
    dailyLossLimitReached: a.dailyLossLimitReached,
    consecutiveLossLimitReached: a.consecutiveLossLimitReached,
    tradingDayKey: a.tradingDayKey,
    dailyLimitReached: a.dailyLimitReached,
    recentSignals: a.recentSignals,
    confluencePassed: a.confluencePassed,
    confluenceTotal: a.confluenceTotal,
    conflictNote: a.conflictNote,
    summaryReason: a.summaryReason,
    gates: a.gates,
    botRunning: safeState.botRunning,
    balanceUsd: safeState.balanceUsd,
    lastActionNote: safeState.lastActionNote,
    archivedLogsCount: safeState.archivedLogsCount,
    config: safeState.config,
    mt5: safeState.mt5,
    notifications: safeState.notifications,
    openPositions: safeState.openPositions,
    skippedSignals: safeState.skippedSignals,
    latestClosedLog,
    latestClosedLogs: closedLogs.length > 0 ? closedLogs : undefined,
    patternHistoryCount: rt.patternHistory.length,
    latestPatternHistory,
    appBuildId: APP_BUILD_ID,
    latestUpdateRev: globalUpdatesStore.latestRevision,
    latestUpdateTitle: latestUpdate?.title,
    latestUpdateNote: latestUpdate?.note,
    latestUpdateAt: latestUpdate?.publishedAt,
  };
  const serialized = `event: tick\ndata: ${JSON.stringify(delta)}\n\n`;

  for (const client of rt.sseClients.values()) {
    try {
      client.res.write(serialized);
    } catch {
      rt.sseClients.delete(client.id);
    }
  }
}

function recordDetectedPatternsAndNotify(
  rt: UserBotRuntime,
  analysis: MarketAnalysis,
  activeTf: Timeframe
): PatternHistoryEntry | null {
  if (!analysis.detectedPatterns || analysis.detectedPatterns.length === 0) return null;
  const nowMs = Date.now();
  const tfCandles = getEffectiveCandles(rt, activeTf);
  const candleSlice = tfCandles.slice(-60);
  let historyDirty = false;
  let latestEntryForSse: PatternHistoryEntry | null = null;
  const toNotify: PatternHistoryEntry[] = [];

  for (const pat of analysis.detectedPatterns) {
    const anchorTime = pat.points[0]?.time ?? pat.lines[0]?.fromTime ?? pat.signalTime;
    const dedupeKey = `${activeTf}:${pat.patternId}:${anchorTime}`;
    const existingIdx = rt.patternHistory.findIndex((item) => item.dedupeKey === dedupeKey);

    if (existingIdx === -1) {
      const entry: PatternHistoryEntry = {
        id: crypto.randomUUID(),
        dedupeKey,
        detectedAt: nowMs,
        updatedAt: nowMs,
        symbol: 'BTCUSDm',
        timeframe: activeTf,
        patternId: pat.patternId,
        patternName: pat.patternName,
        videoRef: pat.videoRef,
        direction: pat.direction,
        phase: pat.phase,
        confidenceScore: pat.confidenceScore,
        qualityFactors: [...pat.qualityFactors],
        confidenceNote: pat.confidenceNote,
        volumeNote: pat.volumeNote,
        triggerPrice: pat.triggerPrice,
        entryPrice: pat.entryPrice,
        slPrice: pat.slPrice,
        tpPrice: pat.tpPrice,
        slRule: pat.slRule,
        tpRule: pat.tpRule,
        marketPrice: analysis.price,
        spreadUsd: analysis.spreadUsd,
        volumeRegime: analysis.volumeRegime,
        htfTrendBias: analysis.htfTrendBias,
        signalTime: pat.signalTime,
        entryTime: pat.entryTime,
        points: pat.points.map((p) => ({ ...p })),
        lines: pat.lines.map((l) => ({ ...l })),
        candles: candleSlice.map((c) => ({ ...c })),
        discordSent: false,
        discordError: null,
        telegramSent: false,
      };
      rt.patternHistory.unshift(entry);
      if (rt.patternHistory.length > MAX_PATTERN_HISTORY_ENTRIES) {
        rt.patternHistory = rt.patternHistory.slice(0, MAX_PATTERN_HISTORY_ENTRIES);
      }
      historyDirty = true;
      latestEntryForSse = entry;
      toNotify.push(entry);
    } else {
      const existing = rt.patternHistory[existingIdx];
      if (existing.phase === 'FORMING' && pat.phase === 'TRIGGERED') {
        existing.phase = 'TRIGGERED';
        existing.updatedAt = nowMs;
        existing.confidenceScore = pat.confidenceScore;
        existing.qualityFactors = [...pat.qualityFactors];
        existing.confidenceNote = pat.confidenceNote;
        existing.volumeNote = pat.volumeNote;
        existing.triggerPrice = pat.triggerPrice;
        existing.entryPrice = pat.entryPrice;
        existing.slPrice = pat.slPrice;
        existing.tpPrice = pat.tpPrice;
        existing.slRule = pat.slRule;
        existing.tpRule = pat.tpRule;
        existing.marketPrice = analysis.price;
        existing.spreadUsd = analysis.spreadUsd;
        existing.volumeRegime = analysis.volumeRegime;
        existing.htfTrendBias = analysis.htfTrendBias;
        existing.signalTime = pat.signalTime;
        existing.entryTime = pat.entryTime;
        existing.points = pat.points.map((p) => ({ ...p }));
        existing.lines = pat.lines.map((l) => ({ ...l }));
        existing.candles = candleSlice.map((c) => ({ ...c }));
        if (existingIdx > 0) {
          rt.patternHistory.splice(existingIdx, 1);
          rt.patternHistory.unshift(existing);
        }
        historyDirty = true;
        latestEntryForSse = existing;
        toNotify.push(existing);
      } else if (
        existing.phase === 'FORMING' &&
        pat.phase === 'FORMING' &&
        (pat.signalTime > existing.signalTime || Math.abs(pat.confidenceScore - existing.confidenceScore) >= 8)
      ) {
        existing.updatedAt = nowMs;
        existing.confidenceScore = pat.confidenceScore;
        existing.qualityFactors = [...pat.qualityFactors];
        existing.confidenceNote = pat.confidenceNote;
        existing.triggerPrice = pat.triggerPrice;
        existing.entryPrice = pat.entryPrice;
        existing.slPrice = pat.slPrice;
        existing.tpPrice = pat.tpPrice;
        existing.marketPrice = analysis.price;
        existing.signalTime = pat.signalTime;
        existing.entryTime = pat.entryTime;
        existing.points = pat.points.map((p) => ({ ...p }));
        existing.lines = pat.lines.map((l) => ({ ...l }));
        existing.candles = candleSlice.map((c) => ({ ...c }));
        historyDirty = true;
        latestEntryForSse = existing;
      }
    }
  }

  if (historyDirty) {
    scheduleUserPatternHistorySave(rt);
  }

  for (const item of toNotify) {
    try {
      const pngBuffer = renderPatternChartPng(item);
      void sendPatternHistoryNotifications(rt, item, pngBuffer, false);
    } catch (err) {
      console.error('Failed to render/notify pattern PNG:', err);
    }
  }

  return latestEntryForSse;
}

async function processUserTickAndBroadcast(rt: UserBotRuntime): Promise<void> {
  if (rt.isProcessing) return;
  rt.isProcessing = true;
  try {
    const activeTf = rt.state.config.timeframe;
    await ensureCandlesForRuntime(rt, activeTf, false);

    let stateChanged = syncMt5ConnectionExpiry(rt);
    const effCfg = getEffectiveConfig(rt.state.config);
    const analysis = buildAnalysisForTimeframe(rt, activeTf);
    rt.lastLatestAnalysis = analysis;
    rt.state.lastBotEvalAt = Date.now();
    const latestPatternHistory = recordDetectedPatternsAndNotify(rt, analysis, activeTf);

    const closedLogsThisTick: TradeLogEntry[] = [];
    const toClose: { id: string; price: number; reason: 'TP_HIT' | 'SL_HIT'; customNote?: string }[] = [];
    const posQuote = getEffectiveQuote(rt);
    const localAtr = Math.max(10, analysis.atr || 35);

    for (const pos of rt.state.openPositions) {
      if (pos.source === 'MT5_EXNESS') {
        if (rt.state.mt5.connected && (effCfg.useDistanceTpEnabled || effCfg.useDistanceSlEnabled)) {
          const mt5MarkPrice = pos.side === 'BUY' ? posQuote.bid : posQuote.ask;
          const { pointsDelta: mt5PtsDelta, pnlUsd: mt5PnlUsd } = calculatePnlUsd(
            pos.side,
            pos.entryPrice,
            mt5MarkPrice,
            pos.lotSize,
            pos.symbol,
            effCfg.commissionPerLotUsd
          );
          const mt5DistDelta = Number((mt5PtsDelta * 0.01).toFixed(4));
          const alreadyClosing = rt.pendingMt5Commands.some(
            (c) => c.action === 'CLOSE_TICKET' && c.ticket === pos.ticket
          );
          if (!alreadyClosing) {
            if (effCfg.useDistanceSlEnabled && effCfg.slDistanceUsd > 0 && mt5DistDelta <= -effCfg.slDistanceUsd) {
              rt.pendingMt5Commands.push({
                id: crypto.randomUUID(),
                action: 'CLOSE_TICKET',
                ticket: pos.ticket,
                createdAt: Date.now(),
              });
              rt.state.mt5.pendingCommandCount = rt.pendingMt5Commands.length;
              rt.state.lastActionNote = `Auto Stop Rugi Jarak (-$${effCfg.slDistanceUsd.toFixed(2)}) terpicu pada MT5 #${pos.ticket} (Jarak -$${Math.abs(mt5DistDelta).toFixed(2)} · PnL ${formatUsdAmount(mt5PnlUsd, true)}).`;
              stateChanged = true;
            } else if (effCfg.useDistanceTpEnabled && effCfg.tpDistanceUsd > 0 && mt5DistDelta >= effCfg.tpDistanceUsd) {
              rt.pendingMt5Commands.push({
                id: crypto.randomUUID(),
                action: 'CLOSE_TICKET',
                ticket: pos.ticket,
                createdAt: Date.now(),
              });
              rt.state.mt5.pendingCommandCount = rt.pendingMt5Commands.length;
              rt.state.lastActionNote = `Auto Stop Profit Jarak (+$${effCfg.tpDistanceUsd.toFixed(2)}) tercapai pada MT5 #${pos.ticket} (Jarak +$${mt5DistDelta.toFixed(2)} · PnL ${formatUsdAmount(mt5PnlUsd, true)}).`;
              stateChanged = true;
            }
          }
        }
        continue;
      }

      const markPrice = pos.side === 'BUY' ? posQuote.bid : posQuote.ask;
      const { pointsDelta, pnlUsd } = calculatePnlUsd(
        pos.side,
        pos.entryPrice,
        markPrice,
        pos.lotSize,
        pos.symbol,
        effCfg.commissionPerLotUsd
      );
      pos.currentPointsDelta = pointsDelta;
      pos.unrealizedPnlUsd = pnlUsd;

      const distanceDeltaUsd = Number((pointsDelta * 0.01).toFixed(4));
      const initialRiskDist = Math.max(1, Math.abs(pos.entryPrice - (pos.initialSlPrice ?? pos.slPrice)));

      if (effCfg.useDistanceSlEnabled && effCfg.slDistanceUsd > 0 && distanceDeltaUsd <= -effCfg.slDistanceUsd) {
        toClose.push({
          id: pos.id,
          price: markPrice,
          reason: 'SL_HIT',
          customNote: `Auto Stop Rugi Jarak (-$${effCfg.slDistanceUsd.toFixed(2)}) pada #${pos.ticket} (Jarak -$${Math.abs(distanceDeltaUsd).toFixed(2)}).`,
        });
        continue;
      }

      if (effCfg.useDistanceTpEnabled && effCfg.tpDistanceUsd > 0 && distanceDeltaUsd >= effCfg.tpDistanceUsd) {
        toClose.push({
          id: pos.id,
          price: markPrice,
          reason: 'TP_HIT',
          customNote: `Auto Stop Profit Jarak (+$${effCfg.tpDistanceUsd.toFixed(2)}) tercapai pada #${pos.ticket} (Jarak +$${distanceDeltaUsd.toFixed(2)}).`,
        });
        continue;
      }

      if (pos.side === 'BUY') {
        if (pos.slPrice > 0 && posQuote.bid <= pos.slPrice) {
          toClose.push({ id: pos.id, price: pos.slPrice - (effCfg.slippageUsd ?? 0), reason: 'SL_HIT' });
        } else {
          if (effCfg.partialTpEnabled && !pos.partialClosed && pos.lotSize >= 0.02) {
            const partialTarget = Number((pos.entryPrice + initialRiskDist * effCfg.partialTpRr).toFixed(2));
            if (posQuote.bid >= partialTarget && partialTarget < pos.tpPrice) {
              const halfLot = Number((Math.floor((pos.lotSize / 2) * 100) / 100).toFixed(2));
              const remLot = Number((pos.lotSize - halfLot).toFixed(2));
              if (halfLot >= 0.01 && remLot >= 0.01) {
                pos.partialClosed = true;
                pos.lotSize = remLot;
                closedLogsThisTick.push(executePartialTp(rt, pos, halfLot, posQuote.bid));
                stateChanged = true;
              }
            }
          }
          if (pos.tpPrice > 0 && posQuote.bid >= pos.tpPrice) {
            toClose.push({ id: pos.id, price: pos.tpPrice, reason: 'TP_HIT' });
          } else {
            const gain = posQuote.bid - pos.entryPrice;
            if (
              effCfg.autoBreakevenEnabled &&
              !pos.breakevenApplied &&
              gain >= initialRiskDist * effCfg.breakevenTriggerRr
            ) {
              const beSl = Number((pos.entryPrice + 1).toFixed(2));
              if (beSl > pos.slPrice && beSl < posQuote.bid) {
                pos.slPrice = beSl;
                pos.breakevenApplied = true;
                rt.state.lastActionNote = `Auto Break-Even aktif pada #${pos.ticket}: SL digeser ke $${beSl.toFixed(2)}`;
                stateChanged = true;
              }
            }
            if (effCfg.trailingStopEnabled && gain > localAtr * 0.5) {
              const trailCandidate = Number((posQuote.bid - localAtr * effCfg.trailingAtrMultiplier).toFixed(2));
              if (trailCandidate > pos.slPrice + 1 && trailCandidate < posQuote.bid - 1) {
                pos.slPrice = trailCandidate;
                stateChanged = true;
              }
            }
          }
        }
      } else {
        if (pos.slPrice > 0 && posQuote.ask >= pos.slPrice) {
          toClose.push({ id: pos.id, price: pos.slPrice + (effCfg.slippageUsd ?? 0), reason: 'SL_HIT' });
        } else {
          if (effCfg.partialTpEnabled && !pos.partialClosed && pos.lotSize >= 0.02) {
            const partialTarget = Number((pos.entryPrice - initialRiskDist * effCfg.partialTpRr).toFixed(2));
            if (posQuote.ask <= partialTarget && partialTarget > pos.tpPrice) {
              const halfLot = Number((Math.floor((pos.lotSize / 2) * 100) / 100).toFixed(2));
              const remLot = Number((pos.lotSize - halfLot).toFixed(2));
              if (halfLot >= 0.01 && remLot >= 0.01) {
                pos.partialClosed = true;
                pos.lotSize = remLot;
                closedLogsThisTick.push(executePartialTp(rt, pos, halfLot, posQuote.ask));
                stateChanged = true;
              }
            }
          }
          if (pos.tpPrice > 0 && posQuote.ask <= pos.tpPrice) {
            toClose.push({ id: pos.id, price: pos.tpPrice, reason: 'TP_HIT' });
          } else {
            const gain = pos.entryPrice - posQuote.ask;
            if (
              effCfg.autoBreakevenEnabled &&
              !pos.breakevenApplied &&
              gain >= initialRiskDist * effCfg.breakevenTriggerRr
            ) {
              const beSl = Number((pos.entryPrice - 1).toFixed(2));
              if (beSl < pos.slPrice && beSl > posQuote.ask) {
                pos.slPrice = beSl;
                pos.breakevenApplied = true;
                rt.state.lastActionNote = `Auto Break-Even aktif pada #${pos.ticket}: SL digeser ke $${beSl.toFixed(2)}`;
                stateChanged = true;
              }
            }
            if (effCfg.trailingStopEnabled && gain > localAtr * 0.5) {
              const trailCandidate = Number((posQuote.ask + localAtr * effCfg.trailingAtrMultiplier).toFixed(2));
              if (trailCandidate < pos.slPrice - 1 && trailCandidate > posQuote.ask + 1) {
                pos.slPrice = trailCandidate;
                stateChanged = true;
              }
            }
          }
        }
      }
    }

    for (const item of toClose) {
      const closed = closePosition(rt, item.id, item.price, item.reason);
      if (closed) {
        if (item.customNote) {
          rt.state.lastActionNote = `${item.customNote} Saldo: ${formatUsdAmount(rt.state.balanceUsd)}.`;
          saveUserState(rt);
        }
        closedLogsThisTick.push(closed);
      }
      stateChanged = true;
    }

    const triggeredGlobal = analysis.detectedPatterns.find((p) => p.phase === 'TRIGGERED');
    if (
      triggeredGlobal &&
      triggeredGlobal.signalTime > rt.lastNotifiedSignalBarTime &&
      rt.notificationConfig.notifyOnSignal
    ) {
      rt.lastNotifiedSignalBarTime = triggeredGlobal.signalTime;
      void sendExternalNotification(
        rt,
        'SIGNAL',
        `Sinyal ${triggeredGlobal.direction} ${triggeredGlobal.patternName} (${activeTf.toUpperCase()})`,
        `${triggeredGlobal.videoRef} | Skor ${triggeredGlobal.confidenceScore}/100\nTrigger $${triggeredGlobal.triggerPrice.toFixed(2)} | SL $${triggeredGlobal.slPrice.toFixed(2)} | TP $${triggeredGlobal.tpPrice.toFixed(2)}`
      );
    }

    if (rt.state.botRunning) {
      const postCloseAnalysis = closedLogsThisTick.length > 0 ? buildAnalysisForTimeframe(rt, activeTf) : analysis;
      if (postCloseAnalysis.dailyLossLimitReached) {
        rt.state.botRunning = false;
        rt.state.lastActionNote = `CIRCUIT BREAKER: Batas rugi harian tercapai (${formatUsdAmount(postCloseAnalysis.todayRealizedPnlUsd ?? 0)} ≤ -${formatUsdAmount(effCfg.maxDailyLossUsd)}). Bot dijeda otomatis.`;
        stateChanged = true;
        void sendExternalNotification(rt, 'BREAKER', 'Circuit Breaker Aktif (Max Daily Loss)', rt.state.lastActionNote);
      } else if (postCloseAnalysis.consecutiveLossLimitReached) {
        rt.state.botRunning = false;
        rt.state.lastActionNote = `CIRCUIT BREAKER: ${postCloseAnalysis.consecutiveLossesToday}x loss beruntun hari ini (maks ${effCfg.maxConsecutiveLosses}x). Bot dijeda otomatis.`;
        stateChanged = true;
        void sendExternalNotification(rt, 'BREAKER', 'Circuit Breaker Aktif (Consecutive Loss)', rt.state.lastActionNote);
      }
    }

    if (rt.state.botRunning && !rt.state.mt5.connected) {
      const tfCandles = getEffectiveCandles(rt, activeTf);
      const sigIdx = tfCandles.length - 2;
      const nextIdx = tfCandles.length - 1;
      const prevClosedBar = sigIdx >= 0 ? tfCandles[sigIdx] : null;
      const nextBar = nextIdx >= 0 ? tfCandles[nextIdx] : null;
      const triggered =
        analysis.detectedPatterns.find((p) => p.phase === 'TRIGGERED') ??
        (analysis.activePattern?.phase === 'TRIGGERED' ? analysis.activePattern : null);
      const triggerTime = triggered?.signalTime ?? prevClosedBar?.time ?? 0;

      if (
        nextBar &&
        triggerTime > 0 &&
        analysis.hasEnoughData &&
        triggered &&
        triggerTime > rt.lastProcessedSignalBarTime
      ) {
        const rawSide: TradeSide = triggered.direction;
        const webOpenCount = rt.state.openPositions.filter((p) => p.source !== 'MT5_EXNESS').length;
        const patMeta = { patternName: triggered.patternName, videoRef: triggered.videoRef };

        if (analysis.conflictNote) {
          recordSkippedSignal(
            rt,
            rawSide,
            triggerTime,
            triggered.entryPrice,
            analysis.conflictNote,
            patMeta
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        } else if (analysis.sessionActive === false) {
          recordSkippedSignal(
            rt,
            rawSide,
            triggerTime,
            triggered.entryPrice,
            `Sinyal ${triggered.patternName} (${rawSide}) diabaikan: di luar jam sesi trading (${analysis.sessionLabel}).`,
            patMeta
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        } else if (analysis.dailyLimitReached) {
          recordSkippedSignal(
            rt,
            rawSide,
            triggerTime,
            triggered.entryPrice,
            `Sinyal ${triggered.patternName} (${rawSide}) @ $${triggered.entryPrice.toFixed(2)} diabaikan: batas maksimal ${effCfg.maxTradesPerDay} transaksi/hari untuk ${analysis.tradingDayKey} (${effCfg.tradingTimezone}) telah tercapai.`,
            patMeta
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        } else if (analysis.spreadUsd > effCfg.maxSpreadUsd) {
          recordSkippedSignal(
            rt,
            rawSide,
            triggerTime,
            triggered.entryPrice,
            `Sinyal ${triggered.patternName} (${rawSide}) @ $${triggered.entryPrice.toFixed(2)} diabaikan: spread $${analysis.spreadUsd.toFixed(2)} > maks $${effCfg.maxSpreadUsd.toFixed(2)}.`,
            patMeta
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        } else if (effCfg.enforceMaxOpenPositions && webOpenCount >= effCfg.maxOpenPositions) {
          recordSkippedSignal(
            rt,
            rawSide,
            triggerTime,
            triggered.entryPrice,
            `Sinyal ${triggered.patternName} (${rawSide}) @ $${triggered.entryPrice.toFixed(2)} diabaikan: posisi terbuka (${webOpenCount}/${effCfg.maxOpenPositions}) penuh.`,
            patMeta
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        } else if (rt.state.balanceUsd < 1) {
          recordSkippedSignal(
            rt,
            rawSide,
            triggerTime,
            triggered.entryPrice,
            `Sinyal ${triggered.patternName} (${rawSide}) @ $${triggered.entryPrice.toFixed(2)} diabaikan: saldo akun ($${rt.state.balanceUsd.toFixed(2)}) < $1.00 — gunakan Reset Saldo $10,000.`,
            patMeta
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        } else if (analysis.signal === 'BUY' || analysis.signal === 'SELL') {
          const isIntraBarTrigger = triggerTime === nextBar.time;
          const isWithinOpenWindow = Date.now() - nextBar.time * 1000 <= 15000;
          const entryOverride = !isIntraBarTrigger && isWithinOpenWindow ? nextBar.open : undefined;
          openTradePosition(
            rt,
            analysis.signal,
            'AUTO_BOT',
            analysis,
            analysis.summaryReason,
            entryOverride
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        } else {
          recordSkippedSignal(
            rt,
            rawSide,
            triggerTime,
            triggered.entryPrice,
            analysis.summaryReason,
            patMeta
          );
          rt.lastProcessedSignalBarTime = triggerTime;
          stateChanged = true;
        }
      }
    }

    if (stateChanged) {
      saveUserState(rt);
    }

    rt.lastBroadcastAt = Date.now();
    broadcastTickDeltaSse(rt, closedLogsThisTick, latestPatternHistory);
  } finally {
    rt.isProcessing = false;
  }
}

function scheduleUserTickProcess(rt: UserBotRuntime): void {
  const now = Date.now();
  const elapsed = now - rt.lastBroadcastAt;
  if (elapsed >= 40) {
    if (rt.pendingTimer) {
      clearTimeout(rt.pendingTimer);
      rt.pendingTimer = null;
    }
    processUserTickAndBroadcast(rt).catch(() => {});
  } else if (!rt.pendingTimer) {
    rt.pendingTimer = setTimeout(() => {
      rt.pendingTimer = null;
      processUserTickAndBroadcast(rt).catch(() => {});
    }, 40 - elapsed);
  }
}

function shouldTickRuntime(rt: UserBotRuntime): boolean {
  return (
    rt.state.botRunning ||
    rt.sseClients.size > 0 ||
    rt.state.openPositions.length > 0 ||
    rt.state.mt5.connected
  );
}

function dispatchAllActiveUserTicks(): void {
  const now = Date.now();
  const elapsed = now - lastGlobalTickDispatchAt;
  if (elapsed >= 40) {
    if (globalTickTimer) {
      clearTimeout(globalTickTimer);
      globalTickTimer = null;
    }
    lastGlobalTickDispatchAt = now;
    for (const rt of userRuntimes.values()) {
      if (shouldTickRuntime(rt)) {
        scheduleUserTickProcess(rt);
      }
    }
  } else if (!globalTickTimer) {
    globalTickTimer = setTimeout(() => {
      globalTickTimer = null;
      lastGlobalTickDispatchAt = Date.now();
      for (const rt of userRuntimes.values()) {
        if (shouldTickRuntime(rt)) {
          scheduleUserTickProcess(rt);
        }
      }
    }, 40 - elapsed);
  }
}

function startBinanceWebSocket(): void {
  const url =
    'wss://stream.binance.com:9443/stream?streams=' +
    'btcusdt@trade/btcusdt@bookTicker/btcusdt@kline_1m/btcusdt@kline_5m/btcusdt@kline_15m/btcusdt@kline_1h';

  let ws: WebSocket;
  try {
    ws = new WebSocket(url);
  } catch (err) {
    console.error('WebSocket init error:', err);
    setTimeout(startBinanceWebSocket, 2000);
    return;
  }

  ws.onopen = () => {
    wsConnected = true;
    console.log('Connected to millisecond Binance WebSocket (BTCUSDT -> BTCUSDm M1/M5/M15/H1)');
    Promise.all(ALL_TIMEFRAMES.map((tf) => ensureGlobalCandles(tf, true)))
      .then(() => {
        for (const rt of userRuntimes.values()) {
          broadcastSnapshotSse(rt);
        }
      })
      .catch(() => {});
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(String(event.data)) as { stream?: string; data?: Record<string, unknown> };
      const stream = msg.stream || '';
      const data = msg.data;
      if (!data || !stream.startsWith('btcusdt@')) return;

      if (stream.endsWith('@trade')) {
        const tradePrice = Number(data.p);
        const tradeQty = Number(data.q);
        const tradeTimeMs = Number(data.T || data.E || Date.now());
        if (Number.isFinite(tradePrice) && tradePrice > 0) {
          applyLivePriceToCandleCache(
            Number(tradePrice.toFixed(2)),
            tradeTimeMs,
            Number.isFinite(tradeQty) ? tradeQty : 0
          );
          quoteState.prevLivePrice = quoteState.livePrice;
          quoteState.livePrice = Number(tradePrice.toFixed(2));
          if (quoteState.livePrice > quoteState.prevLivePrice) quoteState.priceDirection = 'UP';
          else if (quoteState.livePrice < quoteState.prevLivePrice) quoteState.priceDirection = 'DOWN';
          recordTickTiming(tradeTimeMs);
          quoteState.marketSource = 'binance-ws';
          dispatchAllActiveUserTicks();
        }
      } else if (stream.endsWith('@bookTicker')) {
        const b = Number(data.b);
        const a = Number(data.a);
        if (Number.isFinite(b) && Number.isFinite(a) && b > 0 && a > 0) {
          quoteState.liveBid = Number(b.toFixed(2));
          quoteState.liveAsk = Number(a.toFixed(2));
          quoteState.liveSpreadUsd = Number(Math.max(0.01, a - b).toFixed(2));
          if (quoteState.tickCount === 0) {
            quoteState.livePrice = Number(((b + a) / 2).toFixed(2));
          }
          recordTickTiming(Date.now());
          quoteState.marketSource = 'binance-ws';
          dispatchAllActiveUserTicks();
        }
      } else if (stream.startsWith('btcusdt@kline_') && data.k) {
        const kTf = stream.replace('btcusdt@kline_', '') as Timeframe;
        if (ALL_TIMEFRAMES.includes(kTf)) {
          applyWsKline(kTf, data.k as { t: number; o: string; h: string; l: string; c: string; v: string });
          dispatchAllActiveUserTicks();
        }
      }
    } catch {
      // Ignore malformed frame
    }
  };

  ws.onerror = () => {
    wsConnected = false;
  };

  ws.onclose = () => {
    wsConnected = false;
    setTimeout(startBinanceWebSocket, 2000);
  };
}

async function pollRestTickerFallback(): Promise<void> {
  if (wsConnected && Date.now() - quoteState.lastTickAt < 3000) return;

  const applyQuoteUpdate = (
    b: number,
    a: number,
    src: MarketAnalysis['source'],
    syntheticQty = 0.25
  ) => {
    quoteState.prevLivePrice = quoteState.livePrice;
    quoteState.liveBid = Number(b.toFixed(2));
    quoteState.liveAsk = Number(a.toFixed(2));
    quoteState.livePrice = Number(((b + a) / 2).toFixed(2));
    quoteState.liveSpreadUsd = Number(Math.max(0.01, a - b).toFixed(2));
    quoteState.priceDirection =
      quoteState.livePrice > quoteState.prevLivePrice
        ? 'UP'
        : quoteState.livePrice < quoteState.prevLivePrice
        ? 'DOWN'
        : 'FLAT';
    recordTickTiming(Date.now());
    quoteState.marketSource = src;
    applyLivePriceToCandleCache(quoteState.livePrice, Date.now(), syntheticQty);
    dispatchAllActiveUserTicks();
  };

  if (Date.now() - lastExternalCandleRefreshAt >= 60000) {
    lastExternalCandleRefreshAt = Date.now();
    await ensureGlobalCandles('5m', true).catch(() => {});
  }

  try {
    const res = await fetch('https://api.binance.com/api/v3/ticker/bookTicker?symbol=BTCUSDT', {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) {
      const row = (await res.json()) as { bidPrice?: string; askPrice?: string };
      const b = Number(row.bidPrice);
      const a = Number(row.askPrice);
      if (Number.isFinite(b) && Number.isFinite(a) && b > 0 && a > 0) {
        applyQuoteUpdate(b, a, 'binance', 0.4);
        return;
      }
    }
  } catch {
    // try Coinbase next
  }

  try {
    const cbRes = await fetch('https://api.exchange.coinbase.com/products/BTC-USD/ticker', {
      headers: { 'User-Agent': 'BTCUSDm-Bot/1.0' },
      signal: AbortSignal.timeout(2500),
    });
    if (cbRes.ok) {
      const row = (await cbRes.json()) as { bid?: string; ask?: string; price?: string };
      const b = Number(row.bid || row.price);
      const a = Number(row.ask || row.price);
      if (Number.isFinite(b) && Number.isFinite(a) && b > 0 && a > 0) {
        applyQuoteUpdate(b, Math.max(b + 0.5, a), 'coinbase', 0.35);
        return;
      }
    }
  } catch {
    // try Kraken next
  }

  try {
    const krRes = await fetch('https://api.kraken.com/0/public/Ticker?pair=XBTUSD', {
      signal: AbortSignal.timeout(2500),
    });
    if (krRes.ok) {
      const payload = (await krRes.json()) as {
        error?: string[];
        result?: Record<string, { b?: string[]; a?: string[] }>;
      };
      const pairKey = payload?.result ? Object.keys(payload.result)[0] : undefined;
      const ticker = pairKey ? payload.result?.[pairKey] : undefined;
      const b = Number(ticker?.b?.[0]);
      const a = Number(ticker?.a?.[0]);
      if (Number.isFinite(b) && Number.isFinite(a) && b > 0 && a > 0) {
        applyQuoteUpdate(b, Math.max(b + 0.5, a), 'kraken', 0.3);
        return;
      }
    }
  } catch {
    // fall through
  }

  if (Date.now() - quoteState.lastTickAt >= 5000) {
    const base = quoteState.livePrice > 1000 ? quoteState.livePrice : 60500;
    const tSec = Date.now() / 1000;
    const waveDrift = Math.sin(tSec / 90) * 14 + Math.cos(tSec / 23) * 9;
    const randImpulse = (Math.random() - 0.5) * 28;
    const stepMove = Number((waveDrift * 0.25 + randImpulse).toFixed(2));
    const nextMid = Number(Math.max(1000, base + stepMove).toFixed(2));
    applyQuoteUpdate(nextMid - 0.5, nextMid + 0.5, 'simulated-stream', 0.5);
  }
}

// ============================================================================
// Express Request Augmentation & Auth Middlewares
// ============================================================================
interface AuthenticatedRequest extends Request {
  userSession?: UserSession;
  userRecord?: UserRecord;
  userRuntime?: UserBotRuntime;
}

function getReqRuntime(req: Request): UserBotRuntime {
  const rt = (req as AuthenticatedRequest).userRuntime;
  if (!rt) {
    throw new Error('User runtime not resolved on authenticated request.');
  }
  return rt;
}

function requireUserSession(req: Request, res: Response, next: NextFunction): void {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({
      error: 'Sesi tidak ditemukan atau telah kedaluwarsa. Silakan login terlebih dahulu.',
      sessionRequired: true,
    });
    return;
  }
  const user = usersIndex.find((u) => u.id === session.userId);
  if (!user) {
    activeUserSessions.delete(session.tokenHash);
    saveSessionsStore();
    res.status(401).json({
      error: 'Akun pengguna tidak ditemukan. Silakan login ulang.',
      sessionRequired: true,
    });
    return;
  }
  const rt = ensureUserRuntime(user.id);
  const areq = req as AuthenticatedRequest;
  areq.userSession = session;
  areq.userRecord = user;
  areq.userRuntime = rt;
  next();
}

function requireAdminRole(req: Request, res: Response, next: NextFunction): void {
  const user = (req as AuthenticatedRequest).userRecord;
  if (!user || user.role !== 'admin') {
    res.status(403).json({
      error: 'Hanya akun Admin utama yang diizinkan mempublikasikan pembaruan global.',
    });
    return;
  }
  next();
}

function requirePinUnlocked(req: Request, res: Response, next: NextFunction): void {
  const areq = req as AuthenticatedRequest;
  const rt = areq.userRuntime;
  const session = areq.userSession;
  if (!rt || !session) {
    res.status(401).json({ error: 'Sesi user tidak valid.', sessionRequired: true });
    return;
  }
  if (isUserPinLockEnabled(rt) && !session.pinUnlocked) {
    res.status(401).json({
      error: 'Aplikasi terkunci. Masukkan PIN akses terlebih dahulu.',
      locked: true,
      pinLocked: true,
    });
    return;
  }
  next();
}

function getPinStatusForSession(
  rt: UserBotRuntime,
  session: UserSession
): { lockEnabled: boolean; authenticated: boolean; usingEnvPasscode: boolean } {
  const lockEnabled = isUserPinLockEnabled(rt);
  return {
    lockEnabled,
    authenticated: !lockEnabled || session.pinUnlocked,
    usingEnvPasscode: false,
  };
}

function resolveMt5OwnerRuntime(token: string): UserBotRuntime | null {
  const clean = token.trim();
  if (!clean) return null;
  let userId = mt5TokenIndex.get(clean);
  if (!userId) {
    // Fallback scan users in case token changed on disk
    for (const u of usersIndex) {
      const rt = userRuntimes.get(u.id);
      if (rt && rt.state.mt5.token === clean) {
        mt5TokenIndex.set(clean, u.id);
        userId = u.id;
        break;
      }
    }
  }
  if (!userId) return null;
  const rt = ensureUserRuntime(userId);
  if (rt.state.mt5.token !== clean) return null;
  return rt;
}

// ============================================================================
// Server Startup
// ============================================================================
async function startServer() {
  ensureDir(DATA_DIR);
  ensureDir(USERS_DIR);
  preloadActiveUserRuntimes();

  await Promise.all(ALL_TIMEFRAMES.map((tf) => ensureGlobalCandles(tf, false)));
  startBinanceWebSocket();
  for (const rt of userRuntimes.values()) {
    await processUserTickAndBroadcast(rt);
  }

  setInterval(() => {
    pollRestTickerFallback()
      .then(async () => {
        const now = Date.now();
        for (const rt of userRuntimes.values()) {
          if (shouldTickRuntime(rt) && now - rt.lastBroadcastAt >= 950) {
            await processUserTickAndBroadcast(rt);
          }
        }
      })
      .catch(() => {});
  }, 1000);

  // Periodic cleanup for expired sessions & rate limit buckets
  setInterval(() => {
    const now = Date.now();
    let expiredRemoved = false;
    for (const [tokHash, sess] of activeUserSessions.entries()) {
      if (now > sess.expiresAt) {
        activeUserSessions.delete(tokHash);
        expiredRemoved = true;
      }
    }
    if (expiredRemoved) {
      saveSessionsStore();
    }
    saveRateLimits();
  }, 5 * 60 * 1000);

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      symbol: 'BTCUSDm',
      price: quoteState.livePrice,
      bid: quoteState.liveBid,
      ask: quoteState.liveAsk,
      exchangeTimeMs: quoteState.exchangeTimeMs,
      tickCount: quoteState.tickCount,
      wsConnected,
      source: quoteState.marketSource,
      registeredUsers: usersIndex.length,
      appBuildId: APP_BUILD_ID,
      latestUpdateRev: globalUpdatesStore.latestRevision,
    });
  });

  // ==========================================================================
  // Multi-User Authentication (Register / Login / Session / Logout)
  // ==========================================================================
  app.get('/api/auth/session', (req, res) => {
    const session = getAuthenticatedSession(req);
    const hasLegacyData = hasLegacySingleUserData();
    const needsBootstrap = usersIndex.length === 0;
    if (!session) {
      res.json({
        authenticated: false,
        user: null,
        needsBootstrap,
        hasLegacyData,
        pinLock: {
          lockEnabled: false,
          authenticated: true,
          usingEnvPasscode: false,
        },
      });
      return;
    }
    const user = usersIndex.find((u) => u.id === session.userId);
    if (!user) {
      activeUserSessions.delete(session.tokenHash);
      saveSessionsStore();
      res.json({
        authenticated: false,
        user: null,
        needsBootstrap,
        hasLegacyData,
        pinLock: {
          lockEnabled: false,
          authenticated: true,
          usingEnvPasscode: false,
        },
      });
      return;
    }
    const rt = ensureUserRuntime(user.id);
    res.json({
      authenticated: true,
      user: toPublicUser(user),
      needsBootstrap: false,
      hasLegacyData: false,
      pinLock: getPinStatusForSession(rt, session),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const clientIp = req.ip || 'local';
    const rlKey = `reg:${clientIp}`;
    const rlCheck = isRateLimited(rlKey, 12);
    if (rlCheck.limited) {
      res.status(429).json({
        error: `Terlalu banyak percobaan pendaftaran. Coba lagi dalam ${rlCheck.retryAfterSec} detik.`,
      });
      return;
    }

    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawDisplayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const claimLegacyData = Boolean(req.body?.claimLegacyData);

    if (!USERNAME_RE.test(rawUsername)) {
      recordFailedRateAttempt(rlKey, 15 * 60 * 1000);
      res.status(400).json({
        error: 'Username harus 3–32 karakter dan hanya boleh huruf, angka, titik, garis bawah (_), atau strip (-).',
      });
      return;
    }
    if (rawEmail && !EMAIL_RE.test(rawEmail)) {
      recordFailedRateAttempt(rlKey, 15 * 60 * 1000);
      res.status(400).json({ error: 'Format alamat email tidak valid.' });
      return;
    }
    const displayName = rawDisplayName || rawUsername;
    if (displayName.length < 2 || displayName.length > 48) {
      recordFailedRateAttempt(rlKey, 15 * 60 * 1000);
      res.status(400).json({ error: 'Nama tampilan harus antara 2 sampai 48 karakter.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      recordFailedRateAttempt(rlKey, 15 * 60 * 1000);
      res.status(400).json({ error: 'Password minimal 6 karakter (maks 128 karakter).' });
      return;
    }

    const normalizedUsername = rawUsername.toLowerCase();
    if (usersIndex.some((u) => u.normalizedUsername === normalizedUsername)) {
      recordFailedRateAttempt(rlKey, 15 * 60 * 1000);
      res.status(409).json({ error: 'Username sudah terdaftar. Gunakan username lain atau silakan login.' });
      return;
    }
    if (rawEmail && usersIndex.some((u) => u.email && u.email === rawEmail)) {
      recordFailedRateAttempt(rlKey, 15 * 60 * 1000);
      res.status(409).json({ error: 'Email sudah digunakan oleh akun lain.' });
      return;
    }

    const isFirstUser = usersIndex.length === 0;
    const userId = crypto.randomUUID();
    const { salt, hash } = hashSecretWithSalt(password);
    let mt5Token = 'exness-' + crypto.randomBytes(8).toString('hex');

    const newUser: UserRecord = {
      id: userId,
      username: rawUsername,
      normalizedUsername,
      displayName,
      email: rawEmail || undefined,
      role: isFirstUser ? 'admin' : 'user',
      passwordSalt: salt,
      passwordHash: hash,
      mt5Token,
      createdAt: Date.now(),
    };

    usersIndex.push(newUser);
    saveUsersIndex();

    if (isFirstUser && claimLegacyData && hasLegacySingleUserData()) {
      const claimedToken = copyLegacyDataToFirstUser(userId);
      if (claimedToken) {
        mt5Token = claimedToken;
        newUser.mt5Token = claimedToken;
        saveUsersIndex();
      }
    }

    const rt = ensureUserRuntime(userId);
    mt5TokenIndex.set(rt.state.mt5.token, userId);

    const sessionToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(sessionToken);
    const session: UserSession = {
      tokenHash,
      userId,
      expiresAt: Date.now() + USER_SESSION_TTL_MS,
      pinUnlocked: !isUserPinLockEnabled(rt),
    };
    activeUserSessions.set(tokenHash, session);
    saveSessionsStore();

    res.status(201).json({
      ok: true,
      token: sessionToken,
      user: toPublicUser(newUser),
      pinLock: getPinStatusForSession(rt, session),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const clientIp = req.ip || 'local';
    const rawLogin = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rlKey = `login:${clientIp}:${rawLogin || 'anon'}`;

    const rlCheck = isRateLimited(rlKey, 8);
    if (rlCheck.limited) {
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Tunggu ${rlCheck.retryAfterSec} detik.`,
      });
      return;
    }

    if (!rawLogin || !password) {
      res.status(400).json({ error: 'Masukkan username/email dan password.' });
      return;
    }

    const user = usersIndex.find(
      (u) => u.normalizedUsername === rawLogin || (u.email && u.email === rawLogin)
    );
    if (!user || !verifyHashedSecret(password, user.passwordSalt, user.passwordHash)) {
      recordFailedRateAttempt(rlKey, 60 * 1000);
      res.status(401).json({ error: 'Username/email atau password salah.' });
      return;
    }

    clearRateLimit(rlKey);
    const rt = ensureUserRuntime(user.id);
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(sessionToken);
    const session: UserSession = {
      tokenHash,
      userId: user.id,
      expiresAt: Date.now() + USER_SESSION_TTL_MS,
      pinUnlocked: !isUserPinLockEnabled(rt),
    };
    activeUserSessions.set(tokenHash, session);
    saveSessionsStore();

    res.json({
      ok: true,
      token: sessionToken,
      user: toPublicUser(user),
      pinLock: getPinStatusForSession(rt, session),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      const tokenHash = hashSessionToken(token);
      const session = activeUserSessions.get(tokenHash);
      if (session) {
        const rt = userRuntimes.get(session.userId);
        if (rt) {
          for (const [cid, client] of rt.sseClients.entries()) {
            if (client.sessionTokenHash === tokenHash) {
              try {
                client.res.end();
              } catch {
                // ignore
              }
              rt.sseClients.delete(cid);
            }
          }
        }
        activeUserSessions.delete(tokenHash);
        saveSessionsStore();
      }
    }
    res.json({ ok: true });
  });

  // ==========================================================================
  // Per-User PIN Access Lock Endpoints
  // ==========================================================================
  app.get('/api/auth/status', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const session = (req as AuthenticatedRequest).userSession!;
    res.json(getPinStatusForSession(rt, session));
  });

  app.post('/api/auth/unlock', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const session = (req as AuthenticatedRequest).userSession!;
    const clientIp = req.ip || 'local';
    const rlKey = `pin:${rt.userId}:${clientIp}`;
    const rlCheck = isRateLimited(rlKey, 8);
    if (rlCheck.limited) {
      res.status(429).json({
        error: `Terlalu banyak percobaan PIN salah. Tunggu ${rlCheck.retryAfterSec} detik.`,
      });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!isUserPinLockEnabled(rt)) {
      session.pinUnlocked = true;
      saveSessionsStore();
      res.json({ ok: true, lockEnabled: false, authenticated: true });
      return;
    }

    if (!passcode || !verifyUserPasscode(rt, passcode)) {
      recordFailedRateAttempt(rlKey, 60 * 1000);
      res.status(401).json({ error: 'PIN akses salah.', pinLocked: true });
      return;
    }

    clearRateLimit(rlKey);
    session.pinUnlocked = true;
    saveSessionsStore();
    res.json({ ok: true, lockEnabled: true, authenticated: true });
  });

  app.post('/api/auth/lock', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const session = (req as AuthenticatedRequest).userSession!;
    if (isUserPinLockEnabled(rt)) {
      session.pinUnlocked = false;
      saveSessionsStore();
    }
    res.json({ ok: true, ...getPinStatusForSession(rt, session) });
  });

  app.post('/api/auth/setup', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const session = (req as AuthenticatedRequest).userSession!;

    const currentlyLocked = isUserPinLockEnabled(rt);
    if (currentlyLocked) {
      const currentPasscode = typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode : '';
      if (!session.pinUnlocked || (currentPasscode && !verifyUserPasscode(rt, currentPasscode))) {
        res.status(401).json({ error: 'Verifikasi PIN saat ini diperlukan untuk mengubah pengaturan keamanan.', pinLocked: true });
        return;
      }
      if (!currentPasscode) {
        res.status(400).json({ error: 'Masukkan PIN saat ini untuk konfirmasi.' });
        return;
      }
    }

    const action = req.body?.action === 'DISABLE' ? 'DISABLE' : 'SET';
    if (action === 'DISABLE') {
      rt.authStore = { salt: '', hash: '', v: 2 };
      saveUserPinAuthStore(rt);
      session.pinUnlocked = true;
      saveSessionsStore();
      res.json({ ok: true, lockEnabled: false, authenticated: true });
      return;
    }

    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';
    if (newPasscode.length < 4 || newPasscode.length > 64) {
      res.status(400).json({ error: 'PIN baru harus 4 sampai 64 karakter.' });
      return;
    }

    const { salt, hash } = hashSecretWithSalt(newPasscode);
    rt.authStore = { salt, hash, v: 2 };
    saveUserPinAuthStore(rt);
    // Re-lock other active sessions for this user, keep current session unlocked
    for (const s of activeUserSessions.values()) {
      if (s.userId === rt.userId && s.tokenHash !== session.tokenHash) {
        s.pinUnlocked = false;
      }
    }
    session.pinUnlocked = true;
    saveSessionsStore();
    res.json({ ok: true, lockEnabled: true, authenticated: true });
  });

  // ==========================================================================
  // Authenticated User-Scoped SSE, Market, Radar & Backtest Endpoints
  // ==========================================================================
  app.get('/api/stream', requireUserSession, async (req, res) => {
    const rt = getReqRuntime(req);
    const session = (req as AuthenticatedRequest).userSession!;
    const tf = normalizeTimeframe(req.query?.timeframe ?? rt.state.config.timeframe);
    await ensureCandlesForRuntime(rt, tf, false);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const id = crypto.randomUUID();
    rt.sseClients.set(id, { id, sessionTokenHash: session.tokenHash, res, timeframe: tf });

    rt.state.mt5.liveFeedActive = isMt5FeedFresh(rt);
    rt.state.mt5.liveSymbol = 'BTCUSDm';
    const analysis = buildAnalysisForTimeframe(rt, tf);
    const latestUpdate = globalUpdatesStore.history[globalUpdatesStore.history.length - 1] ?? null;
    const snapshot = JSON.stringify({
      state: getSanitizedState(rt),
      timeframe: tf,
      candles: getEffectiveCandles(rt, tf),
      analysis,
      appBuildId: APP_BUILD_ID,
      latestUpdateRev: globalUpdatesStore.latestRevision,
      latestUpdateTitle: latestUpdate?.title,
      latestUpdateNote: latestUpdate?.note,
      latestUpdateAt: latestUpdate?.publishedAt,
    });
    res.write(`event: snapshot\ndata: ${snapshot}\n\n`);

    const keepaliveTimer = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepaliveTimer);
        rt.sseClients.delete(id);
      }
    }, 15000);

    res.on('close', () => {
      clearInterval(keepaliveTimer);
      rt.sseClients.delete(id);
    });
  });

  app.get('/api/state', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    if (syncMt5ConnectionExpiry(rt)) {
      saveUserState(rt);
    }
    res.json(getSanitizedState(rt));
  });

  const handleMarketRequest = async (req: Request, res: Response) => {
    const rt = getReqRuntime(req);
    const validTf = normalizeTimeframe(req.query?.timeframe ?? rt.state.config.timeframe);
    const candles = await ensureCandlesForRuntime(rt, validTf, false);
    const analysis = buildAnalysisForTimeframe(rt, validTf);
    rt.lastLatestAnalysis = analysis;

    res.json({
      symbol: 'BTCUSDm',
      timeframe: validTf,
      candles,
      analysis,
    });
  };

  app.get('/api/market/btcusd', requireUserSession, handleMarketRequest);
  app.get('/api/market/live', requireUserSession, handleMarketRequest);

  app.get('/api/market/radar', requireUserSession, async (req, res) => {
    const rt = getReqRuntime(req);
    await Promise.all(ALL_TIMEFRAMES.map((tf) => ensureCandlesForRuntime(rt, tf, false)));

    const items: RadarTimeframeSummary[] = SUPPORTED_TIMEFRAMES.map((meta) => {
      const candles = getEffectiveCandles(rt, meta.value);
      const a = buildAnalysisForTimeframe(rt, meta.value);
      return {
        timeframe: meta.value,
        label: meta.label,
        candleCount: candles.length,
        price: a.price,
        signal: a.signal,
        trendBias: a.trendBias,
        htfTrendBias: a.htfTrendBias ?? 'NEUTRAL',
        volumeRegime: a.volumeRegime,
        activePatternName: a.activePattern?.patternName ?? null,
        activePatternPhase: a.activePattern?.phase ?? null,
        activePatternDirection: a.activePattern?.direction ?? null,
        confidenceScore: a.activePattern?.confidenceScore ?? 0,
        confluenceCount: a.activePattern?.confluenceCount ?? 0,
        triggerPrice: a.activePattern?.triggerPrice ?? null,
        conflictNote: a.conflictNote ?? null,
        detectedCount: a.detectedPatterns.length,
      };
    });

    res.json({
      symbol: 'BTCUSDm',
      updatedAt: Date.now(),
      items,
    });
  });

  app.get('/api/trade/candles', requireUserSession, async (req, res) => {
    const rt = getReqRuntime(req);
    const validTf = normalizeTimeframe(req.query?.timeframe ?? rt.state.config.timeframe);
    const step = getTimeframeSeconds(validTf);
    const startSec = Number(req.query?.start);
    const endSec = Number(req.query?.end);
    const fallbackCandles = await ensureCandlesForRuntime(rt, validTf, false);

    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec <= 0 || endSec <= 0) {
      res.json({ timeframe: validTf, candles: fallbackCandles });
      return;
    }

    const fromMs = Math.max(0, (startSec - 45 * step) * 1000);
    const toMs = (endSec + 18 * step) * 1000;

    if (
      fallbackCandles.length > 0 &&
      fallbackCandles[0].time * 1000 <= fromMs &&
      fallbackCandles[fallbackCandles.length - 1].time * 1000 >= toMs - step * 2000
    ) {
      const sliced = fallbackCandles.filter(
        (c) => c.time >= Math.floor(fromMs / 1000) && c.time <= Math.ceil(toMs / 1000)
      );
      if (sliced.length >= 15) {
        res.json({ timeframe: validTf, candles: sliced });
        return;
      }
    }

    try {
      const url = `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${validTf}&startTime=${Math.floor(fromMs)}&endTime=${Math.ceil(toMs)}&limit=500`;
      const kRes = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (kRes.ok) {
        const rows = (await kRes.json()) as unknown[][];
        if (Array.isArray(rows) && rows.length > 0) {
          const candles: Candle[] = rows.map((r) => ({
            time: Math.floor(Number(r[0]) / 1000),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
          }));
          res.json({ timeframe: validTf, candles });
          return;
        }
      }
    } catch {
      // try Kraken historical fallback below
    }

    try {
      const krInterval = getKrakenIntervalMinutes(validTf);
      const sinceSec = Math.floor(fromMs / 1000);
      const krRes = await fetch(
        `https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${krInterval}&since=${sinceSec}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (krRes.ok) {
        const payload = (await krRes.json()) as { result?: Record<string, unknown> };
        const pairKey = payload?.result ? Object.keys(payload.result).find((k) => k !== 'last') : undefined;
        const rows = pairKey ? (payload.result?.[pairKey] as unknown[][]) : [];
        if (Array.isArray(rows) && rows.length > 0) {
          const candles: Candle[] = rows
            .map((r) => ({
              time: Number(r[0]),
              open: Number(r[1]),
              high: Number(r[2]),
              low: Number(r[3]),
              close: Number(r[4]),
              volume: Number(r[6] ?? 1),
            }))
            .filter((c) => c.time >= sinceSec && c.time <= Math.ceil(toMs / 1000));
          if (candles.length >= 10) {
            res.json({ timeframe: validTf, candles });
            return;
          }
        }
      }
    } catch {
      // fall through
    }

    res.json({ timeframe: validTf, candles: fallbackCandles });
  });

  app.get('/api/backtest', requireUserSession, async (req, res) => {
    const rt = getReqRuntime(req);
    const validTf = normalizeTimeframe(req.query?.timeframe ?? rt.state.config.timeframe);
    const rawBars = Number(req.query?.bars);
    const requestedBars =
      Number.isFinite(rawBars) && rawBars >= 500 && rawBars <= 5000
        ? Math.round(rawBars)
        : 3000;

    let candles: Candle[] = [];
    let btSource = 'cached-candles';

    const mt5Candles = rt.mt5RealFeed.candles[validTf];
    if (isMt5FeedFresh(rt) && mt5Candles.length >= requestedBars) {
      candles = mt5Candles.slice(-requestedBars);
      btSource = `mt5-real-BTCUSDm-${candles.length}`;
    } else {
      try {
        const collected: Candle[] = [];
        let endTimeMs: number | undefined = undefined;
        const maxChunks = Math.ceil(requestedBars / 1000);
        for (let chunk = 0; chunk < maxChunks && collected.length < requestedBars; chunk++) {
          const limit = Math.min(1000, requestedBars - collected.length);
          const url = endTimeMs
            ? `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${validTf}&limit=${limit}&endTime=${endTimeMs}`
            : `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${validTf}&limit=${limit}`;
          const btRes = await fetch(url, { signal: AbortSignal.timeout(4500) });
          if (!btRes.ok) break;
          const rows = (await btRes.json()) as unknown[][];
          if (!Array.isArray(rows) || rows.length === 0) break;
          const batch: Candle[] = rows.map((r) => ({
            time: Math.floor(Number(r[0]) / 1000),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
          }));
          collected.unshift(...batch);
          const earliestMs = Number(rows[0][0]);
          if (!Number.isFinite(earliestMs)) break;
          endTimeMs = earliestMs - 1;
          if (rows.length < limit) break;
        }
        if (collected.length >= 60) {
          const dedup = new Map<number, Candle>();
          for (const c of collected) dedup.set(c.time, c);
          candles = Array.from(dedup.values())
            .sort((a, b) => a.time - b.time)
            .slice(-requestedBars);
          btSource = `btcusdt-${validTf}-historical-${candles.length}`;
        }
      } catch {
        // try Kraken OHLC fallback below
      }
    }

    if (candles.length < 60) {
      const krExt = await fetchExternalCandles(validTf, Math.min(720, requestedBars));
      if (krExt && krExt.candles.length >= 60) {
        candles = krExt.candles;
        btSource = `${krExt.source}-${validTf}-${candles.length}`;
      }
    }

    if (candles.length === 0) {
      candles = await ensureCandlesForRuntime(rt, validTf, false);
      btSource = candleCache[validTf].source;
    }

    const result = runBacktest(
      candles,
      { ...rt.state.config, symbol: 'BTCUSDm', timeframe: validTf },
      getActiveBalanceUsd(rt),
      btSource
    );
    res.json(result);
  });

  // ==========================================================================
  // Protected Mutating Routes (Require User Session + PIN Unlock if enabled)
  // ==========================================================================
  app.post('/api/bot/toggle', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    const desired = typeof req.body?.running === 'boolean' ? req.body.running : !rt.state.botRunning;
    rt.state.botRunning = desired;
    if (!desired && rt.pendingTimer) {
      clearTimeout(rt.pendingTimer);
      rt.pendingTimer = null;
    }
    const eff = getEffectiveConfig(rt.state.config);
    rt.state.lastActionNote = desired
      ? `Bot ${eff.symbol} (${eff.timeframe.toUpperCase()}) aktif: Scanner ${eff.enabledPatterns.length} Pola PDF · ${eff.lotMode === 'RANDOM' ? `Lot Random ${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}` : `Risiko ${eff.riskPercentPerTrade}%`}.`
      : 'Bot DIHENTIKAN oleh pengguna — tidak ada entry baru yang akan dibuka.';
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    if (desired) {
      void processUserTickAndBroadcast(rt);
    }
    res.json({ botRunning: rt.state.botRunning, lastActionNote: rt.state.lastActionNote });
  });

  app.post('/api/bot/config', requireUserSession, requirePinUnlocked, async (req, res) => {
    const rt = getReqRuntime(req);
    const body = req.body as Partial<BotConfig> & { applySymbolDefaults?: boolean };
    const cfg = rt.state.config;
    cfg.symbol = 'BTCUSDm';
    const prevTf = cfg.timeframe;

    if (body.applySymbolDefaults) {
      Object.assign(cfg, getSymbolPresetDefaults());
      cfg.timeframe = '5m';
    }
    if (body.timeframe === '1m' || body.timeframe === '5m' || body.timeframe === '15m' || body.timeframe === '1h') {
      cfg.timeframe = body.timeframe;
    }
    if (Array.isArray(body.enabledPatterns)) {
      const filtered = body.enabledPatterns.filter((p): p is PatternId => ALL_PATTERN_IDS.includes(p));
      if (filtered.length === 0) {
        res.status(400).json({ error: `Pilih minimal 1 pola dari daftar ${ALL_PATTERN_IDS.length} pola PDF.` });
        return;
      }
      cfg.enabledPatterns = Array.from(new Set(filtered));
    }
    if (typeof body.patternWindowBars === 'number' && Number.isFinite(body.patternWindowBars) && body.patternWindowBars >= 24 && body.patternWindowBars <= 120) {
      cfg.patternWindowBars = Math.round(body.patternWindowBars);
    }
    if (typeof body.pivotLookback === 'number' && Number.isFinite(body.pivotLookback) && body.pivotLookback >= 1 && body.pivotLookback <= 5) {
      cfg.pivotLookback = Math.round(body.pivotLookback);
    }
    if (typeof body.requireCandleClose === 'boolean') cfg.requireCandleClose = body.requireCandleClose;
    if (typeof body.useVolumeFilter === 'boolean') cfg.useVolumeFilter = body.useVolumeFilter;
    if (typeof body.htfConfirmationEnabled === 'boolean') cfg.htfConfirmationEnabled = body.htfConfirmationEnabled;
    if (typeof body.slBufferUsd === 'number' && Number.isFinite(body.slBufferUsd) && body.slBufferUsd >= 0.5 && body.slBufferUsd <= 50) {
      cfg.slBufferUsd = Number(body.slBufferUsd.toFixed(2));
    }
    if (typeof body.fallbackRiskReward === 'number' && Number.isFinite(body.fallbackRiskReward) && body.fallbackRiskReward >= 1 && body.fallbackRiskReward <= 5) {
      cfg.fallbackRiskReward = Number(body.fallbackRiskReward.toFixed(2));
    }
    if (typeof body.riskPercentPerTrade === 'number' && Number.isFinite(body.riskPercentPerTrade) && body.riskPercentPerTrade >= 0.1 && body.riskPercentPerTrade <= 10) {
      cfg.riskPercentPerTrade = Number(body.riskPercentPerTrade.toFixed(2));
    }
    if (typeof body.enforceDailyLimit === 'boolean') cfg.enforceDailyLimit = body.enforceDailyLimit;
    if (typeof body.maxTradesPerDay === 'number' && Number.isFinite(body.maxTradesPerDay) && body.maxTradesPerDay >= 1 && body.maxTradesPerDay <= 20) {
      cfg.maxTradesPerDay = Math.round(body.maxTradesPerDay);
    }
    if (typeof body.tradingTimezone === 'string' && body.tradingTimezone.trim()) {
      cfg.tradingTimezone = body.tradingTimezone.trim();
    }
    if (typeof body.enforceMaxOpenPositions === 'boolean') cfg.enforceMaxOpenPositions = body.enforceMaxOpenPositions;
    if (body.maxOpenPositions !== undefined) {
      const parsedMax = Number(body.maxOpenPositions);
      if (!Number.isFinite(parsedMax) || parsedMax < 1 || parsedMax > 20) {
        res.status(400).json({ error: 'Maksimal posisi aktif harus di antara 1 sampai 20.' });
        return;
      }
      cfg.maxOpenPositions = Math.round(parsedMax);
    }
    if (typeof body.maxSpreadUsd === 'number' && body.maxSpreadUsd >= 0.2 && body.maxSpreadUsd <= 100) {
      cfg.maxSpreadUsd = Number(body.maxSpreadUsd.toFixed(2));
    }
    if (typeof body.simulatedSpreadUsd === 'number' && body.simulatedSpreadUsd >= 0 && body.simulatedSpreadUsd <= 40) {
      cfg.simulatedSpreadUsd = Number(body.simulatedSpreadUsd.toFixed(2));
    }
    if (typeof body.commissionPerLotUsd === 'number' && Number.isFinite(body.commissionPerLotUsd) && body.commissionPerLotUsd >= 0 && body.commissionPerLotUsd <= 50) {
      cfg.commissionPerLotUsd = Number(body.commissionPerLotUsd.toFixed(2));
    }
    if (typeof body.slippageUsd === 'number' && Number.isFinite(body.slippageUsd) && body.slippageUsd >= 0 && body.slippageUsd <= 30) {
      cfg.slippageUsd = Number(body.slippageUsd.toFixed(2));
    }
    if (body.lotSize !== undefined) {
      const parsedLot = Number(body.lotSize);
      if (Number.isFinite(parsedLot) && parsedLot >= 0.01 && parsedLot <= 100) {
        cfg.lotSize = Number(parsedLot.toFixed(2));
      }
    }
    if (body.lotMode === 'RANDOM' || body.lotMode === 'RISK_PCT') cfg.lotMode = body.lotMode;
    if (body.randomLotMin !== undefined) {
      const parsedMin = Number(body.randomLotMin);
      if (!Number.isFinite(parsedMin) || parsedMin < 0.01 || parsedMin > 100) {
        res.status(400).json({ error: 'Lot Random Min harus di antara 0.01 sampai 100.' });
        return;
      }
      cfg.randomLotMin = Number(parsedMin.toFixed(2));
    }
    if (body.randomLotMax !== undefined) {
      const parsedMax = Number(body.randomLotMax);
      if (!Number.isFinite(parsedMax) || parsedMax < 0.01 || parsedMax > 100) {
        res.status(400).json({ error: 'Lot Random Max harus di antara 0.01 sampai 100.' });
        return;
      }
      cfg.randomLotMax = Number(parsedMax.toFixed(2));
    }
    if ((cfg.randomLotMin ?? 0.3) > (cfg.randomLotMax ?? 1)) {
      cfg.randomLotMax = cfg.randomLotMin;
    }

    // Signal Quality Filters
    if (
      typeof body.minConfidenceScore === 'number' &&
      Number.isFinite(body.minConfidenceScore) &&
      body.minConfidenceScore >= 35 &&
      body.minConfidenceScore <= 95
    ) {
      cfg.minConfidenceScore = Math.round(body.minConfidenceScore);
    }
    if (
      typeof body.minRiskReward === 'number' &&
      Number.isFinite(body.minRiskReward) &&
      body.minRiskReward >= 0.5 &&
      body.minRiskReward <= 5
    ) {
      cfg.minRiskReward = Number(body.minRiskReward.toFixed(2));
    }

    // Advanced Position Management & Circuit Breakers & Session
    if (typeof body.autoBreakevenEnabled === 'boolean') cfg.autoBreakevenEnabled = body.autoBreakevenEnabled;
    if (typeof body.breakevenTriggerRr === 'number' && Number.isFinite(body.breakevenTriggerRr) && body.breakevenTriggerRr >= 0.5 && body.breakevenTriggerRr <= 5) {
      cfg.breakevenTriggerRr = Number(body.breakevenTriggerRr.toFixed(2));
    }
    if (typeof body.trailingStopEnabled === 'boolean') cfg.trailingStopEnabled = body.trailingStopEnabled;
    if (typeof body.trailingAtrMultiplier === 'number' && Number.isFinite(body.trailingAtrMultiplier) && body.trailingAtrMultiplier >= 0.5 && body.trailingAtrMultiplier <= 5) {
      cfg.trailingAtrMultiplier = Number(body.trailingAtrMultiplier.toFixed(2));
    }
    if (typeof body.partialTpEnabled === 'boolean') cfg.partialTpEnabled = body.partialTpEnabled;
    if (typeof body.partialTpRr === 'number' && Number.isFinite(body.partialTpRr) && body.partialTpRr >= 0.5 && body.partialTpRr <= 5) {
      cfg.partialTpRr = Number(body.partialTpRr.toFixed(2));
    }
    if (typeof body.enforceDailyLossLimit === 'boolean') cfg.enforceDailyLossLimit = body.enforceDailyLossLimit;
    if (typeof body.maxDailyLossUsd === 'number' && Number.isFinite(body.maxDailyLossUsd) && body.maxDailyLossUsd >= 10 && body.maxDailyLossUsd <= 50000) {
      cfg.maxDailyLossUsd = Number(body.maxDailyLossUsd.toFixed(2));
    }
    if (typeof body.enforceConsecutiveLossStop === 'boolean') cfg.enforceConsecutiveLossStop = body.enforceConsecutiveLossStop;
    if (typeof body.maxConsecutiveLosses === 'number' && Number.isFinite(body.maxConsecutiveLosses) && body.maxConsecutiveLosses >= 1 && body.maxConsecutiveLosses <= 15) {
      cfg.maxConsecutiveLosses = Math.round(body.maxConsecutiveLosses);
    }
    if (typeof body.sessionFilterEnabled === 'boolean') cfg.sessionFilterEnabled = body.sessionFilterEnabled;
    if (typeof body.sessionStartHour === 'number' && Number.isFinite(body.sessionStartHour) && body.sessionStartHour >= 0 && body.sessionStartHour <= 23) {
      cfg.sessionStartHour = Math.round(body.sessionStartHour);
    }
    if (typeof body.sessionEndHour === 'number' && Number.isFinite(body.sessionEndHour) && body.sessionEndHour >= 0 && body.sessionEndHour <= 23) {
      cfg.sessionEndHour = Math.round(body.sessionEndHour);
    }
    if (typeof body.useDistanceTpEnabled === 'boolean') cfg.useDistanceTpEnabled = body.useDistanceTpEnabled;
    if (typeof body.tpDistanceUsd === 'number' && Number.isFinite(body.tpDistanceUsd) && body.tpDistanceUsd >= 1 && body.tpDistanceUsd <= 5000) {
      cfg.tpDistanceUsd = Number(body.tpDistanceUsd.toFixed(2));
    }
    if (typeof body.useDistanceSlEnabled === 'boolean') cfg.useDistanceSlEnabled = body.useDistanceSlEnabled;
    if (typeof body.slDistanceUsd === 'number' && Number.isFinite(body.slDistanceUsd) && body.slDistanceUsd >= 1 && body.slDistanceUsd <= 5000) {
      cfg.slDistanceUsd = Number(body.slDistanceUsd.toFixed(2));
    }

    if (cfg.timeframe !== prevTf) {
      await ensureCandlesForRuntime(rt, cfg.timeframe, false);
    }

    const eff = getEffectiveConfig(cfg);
    const limitLabel =
      !eff.enforceDailyLimit && !eff.enforceMaxOpenPositions
        ? 'Mode Jalan Terus'
        : `Harian: ${eff.enforceDailyLimit ? `${eff.maxTradesPerDay}/hari` : '∞'} · Posisi: ${eff.enforceMaxOpenPositions ? eff.maxOpenPositions : '∞'}`;
    const lotDesc =
      eff.lotMode === 'RANDOM'
        ? `Lot Random ${Number(eff.randomLotMin ?? 0.3).toFixed(2)}–${Number(eff.randomLotMax ?? 1).toFixed(2)}`
        : `Risiko ${eff.riskPercentPerTrade}%`;
    const distDesc = `${eff.useDistanceTpEnabled ? `TP +$${eff.tpDistanceUsd.toFixed(0)}` : 'TP Klip'}/${eff.useDistanceSlEnabled ? `SL -$${eff.slDistanceUsd.toFixed(0)}` : 'SL Struktur'}`;
    rt.state.lastActionNote = `Bot Config (${eff.symbol} · ${eff.timeframe.toUpperCase()}) diperbarui: ${eff.enabledPatterns.length}/${ALL_PATTERN_IDS.length} Pola PDF (${distDesc}) · ${lotDesc} · ${limitLabel}`;
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    res.json(getSanitizedState(rt));
  });

  app.post('/api/trade/manual', requireUserSession, requirePinUnlocked, async (req, res) => {
    const rt = getReqRuntime(req);
    const action = req.body?.action;
    const effCfg = getEffectiveConfig(rt.state.config);
    const candles = await ensureCandlesForRuntime(rt, effCfg.timeframe, false);
    const quote = getEffectiveQuote(rt);
    const mt5Live = isMt5FeedFresh(rt);
    const activeBal = getActiveBalanceUsd(rt);
    const nowMs = Date.now();
    const todayStats = getTodayPerformanceStats(rt, nowMs);
    const analysis = analyzeMarket(candles, quote.livePrice, quote.spreadUsd, mt5Live ? 'mt5-live' : quoteState.marketSource, effCfg, {
      bid: quote.bid,
      ask: quote.ask,
      priceDirection: quoteState.priceDirection,
      lastTickAt: quoteState.lastTickAt,
      exchangeTimeMs: quoteState.exchangeTimeMs,
      tickIntervalMs: quoteState.tickIntervalMs,
      tickCount: quoteState.tickCount,
      balanceUsd: activeBal,
      nowMs,
      mt5FeedSymbol: mt5Live ? rt.mt5RealFeed.symbol : undefined,
      todayTradeCount: todayStats.todayTradeCount,
      todayRealizedPnlUsd: todayStats.todayRealizedPnlUsd,
      consecutiveLossesToday: todayStats.consecutiveLossesToday,
      tradingDayKey: getTradingDayKey(nowMs, effCfg.tradingTimezone),
    });

    if (action === 'BUY' || action === 'SELL') {
      const openInScope = rt.state.openPositions.filter((p) =>
        rt.state.mt5.connected ? p.source === 'MT5_EXNESS' : p.source !== 'MT5_EXNESS'
      ).length;
      if (effCfg.enforceMaxOpenPositions && openInScope >= Math.max(1, effCfg.maxOpenPositions)) {
        res.status(400).json({ error: `Maksimal ${effCfg.maxOpenPositions} posisi terbuka bersamaan.` });
        return;
      }
      if (activeBal < 1) {
        res.status(400).json({
          error: 'Saldo akun USD tidak mencukupi (minimal $1.00 USD).',
        });
        return;
      }

      if (rt.state.mt5.connected) {
        const entryPrice = action === 'BUY' ? quote.ask : quote.bid;
        const localAtr = computeATR(candles, 14, 30);
        const matched = analysis.detectedPatterns.find((p) => p.direction === action);
        const chosenLot =
          effCfg.lotMode === 'RANDOM'
            ? pickRandomLot(effCfg.randomLotMin ?? 0.3, effCfg.randomLotMax ?? 1)
            : undefined;
        const setup = calculatePatternTradeSetup(
          action,
          entryPrice,
          matched?.slPrice ?? (action === 'BUY' ? entryPrice - localAtr : entryPrice + localAtr),
          matched?.tpPrice ?? (action === 'BUY' ? entryPrice + localAtr * 2 : entryPrice - localAtr * 2),
          effCfg,
          activeBal,
          localAtr,
          chosenLot
        );
        const cmd: Mt5PendingCommand = {
          id: crypto.randomUUID(),
          action: action === 'BUY' ? 'OPEN_BUY' : 'OPEN_SELL',
          lotSize: setup.lotSize,
          slPrice: setup.slPrice,
          tpPrice: setup.tpPrice,
          comment: matched ? getPatternMt5Comment(matched.patternId, matched.patternName) : `Manual:${action}`,
          createdAt: Date.now(),
        };
        rt.pendingMt5Commands.push(cmd);
        rt.state.mt5.pendingCommandCount = rt.pendingMt5Commands.length;
        rt.state.lastActionNote = `Perintah Manual ${action} (${setup.lotSize.toFixed(2)} lot) dikirim ke antrean EA MT5 Exness.`;
        saveUserState(rt);
        broadcastSnapshotSse(rt);
        res.json({ queuedCommand: cmd, state: getSanitizedState(rt) });
        return;
      }

      const lotNote =
        effCfg.lotMode === 'RANDOM'
          ? `Lot Random ${Number(effCfg.randomLotMin ?? 0.3).toFixed(2)}–${Number(effCfg.randomLotMax ?? 1).toFixed(2)}`
          : `Risiko ${effCfg.riskPercentPerTrade}%`;
      const matched = analysis.detectedPatterns.find((p) => p.direction === action);
      const pos = openTradePosition(
        rt,
        action,
        'MANUAL',
        analysis,
        matched
          ? `Entry Manual (${matched.patternName} · ${matched.videoRef} · ${lotNote})`
          : `Entry Manual (${effCfg.symbol} ${action} · Buffer SL $${effCfg.slBufferUsd.toFixed(1)} · Fallback RR 1:${effCfg.fallbackRiskReward} · ${lotNote})`
      );
      broadcastSnapshotSse(rt);
      res.json({ position: pos, state: getSanitizedState(rt) });
      return;
    }

    if (action === 'CLOSE' && typeof req.body?.positionId === 'string') {
      const target = rt.state.openPositions.find((p) => p.id === req.body.positionId);
      if (!target) {
        res.status(404).json({ error: 'Posisi tidak ditemukan.' });
        return;
      }

      if (target.source === 'MT5_EXNESS') {
        if (!rt.state.mt5.connected) {
          res.status(400).json({ error: 'EA MT5 tidak terhubung untuk menutup posisi Exness.' });
          return;
        }
        const cmd: Mt5PendingCommand = {
          id: crypto.randomUUID(),
          action: 'CLOSE_TICKET',
          ticket: target.ticket,
          createdAt: Date.now(),
        };
        rt.pendingMt5Commands.push(cmd);
        rt.state.mt5.pendingCommandCount = rt.pendingMt5Commands.length;
        rt.state.lastActionNote = `Perintah tutup tiket MT5 #${target.ticket} dikirim ke antrean EA.`;
        saveUserState(rt);
        broadcastSnapshotSse(rt);
        res.json({ queuedCommand: cmd, state: getSanitizedState(rt) });
        return;
      }

      const targetQuote = getEffectiveQuote(rt);
      const exitPrice = target.side === 'BUY' ? targetQuote.bid : targetQuote.ask;
      const log = closePosition(rt, target.id, exitPrice, 'MANUAL_CLOSE');
      broadcastSnapshotSse(rt);
      res.json({ log, state: getSanitizedState(rt) });
      return;
    }

    res.status(400).json({ error: 'Aksi trade tidak valid.' });
  });

  app.post('/api/trade/modify', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    const positionId = typeof req.body?.positionId === 'string' ? req.body.positionId : '';
    const nextSl = Number(req.body?.slPrice);
    const nextTp = Number(req.body?.tpPrice);
    const target = rt.state.openPositions.find((p) => p.id === positionId);
    if (!target) {
      res.status(404).json({ error: 'Posisi aktif tidak ditemukan.' });
      return;
    }
    if (!Number.isFinite(nextSl) || !Number.isFinite(nextTp) || nextSl < 0 || nextTp < 0) {
      res.status(400).json({ error: 'Nilai SL atau TP tidak valid.' });
      return;
    }

    const q = getEffectiveQuote(rt);
    if (target.side === 'BUY') {
      if (nextSl > 0 && nextSl >= q.bid - 0.5) {
        res.status(400).json({ error: `SL BUY harus berada di bawah Bid saat ini ($${q.bid.toFixed(2)}).` });
        return;
      }
      if (nextTp > 0 && nextTp <= q.ask + 0.5) {
        res.status(400).json({ error: `TP BUY harus berada di atas Ask saat ini ($${q.ask.toFixed(2)}).` });
        return;
      }
    } else {
      if (nextSl > 0 && nextSl <= q.ask + 0.5) {
        res.status(400).json({ error: `SL SELL harus berada di atas Ask saat ini ($${q.ask.toFixed(2)}).` });
        return;
      }
      if (nextTp > 0 && nextTp >= q.bid - 0.5) {
        res.status(400).json({ error: `TP SELL harus berada di bawah Bid saat ini ($${q.bid.toFixed(2)}).` });
        return;
      }
    }

    const cleanSl = nextSl > 0 ? Number(nextSl.toFixed(2)) : 0;
    const cleanTp = nextTp > 0 ? Number(nextTp.toFixed(2)) : 0;

    if (target.source === 'MT5_EXNESS') {
      if (!rt.state.mt5.connected) {
        res.status(400).json({ error: 'EA MT5 tidak terhubung untuk memodifikasi posisi Exness.' });
        return;
      }
      const cmd: Mt5PendingCommand = {
        id: crypto.randomUUID(),
        action: 'MODIFY_SLTP',
        ticket: target.ticket,
        slPrice: cleanSl,
        tpPrice: cleanTp,
        createdAt: Date.now(),
      };
      rt.pendingMt5Commands.push(cmd);
      target.slPrice = cleanSl;
      target.tpPrice = cleanTp;
      rt.state.mt5.pendingCommandCount = rt.pendingMt5Commands.length;
      rt.state.lastActionNote = `Modifikasi SL/TP tiket MT5 #${target.ticket} (SL $${cleanSl.toFixed(2)} · TP $${cleanTp.toFixed(2)}) dikirim ke EA.`;
      saveUserState(rt);
      broadcastSnapshotSse(rt);
      res.json({ ok: true, queuedCommand: cmd, state: getSanitizedState(rt) });
      return;
    }

    target.slPrice = cleanSl;
    target.tpPrice = cleanTp;
    rt.state.lastActionNote = `SL/TP posisi #${target.ticket} (${target.side}) diperbarui: SL $${cleanSl.toFixed(2)} · TP $${cleanTp.toFixed(2)}`;
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    res.json({ ok: true, position: target, state: getSanitizedState(rt) });
  });

  app.get('/api/logs/archive', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const logs = readUserArchiveLogs(rt.archiveFile);
    res.json({ totalArchived: logs.length, logs });
  });

  app.delete('/api/logs', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    clearAllLogsPermanently(rt);
    rt.state.lastActionNote = 'Riwayat log transaksi, arsip & sinyal diabaikan telah dihapus permanen.';
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    res.json(getSanitizedState(rt));
  });

  app.post('/api/account/reset', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    rt.state.initialBalanceUsd = 10000;
    rt.state.balanceUsd = 10000;
    rt.state.openPositions = rt.state.openPositions.filter((p) => p.source === 'MT5_EXNESS');
    clearAllLogsPermanently(rt);
    rt.state.initialBalanceUsd = 10000;
    rt.state.lastTradeOpenedAt = 0;
    rt.state.lastActionNote =
      'Saldo akun Web Engine direset ke $10,000.00 USD (posisi & log lokal dibersihkan).';
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    void processUserTickAndBroadcast(rt);
    res.json(getSanitizedState(rt));
  });

  // ==========================================================================
  // External Notification Config & Test Endpoints (Per-User)
  // ==========================================================================
  app.post('/api/notifications/config', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    const nc = rt.notificationConfig;
    const body = req.body as Partial<NotificationConfig> & {
      clearTelegramToken?: boolean;
      clearDiscordWebhook?: boolean;
    };

    if (typeof body.telegramEnabled === 'boolean') {
      nc.telegramEnabled = body.telegramEnabled;
    }
    if (typeof body.telegramChatId === 'string') {
      nc.telegramChatId = body.telegramChatId.trim();
    }
    if (body.clearTelegramToken) {
      nc.telegramBotToken = '';
    } else if (typeof body.telegramBotToken === 'string' && body.telegramBotToken.trim()) {
      const tok = body.telegramBotToken.trim();
      if (!validateTelegramToken(tok)) {
        res.status(400).json({ error: 'Format Token Bot Telegram tidak valid (contoh: 123456:ABC...).' });
        return;
      }
      nc.telegramBotToken = tok;
    }

    if (typeof body.discordEnabled === 'boolean') {
      nc.discordEnabled = body.discordEnabled;
    }
    if (body.clearDiscordWebhook) {
      nc.discordWebhookUrl = '';
    } else if (typeof body.discordWebhookUrl === 'string' && body.discordWebhookUrl.trim()) {
      const check = validateDiscordWebhookUrl(body.discordWebhookUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error || 'URL webhook Discord tidak valid.' });
        return;
      }
      nc.discordWebhookUrl = body.discordWebhookUrl.trim();
    }

    if (typeof body.notifyOnSignal === 'boolean') nc.notifyOnSignal = body.notifyOnSignal;
    if (typeof body.notifyOnFormingPattern === 'boolean') {
      nc.notifyOnFormingPattern = body.notifyOnFormingPattern;
    }
    if (typeof body.notifyOnEntry === 'boolean') nc.notifyOnEntry = body.notifyOnEntry;
    if (typeof body.notifyOnClose === 'boolean') nc.notifyOnClose = body.notifyOnClose;

    saveUserNotificationConfig(rt);
    broadcastSnapshotSse(rt);
    res.json({ ok: true, notifications: getMaskedNotificationConfig(rt) });
  });

  app.post('/api/notifications/test', requireUserSession, requirePinUnlocked, async (req, res) => {
    const rt = getReqRuntime(req);
    const nc = rt.notificationConfig;
    const activeTf = rt.state.config.timeframe;
    const analysis = buildAnalysisForTimeframe(rt, activeTf);
    const candles = getEffectiveCandles(rt, activeTf).slice(-60);
    const activePat = analysis.activePattern ?? analysis.detectedPatterns[0] ?? null;

    const hasDiscord = Boolean(nc.discordEnabled && nc.discordWebhookUrl?.trim());
    const hasTelegram = Boolean(nc.telegramEnabled && nc.telegramBotToken?.trim() && nc.telegramChatId.trim());

    if (!hasDiscord && !hasTelegram) {
      res.status(400).json({
        error: 'Aktifkan minimal Telegram atau Discord dan isi kredensial sebelum mengirim tes.',
      });
      return;
    }

    const sampleEntry: PatternHistoryEntry = {
      id: 'test-snapshot',
      dedupeKey: 'test',
      detectedAt: Date.now(),
      updatedAt: Date.now(),
      symbol: 'BTCUSDm',
      timeframe: activeTf,
      patternId: activePat?.patternId ?? 'BEARISH_FLAG',
      patternName: activePat?.patternName ?? `Snapshot Live ${activeTf.toUpperCase()}`,
      videoRef: activePat?.videoRef ?? 'Tes Koneksi POLA4D-BTCMT5',
      direction: activePat?.direction ?? (analysis.trendBias === 'BEARISH' ? 'SELL' : 'BUY'),
      phase: activePat?.phase ?? 'FORMING',
      confidenceScore: activePat?.confidenceScore ?? 85,
      qualityFactors: activePat?.qualityFactors ?? ['Tes koneksi alert + lampiran screenshot chart PNG'],
      confidenceNote: activePat?.confidenceNote ?? `Status Bot: ${rt.state.botRunning ? 'AKTIF' : 'STANDBY'}`,
      volumeNote: activePat?.volumeNote ?? null,
      triggerPrice: activePat?.triggerPrice ?? analysis.price,
      entryPrice: activePat?.entryPrice ?? analysis.price,
      slPrice: activePat?.slPrice ?? analysis.price - 50,
      tpPrice: activePat?.tpPrice ?? analysis.price + 100,
      slRule: activePat?.slRule ?? 'Struktur chart',
      tpRule: activePat?.tpRule ?? 'Proyeksi metode klip',
      marketPrice: analysis.price,
      spreadUsd: analysis.spreadUsd,
      volumeRegime: analysis.volumeRegime,
      htfTrendBias: analysis.htfTrendBias,
      signalTime: activePat?.signalTime ?? Math.floor(Date.now() / 1000),
      entryTime: activePat?.entryTime ?? Math.floor(Date.now() / 1000),
      points: activePat?.points ?? [],
      lines: activePat?.lines ?? [],
      candles,
    };

    const pngBuffer = renderPatternChartPng(sampleEntry);
    const delivery = await sendPatternHistoryNotifications(rt, sampleEntry, pngBuffer, true);
    if (!delivery.sentTelegram && !delivery.sentDiscord) {
      res.status(400).json({
        error:
          delivery.errors.length > 0
            ? delivery.errors.join(' · ')
            : 'Aktifkan minimal Telegram atau Discord dan isi kredensial sebelum mengirim tes.',
      });
      return;
    }
    res.json({ ok: true, delivery });
  });

  // ==========================================================================
  // Pattern History & PNG Screenshot Endpoints (Per-User)
  // ==========================================================================
  app.get('/api/patterns/history', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const tfFilter = typeof req.query?.timeframe === 'string' ? req.query.timeframe : '';
    const phaseFilter = typeof req.query?.phase === 'string' ? req.query.phase : '';
    let filtered = rt.patternHistory;
    if (tfFilter === '1m' || tfFilter === '5m' || tfFilter === '15m' || tfFilter === '1h') {
      filtered = filtered.filter((e) => e.timeframe === tfFilter);
    }
    if (phaseFilter === 'FORMING' || phaseFilter === 'TRIGGERED') {
      filtered = filtered.filter((e) => e.phase === phaseFilter);
    }
    res.json({
      total: rt.patternHistory.length,
      entries: filtered,
    });
  });

  app.get('/api/patterns/history/:id/screenshot.png', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const id = typeof req.params?.id === 'string' ? req.params.id : '';
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(id)) {
      res.status(400).json({ error: 'ID histori pola tidak valid.' });
      return;
    }
    const entry = rt.patternHistory.find((e) => e.id === id);
    if (!entry) {
      res.status(404).json({ error: 'Histori pola tidak ditemukan.' });
      return;
    }
    try {
      const pngBuffer = renderPatternChartPng(entry);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=30');
      res.send(pngBuffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membuat gambar PNG.' });
    }
  });

  app.post('/api/patterns/history/:id/notify', requireUserSession, requirePinUnlocked, async (req, res) => {
    const rt = getReqRuntime(req);
    const id = typeof req.params?.id === 'string' ? req.params.id : '';
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(id)) {
      res.status(400).json({ error: 'ID histori pola tidak valid.' });
      return;
    }
    const entry = rt.patternHistory.find((e) => e.id === id);
    if (!entry) {
      res.status(404).json({ error: 'Histori pola tidak ditemukan.' });
      return;
    }
    if (!rt.notificationConfig.discordEnabled && !rt.notificationConfig.telegramEnabled) {
      res.status(400).json({
        error: 'Aktifkan Discord Webhook atau Telegram Bot terlebih dahulu di menu PIN, Alert & Backup.',
      });
      return;
    }
    const pngBuffer = renderPatternChartPng(entry);
    const delivery = await sendPatternHistoryNotifications(rt, entry, pngBuffer, true);
    if (!delivery.sentDiscord && !delivery.sentTelegram) {
      res.status(400).json({
        error: delivery.errors.length > 0 ? delivery.errors.join(' · ') : 'Gagal mengirim notifikasi.',
      });
      return;
    }
    saveUserPatternHistoryNow(rt);
    res.json({ ok: true, entry, delivery });
  });

  app.delete('/api/patterns/history', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    rt.patternHistory = [];
    saveUserPatternHistoryNow(rt);
    res.json({ ok: true, total: 0 });
  });

  // ==========================================================================
  // Backup Export & Restore Import (Per-User)
  // ==========================================================================
  app.get('/api/backup/export', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    const user = (req as AuthenticatedRequest).userRecord!;
    const backup = {
      app: 'POLA4D-BTCMT5',
      version: '2.0',
      ownerUsername: user.username,
      exportedAt: Date.now(),
      state: {
        initialBalanceUsd: rt.state.initialBalanceUsd,
        balanceUsd: rt.state.balanceUsd,
        nextEntryOrderNumber: rt.state.nextEntryOrderNumber,
        config: rt.state.config,
        tradeLogs: rt.state.tradeLogs,
        skippedSignals: rt.state.skippedSignals,
        mt5AccountSettings: {
          serverName: rt.state.mt5.serverName,
          accountLogin: rt.state.mt5.accountLogin,
          accountType: rt.state.mt5.accountType,
        },
      },
    };
    res.json(backup);
  });

  app.post('/api/backup/import', requireUserSession, requirePinUnlocked, async (req, res) => {
    const rt = getReqRuntime(req);
    const body = req.body as { app?: string; state?: Record<string, unknown> };
    if (!body || typeof body !== 'object' || !body.state || typeof body.state !== 'object') {
      res.status(400).json({ error: 'Format file backup JSON tidak valid.' });
      return;
    }
    const rawState = body.state;
    if (rawState.config && typeof rawState.config === 'object') {
      rt.state.config = getEffectiveConfig({
        ...(rawState.config as Partial<BotConfig>),
        symbol: 'BTCUSDm',
      });
    }
    if (typeof rawState.initialBalanceUsd === 'number' && Number.isFinite(rawState.initialBalanceUsd) && rawState.initialBalanceUsd > 0) {
      rt.state.initialBalanceUsd = Number(rawState.initialBalanceUsd.toFixed(2));
    }
    if (typeof rawState.balanceUsd === 'number' && Number.isFinite(rawState.balanceUsd) && rawState.balanceUsd >= 0) {
      rt.state.balanceUsd = Number(rawState.balanceUsd.toFixed(2));
    }
    if (typeof rawState.nextEntryOrderNumber === 'number' && Number.isFinite(rawState.nextEntryOrderNumber) && rawState.nextEntryOrderNumber >= 1) {
      rt.state.nextEntryOrderNumber = Math.round(rawState.nextEntryOrderNumber);
    }
    if (Array.isArray(rawState.tradeLogs)) {
      rt.state.tradeLogs = rawState.tradeLogs
        .filter((l): l is TradeLogEntry => Boolean(l && typeof l === 'object' && typeof (l as TradeLogEntry).id === 'string'))
        .slice(0, 500);
    }
    if (Array.isArray(rawState.skippedSignals)) {
      rt.state.skippedSignals = rawState.skippedSignals
        .filter((s): s is SkippedSignalEntry => Boolean(s && typeof s === 'object' && typeof (s as SkippedSignalEntry).id === 'string'))
        .slice(0, 200);
    }
    rt.state.lastActionNote = 'Backup konfigurasi & riwayat log akun ini berhasil dipulihkan.';
    await ensureCandlesForRuntime(rt, rt.state.config.timeframe, false);
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    res.json({ ok: true, state: getSanitizedState(rt) });
  });

  // ==========================================================================
  // Non-Disruptive Global Update Status & Admin Publish Endpoints
  // ==========================================================================
  const buildGlobalUpdateStatus = (rt: UserBotRuntime, isAdmin: boolean): GlobalUpdateStatus => {
    const latestUpdate = globalUpdatesStore.history[globalUpdatesStore.history.length - 1] ?? null;
    const base: GlobalUpdateStatus = {
      appBuildId: APP_BUILD_ID,
      latestRevision: globalUpdatesStore.latestRevision,
      appliedRevision: typeof rt.state.appliedUpdateRev === 'number' ? rt.state.appliedUpdateRev : 0,
      latestUpdate,
      history: [...globalUpdatesStore.history].reverse(),
    };
    if (isAdmin) {
      let runningBotsCount = 0;
      for (const u of usersIndex) {
        const uRt = userRuntimes.get(u.id);
        if (uRt) {
          if (uRt.state.botRunning) runningBotsCount += 1;
        } else {
          try {
            const stPath = path.join(getUserDir(u.id), 'bot-state.json');
            if (fs.existsSync(stPath)) {
              const raw = JSON.parse(fs.readFileSync(stPath, 'utf-8')) as { botRunning?: boolean };
              if (raw?.botRunning) runningBotsCount += 1;
            }
          } catch {
            // ignore
          }
        }
      }
      base.totalUsersCount = usersIndex.length;
      base.runningBotsCount = runningBotsCount;
    }
    return base;
  };

  app.get('/api/updates/status', requireUserSession, (req, res) => {
    const rt = getReqRuntime(req);
    const user = (req as AuthenticatedRequest).userRecord!;
    res.json(buildGlobalUpdateStatus(rt, user.role === 'admin'));
  });

  app.post('/api/admin/updates/publish', requireUserSession, requirePinUnlocked, requireAdminRole, async (req, res) => {
    const user = (req as AuthenticatedRequest).userRecord!;
    const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const rawNote = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const title = rawTitle || `Update Pengaturan #${globalUpdatesStore.latestRevision + 1}`;
    if (title.length > 80) {
      res.status(400).json({ error: 'Judul update maksimal 80 karakter.' });
      return;
    }
    if (rawNote.length > 500) {
      res.status(400).json({ error: 'Catatan update maksimal 500 karakter.' });
      return;
    }

    const { patch, error } = sanitizeGlobalConfigPatch(req.body?.configPatch ?? {});
    if (error) {
      res.status(400).json({ error });
      return;
    }
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'Pilih minimal 1 pengaturan atau sinkronisasi pola untuk dipublikasikan.' });
      return;
    }

    const nextRevision = globalUpdatesStore.latestRevision + 1;
    const record: GlobalUpdateRecord = {
      revision: nextRevision,
      publishedAt: Date.now(),
      publishedBy: user.username,
      title,
      note: rawNote,
      configPatch: patch,
    };

    globalUpdatesStore.latestRevision = nextRevision;
    globalUpdatesStore.history.push(record);
    if (globalUpdatesStore.history.length > 30) {
      globalUpdatesStore.history = globalUpdatesStore.history.slice(-30);
    }
    saveGlobalUpdatesStore();

    let appliedUsersCount = 0;
    let runningBotsPreserved = 0;
    for (const u of usersIndex) {
      try {
        const uRt = ensureUserRuntime(u.id);
        if (uRt.state.botRunning) {
          runningBotsPreserved += 1;
        }
        if (patch.timeframe && (uRt.state.botRunning || uRt.sseClients.size > 0)) {
          await ensureCandlesForRuntime(uRt, uRt.state.config.timeframe, false);
        }
        appliedUsersCount += 1;
        if (uRt.sseClients.size > 0) {
          broadcastSnapshotSse(uRt);
        }
      } catch (err) {
        console.error(`Failed propagating global update to user ${u.id}:`, err);
      }
    }

    const adminRt = getReqRuntime(req);
    res.status(201).json({
      ok: true,
      published: record,
      appliedUsersCount,
      runningBotsPreserved,
      status: buildGlobalUpdateStatus(adminRt, true),
    });
  });

  // ==========================================================================
  // MT5 / Exness MQL5 Bridge Endpoints (Token-Routed to User Runtime)
  // ==========================================================================
  app.get('/api/mt5/signal', async (req, res) => {
    const token = String(req.headers['x-mt5-token'] || req.query.token || '');
    const rt = resolveMt5OwnerRuntime(token);
    if (!rt) {
      res.status(401).json({ error: 'Token sinkronisasi MT5 tidak valid.' });
      return;
    }

    const eff = getEffectiveConfig(rt.state.config);
    const candles = await ensureCandlesForRuntime(rt, eff.timeframe, false);
    const quote = getEffectiveQuote(rt);
    const mt5Live = isMt5FeedFresh(rt);
    const nowMs = Date.now();
    const todayStats = getTodayPerformanceStats(rt, nowMs);
    const analysis = analyzeMarket(
      candles,
      quote.livePrice,
      quote.spreadUsd,
      mt5Live ? 'mt5-live' : quoteState.marketSource,
      eff,
      {
        bid: quote.bid,
        ask: quote.ask,
        priceDirection: quoteState.priceDirection,
        lastTickAt: quoteState.lastTickAt,
        exchangeTimeMs: quoteState.exchangeTimeMs,
        tickIntervalMs: quoteState.tickIntervalMs,
        tickCount: quoteState.tickCount,
        balanceUsd: getActiveBalanceUsd(rt),
        nowMs,
        mt5FeedSymbol: mt5Live ? rt.mt5RealFeed.symbol : undefined,
        todayTradeCount: todayStats.todayTradeCount,
        todayRealizedPnlUsd: todayStats.todayRealizedPnlUsd,
        consecutiveLossesToday: todayStats.consecutiveLossesToday,
        tradingDayKey: getTradingDayKey(nowMs, eff.tradingTimezone),
      }
    );
    const triggeredPat =
      analysis.detectedPatterns.find((p) => p.phase === 'TRIGGERED') ?? analysis.activePattern;
    const suggestedSl =
      analysis.signal === 'BUY'
        ? (triggeredPat?.slPrice ?? analysis.projectedSlBuy ?? 0)
        : analysis.signal === 'SELL'
        ? (triggeredPat?.slPrice ?? analysis.projectedSlSell ?? 0)
        : 0;
    const suggestedTp =
      analysis.signal === 'BUY'
        ? (triggeredPat?.tpPrice ?? analysis.projectedTpBuy ?? 0)
        : analysis.signal === 'SELL'
        ? (triggeredPat?.tpPrice ?? analysis.projectedTpSell ?? 0)
        : 0;

    res.json({
      symbol: eff.symbol,
      timeframe: eff.timeframe,
      enabledPatterns: eff.enabledPatterns,
      patternWindowBars: eff.patternWindowBars,
      pivotLookback: eff.pivotLookback,
      requireCandleClose: eff.requireCandleClose,
      useVolumeFilter: eff.useVolumeFilter,
      minConfidenceScore: eff.minConfidenceScore,
      minRiskReward: eff.minRiskReward,
      slBufferUsd: eff.slBufferUsd,
      fallbackRiskReward: eff.fallbackRiskReward,
      riskPercentPerTrade: eff.riskPercentPerTrade,
      enforceDailyLimit: eff.enforceDailyLimit,
      maxTradesPerDay: eff.maxTradesPerDay,
      enforceMaxOpenPositions: eff.enforceMaxOpenPositions,
      maxOpenPositions: eff.maxOpenPositions,
      tradingTimezone: eff.tradingTimezone,
      todayTradeCount: analysis.todayTradeCount,
      dailyLimitReached: analysis.dailyLimitReached,
      dailyLossLimitReached: analysis.dailyLossLimitReached,
      sessionActive: analysis.sessionActive,
      signal: rt.state.botRunning ? analysis.signal : 'WAIT',
      rawSignal: analysis.signal,
      signalBarTime: triggeredPat?.signalTime ?? analysis.signalBarTime ?? 0,
      patternId: triggeredPat?.patternId ?? '',
      patternName: triggeredPat?.patternName ?? `Memindai ${ALL_PATTERN_IDS.length} Pola PDF...`,
      patternComment: triggeredPat
        ? getPatternMt5Comment(triggeredPat.patternId, triggeredPat.patternName)
        : '',
      videoRef: triggeredPat?.videoRef ?? '',
      suggestedSl,
      suggestedTp,
      supportLevel: analysis.supportLevel,
      resistanceLevel: analysis.resistanceLevel,
      trendBias: analysis.trendBias,
      botRunning: rt.state.botRunning,
      price: analysis.price,
      bid: analysis.bid,
      ask: analysis.ask,
      confluencePassed: analysis.confluencePassed,
      confluenceTotal: analysis.confluenceTotal,
      exchangeTimeMs: analysis.exchangeTimeMs,
      timestamp: analysis.timestamp,
    });
  });

  const parseMt5Candles = (raw: unknown): Candle[] => {
    if (!Array.isArray(raw)) return [];
    const parsed: Candle[] = [];
    for (const row of raw) {
      if (Array.isArray(row) && row.length >= 5) {
        const time = Number(row[0]);
        const open = Number(row[1]);
        const high = Number(row[2]);
        const low = Number(row[3]);
        const close = Number(row[4]);
        const volume = Number(row[5] ?? 1);
        if (Number.isFinite(time) && Number.isFinite(open) && Number.isFinite(close) && time > 0 && close > 0) {
          parsed.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 1 });
        }
      } else if (row && typeof row === 'object') {
        const obj = row as Record<string, unknown>;
        const time = Number(obj.time);
        const open = Number(obj.open);
        const high = Number(obj.high);
        const low = Number(obj.low);
        const close = Number(obj.close);
        const volume = Number(obj.volume ?? 1);
        if (Number.isFinite(time) && Number.isFinite(open) && Number.isFinite(close) && time > 0 && close > 0) {
          parsed.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 1 });
        }
      }
    }
    return parsed.sort((a, b) => a.time - b.time);
  };

  const mergeMt5Candles = (existing: Candle[], incoming: Candle[]): Candle[] => {
    if (incoming.length === 0) return existing;
    if (incoming.length >= 30) {
      return incoming.slice(-140);
    }
    const map = new Map<number, Candle>();
    for (const c of existing) map.set(c.time, c);
    for (const c of incoming) map.set(c.time, c);
    return Array.from(map.values())
      .sort((a, b) => a.time - b.time)
      .slice(-140);
  };

  app.post('/api/mt5/sync', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const token = String(req.headers['x-mt5-token'] || body?.token || '');
    const rt = resolveMt5OwnerRuntime(token);
    if (!rt) {
      res.status(401).json({ error: 'Token sinkronisasi MT5 tidak valid.' });
      return;
    }

    const nowMs = Date.now();
    rt.state.mt5.connected = true;
    rt.state.mt5.lastHeartbeatAt = nowMs;
    const loginVal = typeof body.login === 'string' ? body.login : typeof body.accountLogin === 'string' ? body.accountLogin : '';
    const brokerVal = typeof body.broker === 'string' ? body.broker : typeof body.brokerName === 'string' ? body.brokerName : '';
    const serverVal = typeof body.server === 'string' ? body.server : typeof body.serverName === 'string' ? body.serverName : '';
    const balVal = typeof body.balance === 'number' ? body.balance : typeof body.balanceUsd === 'number' ? body.balanceUsd : NaN;
    const eqVal = typeof body.equity === 'number' ? body.equity : typeof body.equityUsd === 'number' ? body.equityUsd : NaN;
    const algoVal = typeof body.algoAllowed === 'boolean' ? body.algoAllowed : typeof body.algoTradingAllowed === 'boolean' ? body.algoTradingAllowed : undefined;
    if (loginVal.trim()) rt.state.mt5.accountLogin = loginVal.trim();
    if (brokerVal.trim()) rt.state.mt5.brokerName = brokerVal.trim();
    if (serverVal.trim()) rt.state.mt5.serverName = serverVal.trim();
    rt.state.mt5.accountCurrency = 'USD';
    if (Number.isFinite(balVal)) rt.state.mt5.mt5BalanceUsd = balVal;
    if (Number.isFinite(eqVal)) rt.state.mt5.mt5EquityUsd = eqVal;
    if (typeof algoVal === 'boolean') rt.state.mt5.algoTradingAllowed = algoVal;
    if (typeof body.openCount === 'number') rt.state.mt5.lastSyncedTicketCount = body.openCount;

    if (Array.isArray(body.executedCommandIds) && body.executedCommandIds.length > 0) {
      const doneSet = new Set(body.executedCommandIds.map((x) => String(x)));
      rt.pendingMt5Commands = rt.pendingMt5Commands.filter((c) => !doneSet.has(c.id));
    }
    prunePendingCommands(rt);

    rt.state.config.symbol = 'BTCUSDm';
    const incomingTf = normalizeTimeframe(body.timeframe ?? rt.state.config.timeframe);
    const syncedSymRaw = typeof body.symbol === 'string' && body.symbol.trim() ? body.symbol.trim() : 'BTCUSDm';
    const isBtcUsdmFeed = syncedSymRaw.toUpperCase() === 'BTCUSDM' || syncedSymRaw.toUpperCase() === 'BTCUSD';

    const bidNum = Number(body.bid);
    const askNum = Number(body.ask);
    const hasQuote = Number.isFinite(bidNum) && Number.isFinite(askNum) && bidNum > 0 && askNum > 0;
    const incomingCandles = parseMt5Candles(body.candles ?? body.candles5m ?? body.candles1m);
    const hasAnyChartData = isBtcUsdmFeed && (hasQuote || incomingCandles.length > 0);

    if (hasAnyChartData) {
      rt.mt5RealFeed.symbol = 'BTCUSDm';
      rt.mt5RealFeed.updatedAt = nowMs;
      if (incomingCandles.length > 0) {
        rt.mt5RealFeed.candles[incomingTf] = mergeMt5Candles(rt.mt5RealFeed.candles[incomingTf], incomingCandles);
      }

      if (hasQuote) {
        const sp = Number(Math.max(0.01, Number(body.spreadUsd) || askNum - bidNum).toFixed(2));
        rt.mt5RealFeed.bid = Number(bidNum.toFixed(2));
        rt.mt5RealFeed.ask = Number(askNum.toFixed(2));
        rt.mt5RealFeed.spreadUsd = sp;
      } else if (incomingCandles.length > 0) {
        const lastC = incomingCandles[incomingCandles.length - 1];
        if (rt.mt5RealFeed.bid <= 0 || rt.mt5RealFeed.ask <= 0) {
          rt.mt5RealFeed.bid = Number((lastC.close - 0.5).toFixed(2));
          rt.mt5RealFeed.ask = Number((lastC.close + 0.5).toFixed(2));
          rt.mt5RealFeed.spreadUsd = 1.0;
        }
      }

      rt.state.mt5.liveFeedActive = true;
      rt.state.mt5.liveSymbol = 'BTCUSDm';
      rt.state.mt5.lastChartSyncAt = nowMs;
    }

    const effectiveQ = getEffectiveQuote(rt);
    const knownEntryNumbers = new Map<number, number>();
    for (const op of rt.state.openPositions) {
      if (op.entryOrderNumber) knownEntryNumbers.set(op.ticket, op.entryOrderNumber);
    }

    if (Array.isArray(body.openPositions)) {
      const localPositions = rt.state.openPositions.filter((p) => p.source !== 'MT5_EXNESS');
      const mt5Positions: OpenPosition[] = [];
      const sortedIncoming = [...body.openPositions]
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .sort((a, b) => (Number(a.openedAt) || 0) - (Number(b.openedAt) || 0));

      for (const p of sortedIncoming) {
        const ticket = Number(p.ticket);
        if (!Number.isFinite(ticket)) continue;
        const rawPosSym = typeof p.symbol === 'string' && p.symbol.trim() ? p.symbol.trim() : syncedSymRaw;
        if (rawPosSym.toUpperCase() !== 'BTCUSDM' && rawPosSym.toUpperCase() !== 'BTCUSD') continue;
        const side: TradeSide = p.side === 'SELL' ? 'SELL' : 'BUY';
        const entryPrice = Number(p.entryPrice) || effectiveQ.livePrice;
        const rawTp = Number(p.tpPrice);
        const rawSl = Number(p.slPrice);
        const tpPrice = Number.isFinite(rawTp) && rawTp > 0 ? rawTp : 0;
        const slPrice = Number.isFinite(rawSl) && rawSl > 0 ? rawSl : 0;
        const lotSize = Number(p.lotSize) || rt.state.config.lotSize;
        const pComment = typeof p.comment === 'string' ? p.comment : '';
        const markPrice = side === 'BUY' ? effectiveQ.bid : effectiveQ.ask;
        const { pointsDelta } = calculatePnlUsd(side, entryPrice, markPrice, lotSize, 'BTCUSDm');
        const resolvedPat = resolvePatternFromComment(pComment);

        let entryOrderNumber = knownEntryNumbers.get(ticket);
        if (!entryOrderNumber) {
          entryOrderNumber = Math.max(1, rt.state.nextEntryOrderNumber ?? 1);
          rt.state.nextEntryOrderNumber = entryOrderNumber + 1;
          knownEntryNumbers.set(ticket, entryOrderNumber);
        }

        const rawUnrealized = Number(p.unrealizedPnlUsd ?? p.unrealizedPnlUsc) || 0;

        mt5Positions.push({
          id: `mt5-${ticket}`,
          ticket,
          entryOrderNumber,
          symbol: 'BTCUSDm',
          timeframe: rt.state.config.timeframe,
          side,
          patternId: resolvedPat?.id ?? rt.lastLatestAnalysis?.activePattern?.patternId,
          patternName: resolvedPat?.name ?? rt.lastLatestAnalysis?.activePattern?.patternName,
          videoRef: resolvedPat?.videoRef ?? rt.lastLatestAnalysis?.activePattern?.videoRef,
          tpRule: resolvedPat?.targetRule,
          slRule: resolvedPat?.stopRule,
          lotSize,
          entryPrice,
          tpPrice,
          slPrice,
          openedAt: Number(p.openedAt) || Date.now(),
          source: 'MT5_EXNESS',
          entryReason: pComment || 'Posisi aktif tersinkron dari MT5 Exness',
          unrealizedPnlUsd: rawUnrealized,
          currentPointsDelta: pointsDelta,
        });
      }
      rt.state.openPositions = [...mt5Positions.reverse(), ...localPositions];
      rt.state.mt5.lastSyncedTicketCount = mt5Positions.length;
    }

    if (Array.isArray(body.closedTrades)) {
      const deletedSet = new Set<number>(rt.state.deletedTradeTickets ?? []);
      const clearedCutoff = rt.state.logsClearedAt ?? 0;
      const sortedClosed = [...body.closedTrades]
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .sort((a, b) => (Number(a.openedAt) || 0) - (Number(b.openedAt) || 0));

      for (const t of sortedClosed) {
        const ticket = Number(t.ticket);
        const now = Date.now();
        const closedAt = Number(t.closedAt) || now;
        if (!Number.isFinite(ticket)) continue;
        if (deletedSet.has(ticket)) continue;
        if (clearedCutoff > 0 && closedAt <= clearedCutoff) continue;
        if (rt.state.tradeLogs.some((l) => l.ticket === ticket)) continue;

        const rawTradeSym = typeof t.symbol === 'string' && t.symbol.trim() ? t.symbol.trim() : syncedSymRaw;
        if (rawTradeSym.toUpperCase() !== 'BTCUSDM' && rawTradeSym.toUpperCase() !== 'BTCUSD') continue;
        const side: TradeSide = t.side === 'SELL' ? 'SELL' : 'BUY';
        const exitPrice = Number(t.exitPrice) || effectiveQ.livePrice;
        const lotSize = Math.max(0.01, Number(t.lotSize) || rt.state.config.lotSize);
        const pnlUsd = Number((Number(t.pnlUsd ?? t.pnlUsc) || 0).toFixed(2));
        const commUsd = Number(Math.abs(Number(t.commissionUsd) || 0).toFixed(2));
        const usdPerDollarMove = getUsdPerDollarMovePerLot('BTCUSDm');
        const inferredDiff = usdPerDollarMove > 0 ? pnlUsd / (lotSize * usdPerDollarMove) : 0;
        const rawEntry = Number(t.entryPrice);
        const entryPrice =
          Number.isFinite(rawEntry) && rawEntry > 0
            ? rawEntry
            : Number((side === 'BUY' ? exitPrice - inferredDiff : exitPrice + inferredDiff).toFixed(2));
        const rawPts = Number(t.pointsCaptured);
        const pointsCaptured =
          Number.isFinite(rawPts) && rawPts !== 0
            ? rawPts
            : calculatePnlUsd(side, entryPrice, exitPrice, lotSize, 'BTCUSDm').pointsDelta;
        const tComment = String(t.comment || 'Dieksekusi oleh EA MQL5 Exness');
        const resolvedPat = resolvePatternFromComment(tComment);

        let entryOrderNumber = knownEntryNumbers.get(ticket);
        if (!entryOrderNumber) {
          entryOrderNumber = Math.max(1, rt.state.nextEntryOrderNumber ?? 1);
          rt.state.nextEntryOrderNumber = entryOrderNumber + 1;
        }
        const log: TradeLogEntry = {
          id: crypto.randomUUID(),
          ticket,
          entryOrderNumber,
          symbol: 'BTCUSDm',
          timeframe: rt.state.config.timeframe,
          side,
          patternId: resolvedPat?.id,
          patternName: resolvedPat?.name,
          videoRef: resolvedPat?.videoRef,
          tpRule: resolvedPat?.targetRule,
          slRule: resolvedPat?.stopRule,
          lotSize,
          entryPrice,
          exitPrice,
          tpPrice: Number(t.tpPrice) > 0 ? Number(t.tpPrice) : 0,
          slPrice: Number(t.slPrice) > 0 ? Number(t.slPrice) : 0,
          pointsCaptured,
          commissionUsd: commUsd,
          pnlUsd,
          balanceAfterUsd: rt.state.mt5.mt5BalanceUsd,
          closeReason: 'MT5_CLOSED',
          source: 'MT5_EXNESS',
          entryReason: tComment,
          openedAt: Number(t.openedAt) || closedAt - 300000,
          closedAt,
          durationSec: Math.max(1, Number(t.durationSec) || 300),
        };
        recordClosedLogAndArchive(rt, log);
        void sendExternalNotification(
          rt,
          'CLOSE',
          `MT5 Exness #${ticket} Ditutup: ${formatUsdAmount(pnlUsd, true)}`,
          `${side} BTCUSDm · Pola: ${log.patternName || tComment}\nExit $${exitPrice.toFixed(2)} | Lot ${lotSize.toFixed(2)}`
        );
      }
    }

    if (Array.isArray(body.skippedSignals)) {
      const effSkip = getEffectiveConfig(rt.state.config);
      const clearedCutoff = rt.state.logsClearedAt ?? 0;
      for (const item of body.skippedSignals) {
        if (!item || typeof item !== 'object') continue;
        const sk = item as Record<string, unknown>;
        const sigTime = Number(sk.signalTime);
        const side: TradeSide = sk.side === 'SELL' ? 'SELL' : 'BUY';
        const sigPrice = Number(sk.signalPrice) || effectiveQ.livePrice;
        const patName = typeof sk.patternName === 'string' && sk.patternName.trim() ? sk.patternName.trim() : undefined;
        const resolved = patName ? resolvePatternFromComment(patName) : null;
        const reason =
          typeof sk.reason === 'string' && sk.reason.trim()
            ? sk.reason.trim()
            : `Sinyal ${side} diabaikan oleh EA MT5`;
        if (!Number.isFinite(sigTime) || sigTime <= 0) continue;
        if (clearedCutoff > 0 && sigTime * 1000 <= clearedCutoff) continue;
        if (rt.state.skippedSignals.some((s) => s.signalTime === sigTime && s.side === side)) continue;
        rt.state.skippedSignals.unshift({
          id: crypto.randomUUID(),
          timestamp: Date.now(),
          signalTime: sigTime,
          tradingDay: getTradingDayKey(sigTime * 1000, effSkip.tradingTimezone),
          timezone: effSkip.tradingTimezone,
          side,
          patternName: patName ?? resolved?.name,
          videoRef: resolved?.videoRef,
          signalPrice: Number(sigPrice.toFixed(2)),
          reason,
        });
      }
      if (rt.state.skippedSignals.length > 200) {
        rt.state.skippedSignals = rt.state.skippedSignals.slice(0, 200);
      }
    }

    if (hasAnyChartData) {
      rt.lastLatestAnalysis = buildAnalysisForTimeframe(rt, rt.state.config.timeframe);
    }
    saveUserState(rt);
    if (incomingCandles.length >= 10) {
      broadcastSnapshotSse(rt);
    } else if (hasAnyChartData) {
      scheduleUserTickProcess(rt);
    } else {
      broadcastSnapshotSse(rt);
    }

    const eff = getEffectiveConfig(rt.state.config);
    const tzEntry = SUPPORTED_TIMEZONES.find((z) => z.value === eff.tradingTimezone);
    const timezoneOffsetHours = tzEntry ? tzEntry.utcOffsetHours : 7;
    res.json({
      ok: true,
      botRunning: rt.state.botRunning,
      commands: rt.pendingMt5Commands,
      config: {
        symbol: 'BTCUSDm',
        timeframe: eff.timeframe,
        enabledPatterns: eff.enabledPatterns,
        patternWindowBars: eff.patternWindowBars,
        pivotLookback: eff.pivotLookback,
        requireCandleClose: eff.requireCandleClose,
        useVolumeFilter: eff.useVolumeFilter,
        minConfidenceScore: eff.minConfidenceScore,
        minRiskReward: eff.minRiskReward,
        slBufferUsd: eff.slBufferUsd,
        fallbackRiskReward: eff.fallbackRiskReward,
        riskPercentPerTrade: eff.riskPercentPerTrade,
        lotMode: eff.lotMode,
        randomLotMin: eff.randomLotMin,
        randomLotMax: eff.randomLotMax,
        enforceDailyLimit: eff.enforceDailyLimit,
        maxTradesPerDay: eff.maxTradesPerDay,
        enforceMaxOpenPositions: eff.enforceMaxOpenPositions,
        maxOpenPositions: eff.maxOpenPositions,
        enforceDailyLossLimit: eff.enforceDailyLossLimit,
        maxDailyLossUsd: eff.maxDailyLossUsd,
        sessionFilterEnabled: eff.sessionFilterEnabled,
        sessionStartHour: eff.sessionStartHour,
        sessionEndHour: eff.sessionEndHour,
        autoBreakevenEnabled: eff.autoBreakevenEnabled,
        breakevenTriggerRr: eff.breakevenTriggerRr,
        trailingStopEnabled: eff.trailingStopEnabled,
        trailingAtrMultiplier: eff.trailingAtrMultiplier,
        tradingTimezone: eff.tradingTimezone,
        timezoneOffsetHours,
        maxSpreadUsd: eff.maxSpreadUsd,
      },
      mt5: {
        ...rt.state.mt5,
        pendingCommandCount: rt.pendingMt5Commands.length,
      },
    });
  });

  app.post('/api/mt5/test-sync', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    const serverName =
      typeof req.body?.serverName === 'string' && req.body.serverName.trim()
        ? req.body.serverName.trim()
        : rt.state.mt5.serverName;
    const login =
      typeof req.body?.accountLogin === 'string' && req.body.accountLogin.trim()
        ? req.body.accountLogin.trim()
        : rt.state.mt5.accountLogin;
    const accountType: BotRuntimeState['mt5']['accountType'] =
      req.body?.accountType === 'Exness Pro / Raw (USD)'
        ? 'Exness Pro / Raw (USD)'
        : req.body?.accountType === 'Exness Standard (Demo)'
        ? 'Exness Standard (Demo)'
        : 'Exness Standard (Real)';

    rt.state.mt5.serverName = serverName;
    rt.state.mt5.accountLogin = login;
    rt.state.mt5.accountType = accountType;
    rt.state.mt5.accountCurrency = 'USD';
    rt.state.mt5.algoTradingAllowed = true;
    const hasLiveEa =
      rt.state.mt5.connected &&
      rt.state.mt5.lastHeartbeatAt !== null &&
      Date.now() - rt.state.mt5.lastHeartbeatAt <= MT5_HEARTBEAT_TTL_MS;
    rt.state.mt5.connected = hasLiveEa;
    rt.state.lastActionNote = hasLiveEa
      ? `Bridge MT5 Exness (${serverName} · #${login} · USD) aktif tersinkron dengan EA MQL5.`
      : `Konfigurasi Bridge MT5 (${serverName} · #${login} · USD) terverifikasi siap. Menunggu heartbeat EA MQL5 di /api/mt5/sync (Engine Web tetap aktif).`;
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    res.json({ ok: true, state: getSanitizedState(rt) });
  });

  app.post('/api/mt5/disconnect', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    rt.state.mt5.connected = false;
    rt.state.mt5.liveFeedActive = false;
    rt.state.mt5.lastHeartbeatAt = null;
    rt.pendingMt5Commands = [];
    rt.state.mt5.pendingCommandCount = 0;
    rt.mt5RealFeed.updatedAt = 0;
    for (const tf of ALL_TIMEFRAMES) {
      rt.mt5RealFeed.candles[tf] = [];
    }
    rt.state.lastActionNote =
      'Koneksi Bridge MT5 diputuskan — eksekusi otomatis kembali dijalankan langsung oleh Web Engine BTCUSDm.';
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    void processUserTickAndBroadcast(rt);
    res.json({ ok: true, state: getSanitizedState(rt) });
  });

  app.post('/api/mt5/regenerate-token', requireUserSession, requirePinUnlocked, (req, res) => {
    const rt = getReqRuntime(req);
    const user = (req as AuthenticatedRequest).userRecord!;
    const oldToken = rt.state.mt5.token;
    if (oldToken && mt5TokenIndex.get(oldToken) === rt.userId) {
      mt5TokenIndex.delete(oldToken);
    }

    const newToken = 'exness-' + crypto.randomBytes(8).toString('hex');
    rt.state.mt5.token = newToken;
    rt.state.mt5.connected = false;
    rt.state.mt5.liveFeedActive = false;
    rt.state.mt5.lastHeartbeatAt = null;
    rt.pendingMt5Commands = [];
    rt.state.mt5.pendingCommandCount = 0;
    rt.mt5RealFeed.updatedAt = 0;

    user.mt5Token = newToken;
    mt5TokenIndex.set(newToken, rt.userId);
    saveUsersIndex();
    saveUserState(rt);
    broadcastSnapshotSse(rt);
    res.json({ token: rt.state.mt5.token, mt5: rt.state.mt5 });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BTCUSDm Multi-User Pattern Bot server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
