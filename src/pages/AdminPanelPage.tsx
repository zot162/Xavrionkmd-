import { useEffect, useState } from 'react';
import { Database, Download, Edit3, Plus, ShieldCheck } from 'lucide-react';
import { apiRequest, getAuthToken } from '../services/api';
import type { AuthUser, RevenueAnalytics, SubscriptionPlan } from '../types/saas';

interface AdminPanelPageProps {
  currentUser: AuthUser | null;
  onOpenAuth: () => void;
}

interface AuditChainResult {
  valid: boolean;
  totalEntries: number;
  brokenAtId?: string;
}

export function AdminPanelPage({ currentUser, onOpenAuth }: AdminPanelPageProps) {
  const [analytics, setAnalytics] = useState<RevenueAnalytics | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [transactions, setTransactions] = useState<Array<Record<string, unknown>>>([]);
  const [coupons, setCoupons] = useState<Array<Record<string, unknown>>>([]);
  const [flags, setFlags] = useState<Array<{ key: string; enabled: number; description: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [migrations, setMigrations] = useState<Array<{ version: string; name: string; applied_at: string }>>([]);
  const [keyManagementMode, setKeyManagementMode] = useState('');
  const [liveTradingEnabled, setLiveTradingEnabled] = useState(false);
  const [auditChainStatus, setAuditChainStatus] = useState<{
    system: AuditChainResult;
    subscription: AuditChainResult;
  } | null>(null);
  const [lastBackup, setLastBackup] = useState<{ fileName: string; bytes: number; sha256: string } | null>(null);
  const [backingUp, setBackingUp] = useState(false);

  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [newCoupon, setNewCoupon] = useState({ code: '', discountValue: 15, maxUses: 100 });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const isAdmin = currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'SUPER_ADMIN');

  async function loadAdmin() {
    if (!isAdmin) return;
    try {
      const res = await apiRequest<{
        analytics: RevenueAnalytics;
        plans: SubscriptionPlan[];
        users: Array<Record<string, unknown>>;
        transactions: Array<Record<string, unknown>>;
        coupons: Array<Record<string, unknown>>;
        flags: Array<{ key: string; enabled: number; description: string }>;
        auditLogs: Array<Record<string, unknown>>;
        migrations?: Array<{ version: string; name: string; applied_at: string }>;
        keyManagementMode?: string;
        liveTradingEnabled?: boolean;
        auditChainStatus?: { system: AuditChainResult; subscription: AuditChainResult };
      }>('/api/admin/overview');
      setAnalytics(res.analytics);
      setPlans(res.plans);
      setUsers(res.users);
      setTransactions(res.transactions);
      setCoupons(res.coupons);
      setFlags(res.flags);
      setAuditLogs(res.auditLogs);
      setMigrations(res.migrations || []);
      setKeyManagementMode(res.keyManagementMode || '');
      setLiveTradingEnabled(Boolean(res.liveTradingEnabled));
      setAuditChainStatus(res.auditChainStatus || null);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin overview.');
    }
  }

  useEffect(() => {
    loadAdmin();
  }, [currentUser?.id, currentUser?.role]);

  if (!isAdmin) {
    return (
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-8 max-w-xl mx-auto text-center space-y-4">
        <ShieldCheck className="w-8 h-8 text-indigo-400 mx-auto" />
        <h1 className="font-display text-lg font-semibold text-white">Super Admin & Operations Console</h1>
        <p className="text-xs text-slate-400 leading-relaxed">
          Sign in with an authorized Admin or Super Admin account (<code>kamruddinkhan708@gmail.com</code>). If you are setting up this instance for the first time, use <strong>Claim Admin</strong> inside Sign In to set your root password.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="px-5 py-2.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
        >
          Sign In / Claim Super Admin
        </button>
      </div>
    );
  }

  async function savePlanEdit() {
    if (!editingPlan) return;
    setError('');
    try {
      await apiRequest(`/api/admin/plans/${editingPlan.id}`, {
        method: 'PUT',
        body: JSON.stringify(editingPlan),
      });
      setEditingPlan(null);
      setFeedback(`Updated plan "${editingPlan.name}" (₹${editingPlan.monthlyPriceInr}/mo). Live pricing updated immediately.`);
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update plan.');
    }
  }

  async function createCoupon(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/admin/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: newCoupon.code,
          discountType: 'PERCENT',
          discountValue: newCoupon.discountValue,
          maxUses: newCoupon.maxUses,
        }),
      });
      setNewCoupon({ code: '', discountValue: 15, maxUses: 100 });
      setFeedback('Coupon created.');
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create coupon.');
    }
  }

  async function overrideUserSub(targetUserId: string, planId: string) {
    await apiRequest('/api/admin/subscriptions/override', {
      method: 'POST',
      body: JSON.stringify({ targetUserId, planId, status: 'ACTIVE', extendDays: 30 }),
    });
    setFeedback('Subscriber plan updated and logged to immutable audit trail.');
    await loadAdmin();
  }

  async function toggleFlag(key: string, enabled: boolean) {
    await apiRequest(`/api/admin/flags/${key}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    });
    await loadAdmin();
  }

  async function processRefund(transactionId: string) {
    setError('');
    try {
      await apiRequest('/api/admin/refunds', {
        method: 'POST',
        body: JSON.stringify({ transactionId, reason: 'Admin issued refund' }),
      });
      setFeedback('Refund processed.');
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refund processing failed.');
    }
  }

  async function handleCreateBackup() {
    setError('');
    setFeedback('');
    setBackingUp(true);
    try {
      const res = await apiRequest<{ backup: { fileName: string; bytes: number; sha256: string } }>('/api/admin/backup', {
        method: 'POST',
      });
      setLastBackup(res.backup);
      setFeedback(`Hot database backup created: ${res.backup.fileName}`);
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Database backup failed.');
    } finally {
      setBackingUp(false);
    }
  }

  async function downloadProjectZip() {
    setError('');
    try {
      const token = getAuthToken();
      const res = await fetch('/api/admin/export-source.zip', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Failed to export project ZIP.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'XAVRIONKMD-fullstack.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback('Complete project ZIP downloaded. Extract it in VS Code and run npm install.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export project ZIP.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-white">Super Admin Control Panel</h1>
          <p className="text-xs text-slate-400">
            Configure subscription pricing, feature limits, coupons, user access, refunds, backups, and platform flags in real time.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {currentUser.role === 'SUPER_ADMIN' && (
            <>
              <button
                type="button"
                disabled={backingUp}
                onClick={handleCreateBackup}
                className="px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Database className="w-3.5 h-3.5 text-emerald-400" />
                {backingUp ? 'Backing up...' : 'Create Hot Backup'}
              </button>
              <button
                type="button"
                onClick={downloadProjectZip}
                className="px-3 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Download Complete Source (.zip)
              </button>
            </>
          )}
          <span className="font-mono text-xs text-indigo-300">{currentUser.email} ({currentUser.role})</span>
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

      {/* System Security, Migrations & Audit Chain Integrity */}
      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-3 text-xs">
        <h2 className="font-display text-sm font-semibold text-white">Security Posture, Migrations & Audit Integrity</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 font-mono">
          <div className="p-3 bg-[#070A10] border border-slate-800 rounded-lg">
            <span className="text-slate-400 block">Key Management</span>
            <span className="text-indigo-300">{keyManagementMode || 'ENV'}</span>
          </div>
          <div className="p-3 bg-[#070A10] border border-slate-800 rounded-lg">
            <span className="text-slate-400 block">Live Trading Gate</span>
            <span className={liveTradingEnabled ? 'text-emerald-400' : 'text-amber-300'}>
              {liveTradingEnabled ? 'ENABLED' : 'LOCKED (FALSE)'}
            </span>
          </div>
          <div className="p-3 bg-[#070A10] border border-slate-800 rounded-lg">
            <span className="text-slate-400 block">Schema Migrations</span>
            <span className="text-emerald-400">{migrations.length} Applied</span>
          </div>
          <div className="p-3 bg-[#070A10] border border-slate-800 rounded-lg">
            <span className="text-slate-400 block">Audit Hash Chains</span>
            <span
              className={
                auditChainStatus?.system.valid && auditChainStatus?.subscription.valid
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }
            >
              {auditChainStatus
                ? `SYS ${auditChainStatus.system.valid ? 'OK' : 'BROKEN'} (${auditChainStatus.system.totalEntries}) · SUB ${
                    auditChainStatus.subscription.valid ? 'OK' : 'BROKEN'
                  } (${auditChainStatus.subscription.totalEntries})`
                : 'VERIFIED'}
            </span>
          </div>
        </div>
        {lastBackup && (
          <div className="p-3 bg-emerald-950/30 border border-emerald-800/50 rounded-lg font-mono text-[11px] text-emerald-200">
            Latest Snapshot: {lastBackup.fileName} ({lastBackup.bytes.toLocaleString()} bytes) · SHA-256: {lastBackup.sha256}
          </div>
        )}
      </section>

      {/* Revenue Analytics (Actual Collected vs Projected MRR/ARR) */}
      {analytics && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Actual Collected Revenue</span>
            <div className="text-xl font-mono tabular-nums font-semibold text-emerald-400">
              ₹{analytics.actualCollectedRevenueInr.toFixed(2)}
            </div>
            <p className="text-[11px] text-slate-500">Refunds: ₹{analytics.refundTotalInr.toFixed(2)}</p>
          </div>
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Projected MRR / ARR</span>
            <div className="text-xl font-mono tabular-nums font-semibold text-white">
              ₹{analytics.projectedMrrInr.toFixed(0)} / ₹{analytics.projectedArrInr.toFixed(0)}
            </div>
            <p className="text-[11px] text-slate-500">Based on active paid subscriptions</p>
          </div>
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Subscribers (Paid / Free / Trial)</span>
            <div className="text-xl font-mono tabular-nums font-semibold text-white">
              {analytics.paidUsers} / {analytics.freeUsers} / {analytics.trialUsers}
            </div>
            <p className="text-[11px] text-slate-500">Total: {analytics.totalSubscribers}</p>
          </div>
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Failed Payments / Expired</span>
            <div className="text-xl font-mono tabular-nums font-semibold text-rose-400">
              {analytics.failedPaymentsCount} / {analytics.expiredSubscriptions}
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Plan & Price Editor */}
      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-white">Subscription Plans & Pricing Editor</h2>
          <span className="text-xs text-slate-400">Changes update customer pricing page immediately</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800/70 text-slate-400">
                <th className="py-2.5 px-4 font-medium">Plan</th>
                <th className="py-2.5 px-4 font-medium text-right">Monthly (INR)</th>
                <th className="py-2.5 px-4 font-medium text-right">Yearly (INR)</th>
                <th className="py-2.5 px-4 font-medium text-right">Trial Days</th>
                <th className="py-2.5 px-4 font-medium">Active</th>
                <th className="py-2.5 px-4 font-medium text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {plans.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-white">{p.name}</div>
                    <div className="text-slate-500">{p.audienceLabel}</div>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-white">₹{p.monthlyPriceInr}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">₹{p.yearlyPriceInr}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">{p.trialDays}d</td>
                  <td className="py-2.5 px-4 font-mono">{p.isActive ? 'ACTIVE' : 'INACTIVE'}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => setEditingPlan(JSON.parse(JSON.stringify(p)))}
                      aria-label={`Edit ${p.name} plan`}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded inline-flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Plan Editor Inline Modal */}
      {editingPlan && (
        <div className="bg-[#0D111A] border border-indigo-500/60 rounded-xl p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold text-white">Editing Plan: {editingPlan.name}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Plan Name</label>
              <input
                type="text"
                value={editingPlan.name}
                onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
                className="w-full px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Monthly Price (₹)</label>
              <input
                type="number"
                value={editingPlan.monthlyPriceInr}
                onChange={(e) => setEditingPlan({ ...editingPlan, monthlyPriceInr: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Yearly Price (₹)</label>
              <input
                type="number"
                value={editingPlan.yearlyPriceInr}
                onChange={(e) => setEditingPlan({ ...editingPlan, yearlyPriceInr: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Trial Days</label>
              <input
                type="number"
                value={editingPlan.trialDays}
                onChange={(e) => setEditingPlan({ ...editingPlan, trialDays: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
            {editingPlan.features.map((feat, idx) => (
              <div key={feat.featureKey} className="flex items-center justify-between gap-2 p-2 bg-[#070A10] border border-slate-800 rounded">
                <label className="flex items-center gap-2 text-slate-200">
                  <input
                    type="checkbox"
                    checked={feat.isEnabled}
                    onChange={(e) => {
                      const next = [...editingPlan.features];
                      next[idx] = { ...feat, isEnabled: e.target.checked };
                      setEditingPlan({ ...editingPlan, features: next });
                    }}
                  />
                  {feat.featureLabel}
                </label>
                {feat.unit !== 'boolean' && (
                  <input
                    type="number"
                    placeholder="Unlimited"
                    value={feat.limitValue ?? ''}
                    onChange={(e) => {
                      const next = [...editingPlan.features];
                      next[idx] = {
                        ...feat,
                        limitValue: e.target.value === '' ? null : Number(e.target.value),
                      };
                      setEditingPlan({ ...editingPlan, features: next });
                    }}
                    className="w-24 px-2 py-1 font-mono bg-[#0D111A] border border-slate-700 rounded text-white text-right"
                  />
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setEditingPlan(null)}
              className="px-4 py-2 text-xs bg-slate-800 text-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={savePlanEdit}
              className="px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
            >
              Save Plan Changes
            </button>
          </div>
        </div>
      )}

      {/* Subscribers & Coupons */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80">
            <h2 className="font-display text-sm font-semibold text-white">Subscriber Management ({users.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-slate-400">
                  <th className="py-2.5 px-4 font-medium">User</th>
                  <th className="py-2.5 px-4 font-medium">Plan / Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Override Plan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {users.map((u) => (
                  <tr key={String(u.id)}>
                    <td className="py-2.5 px-4">
                      <div className="text-white font-medium">{String(u.name)}</div>
                      <div className="text-slate-500">
                        {String(u.email)} · {String(u.role)} · {Boolean(u.mfa_enabled) ? 'MFA' : 'No MFA'}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">
                      {String(u.plan_name || 'None')} ({String(u.sub_status || '—')})
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <select
                        aria-label={`Override plan for ${String(u.email)}`}
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) overrideUserSub(String(u.id), e.target.value);
                        }}
                        className="px-2 py-1 bg-[#070A10] border border-slate-700 rounded text-slate-200"
                      >
                        <option value="">Grant / Switch...</option>
                        {plans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-white">Coupons & Feature Flags</h2>
          <form onSubmit={createCoupon} className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              required
              placeholder="Coupon Code"
              value={newCoupon.code}
              onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value })}
              className="px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white font-mono uppercase"
            />
            <input
              type="number"
              min={1}
              max={90}
              value={newCoupon.discountValue}
              onChange={(e) => setNewCoupon({ ...newCoupon, discountValue: Number(e.target.value) })}
              className="w-20 px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white font-mono"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add % Coupon
            </button>
          </form>

          <div className="space-y-1.5 text-xs font-mono">
            {coupons.map((c) => (
              <div key={String(c.id)} className="flex justify-between px-3 py-2 bg-[#070A10] border border-slate-800 rounded">
                <span className="text-indigo-300">{String(c.code)}</span>
                <span className="text-slate-300">
                  {String(c.discount_value)}% off · Used {String(c.current_uses)}/{String(c.max_uses)}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-800/80 space-y-2 text-xs">
            {flags.map((f) => (
              <label key={f.key} className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-slate-300">{f.description}</span>
                <input
                  type="checkbox"
                  checked={Boolean(f.enabled)}
                  onChange={(e) => toggleFlag(f.key, e.target.checked)}
                />
              </label>
            ))}
          </div>
        </section>
      </div>

      {/* Transactions & Audit Logs */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80">
            <h2 className="font-display text-sm font-semibold text-white">Payment Transactions & Refunds</h2>
          </div>
          <div className="divide-y divide-slate-800/60 text-xs max-h-64 overflow-y-auto">
            {transactions.length === 0 ? (
              <p className="p-4 text-slate-500">No transactions recorded yet.</p>
            ) : (
              transactions.map((t) => (
                <div key={String(t.id)} className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-white">
                      {String(t.provider)} · ₹{Number(t.total_inr).toFixed(2)}
                    </div>
                    <div className="text-slate-500">{String(t.provider_order_id)}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-slate-300">{String(t.status)}</span>
                    {t.status === 'SUCCESS' && (
                      <button
                        type="button"
                        onClick={() => processRefund(String(t.id))}
                        className="px-2 py-1 bg-rose-950/60 border border-rose-800 text-rose-200 rounded"
                      >
                        Refund
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80">
            <h2 className="font-display text-sm font-semibold text-white">Immutable Subscription Audit Trail</h2>
          </div>
          <div className="divide-y divide-slate-800/60 text-xs max-h-64 overflow-y-auto">
            {auditLogs.length === 0 ? (
              <p className="p-4 text-slate-500">No audit entries yet.</p>
            ) : (
              auditLogs.map((a) => (
                <div key={String(a.id)} className="px-4 py-2.5">
                  <div className="flex items-center justify-between font-mono text-indigo-300">
                    <span>{String(a.action)}</span>
                    {Boolean(a.entry_hash) && (
                      <span className="text-[10px] text-slate-500">{String(a.entry_hash).slice(0, 12)}…</span>
                    )}
                  </div>
                  <div className="text-slate-400 truncate">{String(a.details_json)}</div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
