import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Activity,
  Bookmark,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AIResearchAnalysis,
  DeepWebResearchResult,
  SecurityProfile,
  Watchlist,
} from '../types/terminal';
import InteractiveChart from './InteractiveChart';
import OptionsChainPanel from './OptionsChainPanel';
import FilingsAndOwnershipPanel from './FilingsAndOwnershipPanel';
import VolumeProfilePanel from './VolumeProfilePanel';
import FactorHacPanel from './FactorHacPanel';
import { authFetch } from '../lib/firebase';
import ResearchReportModal from './ResearchReportModal';
import { fmtCap, fmtPrice, fmtSignedPct, fmtUsd, pctColor, scoreBarColor, scoreColor } from '../lib/format';

interface SecurityDetailProps {
  ticker: string;
  watchlists: Watchlist[];
  onBack: () => void;
  onToggleWatchlist: (wlId: string, ticker: string) => Promise<void>;
  onOrderPlaced: () => void;
  onSelectTicker: (ticker: string) => void;
}

type IndicatorFamily = 'Trend' | 'Momentum' | 'Volume' | 'Volatility';
type IndicatorBias = 'bullish' | 'neutral' | 'bearish' | 'non_directional' | 'unavailable';
interface TechnicalIndicatorReading {
  name: string; family: IndicatorFamily; value: number | string; unit: string;
  bias: IndicatorBias; weight: number; explanation: string; rule: string;
}
interface TechnicalIndicatorFamily {
  family: IndicatorFamily; bullish: number; neutral: number; bearish: number;
  nonDirectional: number; unavailable: number; score: number;
  assessment: 'Bullish' | 'Bearish' | 'Mixed / Neutral' | 'Insufficient data';
}
interface TechnicalIndicatorReport {
  ticker: string; timeframe: '1D'; asOf: string; barCount: number;
  coverage: 'Full' | 'Partial' | 'Insufficient';
  overall: { bullish: number; neutral: number; bearish: number; nonDirectional: number; unavailable: number;
    score: number; assessment: 'Bullish' | 'Bearish' | 'Mixed / Neutral' | 'Insufficient data';
    categoryAgreement: number; };
  families: TechnicalIndicatorFamily[]; indicators: TechnicalIndicatorReading[]; methodology: string[];
}

type TabKey =
  | 'Overview'
  | 'Chart'
  | 'Technical Indicators'
  | 'Volume Profile'
  | 'Options'
  | 'Fundamentals'
  | 'Filings & Ownership'
  | 'Catalysts & News'
  | 'Market Structure'
  | 'Quant Signals'
  | 'AI Research'
  | 'Historical Setups'
  | 'Risk';

const TABS: TabKey[] = [
  'Overview',
  'Chart',
  'Technical Indicators',
  'Volume Profile',
  'Options',
  'Fundamentals',
  'Filings & Ownership',
  'Catalysts & News',
  'Market Structure',
  'Quant Signals',
  'AI Research',
  'Historical Setups',
  'Risk',
];

