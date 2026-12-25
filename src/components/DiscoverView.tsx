import { useMemo, useState } from 'react';
import { BookmarkPlus, Loader2, Search, Sparkles, SlidersHorizontal } from 'lucide-react';
import type { CatalystEvent, SavedScreen, SemanticSearchResult } from '../types/terminal';
import { authFetch } from '../lib/firebase';
import { fmtCap, fmtPrice, fmtSignedPct, pctColor, scoreBarColor, scoreColor } from '../lib/format';

export interface DiscoverSecurityItem {
  ticker: string;
  company: string;
  sector: string;
  industry: string;
  marketCapB: number;
  marketCapTier: string;
  price: number;
  changePct: number;
  setupScore: number;
  setupConfidence: string;
  setupPenalties: Array<{ label: string; deduction: number; reason: string }>;
  earlyMoveScore: number;
  earlyMoveState: string;
  pattern: string;
  trend: string;
  relVolume: number;
  rsi14: number;
  rs1m: number;
  rs3m: number;
  atrPct: number;
  revenueGrowthYoY: number;
  revenueAcceleration: number;
  grossMargin: number;
  operatingMargin: number;
  fcfYield: number;
  roic: number;
  guidanceTrend: string;
  earningsRevision30dPct: number;
  evRevenue: number;
  forwardPE: number;
  peg: number;
  shortInterestPct: number;
  shortUtilizationPct: number;
  optionsFlow: string;
  institutionalChangeQoQPct: number;
  insiderNet90dM: number;
  avgDollarVolumeM: number;
  riskRewardRatio: number;
  nextCatalyst: CatalystEvent | null;
}

interface DiscoverViewProps {
  items: DiscoverSecurityItem[];
  savedScreens: SavedScreen[];
  onScreenSaved: (scr: SavedScreen) => void;
  onSelectTicker: (ticker: string) => void;
}

type SortKey = 'setupScore' | 'earlyMoveScore' | 'changePct' | 'rs3m' | 'relVolume' | 'revenueGrowthYoY' | 'shortInterestPct';

