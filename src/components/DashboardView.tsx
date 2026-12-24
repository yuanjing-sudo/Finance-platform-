import { useState } from 'react';
import { AlertTriangle, ArrowUpRight, Loader2, Sparkles } from 'lucide-react';
import type { CatalystEvent, MarketIndex, MarketRegimeSnapshot, NewsArticle, SectorPerformance } from '../types/terminal';
import { fmtPrice, fmtSignedPct, pctColor, scoreBarColor, scoreColor } from '../lib/format';

interface DashboardProps {
  data: {
    regime: MarketRegimeSnapshot;
    indices: MarketIndex[];
    sectors: SectorPerformance[];
    topSetups: Array<{
      ticker: string;
      company: string;
      sector: string;
      price: number;
      changePct: number;
      setupScore: number;
      earlyMoveScore: number;
      earlyMoveState: string;
      pattern: string;
      relVolume: number;
      riskRewardRatio: number;
      nextCatalyst: CatalystEvent | null;
    }>;
    upcomingCatalysts: CatalystEvent[];
    breakingNews: NewsArticle[];
    whatChanged: Array<{
      ticker: string;
      company: string;
      changePct: number;
      setupScore: number;
      earlyMoveState: string;
      note: string;
    }>;
    portfolioAlerts: Array<{
      theme: string;
      tickers: string[];
      combinedWeightPct: number;
      severity: 'High' | 'Moderate';
      explanation: string;
    }>;
    dataSource: string;
    timestamp: string;
  };
  onSelectTicker: (ticker: string) => void;
  onNavigate: (view: string) => void;
}

interface DailyBrief {
  market: string;
  why: string;
  sectors: string;
  opportunities: string[];
  risks: string[];
  catalysts: string[];
  watchlistFocus: string[];
  generatedAt: string;
}

