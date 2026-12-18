import { useEffect, useState } from 'react';
import { Link2, Lock, Plus, RefreshCw, Shield, Trash2, Unlink, X } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { BrokerProviderMeta, ConnectedAccount } from '../types/trading';

interface AccountsPageProps {
  accounts: ConnectedAccount[];
  onRefreshAccounts: () => Promise<void>;
}

export function AccountsPage({ accounts, onRefreshAccounts }: AccountsPageProps) {
  const [providers, setProviders] = useState<BrokerProviderMeta[]>([]);
  const [liveTradingEnabled, setLiveTradingEnabled] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState('binance');
  const [accountLabel, setAccountLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ providers: BrokerProviderMeta[]; liveTradingEnabled: boolean }>('/api/brokers/providers')
      .then((res) => {
        setProviders(res.providers);
        setLiveTradingEnabled(Boolean(res.liveTradingEnabled));
      })
      .catch(() => {});
  }, []);

  const selectedProvider = providers.find((p) => p.id === selectedProviderId);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setFeedback('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          providerId: selectedProviderId,
          accountLabel,
          apiKey,
          apiSecret,
        }),
      });
      setModalOpen(false);
      setAccountLabel('');
      setApiKey('');
      setApiSecret('');
      setFeedback(res.message);
      await onRefreshAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect account.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSync(id: string) {
    setFeedback('');
    setError('');
    setSyncingId(id);
    try {
      const res = await apiRequest<{ message: string; mode?: string }>(`/api/accounts/${id}/sync`, {
        method: 'POST',
      });
      setFeedback(`${res.message}${res.mode ? ` (${res.mode})` : ''}`);
      await onRefreshAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Exchange balance sync failed.');
      await onRefreshAccounts();
    } finally {
      setSyncingId(null);
    }
  }

  async function handleDisconnect(id: string) {
    await apiRequest(`/api/accounts/${id}/disconnect`, { method: 'PATCH' });
    await onRefreshAccounts();
  }

  async function handleDelete(id: string) {
    await apiRequest(`/api/accounts/${id}`, { method: 'DELETE' });
    await onRefreshAccounts();
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-lg font-semibold text-white">Connected Broker & Exchange Accounts</h1>
          <p className="text-xs text-slate-400 max-w-2xl">
            API secrets are encrypted at rest with AES-256-GCM and never returned to the browser. XAVRIONKMD never requests withdrawal permissions or holds customer funds.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setError('');
            setModalOpen(true);
          }}
          className="px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Account
        </button>
      </div>

      {/* Live Trading Safety Lock Banner */}
      <div
        className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
          liveTradingEnabled
            ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
            : 'bg-amber-950/30 border-amber-800/60 text-amber-200'
        }`}
      >
        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          <strong className="font-mono">
            {liveTradingEnabled ? 'LIVE_TRADING_ENABLED=true' : 'LIVE_TRADING_ENABLED=false (Safety Lock Active)'}
          </strong>
          <p className="text-slate-300 mt-0.5">
            {liveTradingEnabled
              ? 'Live exchange order routing is enabled for verified Binance & Bybit accounts. Every order still passes deterministic risk checks and native Stop-Loss confirmation.'
              : 'Live real-money order execution is safety-locked on the server. Demo Sandbox executes simulated orders, while Binance & Bybit accounts support real signed read-only balance synchronization.'}
          </p>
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

      {/* Connected Accounts Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {accounts.map((acc) => {
          const modeLabel = acc.adapterMode || (acc.isDemo ? 'SIMULATED' : 'UNVERIFIED');
          return (
            <div key={acc.id} className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">{acc.accountLabel}</h2>
                  <p className="text-xs text-slate-400">
                    {acc.providerName} · {acc.isDemo ? 'Virtual Demo' : acc.category}
                  </p>
                </div>
                <div className="text-right font-mono text-xs space-y-0.5">
                  <div className={acc.status === 'CONNECTED' ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
                    {acc.status}
                  </div>
                  <div
                    className={`text-[11px] ${
                      modeLabel === 'LIVE_EXCHANGE'
                        ? 'text-emerald-300'
                        : modeLabel === 'SIMULATED'
                        ? 'text-indigo-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {modeLabel}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs font-mono tabular-nums pt-2 border-t border-slate-800/70">
                <div>
                  <span className="text-slate-500 block">Available</span>
                  <span className="text-white">
                    {acc.currency === 'INR' ? '₹' : '$'}
                    {acc.availableBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Margin Used</span>
                  <span className="text-slate-200">
                    {acc.currency === 'INR' ? '₹' : '$'}
                    {acc.marginUsed.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Max Leverage</span>
                  <span className="text-indigo-300">{acc.maxLeverage}x</span>
                </div>
              </div>

              {acc.lastSyncError && (
                <div className="p-2 rounded bg-amber-950/35 border border-amber-800/50 text-[11px] text-amber-200 font-mono">
                  Last Sync Note: {acc.lastSyncError}
                </div>
              )}

              <div className="text-xs text-slate-400">
                Markets: {acc.supportedMarkets.join(' · ')}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
                <button
                  type="button"
                  disabled={syncingId === acc.id}
                  onClick={() => handleSync(acc.id)}
                  className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 rounded-md inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingId === acc.id ? 'animate-spin' : ''}`} />
                  {syncingId === acc.id ? 'Syncing...' : 'Sync Balance'}
                </button>
                {acc.status === 'CONNECTED' && !acc.isDemo && (
                  <button
                    type="button"
                    onClick={() => handleDisconnect(acc.id)}
                    className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-md inline-flex items-center gap-1.5"
                  >
                    <Unlink className="w-3.5 h-3.5" /> Disconnect
                  </button>
                )}
                {!acc.isDemo && (
                  <button
                    type="button"
                    onClick={() => handleDelete(acc.id)}
                    aria-label={`Remove ${acc.accountLabel}`}
                    className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-rose-950/60 text-rose-300 rounded-md inline-flex items-center gap-1.5 ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Supported Providers Directory */}
      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80">
          <h2 className="font-display text-sm font-semibold text-white">Supported Broker & Exchange Integration Matrix</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800/70 text-slate-400">
                <th className="py-2.5 px-4 font-medium">Provider</th>
                <th className="py-2.5 px-4 font-medium">Region</th>
                <th className="py-2.5 px-4 font-medium">Auth Method</th>
                <th className="py-2.5 px-4 font-medium">Max Leverage</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {providers.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 px-4 font-medium text-white">{p.name}</td>
                  <td className="py-2.5 px-4 text-slate-300">{p.region}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-400">{p.authMethod}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-200">{p.maxLeverage}x</td>
                  <td className="py-2.5 px-4 font-mono">
                    <span className={p.integrationStatus === 'AVAILABLE' ? 'text-emerald-400' : 'text-amber-400'}>
                      {p.integrationStatus}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add Account Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-account-title"
        >
          <div className="w-full max-w-lg bg-[#0D111A] border border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="add-account-title" className="font-display text-base font-semibold text-white flex items-center gap-2">
                <Link2 className="w-4 h-4 text-indigo-400" /> Connect Broker or Exchange
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close add account dialog"
                className="p-1.5 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200">
                {error}
              </div>
            )}

            <form onSubmit={handleConnect} className="space-y-4 text-xs">
              <div>
                <label htmlFor="provider-select" className="block text-slate-400 mb-1">
                  Select Broker / Exchange
                </label>
                <select
                  id="provider-select"
                  value={selectedProviderId}
                  onChange={(e) => setSelectedProviderId(e.target.value)}
                  className="w-full px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.integrationStatus})
                    </option>
                  ))}
                </select>
              </div>

              {selectedProvider && (
                <div className="p-3 rounded-lg bg-[#070A10] border border-slate-800 text-slate-300 space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span>Auth: {selectedProvider.authMethod}</span>
                    <span
                      className={
                        selectedProvider.integrationStatus === 'AVAILABLE' ? 'text-emerald-400' : 'text-amber-400'
                      }
                    >
                      {selectedProvider.integrationStatus}
                    </span>
                  </div>
                  <p className="text-slate-400">{selectedProvider.setupHint}</p>
                </div>
              )}

              <div>
                <label htmlFor="acc-label" className="block text-slate-400 mb-1">
                  Account Nickname
                </label>
                <input
                  id="acc-label"
                  type="text"
                  required
                  value={accountLabel}
                  onChange={(e) => setAccountLabel(e.target.value)}
                  placeholder="e.g. Binance Spot Read-Only"
                  className="w-full px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white"
                />
              </div>

              {selectedProvider?.type !== 'DEMO' && (
                <>
                  <div>
                    <label htmlFor="acc-key" className="block text-slate-400 mb-1">
                      Authorized API Key (Trade-Only, No Withdrawals)
                    </label>
                    <input
                      id="acc-key"
                      type="text"
                      required
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Enter exchange/broker API Key"
                      className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="acc-secret" className="block text-slate-400 mb-1">
                      API Secret (Encrypted at rest, never sent back)
                    </label>
                    <input
                      id="acc-secret"
                      type="password"
                      required
                      value={apiSecret}
                      onChange={(e) => setApiSecret(e.target.value)}
                      placeholder="Enter API Secret"
                      className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                    />
                  </div>
                </>
              )}

              <div className="flex items-center gap-2 text-slate-400 text-[11px]">
                <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Zero broker passwords collected. Secrets are AES-256-GCM encrypted before database storage.</span>
              </div>

              <button
                type="submit"
                disabled={submitting || selectedProvider?.integrationStatus === 'UNCONFIGURED'}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-medium rounded-lg"
              >
                {submitting ? 'Verifying with Exchange...' : 'Verify & Connect Account'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
