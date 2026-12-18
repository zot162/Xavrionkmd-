import { ArrowUpRight, Bell, CheckCircle2, Play, Shield, Terminal, Wallet } from 'lucide-react';
import type {
  AutoModeConfig,
  ConnectedAccount,
  DailyReport,
  Instrument,
  NotificationItem,
  OrderRecord,
  PositionRecord,
} from '../types/trading';
import type { SubscriptionPlan, UserSubscription } from '../types/saas';
import { t, type Lang } from '../i18n/translations';

interface DashboardPageProps {
  lang: Lang;
  accounts: ConnectedAccount[];
  positions: PositionRecord[];
  orders: OrderRecord[];
  watchlist: Instrument[];
  autoConfig: AutoModeConfig | null;
  report: DailyReport | null;
  notifications: NotificationItem[];
  subscription: UserSubscription | null;
  plan: SubscriptionPlan | null;
  onNavigate: (page: string, symbol?: string) => void;
  onMarkNotificationsRead: () => void;
}

export function DashboardPage({
  lang,
  accounts,
  positions,
  orders,
  watchlist,
  autoConfig,
  report,
  notifications,
  subscription,
  plan,
  onNavigate,
  onMarkNotificationsRead,
}: DashboardPageProps) {
  const openPositions = positions.filter((p) => p.status === 'OPEN');
  const totalDemoBalance = accounts
    .filter((a) => a.isDemo)
    .reduce((s, a) => s + a.availableBalance + a.marginUsed, 0);
  const totalLiveUsdBalance = accounts
    .filter((a) => !a.isDemo && a.currency === 'USD')
    .reduce((s, a) => s + a.availableBalance + a.marginUsed, 0);
  const totalUnrealized = openPositions.reduce((s, p) => s + p.unrealizedPnl, 0);
  const todayRealized = report?.netRealizedPnl ?? 0;
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="space-y-6">
      {/* Onboarding & Workspace Banner */}
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-mono text-indigo-400">
            {t(lang, 'demoModeBanner')}
          </p>
          <h1 className="font-display text-xl font-semibold text-white tracking-tight">
            {lang === 'hi'
              ? 'XAVRIONKMD निष्पादन टर्मिनल'
              : 'XAVRIONKMD Multi-Broker Execution Terminal'}
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            {lang === 'hi'
              ? 'अपने ब्रोकर या क्रिप्टो एक्सचेंज खाते जोड़ें, तकनीकी चार्ट विश्लेषण देखें और डिटरमिनिस्टिक रिस्क इंजन के साथ सुरक्षित ट्रेड करें।'
              : 'Connect authorized broker or exchange APIs, inspect deterministic technical analysis on TradingView charts, and validate every order through the Risk Engine.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('manual')}
            className="px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            {lang === 'hi' ? 'ट्रेडिंग शुरू करें' : 'Open Trading Terminal'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            className="px-4 py-2 text-xs font-medium bg-slate-800/80 hover:bg-slate-800 text-slate-100 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {t(lang, 'addAccount')}
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4 space-y-1">
          <span className="text-xs text-slate-400">{t(lang, 'availableBalance')}</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-white">
            ${totalDemoBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="text-xs text-slate-500 font-mono">
            Demo Virtual · Live USD: ${totalLiveUsdBalance.toFixed(2)}
          </p>
        </div>

        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4 space-y-1">
          <span className="text-xs text-slate-400">{t(lang, 'todayRealizedPnl')}</span>
          <div
            className={`text-2xl font-mono tabular-nums font-semibold ${
              todayRealized >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {todayRealized >= 0 ? '+' : ''}${todayRealized.toFixed(2)}
          </div>
          <p className="text-xs text-slate-500 font-mono">
            Unrealized: {totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}
          </p>
        </div>

        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4 space-y-1">
          <span className="text-xs text-slate-400">
            {t(lang, 'openPositions')} / {t(lang, 'todayTrades')}
          </span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-white">
            {openPositions.length} <span className="text-sm text-slate-500 font-normal">open</span> ·{' '}
            {orders.filter((o) => o.status === 'FILLED').length}
          </div>
          <p className="text-xs text-slate-500">
            Win rate today: {report?.winRatePct ?? 0}%
          </p>
        </div>

        <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4 space-y-1">
          <span className="text-xs text-slate-400">
            {t(lang, 'autoModeStatus')} · {plan?.name || 'Free'}
          </span>
          <div className="flex items-center justify-between">
            <span
              className={`text-lg font-mono font-semibold ${
                autoConfig?.killSwitchActive
                  ? 'text-rose-400'
                  : autoConfig?.enabled
                  ? 'text-emerald-400'
                  : 'text-slate-300'
              }`}
            >
              {autoConfig?.killSwitchActive
                ? 'KILL SWITCH ACTIVE'
                : autoConfig?.enabled
                ? 'RUNNING'
                : 'PAUSED'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('auto')}
              className="text-xs text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap"
            >
              Configure →
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Quant Engine: Ready · Plan: {subscription?.status || 'ACTIVE'}
          </p>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left 2 Columns: Account Balances + Market Watchlist + Open Positions */}
        <div className="xl:col-span-2 space-y-6">
          {/* Connected Accounts Overview */}
          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/80">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-indigo-400" />
                <h2 className="font-display text-sm font-semibold text-white">Connected Accounts</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap"
              >
                Manage Accounts →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/70 text-xs text-slate-400">
                    <th className="py-2.5 px-4 font-medium">Account</th>
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Available</th>
                    <th className="py-2.5 px-4 font-medium text-right">Margin Used</th>
                    <th className="py-2.5 px-4 font-medium text-right">Realized P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {accounts.map((acc) => (
                    <tr key={acc.id} className="hover:bg-slate-800/30">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-100">{acc.accountLabel}</div>
                        <div className="text-slate-500">{acc.providerName}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-300">
                        {acc.isDemo ? 'Virtual Demo' : acc.category}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-mono font-medium ${
                            acc.status === 'CONNECTED' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {acc.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-100">
                        {acc.currency === 'INR' ? '₹' : '$'}
                        {acc.availableBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400">
                        {acc.currency === 'INR' ? '₹' : '$'}
                        {acc.marginUsed.toFixed(2)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums ${
                          acc.realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {acc.realizedPnl >= 0 ? '+' : ''}
                        {acc.realizedPnl.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Market Overview & Watchlist */}
          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/80">
              <h2 className="font-display text-sm font-semibold text-white">Market Overview · Watchlist</h2>
              <button
                type="button"
                onClick={() => onNavigate('markets')}
                className="text-xs text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap"
              >
                Explore All Markets →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-800/60">
              {watchlist.map((inst) => (
                <button
                  key={inst.symbol}
                  type="button"
                  onClick={() => onNavigate('trading', inst.symbol)}
                  className="bg-[#0D111A] hover:bg-[#141A28] p-4 text-left transition-colors flex items-center justify-between"
                >
                  <div>
                    <div className="font-mono text-sm font-semibold text-white">{inst.symbol}</div>
                    <div className="text-xs text-slate-400 truncate max-w-[140px]">
                      {inst.exchange} · {inst.dataSourceStatus}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono tabular-nums text-sm font-medium text-white">
                      {inst.currency === 'INR' ? '₹' : '$'}
                      {inst.price.toLocaleString('en-US')}
                    </div>
                    <div
                      className={`font-mono tabular-nums text-xs ${
                        inst.changePct24h >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {inst.changePct24h >= 0 ? '+' : ''}
                      {inst.changePct24h}%
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Recent Activity */}
          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/80">
              <h2 className="font-display text-sm font-semibold text-white">Recent Order Activity</h2>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="text-xs text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap"
              >
                Full History →
              </button>
            </div>
            {orders.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <p className="text-sm text-slate-300">No trades executed yet today.</p>
                <p className="text-xs text-slate-500">
                  Open Manual Mode or Trading to inspect a quantitative setup and place your first risk-checked sandbox trade.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800/70 text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Instrument</th>
                      <th className="py-2.5 px-4 font-medium">Side</th>
                      <th className="py-2.5 px-4 font-medium text-right">Qty</th>
                      <th className="py-2.5 px-4 font-medium text-right">Entry</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {orders.slice(0, 6).map((o) => (
                      <tr key={o.id}>
                        <td className="py-2.5 px-4 font-mono text-white">
                          {o.symbol} · <span className="text-slate-500">{o.source}</span>
                        </td>
                        <td
                          className={`py-2.5 px-4 font-mono font-medium ${
                            o.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {o.side} {o.leverage}x
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                          {o.quantity}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                          {o.entryPrice}
                        </td>
                        <td className="py-2.5 px-4 font-mono">
                          <span className={o.status === 'FILLED' ? 'text-emerald-400' : 'text-rose-400'}>
                            {o.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Notifications + Beginner Checklist + Quick Launch */}
        <div className="space-y-6">
          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-400" />
              <h2 className="font-display text-sm font-semibold text-white">Execution Checklist</h2>
            </div>
            <ol className="space-y-2.5 text-xs text-slate-300">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Practice in the Demo Sandbox wallet with $10,000 virtual margin.</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                <span>Open any chart in Trading to review LONG/SHORT/WAIT levels and Stop-Loss rules.</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <span>Verify risk caps before connecting live broker API keys or enabling Auto Mode.</span>
              </li>
            </ol>
            <button
              type="button"
              onClick={() => onNavigate('ai-agent')}
              className="w-full mt-2 py-2 px-3 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-lg flex items-center justify-center gap-2 transition-colors"
            >
              <Terminal className="w-3.5 h-3.5 text-indigo-400" />
              Open Research Desk
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </section>

          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/80">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-400" />
                <h2 className="font-display text-sm font-semibold text-white">
                  Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
                </h2>
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkNotificationsRead}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Mark all read
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-800/60 max-h-80 overflow-y-auto">
              {notifications.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">No notifications yet.</p>
              ) : (
                notifications.slice(0, 8).map((n) => (
                  <div key={n.id} className={`p-4 space-y-1 ${n.read ? 'opacity-65' : ''}`}>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-white">{n.title}</span>
                      <span className="font-mono text-[11px] text-slate-500">{n.category}</span>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">{n.message}</p>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