export default function DashboardView({ data, onSelectTicker, onNavigate }: DashboardProps) {
  const { regime, indices, sectors, topSetups, upcomingCatalysts, whatChanged, portfolioAlerts, breakingNews } = data;
  const [brief, setBrief] = useState<DailyBrief | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  async function handleGenerateBrief() {
    setBriefLoading(true);
    setBriefError(null);
    try {
      const res = await fetch('/api/ai/daily-brief', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not generate daily brief.');
      setBrief(json);
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Error generating brief.');
    } finally {
      setBriefLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Regime Header Strip */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <div className="text-xs text-slate-400">
            Market Regime · Reference Snapshot {data.timestamp.slice(0, 10)}
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            {regime.primaryRegime}
          </h1>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">{regime.summary}</p>
        </div>
        <div className="flex items-center gap-6 text-right font-mono tabular-nums">
          <div>
            <div className="text-[11px] text-slate-500">Regime Score</div>
            <div className="text-xl font-semibold text-emerald-400">
              {regime.regimeScore}
              <span className="text-xs text-slate-500">/100</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Breadth &gt;50d</div>
            <div className="text-xl font-semibold text-slate-100">{regime.breadth.pctAbove50d.toFixed(1)}%</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">A/D Ratio</div>
            <div className="text-xl font-semibold text-slate-100">{regime.breadth.adRatio.toFixed(2)}</div>
          </div>
        </div>
      </div>

      {/* Indices Strip */}
      <div className="grid grid-cols-2 gap-px bg-slate-800/80 sm:grid-cols-4 lg:grid-cols-7">
        {indices.map((idx) => (
          <div key={idx.symbol} className="bg-[#0F1522] px-3 py-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono font-semibold text-slate-200">{idx.symbol}</span>
              <span className="text-[11px] text-slate-500">{idx.trend}</span>
            </div>
            <div className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
              {idx.symbol === 'TNX' ? `${idx.price.toFixed(2)}%` : idx.price.toFixed(2)}
            </div>
            <div className={`font-mono text-xs tabular-nums ${pctColor(idx.symbol === 'VIX' ? -idx.changePct : idx.changePct)}`}>
              {fmtSignedPct(idx.changePct)}
            </div>
          </div>
        ))}
      </div>

      {/* Portfolio Hidden Concentration Risk Alert */}
      {portfolioAlerts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 border border-amber-500/35 bg-amber-500/5 px-4 py-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <div className="text-xs font-semibold text-amber-300">
                Portfolio Concentration Alert · {portfolioAlerts[0].theme} ({portfolioAlerts[0].combinedWeightPct}%)
              </div>
              <p className="mt-0.5 text-xs text-slate-300">{portfolioAlerts[0].explanation}</p>
            </div>
          </div>
          <button
            onClick={() => onNavigate('portfolio')}
            className="flex shrink-0 items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap"
          >
            Inspect Risk <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Split: Top Setups Table + Sector Rotation & Breadth */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <div className="mb-2.5 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Highest-Quality Setups</h2>
              <p className="text-xs text-slate-500">Ranked by 7-component explainable Setup Score with anti-chase penalties</p>
            </div>
            <button
              onClick={() => onNavigate('setups')}
              className="text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
            >
              Open Setup Engine →
            </button>
          </div>
          <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                  <th className="px-3 py-2.5">Security</th>
                  <th className="px-3 py-2.5 text-right">Price</th>
                  <th className="px-3 py-2.5 text-right">1D %</th>
                  <th className="px-3 py-2.5">Setup Score</th>
                  <th className="px-3 py-2.5">Early Move</th>
                  <th className="px-3 py-2.5 text-right">RelVol</th>
                  <th className="px-3 py-2.5 text-right">R/R</th>
                  <th className="px-3 py-2.5">Next Catalyst</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {topSetups.map((s) => (
                  <tr
                    key={s.ticker}
                    onClick={() => onSelectTicker(s.ticker)}
                    className="cursor-pointer transition-colors hover:bg-slate-800/40"
                  >
                    <td className="px-3 py-2.5">
                      <div className="font-mono font-semibold text-white">{s.ticker}</div>
                      <div className="truncate text-[11px] text-slate-500">{s.company} · {s.sector}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-100">{fmtPrice(s.price)}</td>
                    <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${pctColor(s.changePct)}`}>
                      {fmtSignedPct(s.changePct)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className={`w-7 font-mono font-semibold tabular-nums ${scoreColor(s.setupScore)}`}>
                          {s.setupScore}
                        </span>
                        <div className="h-1.5 w-16 bg-slate-800">
                          <div className={`h-full ${scoreBarColor(s.setupScore)}`} style={{ width: `${s.setupScore}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="text-slate-200">{s.earlyMoveState}</div>
                      <div className="font-mono text-[11px] text-slate-500">Score {s.earlyMoveScore}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200">{s.relVolume.toFixed(2)}x</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-400">{s.riskRewardRatio.toFixed(1)}x</td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-300">
                      {s.nextCatalyst ? `${s.nextCatalyst.eventType} · ${s.nextCatalyst.daysAway}d` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-6 xl:col-span-4">
          {/* Sector Rotation */}
          <div className="border border-slate-800/80 bg-[#0F1522] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Sector Rotation (1M)</h2>
              <span className="text-[11px] text-slate-500">RS Rank & Flow</span>
            </div>
            <div className="space-y-2.5">
              {sectors.slice(0, 8).map((sec) => {
                const barW = Math.min(100, Math.abs(sec.change1m) * 12);
                return (
                  <div key={sec.sector} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-200">
                        {sec.sector} <span className="font-mono text-[11px] text-slate-500">{sec.etf}</span>
                      </span>
                      <span className={`font-mono tabular-nums ${pctColor(sec.change1m)}`}>
                        {fmtSignedPct(sec.change1m, 1)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-1 flex-1 bg-slate-800">
                        <div
                          className={`h-full ${sec.change1m >= 0 ? 'bg-emerald-500/80' : 'bg-rose-500/80'}`}
                          style={{ width: `${barW}%` }}
                        />
                      </div>
                      <span className="w-20 text-right text-[10px] text-slate-500">{sec.flowRegime}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Macro & Breadth Snapshot */}
          <div className="border border-slate-800/80 bg-[#0F1522] p-4">
            <h2 className="mb-3 text-sm font-semibold text-white">Breadth & Macro Health</h2>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="border-t border-slate-800 pt-2">
                <div className="text-slate-500">Advancers / Decliners</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-100">
                  {regime.breadth.advancers} / {regime.breadth.decliners}
                </div>
              </div>
              <div className="border-t border-slate-800 pt-2">
                <div className="text-slate-500">52W Highs / Lows</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-100">
                  {regime.breadth.newHighs52w} / {regime.breadth.newLows52w}
                </div>
              </div>
              <div className="border-t border-slate-800 pt-2">
                <div className="text-slate-500">Up Volume %</div>
                <div className="mt-0.5 font-mono tabular-nums text-emerald-400">{regime.breadth.upVolumePct}%</div>
              </div>
              <div className="border-t border-slate-800 pt-2">
                <div className="text-slate-500">% Above 200d SMA</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-100">{regime.breadth.pctAbove200d}%</div>
              </div>
            </div>
            <div className="mt-3 divide-y divide-slate-800/70 border-t border-slate-800 text-xs">
              {regime.macro.map((m) => (
                <div key={m.name} className="flex items-center justify-between py-2">
                  <span className="text-slate-400">{m.name}</span>
                  <span className="font-mono tabular-nums text-slate-100">{m.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* AI Daily Market Brief */}
      <div className="border border-slate-800/80 bg-[#0F1522] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Daily Market Brief</h2>
            <p className="text-xs text-slate-500">Synthesized directly from current regime, setups, catalysts, and portfolio alerts</p>
          </div>
          <button
            onClick={handleGenerateBrief}
            disabled={briefLoading}
            className="flex items-center gap-1.5 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
          >
            {briefLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {brief ? 'Regenerate Brief' : 'Generate Market Brief'}
          </button>
        </div>

        {briefError && (
          <div className="mt-3 border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{briefError}</div>
        )}

        {brief && (
          <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-800 pt-4 text-xs md:grid-cols-3">
            <div>
              <div className="font-semibold text-sky-300">Market & Drivers</div>
              <p className="mt-1 leading-relaxed text-slate-300">{brief.market}</p>
              <p className="mt-2 leading-relaxed text-slate-400">{brief.why}</p>
            </div>
            <div>
              <div className="font-semibold text-emerald-300">Sectors & Opportunities</div>
              <p className="mt-1 leading-relaxed text-slate-300">{brief.sectors}</p>
              <ul className="mt-2 space-y-1 text-slate-300">
                {brief.opportunities.map((o, i) => (
                  <li key={i}>• {o}</li>
                ))}
              </ul>
            </div>
            <div>
              <div className="font-semibold text-amber-300">Risks & Watchlist Next</div>
              <ul className="mt-1 space-y-1 text-slate-300">
                {brief.risks.map((r, i) => (
                  <li key={i}>• {r}</li>
                ))}
              </ul>
              <div className="mt-3 font-semibold text-slate-200">Focus Next</div>
              <ul className="mt-1 space-y-1 text-slate-400">
                {brief.watchlistFocus.map((w, i) => (
                  <li key={i}>• {w}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Row: What Changed + Upcoming Catalysts + News */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <h2 className="mb-3 text-sm font-semibold text-white">What Changed Today</h2>
          <div className="divide-y divide-slate-800/70">
            {whatChanged.slice(0, 6).map((w) => (
              <button
                key={w.ticker}
                onClick={() => onSelectTicker(w.ticker)}
                className="block w-full py-2.5 text-left transition-colors hover:bg-slate-800/30"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-white">
                    {w.ticker}{' '}
                    <span className={`font-normal ${pctColor(w.changePct)}`}>{fmtSignedPct(w.changePct)}</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">Setup {w.setupScore}</span>
                </div>
                <p className="mt-1 text-xs leading-snug text-slate-400">{w.note}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Upcoming Catalysts</h2>
            <button onClick={() => onNavigate('catalysts')} className="text-xs text-sky-400 hover:text-sky-300">
              Calendar →
            </button>
          </div>
          <div className="divide-y divide-slate-800/70">
            {upcomingCatalysts.slice(0, 6).map((c) => (
              <button
                key={c.id}
                onClick={() => c.ticker !== 'MACRO' && onSelectTicker(c.ticker)}
                className="block w-full py-2.5 text-left transition-colors hover:bg-slate-800/30"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-white">
                    {c.ticker} <span className="font-sans font-normal text-slate-400">· {c.eventType}</span>
                  </span>
                  <span className="font-mono text-[11px] text-amber-400">{c.daysAway}d · {c.date}</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-300">{c.title}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <h2 className="mb-3 text-sm font-semibold text-white">Deduplicated Signal News</h2>
          <div className="divide-y divide-slate-800/70">
            {breakingNews.slice(0, 5).map((n) => (
              <button
                key={n.id}
                onClick={() => onSelectTicker(n.ticker)}
                className="block w-full py-2.5 text-left transition-colors hover:bg-slate-800/30"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    <span className="font-mono font-semibold text-slate-200">{n.ticker}</span> · {n.source}
                  </span>
                  <span className={n.sentiment === 'Positive' ? 'text-emerald-400' : n.sentiment === 'Negative' ? 'text-rose-400' : 'text-slate-400'}>
                    {n.sentiment}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-snug text-slate-300">{n.headline}</p>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  {n.category} · Novelty {Math.round(n.noveltyScore * 100)}% · {n.duplicateCount} syndicated merged
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
