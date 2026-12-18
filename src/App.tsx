import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  CandlestickChart,
  CreditCard,
  FileText,
  Globe2,
  HelpCircle,
  History,
  LayoutDashboard,
  Link2,
  Menu,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { BrandLogo } from './components/BrandLogo';
import { HelpDrawer } from './components/HelpDrawer';
import { t, type Lang } from './i18n/translations';
import { AccountsPage } from './pages/AccountsPage';
import { AdminPanelPage } from './pages/AdminPanelPage';
import { AiAgentPage } from './pages/AiAgentPage';
import { AutoModePage } from './pages/AutoModePage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryReportsPage } from './pages/HistoryReportsPage';
import { MarketsPage } from './pages/MarketsPage';
import { SettingsHelpPage } from './pages/SettingsHelpPage';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { TradingWorkspacePage } from './pages/TradingWorkspacePage';
import { apiRequest, setAuthToken } from './services/api';
import type { AuthUser, SubscriptionPlan, UserSubscription } from './types/saas';
import type {
  AutoModeConfig,
  ConnectedAccount,
  DailyReport,
  Instrument,
  NotificationItem,
  OrderRecord,
  PositionRecord,
  Timeframe,
} from './types/trading';

type NavId =
  | 'dashboard'
  | 'trading'
  | 'auto'
  | 'manual'
  | 'markets'
  | 'accounts'
  | 'history'
  | 'reports'
  | 'ai-agent'
  | 'subscription'
  | 'admin'
  | 'settings';

