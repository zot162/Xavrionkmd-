import { useEffect, useState } from 'react';
import { Activity, AlertOctagon, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../services/api';
import type {
  AssetCategory,
  AutoModeConfig,
  AutoModeLog,
  ConnectedAccount,
  LeveragePolicy,
} from '../types/trading';
import { t, type Lang } from '../i18n/translations';

interface AutoModePageProps {
  lang: Lang;
  accounts: ConnectedAccount[];
  onRefreshWorkspace: () => Promise<void>;
}

const MARKET_OPTIONS: Array<{ id: AssetCategory; label: string }> = [
  { id: 'CRYPTO', label: 'Crypto' },
  { id: 'INDIAN_STOCK', label: 'Indian Stocks' },
  { id: 'INDIAN_FO', label: 'Indian F&O' },
  { id: 'GLOBAL_STOCK', label: 'Global Stocks' },
  { id: 'FOREX', label: 'Forex' },
  { id: 'COMMODITY', label: 'Commodities' },
];

export function AutoModePage({ lang, accounts, onRefreshWorkspace }: AutoModePageProps) {
  const [config, setConfig] = useState<AutoModeConfig | null>(null);
  const [progress, setProgress] = useState({ target: 5, completed: 0, remaining: 5 });
  const [logs, setLogs] = useState<AutoModeLog[]>([]);
  const [confirmStartOpen, setConfirmStartOpen] = useState(false);
  const [feedback, setFeedback] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [scanning, setScanning] = useState(false);

  async function loadAutoState() {
    try {
      const res = await apiRequest<{
        config: AutoModeConfig;
        todayProgress: { target: number; completed: number; remaining: number };
        logs: AutoModeLog[];
      }>('/api/auto-mode');
      setConfig(res.config);
      setProgress(res.todayProgress);
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Auto Mode state.');
    }
  }

  useEffect(() => {
    loadAutoState();
  }, []);

  async function saveConfig(nextCfg: AutoModeConfig, explicitConfirmed = false) {
    setError('');
    setFeedback('');
    try {
      const res = await apiRequest<{ config: AutoModeConfig }>('/api/auto-mode/config', {
        method: 'PUT',
        body: JSON.stringify({ ...nextCfg, explicitConfirmed }),
      });
      setConfig(res.config);
      setConfirmStartOpen(false);
      setFeedback(
        res.config.enabled
          ? 'Automation Engine started. Scanner only executes setups approved by the Risk Engine.'
          : 'Automation Engine settings saved.'
      );
      await loadAutoState();
      await onRefreshWorkspace();
    } catch (err) {
      setConfirmStartOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to update Auto Mode.');
    }
  }

  async function handleEmergencyStop() {
    setError('');
    try {
      await apiRequest('/api/auto-mode/emergency-stop', { method: 'POST' });
      setFeedback('Emergency STOP activated. Auto Mode halted and Risk Kill Switch engaged.');
      await loadAutoState();
      await onRefreshWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to trigger Emergency Stop.');
    }
  }

  async function handleScanCycle() {
    setScanning(true);
    setError('');
    setFeedback('');
    try {
      const res = await apiRequest<{
        cycleResults?: Array<{ symbol: string; action: string; reason: string }>;
        message?: string;
      }>('/api/auto-mode/scan-cycle', { method: 'POST' });
      setFeedback(
        res.message ||
          `Scan complete (${res.cycleResults?.length ?? 0} instruments evaluated). Weak setups are skipped automatically.`
      );
      await loadAutoState();
      await onRefreshWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan cycle failed.');
    } finally {
      setScanning(false);
    }
  }

  if (!config) {
    return <p className="text-sm text-slate-400">Loading Automation Engine configuration...</p>;
  }

  return (
    <div className="space-y-6">
      {/* Header & Emergency Stop */}
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-indigo-400" />
            <h1 className="font-display text-lg font-semibold text-white">Automated Execution Engine</h1>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Multi-instrument quantitative scanner paired with deterministic risk validation. Daily trade target is a soft goal—weak setups are always skipped. On server restart, automation pauses safely until re-confirmed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleScanCycle}
            disabled={scanning}
            className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {t(lang, 'runScanCycle')}
          </button>

          {config.enabled ? (
            <button
              type="button"
              onClick={() => saveConfig({ ...config, enabled: false })}
              className="px-4 py-2 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white rounded-lg whitespace-nowrap shrink-0"
            >
              {t(lang, 'pauseAutoMode')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmStartOpen(true)}
              className="px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {t(lang, 'startAutoMode')}
            </button>
          )}

          <button
            type="button"
            onClick={handleEmergencyStop}
            className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <AlertOctagon className="w-4 h-4" />
            {t(lang, 'emergencyStop')}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200">{error}</div>
      )}
      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/70 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Daily Target Progress Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
          <span className="text-xs text-slate-400">Daily Target</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-white">{progress.target}</div>
        </div>
        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
          <span className="text-xs text-slate-400">Completed Today</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-emerald-400">{progress.completed}</div>
        </div>
        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
          <span className="text-xs text-slate-400">Remaining</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-slate-200">{progress.remaining}</div>
        </div>
        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
          <span className="text-xs text-slate-400">Engine State</span>
          <div
            className={`text-lg font-mono font-semibold ${
              config.killSwitchActive
                ? 'text-rose-400'
                : config.enabled
                ? 'text-emerald-400'
                : 'text-slate-300'
            }`}
          >
            {config.killSwitchActive ? 'KILLED' : config.enabled ? 'ACTIVE' : 'STANDBY'}
          </div>
        </div>
      </div>

      {/* Configuration & Execution Log */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-5 bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-indigo-400" /> Automation & Risk Policy
          </h2>

          <div className="space-y-3 text-xs">
            <div>
              <label htmlFor="auto-account" className="block text-slate-400 mb-1">
                Execution Account
              </label>
              <select
                id="auto-account"
                value={config.accountId}
                onChange={(e) => setConfig({ ...config, accountId: e.target.value })}
                className="w-full px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white"
              >
                {accounts
                  .filter((a) => a.status === 'CONNECTED')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountLabel} ({a.currency} {a.availableBalance.toFixed(2)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="auto-target" className="block text-slate-400 mb-1">
                  Target / Max Trades per Day
                </label>
                <input
                  id="auto-target"
                  type="number"
                  min={1}
                  max={20}
                  value={config.targetTradesPerDay}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      targetTradesPerDay: Number(e.target.value),
                      maxTradesPerDay: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
              <div>
                <label htmlFor="auto-quality" className="block text-slate-400 mb-1">
                  Min Setup Quality (40–95)
                </label>
                <input
                  id="auto-quality"
                  type="number"
                  min={40}
                  max={95}
                  value={config.minSetupQuality}
                  onChange={(e) => setConfig({ ...config, minSetupQuality: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="auto-risk" className="block text-slate-400 mb-1">
                  Max Risk Per Trade (%)
                </label>
                <input
                  id="auto-risk"
                  type="number"
                  step="0.25"
                  value={config.maxRiskPerTradePct}
                  onChange={(e) => setConfig({ ...config, maxRiskPerTradePct: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
              <div>
                <label htmlFor="auto-loss" className="block text-slate-400 mb-1">
                  Max Daily Loss (%)
                </label>
                <input
                  id="auto-loss"
                  type="number"
                  step="0.5"
                  value={config.maxDailyLossPct}
                  onChange={(e) => setConfig({ ...config, maxDailyLossPct: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="auto-lev-policy" className="block text-slate-400 mb-1">
                  Leverage Policy
                </label>
                <select
                  id="auto-lev-policy"
                  value={config.leveragePolicy}
                  onChange={(e) => setConfig({ ...config, leveragePolicy: e.target.value as LeveragePolicy })}
                  className="w-full px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white"
                >
                  <option value="AI_SELECTED">Quant Risk-Selected</option>
                  <option value="USER_MAX">User Max Cap</option>
                  <option value="MAX_AVAILABLE">Max Platform Available</option>
                </select>
              </div>
              <div>
                <label htmlFor="auto-max-lev" className="block text-slate-400 mb-1">
                  User Max Leverage (x)
                </label>
                <input
                  id="auto-max-lev"
                  type="number"
                  min={1}
                  max={200}
                  value={config.userMaxLeverage}
                  onChange={(e) => setConfig({ ...config, userMaxLeverage: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>
            </div>

            <div>
              <span className="block text-slate-400 mb-1.5">Allowed Markets</span>
              <div className="flex flex-wrap gap-2">
                {MARKET_OPTIONS.map((m) => {
                  const active = config.allowedMarkets.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        const next = active
                          ? config.allowedMarkets.filter((x) => x !== m.id)
                          : [...config.allowedMarkets, m.id];
                        setConfig({ ...config, allowedMarkets: next });
                      }}
                      className={`px-2.5 py-1 rounded border text-xs transition-colors ${
                        active
                          ? 'border-indigo-500 bg-indigo-600/20 text-white'
                          : 'border-slate-800 text-slate-400'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => saveConfig(config, false)}
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-medium rounded-lg transition-colors"
            >
              Save Automation Policy
            </button>
          </div>
        </section>

        {/* Transparent Auto Mode Audit & Skipped Signals Log */}
        <section className="xl:col-span-7 bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-white">Scanner & Decision Log</h2>
            <span className="text-xs text-slate-400">Shows executed, skipped, and risk-rejected setups</span>
          </div>
          <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
            {logs.length === 0 ? (
              <p className="p-6 text-xs text-slate-500">
                No scan activity yet. Click "Run Scan Cycle" to evaluate market setups against your risk limits.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800/70 text-slate-400">
                    <th className="py-2.5 px-4 font-medium">Instrument</th>
                    <th className="py-2.5 px-4 font-medium">Signal</th>
                    <th className="py-2.5 px-4 font-medium">Outcome</th>
                    <th className="py-2.5 px-4 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 px-4 font-mono text-white whitespace-nowrap">{l.symbol}</td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        {l.signal} ({l.signalStrength})
                      </td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        <span
                          className={
                            l.action === 'EXECUTED'
                              ? 'text-emerald-400'
                              : l.action === 'SKIPPED'
                              ? 'text-amber-300'
                              : 'text-rose-400'
                          }
                        >
                          {l.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-300">{l.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* Explicit Confirmation Modal to Start Auto Mode */}
      {confirmStartOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-auto-title"
        >
          <div className="w-full max-w-md bg-[#0D111A] border border-slate-800 rounded-xl p-6 space-y-4">
            <h3 id="confirm-auto-title" className="font-display text-base font-semibold text-white">
              Confirm Automated Execution Activation
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Automation will evaluate up to {config.targetTradesPerDay} setups/day with a minimum quality score of{' '}
              {config.minSetupQuality}/100 and max {config.maxRiskPerTradePct}% risk per trade. You can pause or trigger Emergency STOP at any time.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setConfirmStartOpen(false)}
                className="flex-1 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                onClick={() => saveConfig({ ...config, enabled: true, killSwitchActive: false }, true)}
                className="flex-1 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
              >
                Confirm & Start Auto Mode
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
