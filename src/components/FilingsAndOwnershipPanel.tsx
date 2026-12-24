import { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FilingsAndOwnershipResponse, SecEdgarResponse } from '../types/terminal';
import { fmtPrice, fmtSignedPct, fmtUsd, pctColor } from '../lib/format';

interface FilingsAndOwnershipPanelProps {
  ticker: string;
}

export default function FilingsAndOwnershipPanel({ ticker }: FilingsAndOwnershipPanelProps) {
  const [data, setData] = useState<FilingsAndOwnershipResponse | null>(null);
  const [edgar, setEdgar] = useState<SecEdgarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setEdgar(null);
    Promise.all([
      fetch(`/api/securities/${encodeURIComponent(ticker)}/filings`).then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Failed to load filings & ownership');
        return j as FilingsAndOwnershipResponse;
      }),
      fetch(`/api/live/sec/${encodeURIComponent(ticker)}`)
        .then((r) => (r.ok ? (r.json() as Promise<SecEdgarResponse>) : null))
        .catch(() => null),
    ])
      .then(([res, liveEdgar]) => {
        if (!active) return;
        setData(res);
        setEdgar(liveEdgar);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Filings load error');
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
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" /> Loading SEC filings, 13F ownership, and Form 4 ledger...
      </div>
    );
  }

  if (error || !data) {
    return <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error || 'Filings data unavailable'}</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>Indexed corporate filings, segment mix, institutional 13F holders, Form 4 insiders & 8Q earnings history</span>
        <span>{data.dataSource}</span>
      </div>

      {/* Segment Revenue + 8Q Earnings Surprise */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <h3 className="mb-3 text-xs font-semibold text-white">Quarterly Revenue by Segment ($M)</h3>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.segments} layout="vertical" margin={{ left: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis type="number" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis dataKey="segment" type="category" width={145} tick={{ fill: '#CBD5E1', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Bar dataKey="revenueM" name="Revenue ($M)" fill="#38BDF8" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 divide-y divide-slate-800/60 border-t border-slate-800 text-[11px]">
            {data.segments.map((sg) => (
              <div key={sg.segment} className="grid grid-cols-4 py-1.5 font-mono tabular-nums">
                <span className="col-span-2 truncate font-sans text-slate-300">{sg.segment}</span>
                <span className={`text-right ${pctColor(sg.yoyGrowthPct)}`}>{fmtSignedPct(sg.yoyGrowthPct, 1)} YoY</span>
                <span className="text-right text-slate-400">{sg.marginPct.toFixed(1)}% OM</span>
              </div>
            ))}
          </div>
        </div>

        <div className="border border-slate-800/80 bg-[#0F1522] p-4">
          <h3 className="mb-3 text-xs font-semibold text-white">8-Quarter EPS Surprise & 1D Post-Earnings Move</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.earningsHistory}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="quarter" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis yAxisId="left" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <YAxis yAxisId="right" orientation="right" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                <Bar yAxisId="left" dataKey="epsSurprisePct" name="EPS Surprise %">
                  {data.earningsHistory.map((e, i) => (
                    <Cell key={i} fill={e.epsSurprisePct >= 0 ? '#10B981' : '#EF4444'} />
                  ))}
                </Bar>
                <Line yAxisId="right" type="monotone" dataKey="postEarningsMove1dPct" name="1D Move %" stroke="#F59E0B" strokeWidth={1.8} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-slate-400">
            <span>EPS Beats: <strong className="font-mono text-white">{data.earningsHistory.filter((e) => e.epsSurprisePct > 0).length}/8</strong></span>
            <span>Rev Beats: <strong className="font-mono text-white">{data.earningsHistory.filter((e) => e.revSurprisePct > 0).length}/8</strong></span>
            <span>Avg |1D Move|: <strong className="font-mono text-amber-300">{(data.earningsHistory.reduce((s, e) => s + Math.abs(e.postEarningsMove1dPct), 0) / Math.max(1, data.earningsHistory.length)).toFixed(1)}%</strong></span>
          </div>
        </div>
      </div>

      {/* Official Live SEC EDGAR Submissions */}
      <div className="border border-slate-800/80 bg-[#0F1522] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-white">Official SEC EDGAR Filings (Live)</h3>
          <span className="font-mono text-[10px] text-emerald-400">
            {edgar?.cik ? `CIK ${edgar.cik} · ${edgar.entityName || ticker}` : edgar?.error || 'data.sec.gov'}
          </span>
        </div>
        {edgar && edgar.filings.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] font-medium text-slate-500">
                  <th className="py-2 pr-3">Form</th>
                  <th className="py-2 pr-3">Filed</th>
                  <th className="py-2 pr-3">Report Date</th>
                  <th className="py-2 pr-3">Description / Accession</th>
                  <th className="py-2 text-right">Document</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {edgar.filings.map((ef) => (
                  <tr key={ef.accessionNumber} className="hover:bg-slate-800/30">
                    <td className="py-2 pr-3 font-mono font-semibold text-sky-300">{ef.form}</td>
                    <td className="py-2 pr-3 font-mono text-slate-200">{ef.filingDate}</td>
                    <td className="py-2 pr-3 font-mono text-slate-400">{ef.reportDate || '—'}</td>
                    <td className="py-2 pr-3 text-slate-300">
                      <div>{ef.description}</div>
                      <div className="font-mono text-[10px] text-slate-500">{ef.accessionNumber}{ef.isXBRL ? ' · XBRL' : ''}</div>
                    </td>
                    <td className="py-2 text-right">
                      <a
                        href={ef.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                      >
                        SEC.gov <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70 text-xs">
            {data.filings.map((f, i) => (
              <div key={i} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-mono font-semibold text-sky-300">{f.form}</span>
                    <span className="font-medium text-white">{f.headline}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">{f.filedDate} · {f.period}</span>
                </div>
                <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-400">
                  {f.keyTakeaways.map((tk, j) => (
                    <li key={j}>• {tk}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 13F Institutional Holders & Form 4 Insiders */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
          <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold text-white">Top 13F Institutional Holders</div>
          <table className="w-full min-w-[460px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] font-medium text-slate-500">
                <th className="px-3 py-2">Institution</th>
                <th className="px-3 py-2 text-right">Own %</th>
                <th className="px-3 py-2 text-right">QoQ Δ</th>
                <th className="px-3 py-2 text-right">Value ($M)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {data.institutionalHolders.map((h) => (
                <tr key={h.institution}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-200">{h.institution}</div>
                    <div className="text-[10px] text-slate-500">{h.style} · {h.sharesM.toFixed(1)}M sh</div>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-white">{h.ownershipPct.toFixed(2)}%</td>
                  <td className={`px-3 py-2 text-right font-mono tabular-nums ${pctColor(h.qoqChangePct)}`}>{fmtSignedPct(h.qoqChangePct, 1)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-300">${h.marketValueM.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
          <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold text-white">Form 4 Insider Transaction Log</div>
          <table className="w-full min-w-[460px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] font-medium text-slate-500">
                <th className="px-3 py-2">Date / Executive</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2 text-right">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {data.insiderTransactions.map((tx, i) => (
                <tr key={i}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-200">{tx.executive}</div>
                    <div className="font-mono text-[10px] text-slate-500">{tx.date} · {tx.role} · {tx.shares.toLocaleString()} sh</div>
                  </td>
                  <td className={`px-3 py-2 text-[11px] ${tx.type === 'Open Market Buy' ? 'text-emerald-400' : tx.conviction === 'High' ? 'text-sky-300' : 'text-slate-400'}`}>
                    {tx.type}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-300">{fmtPrice(tx.price)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-white">{fmtUsd(tx.valueUsd, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