export default function SecurityDetailView({
  ticker,
  watchlists,
  onBack,
  onToggleWatchlist,
  onOrderPlaced,
  onSelectTicker,
}: SecurityDetailProps) {
  const [sec, setSec] = useState<SecurityProfile | null>(null);
  const [benchmark, setBenchmark] = useState<Array<{ time: string; close: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('Overview');
  const [reportOpen, setReportOpen] = useState(false);
  const [technicalReport, setTechnicalReport] = useState<TechnicalIndicatorReport | null>(null);
  const [technicalLoading, setTechnicalLoading] = useState(false);
  const [technicalError, setTechnicalError] = useState<string | null>(null);
  const [technicalFamilyFilter, setTechnicalFamilyFilter] = useState<'All' | IndicatorFamily>('All');

  // AI Research state
  const [researchQuestion, setResearchQuestion] = useState('');
  const [aiAnalysis, setAiAnalysis] = useState<AIResearchAnalysis | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [researchHistory, setResearchHistory] = useState<Array<{ id: string; generated_at: string; question: string; report_json: AIResearchAnalysis }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Web-grounded deep research state
  const [webQuery, setWebQuery] = useState('');
  const [webResult, setWebResult] = useState<DeepWebResearchResult | null>(null);
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);

  // Quick paper order state
  const [orderSide, setOrderSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [orderQty, setOrderQty] = useState('50');
  const [limitPrice, setLimitPrice] = useState('');
  const [orderMsg, setOrderMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [orderLoading, setOrderLoading] = useState(false);

  // Twelve Data cross-venue verification state
  const [tdQuote, setTdQuote] = useState<{ price: number; exchange: string; pct: number; spreadBps: number | null } | null>(null);
  const [tdLoading, setTdLoading] = useState(false);
  const [tdError, setTdError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setAiAnalysis(null);
    setResearchHistory([]);
    setHistoryError(null);
    setWebResult(null);
    setAiError(null);
    setWebError(null);
    setOrderMsg(null);
    setTdQuote(null);
    setTdError(null);
    setTab('Overview');

    Promise.all([
      fetch(`/api/securities/${encodeURIComponent(ticker)}`).then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Failed to load security');
        return j as SecurityProfile;
      }),
      fetch(`/api/securities/${encodeURIComponent(ticker)}/chart`).then((r) => r.json()),
    ])
      .then(([profile, chartData]) => {
        if (!active) return;
        setSec(profile);
        setBenchmark(chartData.benchmark || []);
        setLimitPrice(profile.price.toFixed(2));
        setResearchQuestion(`Why is ${profile.ticker} interesting right now and what could break the thesis?`);
        setWebQuery(`${profile.ticker} (${profile.company}) latest earnings guidance, competitive threats, and upcoming 2027 catalysts`);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load security');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [ticker]);

  useEffect(() => {
    let active = true;
    setTechnicalLoading(true);
    setTechnicalError(null);
    setTechnicalReport(null);
    fetch(`/api/securities/${encodeURIComponent(ticker)}/technical-indicators`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Technical indicators unavailable');
        return j as TechnicalIndicatorReport;
      })
      .then((report) => { if (active) setTechnicalReport(report); })
      .catch((err) => { if (active) setTechnicalError(err instanceof Error ? err.message : 'Unable to calculate indicators'); })
      .finally(() => { if (active) setTechnicalLoading(false); });
    return () => { active = false; };
  }, [ticker]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading institutional dataset for {ticker}...
      </div>
    );
  }

  if (error || !sec) {
    return (
      <div className="space-y-4">
        <button onClick={onBack} className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>
        <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error || 'Security unavailable'}</div>
      </div>
    );
  }

  const primaryWl = watchlists[0];
  const isInWl = primaryWl?.tickers.includes(sec.ticker) ?? false;

  async function runMultiAgent() {
    if (!sec) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticker: sec.ticker, question: researchQuestion }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI research failed');
      setAiAnalysis(json);
      await loadResearchHistory();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI research error');
    } finally {
      setAiLoading(false);
    }
  }

  async function loadResearchHistory() {
    if (!sec) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await authFetch(`/api/ai/research/history/${encodeURIComponent(sec.ticker)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Research history is unavailable. Sign in to access saved research.');
      setResearchHistory(Array.isArray(json.items) ? json.items : []);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load saved research.');
    } finally {
      setHistoryLoading(false);
    }
  }

  async function runWebDeepResearch() {
    setWebLoading(true);
    setWebError(null);
    try {
      const res = await fetch('/api/ai/deep-research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: webQuery }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Web-grounded research failed');
      setWebResult(json);
    } catch (err) {
      setWebError(err instanceof Error ? err.message : 'Deep research error');
    } finally {
      setWebLoading(false);
    }
  }

  async function submitPaperOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!sec) return;
    setOrderLoading(true);
    setOrderMsg(null);
    try {
      const qty = Number(orderQty);
      const res = await authFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker: sec.ticker,
          side: orderSide,
          orderType,
          quantity: qty,
          limitPrice: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
          strategyTag: sec.earlyMove.state,
          notes: `Submitted from ${sec.ticker} detail view`,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Order failed');
      setOrderMsg({
        ok: true,
        text: `Paper ${json.order.side} ${json.order.quantity} ${json.order.ticker} — ${json.order.status}${
          json.order.filledPrice ? ` @ ${fmtPrice(json.order.filledPrice)}` : ''
        }`,
      });
      onOrderPlaced();
    } catch (err) {
      setOrderMsg({ ok: false, text: err instanceof Error ? err.message : 'Order rejected' });
    } finally {
      setOrderLoading(false);
    }
  }

  async function verifyWithTwelveData() {
    if (!sec) return;
    setTdLoading(true);
    setTdError(null);
    try {
      const r = await fetch(`/api/live/twelvedata/quote/${encodeURIComponent(sec.ticker)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Twelve Data lookup failed');
      setTdQuote({
        price: j.quote.close,
        exchange: j.quote.micCode || j.quote.exchange || 'US',
        pct: j.quote.percentChange,
        spreadBps: j.spreadBps,
      });
    } catch (err) {
      setTdError(err instanceof Error ? err.message : 'Twelve Data unavailable');
    } finally {
      setTdLoading(false);
    }
  }

  const analogueWins = sec.analogues.filter((a) => a.forwardReturn60d > 0).length;
  const analogueMedian60 =
    [...sec.analogues]
      .sort((a, b) => a.forwardReturn60d - b.forwardReturn60d)[Math.floor(sec.analogues.length / 2)]?.forwardReturn60d ?? 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="border-b border-slate-800/80 pb-4">
        <button onClick={onBack} className="mb-3 flex items-center gap-1.5 text-xs text-slate-400 hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to workspace
        </button>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-baseline gap-3">
              <h1 className="font-mono text-2xl font-semibold text-white">{sec.ticker}</h1>
              <span className="text-lg font-medium text-slate-200">{sec.company}</span>
              <span className="text-xs text-slate-500">
                {sec.sector} · {sec.industry} · {fmtCap(sec.marketCapB)}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-4 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-white">{fmtPrice(sec.price)}</span>
              <span className={`text-sm font-medium ${pctColor(sec.changePct)}`}>
                {sec.change >= 0 ? '+' : ''}
                {sec.change.toFixed(2)} ({fmtSignedPct(sec.changePct)})
              </span>
              <span className="text-xs text-slate-500">
                52W: {fmtPrice(sec.week52Low)} – {fmtPrice(sec.week52High)}
              </span>
              <span className={`text-xs ${sec.dataSource.includes('Live') ? 'text-emerald-400' : 'text-slate-500'}`}>
                {sec.dataSource} · {sec.lastUpdated.slice(0, 10)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <div className="flex items-center gap-4 text-right font-mono tabular-nums">
              <div>
                <div className="text-[11px] text-slate-500">Setup Score</div>
                <div className={`text-xl font-semibold ${scoreColor(sec.setup.total)}`}>{sec.setup.total}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Early Move</div>
                <div className="text-xl font-semibold text-sky-300">{sec.earlyMove.score}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Risk</div>
                <div className={`text-xl font-semibold ${sec.riskScore > 65 ? 'text-rose-400' : 'text-amber-300'}`}>{sec.riskScore}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Confidence</div>
                <div className="font-sans text-sm font-semibold text-slate-200">{sec.setup.confidenceLabel}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void verifyWithTwelveData()}
                disabled={tdLoading}
                className="flex items-center gap-1.5 border border-slate-700 bg-[#0F1522] px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:border-emerald-500/50 disabled:opacity-50 whitespace-nowrap"
              >
                {tdLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Verify Twelve Data
              </button>
              <button
                onClick={() => setReportOpen(true)}
                className="flex items-center gap-1.5 border border-slate-700 bg-[#0F1522] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5" />
                Research Memo
              </button>
              {primaryWl && (
                <button
                  onClick={() => onToggleWatchlist(primaryWl.id, sec.ticker)}
                  className={`flex items-center gap-1.5 border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    isInWl
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-[#0F1522] text-slate-200 hover:border-slate-500'
                  }`}
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  {isInWl ? 'Saved in Watchlist' : 'Add to Watchlist'}
                </button>
              )}
            </div>
            {(tdQuote || tdError) && (
              <div className="w-full text-right font-mono text-[11px] tabular-nums">
                {tdQuote ? (
                  <span className="text-emerald-400">
                    Twelve Data ({tdQuote.exchange}): {fmtPrice(tdQuote.price)} ({fmtSignedPct(tdQuote.pct, 2)})
                    {tdQuote.spreadBps != null ? ` · Δ vs Yahoo ${tdQuote.spreadBps.toFixed(1)} bps` : ''}
                  </span>
                ) : (
                  <span className="text-rose-400">{tdError}</span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto border-b border-slate-800/80 text-xs">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`border-b-2 px-3.5 py-2.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === t ? 'border-sky-400 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* TAB: Overview */}
      {tab === 'Overview' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-6 xl:col-span-8">
            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <div className="text-xs font-semibold text-white">Company & Thesis Summary</div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{sec.description}</p>
              <p className="mt-2 text-xs leading-relaxed text-sky-200">{sec.setup.thesisSummary}</p>
              <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-400">
                <span>Themes: {sec.themeTags.join(' · ')}</span>
                <span>|</span>
                <span>
                  Peers:{' '}
                  {sec.competitors.map((c, idx) => (
                    <span key={c}>
                      <button
                        onClick={() => onSelectTicker(c)}
                        className="font-mono text-sky-400 hover:underline"
                      >
                        {c}
                      </button>
                      {idx < sec.competitors.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </span>
              </div>
            </div>

            {/* Setup Breakdown */}
            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-white">Setup Score Breakdown (Explainable)</h3>
                <span className="font-mono text-xs text-slate-400">
                  Horizon: {sec.setup.timeHorizon} · R/R: {sec.setup.riskRewardRatio.toFixed(2)}x
                </span>
              </div>
              <div className="space-y-3">
                {sec.setup.components.map((c) => {
                  const pct = (c.score / c.maxScore) * 100;
                  return (
                    <div key={c.key}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-200">{c.label}</span>
                        <span className="font-mono tabular-nums text-white">
                          +{c.score}/{c.maxScore}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 bg-slate-800">
                        <div className={`h-full ${scoreBarColor(pct)}`} style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">{c.rationale}</div>
                    </div>
                  );
                })}
              </div>
              {sec.setup.penalties.length > 0 && (
                <div className="mt-4 border-t border-rose-500/30 pt-3 text-xs">
                  <div className="font-semibold text-rose-300">Penalties Applied</div>
                  {sec.setup.penalties.map((p, i) => (
                    <div key={i} className="mt-1 flex justify-between text-slate-300">
                      <span>{p.label}: {p.reason}</span>
                      <span className="font-mono text-rose-400">{p.deduction}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Early Move Detector */}
            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-white">Early Move Detector · {sec.earlyMove.state}</h3>
                <span className="font-mono text-sm font-semibold text-sky-300">{sec.earlyMove.score}/100</span>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-4 text-xs md:grid-cols-3">
                <div>
                  <div className="font-medium text-sky-300">Why Score Changed</div>
                  <ul className="mt-1 space-y-1 text-slate-400">
                    {sec.earlyMove.whyScoreIncreased.map((x, i) => (
                      <li key={i}>• {x}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-medium text-emerald-400">What Confirms</div>
                  <ul className="mt-1 space-y-1 text-slate-400">
                    {sec.earlyMove.confirmationTriggers.map((x, i) => (
                      <li key={i}>• {x}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-medium text-rose-400">What Invalidates</div>
                  <ul className="mt-1 space-y-1 text-slate-400">
                    {sec.earlyMove.invalidationConditions.map((x, i) => (
                      <li key={i}>• {x}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Paper Trade Ticket + Quick Key Metrics */}
          <div className="space-y-6 xl:col-span-4">
            <form onSubmit={submitPaperOrder} className="border border-slate-800/80 bg-[#0F1522] p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-white">Paper Trade Ticket</h3>
                <span className="text-[10px] text-amber-400">Simulated Execution</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-1 bg-[#090D16] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setOrderSide('BUY')}
                  className={`py-1.5 font-medium ${orderSide === 'BUY' ? 'bg-emerald-600 text-white' : 'text-slate-400'}`}
                >
                  Buy Long
                </button>
                <button
                  type="button"
                  onClick={() => setOrderSide('SELL')}
                  className={`py-1.5 font-medium ${orderSide === 'SELL' ? 'bg-rose-600 text-white' : 'text-slate-400'}`}
                >
                  Sell Close
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Order Type</label>
                  <select
                    value={orderType}
                    onChange={(e) => setOrderType(e.target.value as 'MARKET' | 'LIMIT')}
                    className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-slate-100"
                  >
                    <option value="MARKET">Market</option>
                    <option value="LIMIT">Limit</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Shares</label>
                  <input
                    type="number"
                    min={1}
                    value={orderQty}
                    onChange={(e) => setOrderQty(e.target.value)}
                    className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-slate-100"
                  />
                </div>
              </div>
              {orderType === 'LIMIT' && (
                <div className="mt-2.5 text-xs">
                  <label className="mb-1 block text-[11px] text-slate-400">Limit Price ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={limitPrice}
                    onChange={(e) => setLimitPrice(e.target.value)}
                    className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-slate-100"
                  />
                </div>
              )}
              <div className="mt-3 flex justify-between border-t border-slate-800 pt-2.5 font-mono text-xs tabular-nums text-slate-400">
                <span>Est. Notional</span>
                <span className="text-slate-100">{fmtUsd((Number(orderQty) || 0) * sec.price, 2)}</span>
              </div>
              <button
                type="submit"
                disabled={orderLoading}
                className="mt-3 w-full bg-sky-600 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {orderLoading ? 'Submitting...' : `Submit Paper ${orderSide}`}
              </button>
              {orderMsg && (
                <div className={`mt-2 text-xs ${orderMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{orderMsg.text}</div>
              )}
            </form>

            <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
              <h3 className="mb-2.5 font-semibold text-white">Key Snapshot Metrics</h3>
              <div className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {[
                  ['Pattern', sec.technicals.pattern],
                  ['RSI (14)', sec.technicals.rsi14.toFixed(1)],
                  ['Rel. Volume', `${sec.technicals.relVolume.toFixed(2)}x`],
                  ['3M RS vs SPY', fmtSignedPct(sec.technicals.rs3m, 1)],
                  ['Rev Growth YoY', fmtSignedPct(sec.fundamentals.revenueGrowthYoY, 1)],
                  ['Guidance', sec.fundamentals.guidanceTrend],
                  ['Fwd P/E / PEG', sec.fundamentals.forwardPE > 0 ? `${sec.fundamentals.forwardPE.toFixed(1)}x / ${sec.fundamentals.peg.toFixed(2)}` : 'N/A'],
                  ['Short Interest', `${sec.structure.shortInterestPct.toFixed(1)}%`],
                  ['Invalidation', fmtPrice(sec.setup.invalidationLevel)],
                  ['Target Zone', `${fmtPrice(sec.setup.targetZoneLow)} – ${fmtPrice(sec.setup.targetZoneHigh)}`],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between py-1.5">
                    <span className="font-sans text-slate-400">{k}</span>
                    <span className="text-slate-100">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: Chart */}
      {tab === 'Chart' && (
        <div className="space-y-4">
          <InteractiveChart
            ticker={sec.ticker}
            bars={sec.bars}
            benchmark={benchmark}
            invalidationLevel={sec.setup.invalidationLevel}
            targetZoneLow={sec.setup.targetZoneLow}
            targetZoneHigh={sec.setup.targetZoneHigh}
          />
          <div className="grid grid-cols-2 gap-4 border border-slate-800/80 bg-[#0F1522] p-4 font-mono text-xs tabular-nums md:grid-cols-6">
            <div><span className="block font-sans text-[11px] text-slate-500">SMA 20</span>{fmtPrice(sec.technicals.sma20)}</div>
            <div><span className="block font-sans text-[11px] text-slate-500">SMA 50</span>{fmtPrice(sec.technicals.sma50)}</div>
            <div><span className="block font-sans text-[11px] text-slate-500">SMA 200</span>{fmtPrice(sec.technicals.sma200)}</div>
            <div><span className="block font-sans text-[11px] text-slate-500">ATR (14)</span>{fmtPrice(sec.technicals.atr14)} ({sec.technicals.atrPct}%)</div>
            <div><span className="block font-sans text-[11px] text-slate-500">MACD / Hist</span>{sec.technicals.macd.toFixed(2)} / {sec.technicals.macdHist.toFixed(2)}</div>
            <div><span className="block font-sans text-[11px] text-slate-500">BB Width</span>{sec.technicals.bbWidthPct.toFixed(1)}%</div>
          </div>
        </div>
      )}

      {/* TAB: Technical Indicators */}
      {tab === 'Technical Indicators' && (
        <div className="space-y-4">
          {technicalLoading && <div className="flex items-center gap-2 border border-slate-800 bg-[#0F1522] p-4 text-xs text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Calculating technical indicator readings…</div>}
          {technicalError && <div className="border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{technicalError}</div>}
          {technicalReport && (
            <>
              <div className="border border-slate-800/80 bg-[#0F1522] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-white"><Activity className="h-4 w-4 text-sky-300" /> Technical Indicator Consensus</div>
                    <p className="mt-1 text-[11px] text-slate-400">Daily timeframe · {technicalReport.barCount} valid bars · As of {technicalReport.asOf} · {technicalReport.coverage} coverage</p>
                  </div>
                  <span className={`border px-2.5 py-1 text-xs font-semibold ${technicalReport.overall.assessment === 'Bullish' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : technicalReport.overall.assessment === 'Bearish' ? 'border-rose-500/40 bg-rose-500/10 text-rose-300' : 'border-amber-500/40 bg-amber-500/10 text-amber-300'}`}>{technicalReport.overall.assessment}</span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-6">
                  {[
                    ['Bullish', technicalReport.overall.bullish, 'text-emerald-300'],
                    ['Neutral', technicalReport.overall.neutral, 'text-slate-300'],
                    ['Bearish', technicalReport.overall.bearish, 'text-rose-300'],
                    ['Non-directional', technicalReport.overall.nonDirectional, 'text-sky-300'],
                    ['Unavailable', technicalReport.overall.unavailable, 'text-slate-500'],
                    ['Family score', technicalReport.overall.score.toFixed(1), technicalReport.overall.score >= 25 ? 'text-emerald-300' : technicalReport.overall.score <= -25 ? 'text-rose-300' : 'text-amber-300'],
                  ].map(([label, value, color]) => (
                    <div key={String(label)} className="border border-slate-800 bg-[#090D16] p-3">
                      <div className="text-[10px] text-slate-500">{label}</div>
                      <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${color}`}>{value}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 text-[11px] text-slate-400">Category agreement: {technicalReport.overall.categoryAgreement.toFixed(0)}% · Score equally weights the four indicator families rather than allowing a family with more indicators to dominate.</div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                {technicalReport.families.map((family) => (
                  <div key={family.family} className="border border-slate-800/80 bg-[#0F1522] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-white">{family.family}</h3>
                      <span className={`text-[10px] font-semibold ${family.assessment === 'Bullish' ? 'text-emerald-300' : family.assessment === 'Bearish' ? 'text-rose-300' : 'text-amber-300'}`}>{family.assessment}</span>
                    </div>
                    <div className="mt-2 font-mono text-lg font-semibold tabular-nums text-white">{family.score > 0 ? '+' : ''}{family.score.toFixed(1)}</div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
                      <span className="text-emerald-300">Bull {family.bullish}</span>
                      <span className="text-slate-300">Hold {family.neutral}</span>
                      <span className="text-rose-300">Bear {family.bearish}</span>
                      <span className="text-sky-300">N/D {family.nonDirectional}</span>
                      <span className="text-slate-500">N/A {family.unavailable}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(['All','Trend','Momentum','Volume','Volatility'] as const).map((family) => (
                  <button key={family} onClick={() => setTechnicalFamilyFilter(family)} className={`border px-3 py-1.5 text-[11px] font-medium ${technicalFamilyFilter === family ? 'border-sky-500/50 bg-sky-500/15 text-sky-200' : 'border-slate-700 text-slate-400 hover:text-white'}`}>{family}</button>
                ))}
                <span className="ml-auto text-[10px] text-slate-500">{technicalReport.indicators.filter(x => technicalFamilyFilter === 'All' || x.family === technicalFamilyFilter).length} readings</span>
              </div>

              <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead><tr className="border-b border-slate-800 text-[10px] text-slate-500">
                    <th className="px-3 py-2.5">Indicator</th><th className="px-3 py-2.5">Family</th><th className="px-3 py-2.5 text-right">Latest value</th><th className="px-3 py-2.5">Bias</th><th className="px-3 py-2.5">Interpretation / rule</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {technicalReport.indicators.filter(x => technicalFamilyFilter === 'All' || x.family === technicalFamilyFilter).map((indicator) => (
                      <tr key={indicator.name}>
                        <td className="px-3 py-3 font-medium text-white">{indicator.name}</td>
                        <td className="px-3 py-3 text-slate-400">{indicator.family}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-200">{typeof indicator.value === 'number' ? indicator.value.toFixed(2) : indicator.value} <span className="text-[10px] text-slate-500">{indicator.unit}</span></td>
                        <td className="px-3 py-3"><span className={`border px-2 py-1 text-[10px] font-semibold ${indicator.bias === 'bullish' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : indicator.bias === 'bearish' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : indicator.bias === 'neutral' ? 'border-slate-600 text-slate-300' : indicator.bias === 'unavailable' ? 'border-slate-700 text-slate-500' : 'border-sky-500/30 bg-sky-500/10 text-sky-300'}`}>{indicator.bias === 'bullish' ? 'Bullish' : indicator.bias === 'bearish' ? 'Bearish' : indicator.bias === 'neutral' ? 'Hold / Neutral' : indicator.bias === 'unavailable' ? 'Unavailable' : 'Non-directional'}</span></td>
                        <td className="px-3 py-3 text-[11px] text-slate-400"><div>{indicator.explanation}</div><div className="mt-1 text-[10px] text-slate-500">Rule: {indicator.rule}</div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="border border-slate-800/80 bg-[#0F1522] p-4">
                <h3 className="mb-2 text-xs font-semibold text-white">Methodology & limitations</h3>
                <ul className="list-disc space-y-1 pl-4 text-[10px] leading-relaxed text-slate-400">
                  {technicalReport.methodology.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB: Volume Profile */}
      {tab === 'Volume Profile' && (
        <div className="space-y-6">
          <FactorHacPanel ticker={sec.ticker} />
          <VolumeProfilePanel ticker={sec.ticker} />
        </div>
      )}

      {/* TAB: Options */}
      {tab === 'Options' && <OptionsChainPanel ticker={sec.ticker} />}

      {/* TAB: Fundamentals */}
      {tab === 'Fundamentals' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-5">
            {[
              ['Rev Growth YoY', fmtSignedPct(sec.fundamentals.revenueGrowthYoY, 1)],
              ['Rev Acceleration', `${sec.fundamentals.revenueAcceleration >= 0 ? '+' : ''}${sec.fundamentals.revenueAcceleration.toFixed(1)}pp`],
              ['Gross / Op Margin', `${sec.fundamentals.grossMargin.toFixed(1)}% / ${sec.fundamentals.operatingMargin.toFixed(1)}%`],
              ['ROIC', `${sec.fundamentals.roic.toFixed(1)}%`],
              ['30d EPS Revision', fmtSignedPct(sec.fundamentals.earningsRevision30dPct, 1)],
              ['EV / Revenue', sec.fundamentals.evRevenue > 0 ? `${sec.fundamentals.evRevenue.toFixed(1)}x` : 'N/A'],
              ['EV / EBITDA', sec.fundamentals.evEbitda > 0 ? `${sec.fundamentals.evEbitda.toFixed(1)}x` : 'N/A'],
              ['Forward P/E', sec.fundamentals.forwardPE > 0 ? `${sec.fundamentals.forwardPE.toFixed(1)}x` : 'N/A'],
              ['FCF Yield', `${sec.fundamentals.fcfYield.toFixed(1)}%`],
              ['Avg Target', `${fmtPrice(sec.fundamentals.avgPriceTarget)} (${sec.fundamentals.analystRatingCount.buy}B/${sec.fundamentals.analystRatingCount.hold}H/${sec.fundamentals.analystRatingCount.sell}S)`],
            ].map(([k, v]) => (
              <div key={k} className="bg-[#0F1522] p-3.5">
                <div className="text-[11px] text-slate-500">{k}</div>
                <div className="mt-1 font-mono text-sm font-medium tabular-nums text-white">{v}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <h3 className="mb-3 text-xs font-semibold text-white">Quarterly Revenue ($M)</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sec.fundamentals.quarters}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="quarter" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <YAxis tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 12 }} />
                    <Bar dataKey="revenue" fill="#38BDF8" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <h3 className="mb-3 text-xs font-semibold text-white">Quarterly Free Cash Flow ($M)</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sec.fundamentals.quarters}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="quarter" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <YAxis tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 12 }} />
                    <Bar dataKey="fcf">
                      {sec.fundamentals.quarters.map((q, i) => (
                        <Cell key={i} fill={q.fcf >= 0 ? '#10B981' : '#EF4444'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: Filings & Ownership */}
      {tab === 'Filings & Ownership' && <FilingsAndOwnershipPanel ticker={sec.ticker} />}

      {/* TAB: Catalysts & News */}
      {tab === 'Catalysts & News' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="border border-slate-800/80 bg-[#0F1522] p-4">
            <h3 className="mb-3 text-xs font-semibold text-white">Upcoming Catalysts</h3>
            {sec.catalysts.length === 0 ? (
              <div className="text-xs text-slate-500">No dated company-specific catalysts mapped in the next 90 days.</div>
            ) : (
              <div className="space-y-4">
                {sec.catalysts.map((c) => (
                  <div key={c.id} className="border-t border-slate-800 pt-3 first:border-t-0 first:pt-0 text-xs">
                    <div className="flex justify-between">
                      <span className="font-semibold text-white">{c.title}</span>
                      <span className="font-mono text-amber-400">{c.date} ({c.daysAway}d)</span>
                    </div>
                    <div className="mt-1 text-slate-400">
                      {c.eventType} · Importance: {c.importance} · Avg Move +/-{c.historicalAvgMovePct}%
                    </div>
                    <p className="mt-1 text-slate-300">Consensus: {c.consensusExpectation}</p>
                    <p className="mt-1 text-emerald-400">Upside: {c.upsideScenario}</p>
                    <p className="mt-0.5 text-rose-400">Downside: {c.downsideScenario}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="border border-slate-800/80 bg-[#0F1522] p-4">
            <h3 className="mb-3 text-xs font-semibold text-white">Deduplicated News Intelligence</h3>
            {sec.news.length === 0 ? (
              <div className="text-xs text-slate-500">No recent news clusters recorded for {sec.ticker}.</div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {sec.news.map((n) => (
                  <div key={n.id} className="py-3 text-xs">
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>{n.source} · {n.category} · Novelty {Math.round(n.noveltyScore * 100)}%</span>
                      <span className={n.sentiment === 'Positive' ? 'text-emerald-400' : n.sentiment === 'Negative' ? 'text-rose-400' : 'text-slate-400'}>
                        {n.sentiment}
                      </span>
                    </div>
                    <div className="mt-1 font-medium text-white">{n.headline}</div>
                    <p className="mt-1 text-slate-400">{n.summary}</p>
                    <div className="mt-1 text-[10px] text-slate-500">{n.duplicateCount} syndicated copies collapsed</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: Market Structure */}
      {tab === 'Market Structure' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
            <h3 className="mb-3 font-semibold text-white">Short Interest & Liquidity</h3>
            <div className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {[
                ['Short Interest % Float', `${sec.structure.shortInterestPct.toFixed(1)}%`],
                ['Days to Cover', sec.structure.shortRatioDays.toFixed(1)],
                ['Short Utilization', `${sec.structure.shortUtilizationPct.toFixed(1)}%`],
                ['Float Shares', `${sec.structure.floatM.toFixed(0)}M`],
                ['Avg Dollar Volume / Day', `$${sec.structure.avgDollarVolumeM.toFixed(0)}M`],
                ['Typical Spread', `${sec.structure.bidAskSpreadBps} bps`],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between py-2">
                  <span className="font-sans text-slate-400">{k}</span>
                  <span className="text-slate-100">{v}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
            <h3 className="mb-3 font-semibold text-white">Options, Institutional & Insider Activity</h3>
            <div className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {[
                ['Call / Put Ratio', sec.structure.optionsCallPutRatio.toFixed(2)],
                ['Options IV Rank', `${sec.structure.optionsIvRank}th pct`],
                ['Unusual Options Flow', sec.structure.unusualOptionsFlow],
                ['Institutional Ownership', `${sec.structure.institutionalOwnershipPct.toFixed(1)}%`],
                ['Inst. QoQ Change', fmtSignedPct(sec.structure.institutionalChangeQoQPct, 1)],
                ['Net Insider 90d', fmtUsd(sec.structure.insiderNet90dM, 1) + 'M'],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between py-2">
                  <span className="font-sans text-slate-400">{k}</span>
                  <span className="text-slate-100">{v}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 border-t border-slate-800 pt-2.5 text-slate-400">
              Flow note: {sec.structure.unusualOptionsNote}
            </p>
            <p className="mt-1 text-slate-400">Insider note: {sec.structure.insiderTxSummary}</p>
          </div>
        </div>
      )}

      {/* TAB: Quant Signals */}
      {tab === 'Quant Signals' && (
        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-3 py-2.5">Signal Module</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5 text-right">Strength</th>
                <th className="px-3 py-2.5">Confidence</th>
                <th className="px-3 py-2.5">Horizon</th>
                <th className="px-3 py-2.5">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {sec.signals.map((sig) => (
                <tr key={sig.signal}>
                  <td className="px-3 py-2.5 font-mono font-medium text-white">{sig.signal}</td>
                  <td className="px-3 py-2.5 text-slate-400">{sig.category}</td>
                  <td className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${pctColor(sig.strength)}`}>
                    {sig.strength > 0 ? `+${sig.strength}` : sig.strength}
                  </td>
                  <td className="px-3 py-2.5 text-slate-300">
                    {sig.confidenceLabel} ({Math.round(sig.confidence * 100)}%)
                  </td>
                  <td className="px-3 py-2.5 text-slate-400">{sig.time_horizon}</td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-400">{sig.evidence.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB: AI Research */}
      {tab === 'AI Research' && (
        <div className="space-y-6">
          {/* Multi-Agent Coordinated Research */}
          <div className="border border-slate-800/80 bg-[#0F1522] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Multi-Agent Institutional Research</h3>
                <p className="text-xs text-slate-400">
                  Runs six independent Equity, Macro, Quant, Risk, Bull and Bear specialists. Each receives bounded deterministic research tools; an independent skeptical challenge and final synthesis follow. Outputs cite the evidence ledger; reference-data caveats remain visible.
                </p>
              </div>
              <button
                onClick={runMultiAgent}
                disabled={aiLoading}
                className="flex items-center gap-1.5 bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
              >
                {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Run Analyst Committee
              </button>
            </div>
            <input
              type="text"
              value={researchQuestion}
              onChange={(e) => setResearchQuestion(e.target.value)}
              className="mt-3 w-full border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:outline-none"
            />
            {aiError && <div className="mt-3 border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{aiError}</div>}

            {aiAnalysis && (
              <div className="mt-5 space-y-5 border-t border-slate-800 pt-5 text-xs">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <div className="font-semibold text-emerald-400">Investment Case</div>
                    <p className="mt-1 leading-relaxed text-slate-200">{aiAnalysis.investmentCase}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-rose-400">Bear Case</div>
                    <p className="mt-1 leading-relaxed text-slate-200">{aiAnalysis.bearCase}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-slate-800 pt-4 md:grid-cols-3">
                  <div>
                    <div className="font-semibold text-amber-300">Catalysts</div>
                    <ul className="mt-1 space-y-1 text-slate-300">{aiAnalysis.catalysts.map((c, i) => <li key={i}>• {c}</li>)}</ul>
                  </div>
                  <div>
                    <div className="font-semibold text-rose-300">Invalidation</div>
                    <ul className="mt-1 space-y-1 text-slate-300">{aiAnalysis.invalidation.map((c, i) => <li key={i}>• {c}</li>)}</ul>
                  </div>
                  <div>
                    <div className="font-semibold text-sky-300">Horizon · R/R · Confidence</div>
                    <div className="mt-1 text-slate-200">Horizon: {aiAnalysis.timeHorizon}</div>
                    <div className="mt-0.5 text-slate-200">Confidence: {aiAnalysis.confidence}</div>
                    <p className="mt-1 text-slate-400">{aiAnalysis.confidenceExplanation}</p>
                    <p className="mt-1 text-slate-400">{aiAnalysis.riskRewardSummary}</p>
                  </div>
                </div>

                {aiAnalysis.disagreementsReconciled.length > 0 && (
                  <div className="border border-amber-500/30 bg-amber-500/5 p-3">
                    <div className="font-semibold text-amber-300">Analyst Disagreements Reconciled</div>
                    <ul className="mt-1 space-y-1 text-slate-300">
                      {aiAnalysis.disagreementsReconciled.map((d, i) => <li key={i}>• {d}</li>)}
                    </ul>
                  </div>
                )}

                <div>
                  <div className="mb-2 font-semibold text-white">Specialist Agent Outputs</div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                    {aiAnalysis.agentPerspectives.map((ag) => (
                      <div key={ag.agent} className="border border-slate-800 bg-[#0B101B] p-3">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-sky-300">{ag.agent}</span>
                          <span className="font-mono text-[11px] text-slate-400">{ag.stance || "MIXED"} · {Math.round(ag.confidence * 100)}% self-rated</span>
                        </div>
                        <p className="mt-1.5 text-slate-200">{ag.conclusion}</p>
                        <div className="mt-2 text-[11px] text-slate-500">Risks: {ag.risks.slice(0, 2).join(' · ') || '—'}</div>
                        {ag.evidence.length > 0 && <div className="mt-2 border-t border-slate-800 pt-2 text-[10px] leading-relaxed text-slate-500">Evidence: {ag.evidence.slice(0, 3).join(' · ')}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="border border-slate-800/80 bg-[#0F1522] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Research Memory</h3>
                <p className="text-xs text-slate-400">Tenant-private, timestamped prior reports. Historical AI opinions are context, not verified facts.</p>
              </div>
              <button onClick={loadResearchHistory} disabled={historyLoading} className="border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:border-sky-500 disabled:opacity-50">
                {historyLoading ? 'Loading history…' : 'Load saved research'}
              </button>
            </div>
            {historyError && <p className="mt-3 text-xs text-amber-300">{historyError}</p>}
            {researchHistory.length > 0 ? (
              <div className="mt-4 space-y-3">
                {researchHistory.map((item) => (
                  <div key={item.id} className="border border-slate-800 bg-[#0B101B] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>{new Date(item.generated_at).toLocaleString()}</span>
                      <span>{item.report_json?.confidence ?? 'Unrated'} · historical self-assessment</span>
                    </div>
                    <div className="mt-1 text-xs font-medium text-slate-200">{item.question}</div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-400">{item.report_json?.investmentCase ?? 'No stored thesis summary.'}</p>
                    {item.report_json?.bearCase && <p className="mt-2 text-xs leading-relaxed text-slate-500">Bear case: {item.report_json.bearCase}</p>}
                  </div>
                ))}
              </div>
            ) : !historyLoading && !historyError ? <p className="mt-3 text-xs text-slate-500">No saved reports loaded. Sign in, then load history to retrieve prior research.</p> : null}
          </div>

          {/* Live Web-Grounded Deep Research */}
          <div className="border border-slate-800/80 bg-[#0F1522] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Live Web-Grounded Research</h3>
                <p className="text-xs text-slate-400">
                  Searches live web sources via Google Search grounding and returns cited findings (`gemini-helium`).
                </p>
              </div>
              <button
                onClick={runWebDeepResearch}
                disabled={webLoading}
                className="flex items-center gap-1.5 border border-sky-500/40 bg-sky-500/10 px-3.5 py-2 text-xs font-medium text-sky-200 hover:bg-sky-500/20 disabled:opacity-50 whitespace-nowrap"
              >
                {webLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                Run Web Research
              </button>
            </div>
            <input
              type="text"
              value={webQuery}
              onChange={(e) => setWebQuery(e.target.value)}
              className="mt-3 w-full border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:outline-none"
            />
            {webError && <div className="mt-3 border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{webError}</div>}
            {webResult && (
              <div className="mt-4 space-y-4 border-t border-slate-800 pt-4 text-xs">
                <div className="whitespace-pre-wrap leading-relaxed text-slate-200">{webResult.reportMarkdown}</div>
                {webResult.sources.length > 0 && (
                  <div className="border-t border-slate-800 pt-3">
                    <div className="mb-2 font-semibold text-slate-300">Cited Web Sources</div>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      {webResult.sources.map((src, i) => (
                        <a
                          key={i}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between gap-2 border border-slate-800 bg-[#0B101B] px-3 py-2 text-sky-400 hover:border-slate-600"
                        >
                          <span className="truncate">{src.title}</span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: Historical Setups */}
      {tab === 'Historical Setups' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-4">
            <div className="bg-[#0F1522] p-3.5">
              <div className="text-[11px] text-slate-500">Full Sample Size</div>
              <div className="mt-1 font-mono text-lg font-semibold text-white">{sec.analogues.length} Cases</div>
            </div>
            <div className="bg-[#0F1522] p-3.5">
              <div className="text-[11px] text-slate-500">Positive 60d Rate</div>
              <div className="mt-1 font-mono text-lg font-semibold text-emerald-400">
                {Math.round((analogueWins / Math.max(1, sec.analogues.length)) * 100)}%
              </div>
            </div>
            <div className="bg-[#0F1522] p-3.5">
              <div className="text-[11px] text-slate-500">Median 60d Return</div>
              <div className={`mt-1 font-mono text-lg font-semibold ${pctColor(analogueMedian60)}`}>
                {fmtSignedPct(analogueMedian60, 1)}
              </div>
            </div>
            <div className="bg-[#0F1522] p-3.5">
              <div className="text-[11px] text-slate-500">Selection Policy</div>
              <div className="mt-1 text-xs font-medium text-slate-300">Full sample (winners & failures)</div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                  <th className="px-3 py-2.5">Analogue</th>
                  <th className="px-3 py-2.5 text-right">Similarity</th>
                  <th className="px-3 py-2.5 text-right">Fwd 20d</th>
                  <th className="px-3 py-2.5 text-right">Fwd 60d</th>
                  <th className="px-3 py-2.5 text-right">Max DD 60d</th>
                  <th className="px-3 py-2.5">Outcome</th>
                  <th className="px-3 py-2.5">Context & Driver</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {sec.analogues.map((a) => (
                  <tr key={a.id}>
                    <td className="px-3 py-2.5">
                      <div className="font-mono font-semibold text-white">{a.ticker}</div>
                      <div className="text-[11px] text-slate-500">{a.period}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-sky-300">{a.similarityScore}%</td>
                    <td className={`px-3 py-2.5 text-right font-mono ${pctColor(a.forwardReturn20d)}`}>{fmtSignedPct(a.forwardReturn20d, 1)}</td>
                    <td className={`px-3 py-2.5 text-right font-mono ${pctColor(a.forwardReturn60d)}`}>{fmtSignedPct(a.forwardReturn60d, 1)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-rose-400">{fmtSignedPct(a.maxDrawdown60d, 1)}</td>
                    <td className={`px-3 py-2.5 font-medium ${a.outcome === 'Follow-Through' ? 'text-emerald-400' : a.outcome === 'Failed' ? 'text-rose-400' : 'text-amber-400'}`}>
                      {a.outcome}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-400">{a.keyDriver}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: Risk */}
      {tab === 'Risk' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
            <h3 className="mb-3 font-semibold text-white">Scenario Analysis (Non-Guaranteed)</h3>
            <div className="space-y-3">
              <div className="border-t border-slate-800 pt-2.5">
                <div className="flex justify-between font-mono">
                  <span className="font-sans font-semibold text-emerald-400">Bull Case Target</span>
                  <span className="text-emerald-400">{fmtPrice(sec.setup.targetZoneHigh)} ({fmtSignedPct(((sec.setup.targetZoneHigh - sec.price) / sec.price) * 100, 1)})</span>
                </div>
                <p className="mt-1 text-slate-400">Breakout follow-through with positive catalyst surprise and expanding sector breadth.</p>
              </div>
              <div className="border-t border-slate-800 pt-2.5">
                <div className="flex justify-between font-mono">
                  <span className="font-sans font-semibold text-sky-300">Base Case Target</span>
                  <span className="text-sky-300">{fmtPrice(sec.setup.targetZoneLow)} ({fmtSignedPct(((sec.setup.targetZoneLow - sec.price) / sec.price) * 100, 1)})</span>
                </div>
                <p className="mt-1 text-slate-400">Gradual re-rating toward consensus analyst targets inside current macro regime.</p>
              </div>
              <div className="border-t border-slate-800 pt-2.5">
                <div className="flex justify-between font-mono">
                  <span className="font-sans font-semibold text-rose-400">Bear / Invalidation</span>
                  <span className="text-rose-400">{fmtPrice(sec.setup.invalidationLevel)} ({fmtSignedPct(((sec.setup.invalidationLevel - sec.price) / sec.price) * 100, 1)})</span>
                </div>
                <p className="mt-1 text-slate-400">Structural loss of 50-day support invalidates setup thesis.</p>
              </div>
            </div>
          </div>

          <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
            <h3 className="mb-3 font-semibold text-white">Key Risks & Invalidation Conditions</h3>
            <div className="space-y-2 text-slate-300">
              {sec.setup.keyRisks.map((r, i) => (
                <div key={i}>• {r}</div>
              ))}
            </div>
            <div className="mt-4 border-t border-slate-800 pt-3">
              <div className="mb-2 font-semibold text-rose-300">Hard Invalidation Triggers</div>
              <div className="space-y-1.5 text-slate-400">
                {sec.setup.invalidationConditions.map((inv, i) => (
                  <div key={i}>• {inv}</div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      <ResearchReportModal ticker={sec.ticker} open={reportOpen} onClose={() => setReportOpen(false)} />
    </div>
  );
}
