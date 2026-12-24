import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Briefcase,
  Calendar,
  Code2,
  Coins,
  Compass,
  LayoutDashboard,
  Loader2,
  Menu,
  MessageSquare,
  Search,
  ShieldCheck,
  Target,
  X,
} from 'lucide-react';
import type {
  AlertRule,
  BacktestResult,
  CatalystEvent,
  DataQualityCheck,
  LiveStatusSummary,
  MarketIndex,
  MarketRegimeSnapshot,
  NewsArticle,
  PaperOrder,
  PortfolioAnalytics,
  SavedScreen,
  SectorPerformance,
  TradeJournalEntry,
  Watchlist,
} from './types/terminal';
import DashboardView from './components/DashboardView';
import DiscoverView, { type DiscoverSecurityItem } from './components/DiscoverView';
import SetupsView, { type SetupRowItem } from './components/SetupsView';
import CatalystsView from './components/CatalystsView';
import SecurityDetailView from './components/SecurityDetailView';
import PortfolioView from './components/PortfolioView';
import BacktestView from './components/BacktestView';
import WatchlistsAlertsView from './components/WatchlistsAlertsView';
import CopilotView from './components/CopilotView';
import DataQualityView from './components/DataQualityView';
import ApiDocsView from './components/ApiDocsView';
import CryptoMarketsView from './components/CryptoMarketsView';
import GlobalSearchModal from './components/GlobalSearchModal';

type ViewKey =
  | 'dashboard'
  | 'discover'
  | 'setups'
  | 'crypto'
  | 'catalysts'
  | 'portfolio'
  | 'backtest'
  | 'watchlists'
  | 'copilot'
  | 'quality'
  | 'apidocs'
  | 'security';

const NAV_ITEMS: Array<{ id: ViewKey; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'setups', label: 'Setups & Early Move', icon: Target },
  { id: 'crypto', label: 'Crypto Markets', icon: Coins },
  { id: 'catalysts', label: 'Catalysts', icon: Calendar },
  { id: 'portfolio', label: 'Portfolio & Paper', icon: Briefcase },
  { id: 'backtest', label: 'Backtesting', icon: BarChart3 },
  { id: 'watchlists', label: 'Watchlists & Alerts', icon: Bell },
  { id: 'copilot', label: 'Research Copilot', icon: MessageSquare },
  { id: 'quality', label: 'Data Quality', icon: ShieldCheck },
  { id: 'apidocs', label: 'API Docs & Schema', icon: Code2 },
];

