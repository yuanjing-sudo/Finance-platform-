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
