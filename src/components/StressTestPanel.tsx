import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PortfolioStressResponse } from '../types/terminal';
import { authFetch } from '../lib/firebase';
import { fmtSignedPct, fmtUsd, pctColor } from '../lib/format';

export default function StressTestPanel({ signedIn = false }: { signedIn?: boolean }) {
  const [data, setData] = useState<PortfolioStressResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedScenario, setExpandedScenario] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const req = signedIn ? authFetch('/api/portfolio/stress') : fetch('/api/analytics/reference-stress');
    req
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Failed to compute stress diagnostics');
        return j as PortfolioStressResponse;
      })
      .then((res) => {
        if (active) {
          setData(res);
          setExpandedScenario(res.scenarios[0]?.id ?? null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Stress test error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" /> Running macro stress scenarios and 1,000-path Monte Carlo...
      </div>
    );
  }

  if (error || !data) {
    return <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error || 'Stress diagnostics unavailable'}</div>;
  }

  const mcChartData = data.monteCarlo.fan.map((pt) => ({
    day: `D+${pt.day}`,
    p5: pt.p5,
    bandOuter: pt.p95 - pt.p5,
    p25: pt.p25,
    bandInner: pt.p75 - pt.p25,
    p50: pt.p50,
    p95: pt.p95,
  }));

  return (
    <div className="space-y-5">
      {/* VaR & Diversification KPIs */}
      <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-6">
        {[
          ['1D VaR (95%)', `-${fmtUsd(data.var95Dollar, 0)}`, 'text-amber-300', `${data.var95Pct.toFixed(2)}% of NAV`],
          ['1D VaR (99%)', `-${fmtUsd(data.var99Dollar, 0)}`, 'text-rose-400', `${data.var99Pct.toFixed(2)}% of NAV`],
          ['1D CVaR (95%)', `-${fmtUsd(data.cvar95Dollar, 0)}`, 'text-rose-300', `${data.cvar95Pct.toFixed(2)}% expected tail`],
          ['Daily / Ann. Vol', `${data.dailyVolPct.toFixed(2)}% / ${data.annualizedVolPct.toFixed(1)}%`, 'text-slate-100', 'Portfolio sigma'],
          ['Effective N Pos.', `${data.effectiveNumPositions.toFixed(1)}`, 'text-sky-300', '10,000 / HHI'],
          ['Prob. >10% DD (63d)', `${data.monteCarlo.probDrawdown10Pct.toFixed(1)}%`, 'text-amber-200', `Pos prob ${data.monteCarlo.probPositivePct.toFixed(1)}%`],
        ].map(([label, val, cls, sub]) => (
          <div key={label} className="bg-[#0F1522] px-3.5 py-3">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className={`mt-1 font-mono text-sm font-semibold tabular-nums ${cls}`}>{val}</div>
            <div className="mt-0.5 text-[10px] text-slate-500">{sub}</div>
          </div>
        ))}
      </div>

      {/* Charts: Macro Scenarios + Monte Carlo Fan */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">Macro Stress Scenario Impact (%)</h3>
            <span className="text-[10px] text-slate-500">Beta-weighted shocks</span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.scenarios} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis type="number" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis dataKey="name" type="category" width={155} tick={{ fill: '#CBD5E1', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <ReferenceLine x={0} stroke="#475569" />
                <Bar dataKey="portfolioPnlPct" name="Portfolio P&L %">
                  {data.scenarios.map((s) => (
                    <Cell key={s.id} fill={s.portfolioPnlPct >= 0 ? '#10B981' : '#EF4444'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">
              GBM Monte Carlo Fan ({data.monteCarlo.pathsCount.toLocaleString()} paths, {data.monteCarlo.horizonDays}d)
            </h3>
            <span className="font-mono text-[10px] text-sky-300">
              Median {fmtUsd(data.monteCarlo.expectedMedianValue, 0)}
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={mcChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="day" tick={{ fill: '#94A3B8', fontSize: 10 }} minTickGap={14} />
                <YAxis domain={['auto', 'auto']} tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Area type="monotone" dataKey="p5" stackId="outer" stroke="none" fill="transparent" />
                <Area type="monotone" dataKey="bandOuter" stackId="outer" stroke="none" fill="#38BDF8" fillOpacity={0.12} name="P5–P95 Range" />
                <Area type="monotone" dataKey="p25" stackId="inner" stroke="none" fill="transparent" />
                <Area type="monotone" dataKey="bandInner" stackId="inner" stroke="none" fill="#38BDF8" fillOpacity={0.22} name="P25–P75 Range" />
                <Line type="monotone" dataKey="p50" stroke="#38BDF8" strokeWidth={2} dot={false} name="Median (P50)" />
                <Line type="monotone" dataKey="p5" stroke="#F43F5E" strokeWidth={1.1} strokeDasharray="3 3" dot={false} name="P5 Tail" />
                <Line type="monotone" dataKey="p95" stroke="#10B981" strokeWidth={1.1} strokeDasharray="3 3" dot={false} name="P95 Upside" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Expandable Scenario Breakdown */}
      <div className="border border-slate-800/80 bg-[#0F1522]">
        <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold text-white">
          Scenario Position-Level Stress Attribution
        </div>
        <div className="divide-y divide-slate-800/70">
          {data.scenarios.map((sc) => {
            const isOpen = expandedScenario === sc.id;
            return (
              <div key={sc.id} className="text-xs">
                <button
                  onClick={() => setExpandedScenario(isOpen ? null : sc.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-800/30"
                >
                  <div className="flex items-center gap-2">
                    {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" /> : <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}
                    <div>
                      <div className="font-medium text-white">{sc.name}</div>
                      <div className="text-[11px] text-slate-500">{sc.shockSummary}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-6 font-mono tabular-nums">
                    <span className="hidden text-[11px] text-slate-400 md:inline">
                      Worst: {sc.worstPosition.ticker} ({fmtSignedPct(sc.worstPosition.pnlPct, 1)})
                    </span>
                    <span className={`font-semibold ${pctColor(sc.portfolioPnlDollar)}`}>
                      {fmtUsd(sc.portfolioPnlDollar, 0)} ({fmtSignedPct(sc.portfolioPnlPct, 2)})
                    </span>
                  </div>
                </button>
                {isOpen && (
                  <div className="border-t border-slate-800/60 bg-[#0B101B] px-4 py-3">
                    <p className="mb-3 text-[11px] text-slate-400">{sc.description}</p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                      {sc.positionImpacts.map((imp) => (
                        <div key={imp.ticker} className="border border-slate-800 bg-[#0F1522] px-3 py-2 font-mono text-[11px] tabular-nums">
                          <div className="flex justify-between">
                            <span className="font-semibold text-white">{imp.ticker}</span>
                            <span className={pctColor(imp.pnlPct)}>{fmtSignedPct(imp.pnlPct, 1)}</span>
                          </div>
                          <div className="mt-0.5 flex justify-between text-[10px] text-slate-500">
                            <span className="truncate pr-2 font-sans">{imp.sector}</span>
                            <span className={pctColor(imp.pnlDollar)}>{fmtUsd(imp.pnlDollar, 0)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ADV Liquidity Schedule & Notes */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522] xl:col-span-8">
          <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold text-white">
            Position Liquidity Schedule (10% ADV Participation)
          </div>
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] font-medium text-slate-500">
                <th className="px-3 py-2">Ticker</th>
                <th className="px-3 py-2 text-right">Market Value</th>
                <th className="px-3 py-2 text-right">ADV ($M/d)</th>
                <th className="px-3 py-2 text-right">% of ADV</th>
                <th className="px-3 py-2 text-right">Days to Exit</th>
                <th className="px-3 py-2 text-right">Tier</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
              {data.liquiditySchedule.map((row) => (
                <tr key={row.ticker}>
                  <td className="px-3 py-2 font-semibold text-white">{row.ticker}</td>
                  <td className="px-3 py-2 text-right text-slate-200">{fmtUsd(row.marketValue, 0)}</td>
                  <td className="px-3 py-2 text-right text-slate-400">${row.avgDollarVolM.toFixed(0)}M</td>
                  <td className="px-3 py-2 text-right text-slate-400">{row.pctOfAdv.toFixed(4)}%</td>
                  <td className="px-3 py-2 text-right text-sky-300">{row.daysToExit10PctAdv.toFixed(3)}d</td>
                  <td className={`px-3 py-2 text-right font-sans ${row.liquidityTier === 'Instant' ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {row.liquidityTier}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs xl:col-span-4">
          <h3 className="mb-2.5 font-semibold text-white">Model Assumptions & Tail Disclaimers</h3>
          <ul className="space-y-2 text-[11px] leading-relaxed text-slate-400">
            {data.tailRiskNotes.map((n, i) => (
              <li key={i}>• {n}</li>
            ))}
          </ul>
          <div className="mt-4 border-t border-slate-800 pt-2.5 text-[11px] text-slate-500">
            Avg exit horizon (10% ADV): <span className="font-mono text-slate-200">{data.avgDaysToLiquidate.toFixed(4)} days</span>
          </div>
        </div>
      </div>
    </div>
  );
}
