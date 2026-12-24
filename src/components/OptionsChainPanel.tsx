import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { OptionsChainResponse } from '../types/terminal';
import { fmtPrice } from '../lib/format';

interface OptionsChainPanelProps {
  ticker: string;
}

export default function OptionsChainPanel({ ticker }: OptionsChainPanelProps) {
  const [data, setData] = useState<OptionsChainResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expIdx, setExpIdx] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setExpIdx(0);
    fetch(`/api/securities/${encodeURIComponent(ticker)}/options`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Failed to load options chain');
        return j as OptionsChainResponse;
      })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Options load error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ticker]);

  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" /> Computing Black-Scholes options surface...
      </div>
    );
  }

  if (error || !data) {
    return <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error || 'Options surface unavailable'}</div>;
  }

  const activeExp = data.expirations[expIdx] ?? data.expirations[0];

  const smileData = activeExp.calls.map((c, idx) => {
    const p = activeExp.puts[idx];
    return {
      strike: c.strike,
      callIv: c.iv,
      putIv: p?.iv ?? c.iv,
      callOi: c.openInterest,
      putOi: p?.openInterest ?? 0,
    };
  });

  return (
    <div className="space-y-5">
      {/* Header Controls & KPIs */}
      <div className="flex flex-wrap items-center justify-between gap-4 border border-slate-800/80 bg-[#0F1522] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="mr-1 text-[11px] font-medium text-slate-400">Expiration:</span>
          {data.expirations.map((exp, i) => (
            <button
              key={exp.expiration}
              onClick={() => setExpIdx(i)}
              className={`border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                expIdx === i
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
              }`}
            >
              {exp.expiration} ({exp.dte}d)
            </button>
          ))}
        </div>
        <div className="text-[11px] text-slate-500">{data.dataSource}</div>
      </div>

      <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-6">
        {[
          ['ATM Implied Vol', `${activeExp.atmIv.toFixed(1)}%`, 'text-white'],
          ['Expected Move', `±${activeExp.expectedMovePct.toFixed(1)}%`, 'text-amber-300'],
          ['Max Pain Strike', fmtPrice(activeExp.maxPainStrike), 'text-sky-300'],
          ['Put / Call OI', activeExp.putCallOiRatio.toFixed(2), activeExp.putCallOiRatio > 1.05 ? 'text-rose-400' : 'text-emerald-400'],
          ['Dealer Net GEX', `${activeExp.netGexM >= 0 ? '+' : ''}$${activeExp.netGexM.toFixed(1)}M`, activeExp.netGexM >= 0 ? 'text-emerald-400' : 'text-rose-400'],
          ['25Δ Skew (P−C)', `${data.skew25d >= 0 ? '+' : ''}${data.skew25d.toFixed(1)} pts`, 'text-slate-200'],
        ].map(([label, val, cls]) => (
          <div key={label} className="bg-[#0F1522] px-3.5 py-3">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className={`mt-1 font-mono text-sm font-semibold tabular-nums ${cls}`}>{val}</div>
          </div>
        ))}
      </div>

      {/* Charts: IV Smile, OI by Strike, Term Structure */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">Volatility Smile ({activeExp.expiration})</h3>
            <span className="text-[10px] text-slate-500">IV %</span>
          </div>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={smileData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="strike" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis domain={['auto', 'auto']} tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <ReferenceLine x={activeExp.maxPainStrike} stroke="#38BDF8" strokeDasharray="3 3" />
                <Line type="monotone" dataKey="callIv" name="Call IV" stroke="#10B981" strokeWidth={1.8} dot={false} />
                <Line type="monotone" dataKey="putIv" name="Put IV" stroke="#F43F5E" strokeWidth={1.8} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">Open Interest by Strike</h3>
            <span className="text-[10px] text-slate-500">Call vs Put OI</span>
          </div>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={smileData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="strike" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Bar dataKey="callOi" name="Call OI" fill="#10B981" />
                <Bar dataKey="putOi" name="Put OI" fill="#F43F5E" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">ATM IV Term Structure</h3>
            <span className="text-[10px] text-slate-500">IV Rank {data.ivRank} · Pct {data.ivPercentile}</span>
          </div>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.termStructure}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="expiration" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis domain={['auto', 'auto']} tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Line type="monotone" dataKey="atmIv" name="ATM IV %" stroke="#38BDF8" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Side-by-Side Call / Strike / Put Chain Table */}
      <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
        <table className="w-full min-w-[980px] text-right font-mono text-[11px] tabular-nums">
          <thead>
            <tr className="border-b border-slate-800 bg-[#0B101B] text-[10px] font-sans font-medium text-slate-400">
              <th colSpan={6} className="px-3 py-2 text-center text-emerald-400">CALLS</th>
              <th className="border-x border-slate-800 px-3 py-2 text-center text-white">STRIKE</th>
              <th colSpan={6} className="px-3 py-2 text-center text-rose-400">PUTS</th>
            </tr>
            <tr className="border-b border-slate-800 text-[10px] font-sans font-medium text-slate-500">
              <th className="px-2 py-2">Bid</th>
              <th className="px-2 py-2">Ask</th>
              <th className="px-2 py-2">Vol</th>
              <th className="px-2 py-2">OI</th>
              <th className="px-2 py-2">IV</th>
              <th className="px-2 py-2">Delta</th>
              <th className="border-x border-slate-800 px-3 py-2 text-center text-slate-300">Spot {fmtPrice(data.spotPrice)}</th>
              <th className="px-2 py-2">Delta</th>
              <th className="px-2 py-2">IV</th>
              <th className="px-2 py-2">OI</th>
              <th className="px-2 py-2">Vol</th>
              <th className="px-2 py-2">Bid</th>
              <th className="px-2 py-2">Ask</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {activeExp.calls.map((c, idx) => {
              const p = activeExp.puts[idx];
              const isMaxPain = c.strike === activeExp.maxPainStrike;
              return (
                <tr key={c.strike} className="hover:bg-slate-800/30">
                  <td className={`px-2 py-2 ${c.inTheMoney ? 'bg-emerald-500/5 text-slate-100' : 'text-slate-400'}`}>{c.bid.toFixed(2)}</td>
                  <td className={`px-2 py-2 ${c.inTheMoney ? 'bg-emerald-500/5 text-slate-100' : 'text-slate-400'}`}>{c.ask.toFixed(2)}</td>
                  <td className={`px-2 py-2 ${c.inTheMoney ? 'bg-emerald-500/5 text-slate-300' : 'text-slate-500'}`}>{c.volume.toLocaleString()}</td>
                  <td className={`px-2 py-2 ${c.inTheMoney ? 'bg-emerald-500/5 text-slate-300' : 'text-slate-400'}`}>{c.openInterest.toLocaleString()}</td>
                  <td className={`px-2 py-2 ${c.inTheMoney ? 'bg-emerald-500/5 text-sky-300' : 'text-sky-300/80'}`}>{c.iv.toFixed(1)}%</td>
                  <td className={`px-2 py-2 ${c.inTheMoney ? 'bg-emerald-500/5 text-emerald-400' : 'text-emerald-400/80'}`}>{c.delta.toFixed(2)}</td>
                  <td className={`border-x border-slate-800 px-3 py-2 text-center font-semibold ${isMaxPain ? 'bg-sky-500/10 text-sky-200' : 'bg-[#0B101B] text-white'}`}>
                    {fmtPrice(c.strike)}
                  </td>
                  <td className={`px-2 py-2 ${p?.inTheMoney ? 'bg-rose-500/5 text-rose-400' : 'text-rose-400/80'}`}>{p?.delta.toFixed(2)}</td>
                  <td className={`px-2 py-2 ${p?.inTheMoney ? 'bg-rose-500/5 text-sky-300' : 'text-sky-300/80'}`}>{p?.iv.toFixed(1)}%</td>
                  <td className={`px-2 py-2 ${p?.inTheMoney ? 'bg-rose-500/5 text-slate-300' : 'text-slate-400'}`}>{p?.openInterest.toLocaleString()}</td>
                  <td className={`px-2 py-2 ${p?.inTheMoney ? 'bg-rose-500/5 text-slate-300' : 'text-slate-500'}`}>{p?.volume.toLocaleString()}</td>
                  <td className={`px-2 py-2 ${p?.inTheMoney ? 'bg-rose-500/5 text-slate-100' : 'text-slate-400'}`}>{p?.bid.toFixed(2)}</td>
                  <td className={`px-2 py-2 ${p?.inTheMoney ? 'bg-rose-500/5 text-slate-100' : 'text-slate-400'}`}>{p?.ask.toFixed(2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
