import { useEffect, useState } from 'react';
import { Loader2, Sigma } from 'lucide-react';

interface FactorCoefficientRow {
  factor: string;
  label: string;
  beta: number;
  seOls: number;
  seHc0: number;
  seHac: number;
  seInflationRatio: number;
  tStatOls: number;
  tStatHac: number;
  pValueOls: number;
  pValueHac: number;
  significantHac5Pct: boolean;
}

interface HacFactorRegressionResult {
  ticker: string;
  observations: number;
  bandwidthLags: number;
  kernel: string;
  rSquared: number;
  adjRSquared: number;
  annualizedAlphaPct: number;
  annualizedResidualVolPct: number;
  durbinWatson: number;
  lag1Autocorr: number;
  autocorrWarning: boolean;
  coefficients: FactorCoefficientRow[];
  methodologyNote: string;
}

export default function FactorHacPanel({ ticker }: { ticker: string }) {
  const [data, setData] = useState<HacFactorRegressionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/analytics/factors/${encodeURIComponent(ticker)}`)
      .then((r) => (r.ok ? r.json() : r.json().then((d) => Promise.reject(new Error(d.error || 'Failed')))))
      .then((d) => {
        if (active) setData(d);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to compute HAC regression');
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
      <div className="flex items-center justify-center border border-slate-800 bg-[#0D1320] p-6 text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
        Estimating Newey-West HAC factor covariance...
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
        {error || 'Factor regression unavailable.'}
      </div>
    );
  }

  return (
    <div className="border border-slate-800 bg-[#0D1320]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Sigma className="h-4 w-4 text-sky-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
            Robust / Newey-West HAC Factor Regression
          </h3>
        </div>
        <span className="font-mono text-[11px] text-slate-400">
          n={data.observations} · lag L={data.bandwidthLags} ({data.kernel})
        </span>
      </div>

      <div className="grid grid-cols-2 divide-x divide-slate-800/80 border-b border-slate-800 sm:grid-cols-5">
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">R² / Adj R²</div>
          <div className="mt-1 font-mono text-sm font-semibold text-white">
            {(data.rSquared * 100).toFixed(1)}% / {(data.adjRSquared * 100).toFixed(1)}%
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Annualized Alpha</div>
          <div
            className={`mt-1 font-mono text-sm font-semibold ${
              data.annualizedAlphaPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {data.annualizedAlphaPct >= 0 ? '+' : ''}
            {data.annualizedAlphaPct.toFixed(1)}%
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Idio Vol (Ann.)</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-200">
            {data.annualizedResidualVolPct.toFixed(1)}%
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Durbin-Watson</div>
          <div
            className={`mt-1 font-mono text-sm font-semibold ${
              data.autocorrWarning ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {data.durbinWatson.toFixed(2)}
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] uppercase text-slate-500">Lag-1 Autocorr</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-200">
            {data.lag1Autocorr.toFixed(3)}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-[#090D16] text-[10px] uppercase text-slate-500">
            <tr>
              <th className="px-4 py-2">Factor</th>
              <th className="px-4 py-2 text-right">Beta</th>
              <th className="px-4 py-2 text-right">OLS SE</th>
              <th className="px-4 py-2 text-right">HC0 SE</th>
              <th className="px-4 py-2 text-right">HAC SE</th>
              <th className="px-4 py-2 text-right">SE Ratio</th>
              <th className="px-4 py-2 text-right">t (HAC)</th>
              <th className="px-4 py-2 text-right">p (HAC)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {data.coefficients.map((row) => (
              <tr key={row.factor} className="hover:bg-slate-800/30">
                <td className="px-4 py-2">
                  <span className="font-mono font-semibold text-white">{row.factor}</span>
                  <span className="ml-2 text-[11px] text-slate-500">{row.label}</span>
                </td>
                <td className="px-4 py-2 text-right font-mono text-slate-100">{row.beta.toFixed(4)}</td>
                <td className="px-4 py-2 text-right font-mono text-slate-500">{row.seOls.toFixed(5)}</td>
                <td className="px-4 py-2 text-right font-mono text-slate-400">{row.seHc0.toFixed(5)}</td>
                <td className="px-4 py-2 text-right font-mono text-sky-300">{row.seHac.toFixed(5)}</td>
                <td className="px-4 py-2 text-right font-mono text-slate-300">{row.seInflationRatio.toFixed(2)}x</td>
                <td className="px-4 py-2 text-right font-mono text-slate-200">{row.tStatHac.toFixed(2)}</td>
                <td
                  className={`px-4 py-2 text-right font-mono ${
                    row.significantHac5Pct ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                >
                  {row.pValueHac.toFixed(4)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-slate-800 px-4 py-2.5 text-[11px] text-slate-500">
        {data.methodologyNote}
      </div>
    </div>
  );
}
