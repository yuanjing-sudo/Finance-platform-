import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TechnicalDeepDive } from '../types/terminal';
import { fmtPrice, pctColor } from '../lib/format';

interface VolumeProfilePanelProps {
  ticker: string;
}

export default function VolumeProfilePanel({ ticker }: VolumeProfilePanelProps) {
  const [data, setData] = useState<TechnicalDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/securities/${encodeURIComponent(ticker)}/technicals`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Failed to load technical deep dive');
        return j as TechnicalDeepDive;
      })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Technical analysis error');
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
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" /> Computing volume profile, volatility cone & oscillators...
      </div>
    );
  }

  if (error || !data) {
    return <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error || 'Technical deep dive unavailable'}</div>;
  }

  const profileRows = [...data.volumeProfile.buckets].reverse().map((b) => ({
    price: b.priceLevel.toFixed(2),
    buyM: Number((b.buyVolume / 1_000_000).toFixed(2)),
    sellM: Number((b.sellVolume / 1_000_000).toFixed(2)),
    isPoc: b.isPoc,
    isValueArea: b.isValueArea,
  }));

  const osc = data.oscillators;

  return (
    <div className="space-y-5">
      {/* Oscillator & Regime Summary Strip */}
      <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-6">
        {[
          ['Point of Control', fmtPrice(data.volumeProfile.poc), 'text-amber-300'],
          ['Value Area (70%)', `${fmtPrice(data.volumeProfile.valueAreaLow)}–${fmtPrice(data.volumeProfile.valueAreaHigh)}`, 'text-sky-300'],
          ['ADX (14) / DI', `${osc.adx14} (${osc.diPlus14}/${osc.diMinus14})`, osc.adx14 >= 25 ? 'text-emerald-400' : 'text-slate-200'],
          ['CMF (20) / OBV', `${osc.cmf20.toFixed(2)} · ${osc.obvTrend}`, pctColor(osc.cmf20)],
          ['Ichimoku / Squeeze', `${osc.ichimokuSignal} · ${osc.squeezeActive ? 'ON' : 'OFF'}`, osc.squeezeActive ? 'text-amber-300' : 'text-slate-200'],
          ['Up / Down Beta', `${data.drawdownStats.upsideBeta.toFixed(2)} / ${data.drawdownStats.downsideBeta.toFixed(2)}`, 'text-slate-100'],
        ].map(([label, val, cls]) => (
          <div key={label} className="bg-[#0F1522] px-3.5 py-3">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className={`mt-1 font-mono text-xs font-semibold tabular-nums ${cls}`}>{val}</div>
          </div>
        ))}
      </div>

      {/* Volume Profile & Volatility Cone */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">120-Day Volume Profile (Buy vs Sell, M shares)</h3>
            <span className="font-mono text-[10px] text-slate-400">Spot {fmtPrice(data.spotPrice)}</span>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={profileRows} layout="vertical" margin={{ left: 6 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis type="number" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis dataKey="price" type="category" width={54} tick={{ fill: '#CBD5E1', fontSize: 9 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Bar dataKey="buyM" stackId="v" name="Up-Bar Vol (M)">
                  {profileRows.map((row, idx) => (
                    <Cell key={idx} fill={row.isPoc ? '#F59E0B' : row.isValueArea ? '#10B981' : '#065F46'} />
                  ))}
                </Bar>
                <Bar dataKey="sellM" stackId="v" name="Down-Bar Vol (M)">
                  {profileRows.map((row, idx) => (
                    <Cell key={idx} fill={row.isPoc ? '#D97706' : row.isValueArea ? '#EF4444' : '#7F1D1D'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">Realized Volatility Cone (Annualized HV %)</h3>
            <span className="text-[10px] text-slate-500">Current vs P10 / Median / P90</span>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.volatilityCone}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="window" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Line type="monotone" dataKey="p90" name="90th Pct" stroke="#EF4444" strokeDasharray="4 4" strokeWidth={1.5} />
                <Line type="monotone" dataKey="median" name="Median" stroke="#64748B" strokeDasharray="2 2" strokeWidth={1.5} />
                <Line type="monotone" dataKey="p10" name="10th Pct" stroke="#10B981" strokeDasharray="4 4" strokeWidth={1.5} />
                <Line type="monotone" dataKey="currentHv" name="Current HV" stroke="#38BDF8" strokeWidth={2.4} dot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Indicator Time Series */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <h3 className="mb-3 text-xs font-semibold text-white">MACD Histogram & Signal (90 Sessions)</h3>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.indicatorSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 9 }} minTickGap={22} />
                <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Bar dataKey="macdHist" name="Histogram">
                  {data.indicatorSeries.map((pt, i) => (
                    <Cell key={i} fill={pt.macdHist >= 0 ? '#10B981' : '#EF4444'} />
                  ))}
                </Bar>
                <Line type="monotone" dataKey="macd" name="MACD" stroke="#38BDF8" dot={false} strokeWidth={1.5} />
                <Line type="monotone" dataKey="macdSignal" name="Signal" stroke="#F59E0B" dot={false} strokeWidth={1.2} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <h3 className="mb-3 text-xs font-semibold text-white">On-Balance Volume (M shares) & CMF (20)</h3>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.indicatorSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 9 }} minTickGap={22} />
                <YAxis yAxisId="left" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis yAxisId="right" orientation="right" domain={[-1, 1]} tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Bar yAxisId="right" dataKey="cmf" name="CMF (20)" fill="#38BDF8" opacity={0.35} />
                <Line yAxisId="left" type="monotone" dataKey="obv" name="OBV (M)" stroke="#10B981" dot={false} strokeWidth={1.8} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Pivot Ladder & Gap / Drawdown Diagnostics */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
          <h3 className="mb-3 font-semibold text-white">Classic & Fibonacci Pivot Ladder</h3>
          <div className="grid grid-cols-2 gap-x-8 gap-y-1.5 font-mono tabular-nums">
            {[
              ['Classic R3', fmtPrice(data.pivots.r3), 'text-rose-400'],
              ['Fib R2', fmtPrice(data.pivots.fibR2), 'text-rose-300'],
              ['Classic R2', fmtPrice(data.pivots.r2), 'text-rose-300'],
              ['Fib R1', fmtPrice(data.pivots.fibR1), 'text-rose-200'],
              ['Classic R1', fmtPrice(data.pivots.r1), 'text-rose-200'],
              ['Pivot', fmtPrice(data.pivots.pivot), 'text-white'],
              ['Classic S1', fmtPrice(data.pivots.s1), 'text-emerald-200'],
              ['Fib S1', fmtPrice(data.pivots.fibS1), 'text-emerald-200'],
              ['Classic S2', fmtPrice(data.pivots.s2), 'text-emerald-300'],
              ['Fib S2', fmtPrice(data.pivots.fibS2), 'text-emerald-300'],
              ['Classic S3', fmtPrice(data.pivots.s3), 'text-emerald-400'],
              ['Keltner Band', `${fmtPrice(osc.keltnerLower)}–${fmtPrice(osc.keltnerUpper)}`, 'text-sky-300'],
            ].map(([k, v, cls]) => (
              <div key={k} className="flex justify-between border-b border-slate-800/60 py-1.5">
                <span className="font-sans text-slate-400">{k}</span>
                <span className={cls}>{v}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
          <h3 className="mb-3 font-semibold text-white">Gap Behavior & Drawdown Recovery Profile</h3>
          <div className="divide-y divide-slate-800/60 font-mono tabular-nums">
            {[
              ['Gaps >=1.5% (60d)', `${osc.gapCount60d}`],
              ['Gap Fill Rate (60d)', `${osc.gapFillRatePct}%`],
              ['StochRSI %K / %D', `${osc.stochRsiK.toFixed(1)} / ${osc.stochRsiD.toFixed(1)}`],
              ['Current Drawdown', `${data.drawdownStats.currentDrawdownPct.toFixed(2)}%`],
              ['Max 210d Drawdown', `${data.drawdownStats.maxDrawdown210dPct.toFixed(2)}%`],
              ['Avg Recovery Time', `${data.drawdownStats.avgRecoveryDays} sessions`],
              ['Longest Underwater', `${data.drawdownStats.longestUnderWaterDays} sessions`],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between py-2">
                <span className="font-sans text-slate-400">{k}</span>
                <span className="text-slate-100">{v}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