export default function App() {
  const [activeNav, setActiveNav] = useState<NavId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [isDemoGuest, setIsDemoGuest] = useState(true);
  const [lang, setLang] = useState<Lang>('en');
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const [plan, setPlan] = useState<SubscriptionPlan | null>(null);

  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [positions, setPositions] = useState<PositionRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [watchlist, setWatchlist] = useState<Instrument[]>([]);
  const [autoConfig, setAutoConfig] = useState<AutoModeConfig | null>(null);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [selectedSymbol, setSelectedSymbol] = useState('BTCUSDT');
  const [activeTimeframe, setActiveTimeframe] = useState<Timeframe>('1h');
  const [analysisSummary, setAnalysisSummary] = useState('');

  // Global top search dropdown
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Instrument[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);

  const loadWorkspace = useCallback(async () => {
    try {
      const [meRes, accRes, posRes, ordRes, watchRes, autoRes, repRes, notifRes] = await Promise.all([
        apiRequest<{
          user: AuthUser;
          isDemoGuest: boolean;
          subscription: UserSubscription | null;
          plan: SubscriptionPlan | null;
        }>('/api/auth/me'),
        apiRequest<{ accounts: ConnectedAccount[] }>('/api/accounts'),
        apiRequest<{ positions: PositionRecord[] }>('/api/positions'),
        apiRequest<{ orders: OrderRecord[] }>('/api/orders'),
        apiRequest<{ watchlist: Instrument[] }>('/api/markets/watchlist'),
        apiRequest<{ config: AutoModeConfig }>('/api/auto-mode'),
        apiRequest<{ report: DailyReport }>('/api/reports/daily'),
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);

      setUser(meRes.user);
      setIsDemoGuest(meRes.isDemoGuest);
      setLang(meRes.user.language || 'en');
      setSubscription(meRes.subscription);
      setPlan(meRes.plan);
      setAccounts(accRes.accounts);
      setPositions(posRes.positions);
      setOrders(ordRes.orders);
      setWatchlist(watchRes.watchlist);
      setAutoConfig(autoRes.config);
      setReport(repRes.report);
      setNotifications(notifRes.notifications);
    } catch {
      // Ignore transient boot error
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (!globalSearch.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{ instruments: Instrument[] }>(
        `/api/markets/search?q=${encodeURIComponent(globalSearch)}`
      )
        .then((res) => setSearchResults(res.instruments.slice(0, 7)))
        .catch(() => {});
    }, 150);
    return () => clearTimeout(timer);
  }, [globalSearch]);

  async function handleLanguageChange(nextLang: Lang) {
    setLang(nextLang);
    await apiRequest('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ language: nextLang }),
    }).catch(() => {});
  }

  async function handleMarkNotificationsRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    await loadWorkspace();
  }

  function handleNavigate(page: string, symbol?: string) {
    if (symbol) setSelectedSymbol(symbol);
    setActiveNav(page as NavId);
    setMobileMenuOpen(false);
  }

  function handleSignOut() {
    setAuthToken(null);
    loadWorkspace();
  }

  const navItems: Array<{ id: NavId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: t(lang, 'navDashboard'), icon: LayoutDashboard },
    { id: 'trading', label: t(lang, 'navTrading'), icon: CandlestickChart },
    { id: 'auto', label: t(lang, 'navAutoMode'), icon: Activity },
    { id: 'manual', label: t(lang, 'navManualMode'), icon: Sliders },
    { id: 'markets', label: t(lang, 'navMarkets'), icon: Globe2 },
    { id: 'accounts', label: t(lang, 'navAccounts'), icon: Link2 },
    { id: 'history', label: t(lang, 'navHistory'), icon: History },
    { id: 'reports', label: t(lang, 'navReports'), icon: BarChart3 },
    { id: 'ai-agent', label: t(lang, 'navAiAgent'), icon: Bot },
    { id: 'subscription', label: t(lang, 'navSubscription'), icon: CreditCard },
    { id: 'admin', label: t(lang, 'navAdmin'), icon: ShieldCheck },
    { id: 'settings', label: t(lang, 'navSettings'), icon: Settings },
  ];

  const pageLabel = navItems.find((n) => n.id === activeNav)?.label ?? 'Dashboard';

  return (
    <div className="min-h-screen bg-[#070A10] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-[#0B0F18] border-r border-slate-800/80 sticky top-0 h-screen">
        <div className="px-5 py-4 border-b border-slate-800/80">
          <BrandLogo subtitle="MULTI-BROKER TERMINAL" />
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1" aria-label="Primary Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-indigo-600/20 text-white border border-indigo-500/40'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-400' : 'text-slate-500'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/80 text-xs space-y-2">
          <div className="flex items-center justify-between text-slate-400">
            <span>{t(lang, 'activePlan')}</span>
            <span className="font-mono text-indigo-300">{plan?.name || 'Free'}</span>
          </div>
          <button
            type="button"
            onClick={() => handleNavigate('subscription')}
            className="w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            {t(lang, 'upgradePlan')}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/75" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 w-64 bg-[#0B0F18] border-r border-slate-800 flex flex-col h-full">
            <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
              <BrandLogo compact />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium rounded-lg ${
                      activeNav === item.id ? 'bg-indigo-600/20 text-white' : 'text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col pb-16 lg:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 bg-[#0B0F18]/95 backdrop-blur border-b border-slate-800/80 px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-300 hover:text-white border border-slate-800 rounded-lg"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="font-display text-sm font-semibold text-white truncate whitespace-nowrap">
              {pageLabel}
            </span>
          </div>

          {/* Universal Market Search */}
          <div className="relative flex-1 max-w-md hidden md:block">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={globalSearch}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder={t(lang, 'searchPlaceholder')}
              aria-label="Global instrument search"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
            />
            {searchFocused && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-[#0D111A] border border-slate-700 rounded-lg overflow-hidden z-40">
                {searchResults.map((inst) => (
                  <button
                    key={inst.symbol}
                    type="button"
                    onMouseDown={() => {
                      setGlobalSearch('');
                      handleNavigate('trading', inst.symbol);
                    }}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-slate-800 flex items-center justify-between"
                  >
                    <div>
                      <span className="font-mono font-semibold text-white">{inst.symbol}</span>{' '}
                      <span className="text-slate-400">· {inst.name}</span>
                    </div>
                    <span className="font-mono text-slate-200">
                      {inst.currency === 'INR' ? '₹' : '$'}
                      {inst.price}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleLanguageChange(lang === 'en' ? 'hi' : 'en')}
              aria-label="Switch language"
              className="px-2.5 py-1.5 text-xs font-mono bg-[#070A10] border border-slate-800 hover:border-slate-700 text-slate-300 rounded-lg whitespace-nowrap shrink-0"
            >
              {lang === 'en' ? 'EN' : 'हिन्दी'}
            </button>

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="px-3 py-1.5 text-xs font-medium bg-[#070A10] border border-slate-800 hover:border-indigo-500/60 text-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <HelpCircle className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">{t(lang, 'openHelp')}</span>
            </button>

            {isDemoGuest ? (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-3.5 py-1.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg whitespace-nowrap shrink-0"
              >
                {t(lang, 'signIn')}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignOut}
                className="px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                {user?.name} · {t(lang, 'signOut')}
              </button>
            )}
          </div>
        </header>

        {/* Active Page Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeNav === 'dashboard' && (
            <DashboardPage
              lang={lang}
              accounts={accounts}
              positions={positions}
              orders={orders}
              watchlist={watchlist}
              autoConfig={autoConfig}
              report={report}
              notifications={notifications}
              subscription={subscription}
              plan={plan}
              onNavigate={handleNavigate}
              onMarkNotificationsRead={handleMarkNotificationsRead}
            />
          )}

          {(activeNav === 'trading' || activeNav === 'manual') && (
            <TradingWorkspacePage
              lang={lang}
              mode={activeNav === 'manual' ? 'MANUAL' : 'TRADING'}
              selectedSymbol={selectedSymbol}
              onSelectSymbol={setSelectedSymbol}
              accounts={accounts}
              positions={positions}
              watchlist={watchlist}
              onRefreshWorkspace={loadWorkspace}
              onAnalysisChange={(summary, tf) => {
                setAnalysisSummary(summary);
                setActiveTimeframe(tf);
              }}
            />
          )}

          {activeNav === 'auto' && (
            <AutoModePage lang={lang} accounts={accounts} onRefreshWorkspace={loadWorkspace} />
          )}

          {activeNav === 'markets' && (
            <MarketsPage
              lang={lang}
              watchlist={watchlist}
              onOpenChart={(sym) => handleNavigate('trading', sym)}
              onRefreshWatchlist={loadWorkspace}
            />
          )}

          {activeNav === 'accounts' && (
            <AccountsPage accounts={accounts} onRefreshAccounts={loadWorkspace} />
          )}

          {(activeNav === 'history' || activeNav === 'reports') && (
            <HistoryReportsPage
              mode={activeNav === 'reports' ? 'REPORTS' : 'HISTORY'}
              orders={orders}
              positions={positions}
              report={report}
            />
          )}

          {activeNav === 'ai-agent' && (
            <AiAgentPage
              lang={lang}
              activeSymbol={selectedSymbol}
              timeframe={activeTimeframe}
              analysisSummary={analysisSummary}
            />
          )}

          {activeNav === 'subscription' && <SubscriptionPage onRefreshAuth={loadWorkspace} />}

          {activeNav === 'admin' && (
            <AdminPanelPage
              currentUser={isDemoGuest ? null : user}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsHelpPage
              lang={lang}
              onLanguageChange={handleLanguageChange}
              currentUser={isDemoGuest ? null : user}
              onOpenAuth={() => setAuthModalOpen(true)}
              onUserUpdated={loadWorkspace}
            />
          )}
        </main>
      </div>

      {/* Compact Mobile Bottom Navigation (stays well under 15% mobile height) */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0B0F18] border-t border-slate-800 flex items-center justify-around py-1.5 px-2"
        aria-label="Mobile Quick Navigation"
      >
        {[
          { id: 'dashboard' as NavId, label: 'Home', icon: LayoutDashboard },
          { id: 'trading' as NavId, label: 'Chart', icon: CandlestickChart },
          { id: 'auto' as NavId, label: 'Auto', icon: Activity },
          { id: 'accounts' as NavId, label: 'Accounts', icon: Link2 },
          { id: 'subscription' as NavId, label: 'Plans', icon: FileText },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] rounded ${
                active ? 'text-indigo-400 font-medium' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={() => {
          loadWorkspace();
        }}
      />

      <HelpDrawer
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        pageContext={pageLabel}
        activeSymbol={selectedSymbol}
        timeframe={activeTimeframe}
        analysisSummary={analysisSummary}
        language={lang}
      />
    </div>
  );
}