export default function DiscoverView({ items, savedScreens, onScreenSaved, onSelectTicker }: DiscoverViewProps) {
  const [sector, setSector] = useState('All');
  const [capTier, setCapTier] = useState('All');
  const [pattern, setPattern] = useState('All');
  const [guidance, setGuidance] = useState('All');
  const [minSetup, setMinSetup] = useState(0);
  const [minRelVol, setMinRelVol] = useState(0);
  const [minRevGrowth, setMinRevGrowth] = useState(-100);
  const [minShort, setMinShort] = useState(0);
  const [onlyCatalyst30d, setOnlyCatalyst30d] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('setupScore');
  const [screenName, setScreenName] = useState('');
  const [showSave, setShowSave] = useState(false);

  // Semantic natural language ranking
  const [nlQuery, setNlQuery] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlError, setNlError] = useState<string | null>(null);
  const [nlMatches, setNlMatches] = useState<Map<string, SemanticSearchResult> | null>(null);

  const sectors = useMemo(() => ['All', ...Array.from(new Set(items.map((i) => i.sector)))], [items]);
  const patterns = useMemo(() => ['All', ...Array.from(new Set(items.map((i) => i.pattern)))], [items]);

  const filtered = useMemo(() => {
    const list = items.filter((s) => {
      if (sector !== 'All' && s.sector !== sector) return false;
      if (capTier !== 'All' && s.marketCapTier !== capTier) return false;
      if (pattern !== 'All' && s.pattern !== pattern) return false;
      if (guidance !== 'All' && s.guidanceTrend !== guidance) return false;
      if (s.setupScore < minSetup) return false;
      if (s.relVolume < minRelVol) return false;
      if (s.revenueGrowthYoY < minRevGrowth) return false;
      if (s.shortInterestPct < minShort) return false;
      if (onlyCatalyst30d && (!s.nextCatalyst || s.nextCatalyst.daysAway > 30)) return false;
      return true;
    });

    if (nlMatches) {
      return [...list].sort((a, b) => (nlMatches.get(b.ticker)?.similarity ?? 0) - (nlMatches.get(a.ticker)?.similarity ?? 0));
    }
    return [...list].sort((a, b) => b[sortKey] - a[sortKey]);
  }, [items, sector, capTier, pattern, guidance, minSetup, minRelVol, minRevGrowth, minShort, onlyCatalyst30d, sortKey, nlMatches]);

  async function runSemanticFilter() {
    if (nlQuery.trim().length < 2) return;
    setNlLoading(true);
    setNlError(null);
    try {
      const res = await fetch('/api/search/semantic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: nlQuery.trim(), limit: 20 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Semantic search failed.');
      const map = new Map<string, SemanticSearchResult>();
      for (const r of json.results || []) map.set(r.ticker, r);
      setNlMatches(map);
    } catch (err) {
      setNlError(err instanceof Error ? err.message : 'Unable to rank semantically.');
    } finally {
      setNlLoading(false);
    }
  }

  async function saveCurrentScreen() {
    if (!screenName.trim()) return;
    const res = await authFetch('/api/screens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: screenName.trim(),
        filters: { sector, capTier, pattern, guidance, minSetup, minRelVol, minRevGrowth, minShort, onlyCatalyst30d },
      }),
    });
    if (res.ok) {
      const scr = await res.json();
      onScreenSaved(scr);
      setScreenName('');
      setShowSave(false);
    }
  }

  function applySavedScreen(scr: SavedScreen) {
    const f = scr.filters as Record<string, unknown>;
    setSector(typeof f.sector === 'string' ? f.sector : 'All');
    setCapTier(typeof f.capTier === 'string' ? f.capTier : 'All');
    setPattern(typeof f.pattern === 'string' ? f.pattern : 'All');
    setGuidance(typeof f.guidance === 'string' ? f.guidance : 'All');
    setMinSetup(typeof f.minSetup === 'number' ? f.minSetup : 0);
    setMinRelVol(typeof f.minRelVol === 'number' ? f.minRelVol : 0);
    setMinRevGrowth(typeof f.minRevGrowth === 'number' ? f.minRevGrowth : -100);
    setMinShort(typeof f.minShort === 'number' ? f.minShort : 0);
    setOnlyCatalyst30d(Boolean(f.onlyCatalyst30d || f.hasCatalyst30d));
    setNlMatches(null);
  }

  function resetFilters() {
    setSector('All');
    setCapTier('All');
    setPattern('All');
    setGuidance('All');
    setMinSetup(0);
    setMinRelVol(0);
    setMinRevGrowth(-100);
    setMinShort(0);
    setOnlyCatalyst30d(false);
    setNlMatches(null);
    setNlQuery('');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Opportunity Discovery Engine</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Filter by technicals, fundamentals, valuation, catalysts, and market structure — or rank semantically via embeddings.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowSave((v) => !v)}
            className="flex items-center gap-1.5 border border-slate-700 bg-[#0F1522] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 whitespace-nowrap"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Save Screen
          </button>
          <button onClick={resetFilters} className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-white whitespace-nowrap">
            Reset
          </button>
        </div>
      </div>

      {/* Semantic Search Bar */}
      <div className="border border-slate-800/80 bg-[#0F1522] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-[260px] flex-1 items-center gap-2 border border-slate-700/80 bg-[#090D16] px-3 py-2">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && runSemanticFilter()}
              placeholder="Natural language match: e.g. 'cheap semiconductor stocks with upcoming catalysts' or 'similar to CRDO'..."
              className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
          </div>
          <button
            onClick={runSemanticFilter}
            disabled={nlLoading || nlQuery.trim().length < 2}
            className="flex items-center gap-1.5 bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
          >
            {nlLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Rank by Similarity
          </button>
          {nlMatches && (
            <button onClick={() => setNlMatches(null)} className="text-xs text-slate-400 hover:text-white">
              Clear Similarity
            </button>
          )}
        </div>
        {nlError && <div className="mt-2 text-xs text-rose-400">{nlError}</div>}
        {nlMatches && (
          <div className="mt-2 text-[11px] text-sky-300">
            Ranked by cosine similarity using <span className="font-mono">gemini-embedding-2</span>. Showing best conceptual matches first.
          </div>
        )}
      </div>

      {/* Save Screen Inline Drawer */}
      {showSave && (
        <div className="flex flex-wrap items-center gap-2 border border-slate-700 bg-[#0F1522] px-3 py-2.5 text-xs">
          <input
            type="text"
            value={screenName}
            onChange={(e) => setScreenName(e.target.value)}
            placeholder="Custom screen name (e.g. VCP Semis + Catalyst)"
            className="w-72 border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-slate-100 focus:outline-none"
          />
          <button onClick={saveCurrentScreen} className="bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500">
            Save
          </button>
        </div>
      )}

      {/* Saved Screens Strip */}
      {savedScreens.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Saved Screens:</span>
          {savedScreens.map((scr) => (
            <button
              key={scr.id}
              onClick={() => applySavedScreen(scr)}
              className="border border-slate-800 bg-[#0F1522] px-2.5 py-1 text-slate-300 transition-colors hover:border-sky-500/50 hover:text-white whitespace-nowrap"
            >
              {scr.name}
            </button>
          ))}
        </div>
      )}

      {/* Multi-Category Filters */}
      <div className="grid grid-cols-2 gap-3 border border-slate-800/80 bg-[#0F1522] p-3.5 text-xs md:grid-cols-4 xl:grid-cols-8">
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Sector</label>
          <select value={sector} onChange={(e) => setSector(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-slate-100">
            {sectors.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Market Cap</label>
          <select value={capTier} onChange={(e) => setCapTier(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-slate-100">
            {['All', 'Mega', 'Large', 'Mid', 'Small'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Technical Pattern</label>
          <select value={pattern} onChange={(e) => setPattern(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-slate-100">
            {patterns.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Guidance Trend</label>
          <select value={guidance} onChange={(e) => setGuidance(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-slate-100">
            {['All', 'Raised', 'Maintained', 'Mixed', 'Lowered'].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Min Setup Score ({minSetup})</label>
          <input type="range" min={0} max={85} step={5} value={minSetup} onChange={(e) => setMinSetup(Number(e.target.value))} className="mt-1.5 w-full accent-sky-500" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Min RelVol ({minRelVol.toFixed(1)}x)</label>
          <input type="range" min={0} max={2.0} step={0.1} value={minRelVol} onChange={(e) => setMinRelVol(Number(e.target.value))} className="mt-1.5 w-full accent-sky-500" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Min Short Int. ({minShort}%)</label>
          <input type="range" min={0} max={15} step={1} value={minShort} onChange={(e) => setMinShort(Number(e.target.value))} className="mt-1.5 w-full accent-sky-500" />
        </div>
        <div className="flex flex-col justify-end">
          <label className="flex cursor-pointer items-center gap-2 border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-slate-200">
            <input type="checkbox" checked={onlyCatalyst30d} onChange={(e) => setOnlyCatalyst30d(e.target.checked)} className="accent-sky-500" />
            <span>Catalyst &le;30d</span>
          </label>
        </div>
      </div>

      {/* Results Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>{filtered.length} securities matched</span>
        </div>
        {!nlMatches && (
          <div className="flex items-center gap-2">
            <span>Sort:</span>
            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className="border border-slate-700 bg-[#0F1522] px-2 py-1 text-slate-200"
            >
              <option value="setupScore">Setup Score</option>
              <option value="earlyMoveScore">Early Move Score</option>
              <option value="rs3m">3M Relative Strength</option>
              <option value="relVolume">Relative Volume</option>
              <option value="revenueGrowthYoY">Revenue Growth YoY</option>
              <option value="shortInterestPct">Short Interest %</option>
              <option value="changePct">Daily Change %</option>
            </select>
          </div>
        )}
      </div>

      {/* Dense Quantitative Screener Table */}
      <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
        <table className="w-full min-w-[1080px] text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
              <th className="px-3 py-2.5">Security</th>
              {nlMatches && <th className="px-3 py-2.5 text-right text-sky-300">Match %</th>}
              <th className="px-3 py-2.5 text-right">Price</th>
              <th className="px-3 py-2.5 text-right">1D %</th>
              <th className="px-3 py-2.5 text-right">Mkt Cap</th>
              <th className="px-3 py-2.5">Setup</th>
              <th className="px-3 py-2.5">Early Move</th>
              <th className="px-3 py-2.5 text-right">3M RS</th>
              <th className="px-3 py-2.5 text-right">RelVol</th>
              <th className="px-3 py-2.5 text-right">Rev YoY</th>
              <th className="px-3 py-2.5 text-right">Fwd P/E</th>
              <th className="px-3 py-2.5 text-right">Short %</th>
              <th className="px-3 py-2.5">Guidance</th>
              <th className="px-3 py-2.5">Next Catalyst</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {filtered.map((s) => {
              const sim = nlMatches?.get(s.ticker);
              return (
                <tr key={s.ticker} onClick={() => onSelectTicker(s.ticker)} className="cursor-pointer transition-colors hover:bg-slate-800/40">
                  <td className="px-3 py-2.5">
                    <div className="font-mono font-semibold text-white">{s.ticker}</div>
                    <div className="max-w-[190px] truncate text-[11px] text-slate-500">
                      {s.company} · {s.sector}
                    </div>
                  </td>
                  {nlMatches && (
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-sky-300">
                      {sim ? `${(sim.similarity * 100).toFixed(1)}%` : '—'}
                    </td>
                  )}
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-100">{fmtPrice(s.price)}</td>
                  <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${pctColor(s.changePct)}`}>{fmtSignedPct(s.changePct)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">{fmtCap(s.marketCapB)}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className={`w-6 font-mono font-semibold tabular-nums ${scoreColor(s.setupScore)}`}>{s.setupScore}</span>
                      <div className="h-1.5 w-12 bg-slate-800">
                        <div className={`h-full ${scoreBarColor(s.setupScore)}`} style={{ width: `${s.setupScore}%` }} />
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="text-slate-200">{s.earlyMoveState}</div>
                    <div className="font-mono text-[10px] text-slate-500">{s.earlyMoveScore} · {s.pattern}</div>
                  </td>
                  <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${pctColor(s.rs3m)}`}>{fmtSignedPct(s.rs3m, 1)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200">{s.relVolume.toFixed(2)}x</td>
                  <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${pctColor(s.revenueGrowthYoY)}`}>{fmtSignedPct(s.revenueGrowthYoY, 1)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">{s.forwardPE > 0 ? `${s.forwardPE.toFixed(1)}x` : 'N/A'}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">{s.shortInterestPct.toFixed(1)}%</td>
                  <td className="px-3 py-2.5 text-slate-300">{s.guidanceTrend}</td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-400">
                    {s.nextCatalyst ? `${s.nextCatalyst.eventType} (${s.nextCatalyst.daysAway}d)` : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
