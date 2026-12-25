import { useEffect, useState } from 'react';
import {
  Area,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import { Loader2, Network } from 'lucide-react';
import { authFetch } from '../lib/firebase';

interface CorrelatedMcResult {
  horizonDays: number;
  paths: number;
  startNav: number;
  choleskyDimension: number;
  tickers: string[];
  correlated: {
    var95Dollar: number;
    var95Pct: number;
    var99Pct: number;
    cvar95Dollar: number;
    cvar95Pct: number;
    expectedReturnPct: number;
    annualizedVolPct: number;
    medianTerminalNav: number;
  };
  independentBaseline: {
    var95Pct: number;
    cvar95Pct: number;
    annualizedVolPct: number;
  };
  correlationTailPenaltyPct: number;
  realizedSimulatedCorrSample: { pair: string; target: number; simulated: number }[];
  fanSeries: Array<{
    day: number;
    p5: number;
    p25: number;
    p50: number;
    p75: number;
    p95: number;
    independentP5: number;
  }>;
  methodologyNote: string;
}

export default function CorrelatedMcPanel({ signedIn }: { signedIn: boolean }) {
  const [data, setData] = useState<CorrelatedMcResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const endpoint = signedIn ? '/api/portfolio/correlated-mc' : '/api/analytics/reference-correlated-mc';
    const req = signedIn ? authFetch(endpoint) : fetch(endpoint);
    req
      .then((r) => (r.ok ? r.json() : r.json().then((d) => Promise.reject(new Error(d.error || 'Failed')))))
      .then((d) => {
        if (active) setData(d);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to run correlated simulation');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [signedIn]);

  if (loading) {
    return (
      <div className="flex items-center justify-center border border-slate-800 bg-[#0D1320] p-6 text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
        Running Cholesky multivariate Monte Carlo...
      </div>
    );
  }
  if (error || !data || data.fanSeries.length === 0) {
    return (
      <div className="border border-slate-800 bg-[#0D1320] p-4 text-xs text-slate-400">
        {error || 'No holdings available for multivariate correlation simulation.'}
      </div>
    );
  }

  return (
    <div className="border border-slate-800 bg-[#0D1320]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-sky-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
            Multivariate Correlated-Asset Monte Carlo (Cholesky L·z)
          </h3>
        </div>
        <span className="font-mono text-[11px] text-slate-400">
          {data.choleskyDimension} assets · {data.paths.toLocaleString()} paths · {data.horizonDays}d
        </span>
      </div>

      <div className="grid grid-cols-2 divide-x divide-slate-800/80 border-b border-slate-800 sm:grid-cols-4">
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Correlated VaR 95%</div>
          <div className="mt-1 font-mono text-sm font-semibold text-rose-400">
            -{data.correlated.var95Pct.toFixed(1)}%
            <span className="ml-1.5 text-[11px] font-normal text-slate-500">
              (-${data.correlated.var95Dollar.toLocaleString()})
            </span>
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Independent VaR 95%</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-300">
            -{data.independentBaseline.var95Pct.toFixed(1)}%
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Correlation Tail Penalty</div>
          <div
            className={`mt-1 font-mono text-sm font-semibold ${
              data.correlationTailPenaltyPct > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {data.correlationTailPenaltyPct >= 0 ? '+' : ''}
            {data.correlationTailPenaltyPct.toFixed(2)} pts
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Correlated CVaR 95%</div>
          <div className="mt-1 font-mono text-sm font-semibold text-rose-300">
            -{data.correlated.cvar95Pct.toFixed(1)}%
          </div>
        </div>
      </div>

      <div className="h-64 w-full px-2 pt-4">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data.fanSeries} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
            <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fill: '#64748b', fontSize: 10 }}
              tickFormatter={(v) => `D${v}`}
            />
            <YAxis
              tick={{ fill: '#64748b', fontSize: 10 }}
              tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
              domain={['auto', 'auto']}
            />
            <Tooltip
              contentStyle={{ backgroundColor: '#090D16', border: '1px solid #334155', fontSize: 11 }}
              formatter={(value: unknown, name: unknown) => [
                `$${Number(value).toLocaleString()}`,
                String(name),
              ]}
              labelFormatter={(l) => `Trading Day ${l}`}
            />
            <Area type="monotone" dataKey="p95" name="Correlated P95" stroke="#0ea5e9" fill="#0ea5e9" fillOpacity={0.08} />
            <Area type="monotone" dataKey="p75" name="Correlated P75" stroke="#38bdf8" fill="#38bdf8" fillOpacity={0.12} />
            <Line type="monotone" dataKey="p50" name="Correlated Median" stroke="#f8fafc" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="p5" name="Correlated P5" stroke="#f43f5e" strokeWidth={1.75} dot={false} />
            <Line
              type="monotone"
              dataKey="independentP5"
              name="Independent P5"
              stroke="#94a3b8"
              strokeDasharray="4 4"
              strokeWidth={1.5}
              dot={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {data.realizedSimulatedCorrSample.length > 0 && (
        <div className="flex flex-wrap items-center gap-4 border-t border-slate-800 px-4 py-2.5 text-[11px] text-slate-400">
          <span className="uppercase text-slate-500">Correlation Check:</span>
          {data.realizedSimulatedCorrSample.map((s) => (
            <span key={s.pair} className="font-mono">
              {s.pair} target {s.target.toFixed(2)} → sim {s.simulated.toFixed(2)}
            </span>
          ))}
        </div>
      )}
      <div className="border-t border-slate-800 px-4 py-2 text-[11px] text-slate-500">
        {data.methodologyNote}
      </div>
    </div>
  );
}
