import { useEffect, useState } from 'react';
import { BellRing, Download, Globe, KeyRound, Shield, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { AuthUser } from '../types/saas';
import type { RiskSettings } from '../types/trading';
import type { Lang } from '../i18n/translations';

interface SettingsHelpPageProps {
  lang: Lang;
  onLanguageChange: (lang: Lang) => void;
  currentUser: AuthUser | null;
  onOpenAuth: () => void;
  onUserUpdated: () => Promise<void>;
}

const TG_CATEGORIES = [
  'AUTO_START',
  'AUTO_STOP',
  'NEW_TRADE',
  'ORDER_FILLED',
  'ORDER_REJECTED',
  'SL_HIT',
  'TP_HIT',
  'RISK_LIMIT',
  'CONNECTION_LOST',
  'DAILY_REPORT',
];

export function SettingsHelpPage({
  lang,
  onLanguageChange,
  currentUser,
  onOpenAuth,
  onUserUpdated,
}: SettingsHelpPageProps) {
  const [risk, setRisk] = useState<RiskSettings | null>(null);
  const [tgChatId, setTgChatId] = useState('');
  const [tgBotToken, setTgBotToken] = useState('');
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgCategories, setTgCategories] = useState<string[]>([]);
  const [devExportAvailable, setDevExportAvailable] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // TOTP MFA state
  const [mfaSecret, setMfaSecret] = useState('');
  const [mfaUri, setMfaUri] = useState('');
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [disableMfaInput, setDisableMfaInput] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest<{ riskSettings: RiskSettings }>('/api/risk/settings'),
      apiRequest<{ config: { chatId: string; enabled: boolean; categories: string[] } }>('/api/telegram/config'),
      apiRequest<{ available: boolean }>('/api/dev/export-status').catch(() => ({ available: false })),
    ])
      .then(([r, tg, exp]) => {
        setRisk(r.riskSettings);
        setTgChatId(tg.config.chatId);
        setTgEnabled(tg.config.enabled);
        setTgCategories(tg.config.categories);
        setDevExportAvailable(Boolean(exp?.available));
      })
      .catch(() => {});
  }, []);

  async function handleDownloadZip() {
    setError('');
    setFeedback('');
    setDownloadingZip(true);
    try {
      const res = await fetch('/api/dev/export-source.zip');
      if (!res.ok) throw new Error('Project ZIP download is only available in workspace dev mode or via Super Admin.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'XAVRIONKMD-fullstack.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback('XAVRIONKMD-fullstack.zip downloaded! Extract it in VS Code and run npm install.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download ZIP.');
    } finally {
      setDownloadingZip(false);
    }
  }

  async function saveRisk(e: React.FormEvent) {
    e.preventDefault();
    if (!risk) return;
    setError('');
    setFeedback('');
    try {
      const res = await apiRequest<{ riskSettings: RiskSettings }>('/api/risk/settings', {
        method: 'PUT',
        body: JSON.stringify(risk),
      });
      setRisk(res.riskSettings);
      setFeedback('Deterministic Risk Management Engine settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save risk settings.');
    }
  }

  async function saveTelegram(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setFeedback('');
    try {
      await apiRequest('/api/telegram/config', {
        method: 'PUT',
        body: JSON.stringify({
          botToken: tgBotToken || undefined,
          chatId: tgChatId,
          enabled: tgEnabled,
          categories: tgCategories,
        }),
      });
      setTgBotToken('');
      setFeedback('Telegram notification settings encrypted and saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save Telegram settings.');
    }
  }

  async function handleStartMfaSetup() {
    setError('');
    setFeedback('');
    setMfaBusy(true);
    try {
      const res = await apiRequest<{ secret: string; otpAuthUri: string }>('/api/auth/mfa/setup', {
        method: 'POST',
      });
      setMfaSecret(res.secret);
      setMfaUri(res.otpAuthUri);
      setRecoveryCodes([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize MFA setup.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function handleEnableMfa(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setFeedback('');
    setMfaBusy(true);
    try {
      const res = await apiRequest<{ mfaEnabled: boolean; recoveryCodes: string[] }>('/api/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaVerifyCode.trim() }),
      });
      setRecoveryCodes(res.recoveryCodes);
      setMfaSecret('');
      setMfaUri('');
      setMfaVerifyCode('');
      setFeedback('TOTP Two-Factor Authentication enabled. Store your backup recovery codes safely.');
      await onUserUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid 6-digit TOTP code.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function handleDisableMfa(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setFeedback('');
    setMfaBusy(true);
    try {
      const val = disableMfaInput.trim();
      const isSixDigits = /^\d{6}$/.test(val);
      await apiRequest('/api/auth/mfa/disable', {
        method: 'POST',
        body: JSON.stringify(isSixDigits ? { code: val } : { password: val }),
      });
      setDisableMfaInput('');
      setRecoveryCodes([]);
      setFeedback('Two-Factor Authentication disabled.');
      await onUserUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disable MFA.');
    } finally {
      setMfaBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-white">Settings, Security & Risk Limits</h1>
          <p className="text-xs text-slate-400">
            Configure deterministic Risk Engine rules, Two-Factor Authentication (TOTP MFA), Telegram alerts, and English/Hindi language.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-indigo-400" />
          <label htmlFor="lang-select" className="text-xs text-slate-400">
            Language
          </label>
          <select
            id="lang-select"
            value={lang}
            onChange={(e) => onLanguageChange(e.target.value as Lang)}
            className="px-3 py-1.5 text-xs bg-[#070A10] border border-slate-700 rounded-lg text-white"
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी (Hindi)</option>
          </select>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/70 text-xs text-emerald-200">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200">{error}</div>
      )}

      {devExportAvailable && (
        <section className="bg-[#0D111A] border border-indigo-500/40 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-sm font-semibold text-white">Download Complete Project Source (.zip)</h2>
            <p className="text-xs text-slate-400">
              Full frontend + backend + migrations + tests + Docker setup packaged cleanly for VS Code (excludes local secrets & runtime DB).
            </p>
          </div>
          <button
            type="button"
            disabled={downloadingZip}
            onClick={handleDownloadZip}
            className="px-4 py-2.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            {downloadingZip ? 'Packaging ZIP...' : 'Download XAVRIONKMD-fullstack.zip'}
          </button>
        </section>
      )}

      {/* Two-Factor Authentication (RFC 6238 TOTP MFA) */}
      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-400" />
            <h2 className="font-display text-sm font-semibold text-white">
              Two-Factor Authentication (RFC 6238 TOTP MFA)
            </h2>
          </div>
          {currentUser && (
            <span
              className={`font-mono font-semibold ${
                currentUser.mfaEnabled ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {currentUser.mfaEnabled ? 'MFA ENABLED' : 'MFA NOT ENABLED'}
            </span>
          )}
        </div>

        {!currentUser ? (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-[#070A10] border border-slate-800 rounded-lg">
            <p className="text-slate-400">
              Sign in with a registered account or Super Admin credentials to enroll an authenticator app and backup recovery codes.
            </p>
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg"
            >
              Sign In to Manage MFA
            </button>
          </div>
        ) : currentUser.mfaEnabled ? (
          <div className="space-y-3">
            {recoveryCodes.length > 0 && (
              <div className="p-3 bg-emerald-950/30 border border-emerald-800/60 rounded-lg space-y-2">
                <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" /> Save Your One-Time Backup Recovery Codes Now
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-white">
                  {recoveryCodes.map((c) => (
                    <span key={c} className="px-2 py-1 bg-[#070A10] border border-slate-800 rounded text-center">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <form onSubmit={handleDisableMfa} className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                required
                value={disableMfaInput}
                onChange={(e) => setDisableMfaInput(e.target.value)}
                placeholder="Enter 6-digit TOTP or account password to disable MFA"
                className="flex-1 min-w-[240px] px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white font-mono"
              />
              <button
                type="submit"
                disabled={mfaBusy}
                className="px-4 py-2 bg-rose-950/70 hover:bg-rose-900/70 border border-rose-800 text-rose-200 font-medium rounded-lg"
              >
                Disable MFA
              </button>
            </form>
          </div>
        ) : !mfaSecret ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-slate-400">
              Protect Super Admin and trading account logins with Google Authenticator, Authy, or 1Password TOTP verification.
            </p>
            <button
              type="button"
              disabled={mfaBusy}
              onClick={handleStartMfaSetup}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg"
            >
              Setup Authenticator App
            </button>
          </div>
        ) : (
          <form onSubmit={handleEnableMfa} className="space-y-3 p-4 bg-[#070A10] border border-slate-800 rounded-lg">
            <div>
              <span className="text-slate-400 block mb-1">1. Add this Base32 Secret to your Authenticator App:</span>
              <code className="block p-2 bg-[#0D111A] border border-slate-800 rounded font-mono text-indigo-300 break-all">
                {mfaSecret}
              </code>
            </div>
            <div>
              <span className="text-slate-400 block mb-1">otpauth:// Provisioning URI:</span>
              <code className="block p-2 bg-[#0D111A] border border-slate-800 rounded font-mono text-[11px] text-slate-300 break-all">
                {mfaUri}
              </code>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                required
                value={mfaVerifyCode}
                onChange={(e) => setMfaVerifyCode(e.target.value)}
                placeholder="Enter 6-digit code from app"
                className="flex-1 min-w-[200px] px-3 py-2 bg-[#0D111A] border border-slate-700 rounded-lg text-white font-mono"
              />
              <button
                type="submit"
                disabled={mfaBusy}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-lg"
              >
                Verify & Enable MFA
              </button>
            </div>
          </form>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Risk Engine Settings */}
        {risk && (
          <form onSubmit={saveRisk} className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-400" /> Risk Management Engine Limits
              </h2>
              <label className="flex items-center gap-2 text-rose-300 font-mono">
                <input
                  type="checkbox"
                  checked={risk.killSwitchActive}
                  onChange={(e) => setRisk({ ...risk, killSwitchActive: e.target.checked })}
                />
                Kill Switch Active
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Max Risk Per Trade (%)</label>
                <input
                  type="number"
                  step="0.25"
                  value={risk.maxRiskPerTradePct}
                  onChange={(e) => setRisk({ ...risk, maxRiskPerTradePct: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Max Daily Loss (%)</label>
                <input
                  type="number"
                  step="0.5"
                  value={risk.maxDailyLossPct}
                  onChange={(e) => setRisk({ ...risk, maxDailyLossPct: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Max Open Positions</label>
                <input
                  type="number"
                  value={risk.maxOpenPositions}
                  onChange={(e) => setRisk({ ...risk, maxOpenPositions: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Max Portfolio Exposure (%)</label>
                <input
                  type="number"
                  value={risk.maxExposurePct}
                  onChange={(e) => setRisk({ ...risk, maxExposurePct: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Max Margin Utilization (%)</label>
                <input
                  type="number"
                  value={risk.maxMarginUtilizationPct}
                  onChange={(e) => setRisk({ ...risk, maxMarginUtilizationPct: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Max Consecutive Losses</label>
                <input
                  type="number"
                  value={risk.maxConsecutiveLosses}
                  onChange={(e) => setRisk({ ...risk, maxConsecutiveLosses: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg"
            >
              Save Risk Engine Rules
            </button>
          </form>
        )}

        {/* Telegram Notifications */}
        <form onSubmit={saveTelegram} className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
              <BellRing className="w-4 h-4 text-indigo-400" /> Telegram Bot Alerts (Optional)
            </h2>
            <label className="flex items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={tgEnabled}
                onChange={(e) => setTgEnabled(e.target.checked)}
              />
              Enable Telegram
            </label>
          </div>

          <div>
            <label className="block text-slate-400 mb-1">Telegram Bot Token (Encrypted at rest)</label>
            <input
              type="password"
              value={tgBotToken}
              onChange={(e) => setTgBotToken(e.target.value)}
              placeholder="Paste BotFather token to update"
              className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1">Telegram Chat ID</label>
            <input
              type="text"
              value={tgChatId}
              onChange={(e) => setTgChatId(e.target.value)}
              placeholder="e.g. 123456789"
              className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
            />
          </div>

          <div>
            <span className="block text-slate-400 mb-1.5">Alert Categories</span>
            <div className="flex flex-wrap gap-1.5">
              {TG_CATEGORIES.map((cat) => {
                const active = tgCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      setTgCategories(
                        active ? tgCategories.filter((c) => c !== cat) : [...tgCategories, cat]
                      )
                    }
                    className={`px-2 py-1 rounded border font-mono text-[11px] ${
                      active
                        ? 'border-indigo-500 bg-indigo-600/20 text-white'
                        : 'border-slate-800 text-slate-500'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-medium rounded-lg"
          >
            Save Telegram Configuration
          </button>
        </form>
      </div>

      {/* Beginner Guide */}
      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-3 text-xs text-slate-300 leading-relaxed">
        <h2 className="font-display text-sm font-semibold text-white">Beginner Trading & Safety Guide</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <h3 className="font-semibold text-indigo-300 mb-1">1. What are LONG and SHORT?</h3>
            <p>
              <strong>LONG</strong> means you profit when price rises. <strong>SHORT</strong> means you profit when price falls. Always set a Stop-Loss so one bad move never drains your account.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-indigo-300 mb-1">2. Non-Custodial Broker Links</h3>
            <p>
              XAVRIONKMD never holds customer funds and never requests withdrawal permissions. Connect your broker or exchange with trade-only API keys, or practice in the Demo Sandbox first.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-indigo-300 mb-1">3. Deterministic Risk Gate</h3>
            <p>
              Every manual or automated order must pass max per-trade risk, daily loss, slippage tolerance, native Stop-Loss checks, and duplicate protection before reaching any broker.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
