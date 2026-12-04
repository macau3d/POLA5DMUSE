import React, { useState } from 'react';
import { Lock, LogIn, ShieldCheck, UserCheck, UserPlus } from 'lucide-react';
import { motion } from 'motion/react';
import { BrandLogo } from './BrandLogo.tsx';
import { PATTERN_CATALOG } from '../shared/indicators.ts';
import type { UserPublicProfile } from '../shared/types.ts';

interface AuthScreenProps {
  needsBootstrap: boolean;
  hasLegacyData: boolean;
  onAuthenticated: (payload: {
    token: string;
    user: UserPublicProfile;
    pinLock: { lockEnabled: boolean; authenticated: boolean; usingEnvPasscode: boolean };
  }) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsBootstrap,
  hasLegacyData,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(() => (needsBootstrap ? 'register' : 'login'));
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [claimLegacyData, setClaimLegacyData] = useState(needsBootstrap && hasLegacyData);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register') {
      if (username.trim().length < 3) {
        setError('Username minimal 3 karakter (huruf, angka, titik, _ atau -).');
        return;
      }
      if (password.length < 6) {
        setError('Password minimal 6 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Konfirmasi password tidak cocok.');
        return;
      }
    } else if (!username.trim() || !password) {
      setError('Masukkan username/email dan password Anda.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        mode === 'register'
          ? {
              username: username.trim(),
              displayName: displayName.trim() || username.trim(),
              email: email.trim() || undefined,
              password,
              claimLegacyData: needsBootstrap && hasLegacyData ? claimLegacyData : false,
            }
          : {
              username: username.trim(),
              password,
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        user?: UserPublicProfile;
        pinLock?: { lockEnabled: boolean; authenticated: boolean; usingEnvPasscode: boolean };
        error?: string;
      };

      if (!res.ok || !data.token || !data.user) {
        setError(data.error || (mode === 'register' ? 'Pendaftaran gagal.' : 'Login gagal.'));
        return;
      }

      onAuthenticated({
        token: data.token,
        user: data.user,
        pinLock: data.pinLock ?? { lockEnabled: false, authenticated: true, usingEnvPasscode: false },
      });
    } catch {
      setError('Gagal terhubung ke server. Pastikan server berjalan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="p-6 pb-5 border-b border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <BrandLogo size="lg" />
            <span className="text-[11px] font-mono-tabular font-semibold text-amber-400">
              {PATTERN_CATALOG.length} Pola PDF
            </span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Setiap akun memiliki ruang kerja, penyimpanan riwayat, token MT5 Exness, dan mesin bot{' '}
            <strong className="text-slate-200">BTCUSDm</strong> yang terisolasi penuh (1 User = 1 Bot &amp; 1 Storage).
          </p>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0B0F17] border border-slate-800 rounded-xl text-xs">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg font-semibold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              Masuk Akun
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg font-semibold transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Daftar User Baru
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-3.5 text-xs">
          {needsBootstrap && mode === 'register' && (
            <div className="px-3.5 py-2.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-200 leading-relaxed">
              Belum ada akun terdaftar. Buat akun pertama untuk mengaktifkan terminal multi-user Anda.
            </div>
          )}

          <label className="block">
            <span className="text-slate-400 block mb-1">
              {mode === 'login' ? 'Username atau Email' : 'Username (3–32 karakter)'}
            </span>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={mode === 'login' ? 'misal: trader01 atau email' : 'misal: trader_btc'}
              className="w-full px-3 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
            />
          </label>

          {mode === 'register' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-slate-400 block mb-1">Nama Tampilan</span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Opsional"
                    className="w-full px-3 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-400 block mb-1">Email (Opsional)</span>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full px-3 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </label>
              </div>
            </>
          )}

          <label className="block">
            <span className="text-slate-400 block mb-1">Password</span>
            <input
              type="password"
              required
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'Minimal 6 karakter' : 'Masukkan password'}
              className="w-full px-3 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
            />
          </label>

          {mode === 'register' && (
            <label className="block">
              <span className="text-slate-400 block mb-1">Konfirmasi Password</span>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ulangi password"
                className="w-full px-3 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
              />
            </label>
          )}

          {mode === 'register' && needsBootstrap && hasLegacyData && (
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 cursor-pointer">
              <input
                type="checkbox"
                checked={claimLegacyData}
                onChange={(e) => setClaimLegacyData(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
              />
              <span className="text-[11px] text-amber-200 leading-relaxed">
                <strong>Klaim &amp; pindahkan data bot sebelumnya</strong> (saldo, posisi, histori transaksi, &amp; token MT5 lama) ke akun pertama ini. Jika dimatikan, akun dimulai bersih ($10,000.00).
              </span>
            </label>
          )}

          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            {mode === 'login' ? <Lock className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
            {submitting
              ? 'Memproses...'
              : mode === 'login'
              ? 'Masuk ke Terminal Bot'
              : 'Daftar & Buat Bot Saya'}
          </button>

          <div className="pt-2 border-t border-slate-800/80 flex items-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              Bot user lain yang sedang berjalan tetap independen dan tidak saling memengaruhi.
            </span>
          </div>
        </form>
      </motion.div>
    </div>
  );
};
