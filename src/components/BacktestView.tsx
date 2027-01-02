import { useState } from 'react';
import { Loader2, Play, ShieldCheck } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { BacktestRequest, BacktestResult } from '../types/terminal';
import { authFetch } from '../lib/firebase';
import { fmtPrice, fmtSignedPct, pctColor } from '../lib/format';

interface BacktestViewProps {
  history: BacktestResult[];
  onResultAdded: (res: BacktestResult) => void;
}

export default function BacktestView({ history, onResultAdded }: BacktestViewProps) {
  const [params, setParams] = useState<BacktestRequest>({
    name: 'VCP + RS Leader (OOS Check)',
    minSetupScore: 60,
    minRelVolume: 0.9,
    minRs3m: 0,
    requireBullishTrend: true,
    holdingPeriodDays: 20,
    stopLossPct: 8,
    takeProfitPct: 18,
    transactionCostBps: 5,
    slippageBps: 8,
    trainSplitPct: 65,
    maxPositions: 5,
  });
  const [result, setResult] = useState<BacktestResult | null>(history[0] ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [researchScope, setResearchScope] = useState<'SECURITY'|'PORTFOLIO'|'SECTOR'>('SECURITY');
  const [researchTarget, setResearchTarget] = useState('NVDA');
  const [researchSector, setResearchSector] = useState('Information Technology');
  const [researchWeights, setResearchWeights] = useState('');
  const [researchCapital, setResearchCapital] = useState(100000);
  const [researchRebalance, setResearchRebalance] = useState(21);
  const [universeResult, setUniverseResult] = useState<any>(null);
  const [universeLoading, setUniverseLoading] = useState(false);
  const [universeError, setUniverseError] = useState<string | null>(null);

  async function runUniverseTest() {
    setUniverseLoading(true);
    setUniverseError(null);
    try {
      const target = researchScope === 'PORTFOLIO'
        ? { symbols: researchTarget.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean), ...(researchWeights.trim() ? { weights: Object.fromEntries(researchWeights.split(',').map((item) => item.split(':').map((x) => x.trim())).filter((parts) => parts.length === 2 && parts[0] && Number.isFinite(Number(parts[1]))).map(([symbol, weight]) => [symbol.toUpperCase(), Number(weight)])) } : {}) }
        : researchScope === 'SECTOR' ? { sector: researchSector } : { symbol: researchTarget.trim().toUpperCase() };
      const res = await authFetch('/api/research/backtest/universe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: researchScope, ...target, initialCapital: researchCapital,
          rebalanceEveryBars: researchRebalance,
          transactionCostBpsPerSide: params.transactionCostBps,
          slippageBpsPerSide: params.slippageBps,
          trainSplitPct: params.trainSplitPct,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Multi-scope backtest failed');
      setUniverseResult(json);
    } catch (err) {
      setUniverseError(err instanceof Error ? err.message : 'Multi-scope backtest error');
    } finally {
      setUniverseLoading(false);
    }
  }

  async function runTest() {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/backtests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Backtest failed');
      setResult(json);
      onResultAdded(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Event-Driven Backtesting Engine</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Point-in-time simulation with look-ahead-bias prevention, transaction fees, slippage, and In-Sample / Out-of-Sample validation.
          </p>
        </div>
        <button
          onClick={runTest}
          disabled={loading}
          className="flex items-center gap-1.5 bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          Run Backtest
        </button>
      </div>

      <section className="space-y-4 border border-sky-500/20 bg-[#0F1522] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Multi-Scope Historical Research Backtest</h2>
            <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-400">Run single-security or custom-portfolio simulations against SPY using up to five years of adjusted daily bars. Sector backtests are intentionally disabled until survivorship-free point-in-time membership and delisted-security histories are available. Includes next-open rebalancing, estimated friction, chronological in/out-of-sample metrics and regime-episode diagnostics.</p>
          </div>
          <button onClick={runUniverseTest} disabled={universeLoading} className="flex items-center gap-2 bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50">
            {universeLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Run Research Backtest
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">Backtest scope</label>
            <select value={researchScope} onChange={(e) => setResearchScope(e.target.value as 'SECURITY'|'PORTFOLIO'|'SECTOR')} className="w-full border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-white">
              <option value="SECURITY">Individual stock</option><option value="PORTFOLIO">Custom portfolio</option><option value="SECTOR">Entire sector basket</option>
            </select>
          </div>
          {researchScope !== 'SECTOR' ? <div className="md:col-span-2">
            <label className="mb-1 block text-[11px] text-slate-400">{researchScope === 'SECURITY' ? 'Ticker symbol' : 'Portfolio tickers (comma-separated)'}</label>
            <input value={researchTarget} onChange={(e) => setResearchTarget(e.target.value)} placeholder={researchScope === 'SECURITY' ? 'NVDA' : 'NVDA, AMD, AVGO, MU'} className="w-full border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-white" />
          </div> : <div className="md:col-span-2">
            <label className="mb-1 block text-[11px] text-slate-400">Sector</label>
            <select value={researchSector} onChange={(e) => setResearchSector(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-white">
              {['Information Technology','Communication Services','Consumer Discretionary','Consumer Staples','Industrials','Energy','Utilities','Materials','Financials','Health Care'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>}
        </div>
        {researchScope === 'PORTFOLIO' && <div><label className="mb-1 block text-[11px] text-slate-400">Optional target weights (ticker:weight, comma-separated; otherwise equal-weight)</label><input value={researchWeights} onChange={(e) => setResearchWeights(e.target.value)} placeholder="NVDA:0.4, AMD:0.3, AVGO:0.3" className="w-full border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-white" /></div>}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div><label className="mb-1 block text-[11px] text-slate-400">Initial capital (USD)</label><input type="number" min="1000" max="1000000000" step="1000" value={researchCapital} onChange={(e) => setResearchCapital(Math.max(1000, Number(e.target.value)))} className="w-full border border-slate-700 bg-[#090D16] px-2.5 py-2 font-mono text-xs text-white" /></div>
          <div><label className="mb-1 block text-[11px] text-slate-400">Rebalance frequency (trading sessions)</label><input type="number" min="5" max="252" value={researchRebalance} onChange={(e) => setResearchRebalance(Math.min(252, Math.max(5, Number(e.target.value))))} className="w-full border border-slate-700 bg-[#090D16] px-2.5 py-2 font-mono text-xs text-white" /></div>
        </div>
        <div className="text-[10px] text-slate-500">Friction and train/test split use the settings in the strategy controls below. Portfolio constituents are equal-weighted by default; sector baskets use equal weights and rebalance every 21 sessions.</div>
        {universeError && <div className="border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{universeError}</div>}
        {universeResult && <div className="space-y-4">
          <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-4 xl:grid-cols-6">
            {[
              ['Total return', universeResult.result.metrics.totalReturnPct],
              ['SPY return', universeResult.result.metrics.benchmarkTotalReturnPct],
              ['Sector ETF return', universeResult.result.metrics.sectorBenchmarkTotalReturnPct],
              ['Excess return', universeResult.result.metrics.excessReturnPct],
              ['Annualized return', universeResult.result.metrics.annualizedReturnPct],
              ['Annualized volatility', universeResult.result.metrics.annualizedVolatilityPct],
              ['Max drawdown', universeResult.result.metrics.maxDrawdownPct],
              ['Sharpe', universeResult.result.metrics.sharpeRatio],
              ['Sortino', universeResult.result.metrics.sortinoRatio],
              ['Calmar', universeResult.result.metrics.calmarRatio],
              ['Hit rate', universeResult.result.metrics.hitRatePct],
              ['Profit factor', universeResult.result.metrics.profitFactor],
              ['Estimated costs', universeResult.result.metrics.estimatedTradingCosts],
            ].map(([label, value]) => <div key={String(label)} className="bg-[#090D16] p-3">
              <div className="text-[10px] text-slate-500">{label}</div><div className="mt-1 font-mono text-sm text-white">{value == null ? '—' : Number(value).toFixed(2)}{['Total return','SPY return','Sector ETF return','Excess return','Annualized return','Annualized volatility','Max drawdown','Hit rate'].includes(String(label)) ? '%' : ''}</div>
            </div>)}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="border border-slate-800 p-3"><div className="mb-2 text-xs font-semibold text-white">Equity curve vs SPY · {fmtPrice(universeResult.result.metrics.initialCapital)} initial capital</div><div className="h-56"><ResponsiveContainer width="100%" height="100%"><LineChart data={universeResult.result.equityCurve}><CartesianGrid strokeDasharray="3 3" stroke="#1E293B" /><XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 9 }} minTickGap={30} /><YAxis tick={{ fill: '#94A3B8', fontSize: 9 }} /><Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} /><Line type="monotone" dataKey="equity" stroke="#38BDF8" dot={false} name="Strategy" /><Line type="monotone" dataKey="benchmark" stroke="#64748B" dot={false} name="SPY" /><Line type="monotone" dataKey="sectorBenchmark" stroke="#A78BFA" dot={false} name="Sector ETF" /></LineChart></ResponsiveContainer></div></div>
            <div className="border border-slate-800 p-3"><div className="mb-2 text-xs font-semibold text-white">Out-of-sample & regime diagnostics</div><div className="space-y-2 text-xs text-slate-300"><div>In-sample return: <span className="font-mono text-white">{Number(universeResult.result.metrics.inSample.totalReturnPct).toFixed(2)}%</span> · observations {universeResult.result.metrics.inSample.observations}</div><div>Out-of-sample return: <span className="font-mono text-white">{Number(universeResult.result.metrics.outOfSample.totalReturnPct).toFixed(2)}%</span> · observations {universeResult.result.metrics.outOfSample.observations}</div>{universeResult.result.regimeAnalysis.summary.map((r: any) => <div key={r.regime} className="flex justify-between border-t border-slate-800 pt-2"><span>{r.regime} · {r.episodes} episodes · {r.observations} sessions</span><span className="font-mono">{r.meanEpisodeReturnPct===null?'n/a':r.meanEpisodeReturnPct.toFixed(2)+'% avg episode'} / {r.meanDailyHitRatePct===null?'n/a':r.meanDailyHitRatePct.toFixed(1)+'% positive days'}</span></div>)}</div></div>
          </div>
          <div className="overflow-x-auto border border-slate-800"><table className="w-full min-w-[520px] text-left text-xs"><thead><tr className="border-b border-slate-800 text-slate-400"><th className="px-3 py-2">Constituent</th><th className="px-3 py-2">Sector</th><th className="px-3 py-2 text-right">Weight</th><th className="px-3 py-2 text-right">Period return</th></tr></thead><tbody>{universeResult.result.constituentPerformance.map((x: any) => <tr key={x.symbol} className="border-b border-slate-800/60"><td className="px-3 py-2 font-mono text-white">{x.symbol}</td><td className="px-3 py-2 text-slate-400">{x.sector}</td><td className="px-3 py-2 text-right font-mono">{(universeResult.result.universe.find((u: any) => u.symbol === x.symbol)?.weightPct ?? 0).toFixed(1)}%</td><td className="px-3 py-2 text-right font-mono">{x.totalReturnPct.toFixed(2)}%</td></tr>)}</tbody></table></div>
          <div className="text-[10px] leading-relaxed text-amber-300/80">Data: {universeResult.data.source} · {universeResult.data.range} · {universeResult.data.loadedSecurities}/{universeResult.data.requestedSecurities} histories loaded · SPY benchmark{universeResult.data.sectorBenchmark ? ` · ${universeResult.data.sectorBenchmark} ${universeResult.data.sectorBenchmarkAvailable ? 'benchmark loaded' : 'benchmark unavailable'}` : ''}. This is a current-constituent research backtest, not a survivorship-free sector index. Review the integrity warnings before interpreting results.</div>
          <ul className="list-disc space-y-1 pl-4 text-[10px] text-slate-400">{universeResult.result.integrity.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul>
        </div>}
      </section>

      {/* Strategy Builder Controls */}
      <div className="grid grid-cols-2 gap-3 border border-slate-800/80 bg-[#0F1522] p-4 text-xs md:grid-cols-4 xl:grid-cols-6">
        <div className="col-span-2">
          <label className="mb-1 block text-[11px] text-slate-400">Strategy Name</label>
          <input
            type="text"
            value={params.name}
            onChange={(e) => setParams({ ...params, name: e.target.value })}
            className="w-full border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-slate-100"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Min PIT Score</label>
          <input type="number" min={0} max={95} value={params.minSetupScore} onChange={(e) => setParams({ ...params, minSetupScore: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Min RelVol (x)</label>
          <input type="number" step="0.1" min={0} max={4} value={params.minRelVolume} onChange={(e) => setParams({ ...params, minRelVolume: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Hold Days</label>
          <input type="number" min={3} max={90} value={params.holdingPeriodDays} onChange={(e) => setParams({ ...params, holdingPeriodDays: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Max Positions</label>
          <input type="number" min={1} max={10} value={params.maxPositions} onChange={(e) => setParams({ ...params, maxPositions: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Stop Loss %</label>
          <input type="number" min={1} max={35} value={params.stopLossPct} onChange={(e) => setParams({ ...params, stopLossPct: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Take Profit %</label>
          <input type="number" min={2} max={100} value={params.takeProfitPct} onChange={(e) => setParams({ ...params, takeProfitPct: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Tx Cost (bps)</label>
          <input type="number" min={0} max={50} value={params.transactionCostBps} onChange={(e) => setParams({ ...params, transactionCostBps: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Slippage (bps)</label>
          <input type="number" min={0} max={100} value={params.slippageBps} onChange={(e) => setParams({ ...params, slippageBps: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">In-Sample Split %</label>
          <input type="number" min={40} max={85} value={params.trainSplitPct} onChange={(e) => setParams({ ...params, trainSplitPct: Number(e.target.value) })} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
        </div>
        <div className="flex items-end">
          <label className="flex w-full cursor-pointer items-center gap-2 border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-slate-200">
            <input type="checkbox" checked={params.requireBullishTrend} onChange={(e) => setParams({ ...params, requireBullishTrend: e.target.checked })} className="accent-sky-500" />
            <span>Price &gt; SMA50</span>
          </label>
        </div>
      </div>

      {error && <div className="border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}

      {!result ? (
        <div className="border border-slate-800/80 bg-[#0F1522] p-12 text-center text-xs text-slate-400">
          Configure your entry, exit, friction, and walk-forward split rules above, then click <span className="font-semibold text-white">Run Backtest</span>.
        </div>
      ) : (
        <div className="space-y-6">
          {/* Metrics Strip */}
          <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-4 lg:grid-cols-8">
            {[
              ['Total Return', fmtSignedPct(result.totalReturnPct, 1), pctColor(result.totalReturnPct)],
              ['SPY Bench', fmtSignedPct(result.benchmarkReturnPct, 1), pctColor(result.benchmarkReturnPct)],
              ['CAGR', fmtSignedPct(result.cagrPct, 1), pctColor(result.cagrPct)],
              ['Max Drawdown', fmtSignedPct(result.maxDrawdownPct, 1), 'text-rose-400'],
              ['Sharpe / Sortino', `${result.sharpe} / ${result.sortino}`, 'text-sky-300'],
              ['Win Rate', `${result.winRatePct}%`, 'text-slate-100'],
              ['Profit Factor', result.profitFactor.toFixed(2), 'text-slate-100'],
              ['Overfit Risk', result.overfitRisk, result.overfitRisk === 'Low' ? 'text-emerald-400' : result.overfitRisk === 'Moderate' ? 'text-amber-400' : 'text-rose-400'],
            ].map(([k, v, cls]) => (
              <div key={k} className="bg-[#0F1522] p-3">
                <div className="text-[10px] text-slate-500">{k}</div>
                <div className={`mt-1 font-mono text-sm font-semibold tabular-nums ${cls}`}>{v}</div>
              </div>
            ))}
          </div>

          {/* Equity & Drawdown Charts */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <div className="mb-3 flex justify-between text-xs">
                <span className="font-semibold text-white">Equity Curve vs SPY ($100k Start)</span>
                <span className="font-mono text-slate-400">
                  IS Sharpe {result.inSampleSharpe} · OOS Sharpe {result.outOfSampleSharpe}
                </span>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={result.equityCurve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 10 }} minTickGap={30} />
                    <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} domain={['auto', 'auto']} />
                    <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 12 }} />
                    <Line type="monotone" dataKey="strategy" stroke="#38BDF8" dot={false} strokeWidth={2} name="Strategy" />
                    <Line type="monotone" dataKey="benchmark" stroke="#64748B" dot={false} strokeWidth={1.5} strokeDasharray="4 4" name="SPY" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <div className="mb-3 text-xs font-semibold text-white">Strategy Drawdown (%)</div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={result.equityCurve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 10 }} minTickGap={30} />
                    <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 12 }} />
                    <Area type="monotone" dataKey="drawdown" stroke="#EF4444" fill="rgba(239,68,68,0.18)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Integrity & Overfitting Audit */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-emerald-400">
                <ShieldCheck className="h-4 w-4" /> Backtest Integrity Controls
              </div>
              <ul className="space-y-1.5 text-slate-300">
                {result.integrityChecks.map((c, i) => <li key={i}>• {c}</li>)}
              </ul>
            </div>
            <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
              <div className="mb-2 font-semibold text-amber-300">Overfitting & Statistical Notes</div>
              <ul className="space-y-1.5 text-slate-300">
                {result.overfitNotes.map((n, i) => <li key={i}>• {n}</li>)}
              </ul>
              <div className="mt-2.5 text-slate-400">
                {result.numTrades} total trades · Avg hold {result.avgHoldingDays}d · Expectancy {fmtSignedPct(result.expectancyPct, 2)} · Turnover {result.turnoverPct}%
              </div>
            </div>
          </div>

          {/* Trade Log */}
          <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                  <th className="px-3 py-2">Ticker</th>
                  <th className="px-3 py-2">Sample</th>
                  <th className="px-3 py-2">Entry Date</th>
                  <th className="px-3 py-2">Exit Date</th>
                  <th className="px-3 py-2 text-right">Entry</th>
                  <th className="px-3 py-2 text-right">Exit</th>
                  <th className="px-3 py-2 text-right">Net Ret</th>
                  <th className="px-3 py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {result.trades.map((t, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 font-mono font-semibold text-white">{t.ticker}</td>
                    <td className="px-3 py-2 text-slate-400">{t.sample}</td>
                    <td className="px-3 py-2 font-mono text-slate-300">{t.entryDate}</td>
                    <td className="px-3 py-2 font-mono text-slate-300">{t.exitDate}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmtPrice(t.entryPrice)}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmtPrice(t.exitPrice)}</td>
                    <td className={`px-3 py-2 text-right font-mono font-medium ${pctColor(t.netReturnPct)}`}>{fmtSignedPct(t.netReturnPct, 2)}</td>
                    <td className="px-3 py-2 text-slate-400">{t.exitReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