export default function App() {
  const [view, setView] = useState<ViewKey>('dashboard');
  const [prevView, setPrevView] = useState<ViewKey>('dashboard');
  const [selectedTicker, setSelectedTicker] = useState<string>('CRDO');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<{
    regime: MarketRegimeSnapshot;
    indices: MarketIndex[];
    sectors: SectorPerformance[];
    topSetups: DiscoverSecurityItem[];
    upcomingCatalysts: CatalystEvent[];
    breakingNews: NewsArticle[];
    whatChanged: Array<{ ticker: string; company: string; changePct: number; setupScore: number; earlyMoveState: string; note: string }>;
    portfolioAlerts: Array<{ theme: string; tickers: string[]; combinedWeightPct: number; severity: 'High' | 'Moderate'; explanation: string }>;
    dataSource: string;
    timestamp: string;
  } | null>(null);

  const [setupsList, setSetupsList] = useState<(DiscoverSecurityItem & SetupRowItem)[]>([]);
  const [catalystsList, setCatalystsList] = useState<CatalystEvent[]>([]);
  const [portfolioData, setPortfolioData] = useState<{
    analytics: PortfolioAnalytics;
    orders: PaperOrder[];
    journal: TradeJournalEntry[];
  } | null>(null);
  const [watchlistsData, setWatchlistsData] = useState<{
    watchlists: Watchlist[];
    savedScreens: SavedScreen[];
    alerts: AlertRule[];
  }>({ watchlists: [], savedScreens: [], alerts: [] });
  const [backtests, setBacktests] = useState<BacktestResult[]>([]);
  const [qualityData, setQualityData] = useState<{
    checks: DataQualityCheck[];
    modelRegistry: Array<{ name: string; version: string; type: string; features: number; horizon: string; leakageGuard: string; status: string }>;
    timestamp: string;
  } | null>(null);

  const [liveStatus, setLiveStatus] = useState<LiveStatusSummary | null>(null);

  const refreshPortfolioAndLists = useCallback(async () => {
    const [pRes, wRes] = await Promise.all([
      fetch('/api/portfolio').then((r) => r.json()),
      fetch('/api/watchlists').then((r) => r.json()),
    ]);
    setPortfolioData({ analytics: pRes.analytics, orders: pRes.orders, journal: pRes.journal });
    setWatchlistsData({ watchlists: wRes.watchlists, savedScreens: wRes.savedScreens, alerts: wRes.alerts });
  }, []);

  const loadAllTerminalData = useCallback(async () => {
    const [ov, su, cat, pf, wl, bt, dq, ls] = await Promise.all([
      fetch('/api/market/overview').then((r) => r.json()),
      fetch('/api/setups').then((r) => r.json()),
      fetch('/api/catalysts').then((r) => r.json()),
      fetch('/api/portfolio').then((r) => r.json()),
      fetch('/api/watchlists').then((r) => r.json()),
      fetch('/api/backtests').then((r) => r.json()),
      fetch('/api/data-quality').then((r) => r.json()),
      fetch('/api/live/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    setOverview(ov);
    setSetupsList(su.items || []);
    setCatalystsList(cat.catalysts || []);
    setPortfolioData({ analytics: pf.analytics, orders: pf.orders, journal: pf.journal });
    setWatchlistsData({ watchlists: wl.watchlists || [], savedScreens: wl.savedScreens || [], alerts: wl.alerts || [] });
    setBacktests(bt.backtests || []);
    setQualityData(dq);
    if (ls) setLiveStatus(ls);
  }, []);

  useEffect(() => {
    let active = true;
    loadAllTerminalData()
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to initialize Meridian Terminal.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [loadAllTerminalData]);

  // Global Cmd/Ctrl+K search shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function openSecurity(ticker: string) {
    if (view !== 'security') setPrevView(view);
    setSelectedTicker(ticker.toUpperCase());
    setView('security');
    setMobileNavOpen(false);
  }

  function navigateTo(next: string) {
    setView(next as ViewKey);
    setMobileNavOpen(false);
  }

  async function toggleWatchlistTicker(wlId: string, ticker: string) {
    await fetch(`/api/watchlists/${encodeURIComponent(wlId)}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticker }),
    });
    await refreshPortfolioAndLists();
  }

  const triggeredCount = watchlistsData.alerts.filter((a) => a.status === 'Triggered').length;

  const activeBreadcrumb =
    view === 'security'
      ? `Securities / ${selectedTicker}`
      : NAV_ITEMS.find((n) => n.id === view)?.label ?? 'Dashboard';

  return (
    <div className="flex min-h-screen bg-[#090D16] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-slate-800/80 bg-[#0B101B] lg:flex">
        <div className="flex h-[52px] items-center border-b border-slate-800/80 px-4">
          <button onClick={() => setView('dashboard')} className="text-base font-semibold tracking-tight text-white whitespace-nowrap">
            Meridian
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 p-2.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigateTo(item.id)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  active ? 'bg-sky-500/15 text-sky-200' : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'watchlists' && triggeredCount > 0 && (
                  <span className="font-mono text-[10px] text-amber-400">{triggeredCount}</span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="border-t border-slate-800/80 p-3 text-[11px] text-slate-500">
          <div className={liveStatus?.mode === 'Live' ? 'text-emerald-400' : liveStatus?.mode === 'Hybrid' ? 'text-sky-300' : 'text-amber-300'}>
            {liveStatus?.isSyncing
              ? 'Syncing live feeds...'
              : liveStatus?.mode === 'Live'
              ? `Live · ${liveStatus.liveEquitiesCount}/${liveStatus.totalEquitiesCount} EQ`
              : liveStatus?.mode === 'Hybrid'
              ? `Hybrid · ${liveStatus.liveEquitiesCount} EQ live`
              : 'Reference fallback'}
          </div>
          <div className="mt-0.5">Yahoo · CoinGecko · EDGAR</div>
        </div>
      </aside>

      {/* Mobile Nav Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col border-r border-slate-800 bg-[#0B101B]">
            <div className="flex h-[52px] items-center justify-between border-b border-slate-800 px-4">
              <span className="text-base font-semibold text-white">Meridian</span>
              <button onClick={() => setMobileNavOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => navigateTo(item.id)}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-xs font-medium ${
                      view === item.id ? 'bg-sky-500/15 text-sky-200' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract (single row, 3 zones) */}
        <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-4 border-b border-slate-800/80 bg-[#0B101B]/95 px-4 backdrop-blur-sm lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setMobileNavOpen(true)} className="text-slate-400 hover:text-white lg:hidden" aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
            <div className="truncate text-sm font-medium text-slate-200">{activeBreadcrumb}</div>
          </div>

          <button
            onClick={() => setSearchOpen(true)}
            className="hidden max-w-md flex-1 items-center justify-between gap-3 border border-slate-800 bg-[#090D16] px-3 py-1.5 text-xs text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-200 sm:flex"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Search ticker, theme, or "similar to CRDO"...</span>
            </span>
            <kbd className="font-mono text-[10px] text-slate-500">⌘K</kbd>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => setSearchOpen(true)}
              className="border border-slate-800 p-1.5 text-slate-300 hover:border-slate-600 sm:hidden"
              aria-label="Search"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              onClick={() => navigateTo('copilot')}
              className="flex items-center gap-1.5 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-500 whitespace-nowrap shrink-0"
            >
              <Activity className="h-3.5 w-3.5" />
              Ask Copilot
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 lg:p-6">
          {loading ? (
            <div className="flex h-72 items-center justify-center text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
              Loading quantitative engines and market snapshot...
            </div>
          ) : error ? (
            <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error}</div>
          ) : (
            <>
              {view === 'dashboard' && overview && (
                <DashboardView data={overview} onSelectTicker={openSecurity} onNavigate={navigateTo} />
              )}
              {view === 'discover' && (
                <DiscoverView
                  items={setupsList}
                  savedScreens={watchlistsData.savedScreens}
                  onScreenSaved={(scr) => setWatchlistsData((prev) => ({ ...prev, savedScreens: [scr, ...prev.savedScreens] }))}
                  onSelectTicker={openSecurity}
                />
              )}
              {view === 'setups' && <SetupsView items={setupsList} onSelectTicker={openSecurity} />}
              {view === 'crypto' && <CryptoMarketsView />}
              {view === 'catalysts' && <CatalystsView catalysts={catalystsList} onSelectTicker={openSecurity} />}
              {view === 'security' && (
                <SecurityDetailView
                  ticker={selectedTicker}
                  watchlists={watchlistsData.watchlists}
                  onBack={() => setView(prevView)}
                  onToggleWatchlist={toggleWatchlistTicker}
                  onOrderPlaced={refreshPortfolioAndLists}
                  onSelectTicker={openSecurity}
                />
              )}
              {view === 'portfolio' && portfolioData && (
                <PortfolioView
                  analytics={portfolioData.analytics}
                  orders={portfolioData.orders}
                  journal={portfolioData.journal}
                  tickers={setupsList.map((s) => s.ticker)}
                  onRefresh={refreshPortfolioAndLists}
                  onSelectTicker={openSecurity}
                />
              )}
              {view === 'backtest' && (
                <BacktestView
                  history={backtests}
                  onResultAdded={(res) => setBacktests((prev) => [res, ...prev])}
                />
              )}
              {view === 'watchlists' && (
                <WatchlistsAlertsView
                  watchlists={watchlistsData.watchlists}
                  alerts={watchlistsData.alerts}
                  securities={setupsList}
                  onRefresh={refreshPortfolioAndLists}
                  onSelectTicker={openSecurity}
                />
              )}
              {view === 'copilot' && <CopilotView />}
              {view === 'quality' && qualityData && (
                <DataQualityView
                  checks={qualityData.checks}
                  modelRegistry={qualityData.modelRegistry}
                  timestamp={qualityData.timestamp}
                  onSynced={loadAllTerminalData}
                />
              )}
              {view === 'apidocs' && <ApiDocsView />}
            </>
          )}
        </main>
      </div>

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        universe={setupsList}
        onSelectTicker={openSecurity}
      />
    </div>
  );
}
