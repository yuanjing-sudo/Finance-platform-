import { useCallback, useEffect, useState } from 'react';
import { Archive, CalendarClock, Database, RefreshCw } from 'lucide-react';

interface VendorStatus {
  vendor: string;
  dataset: string;
  envVar: string;
  configured: boolean;
  status: 'Active' | 'Public Free' | 'License Required';
  notes: string;
}

interface PitFundamental {
  id: string;
  ticker: string;
  fiscalPeriod: string;
  reportDate: string;
  filingDate: string;
  knowledgeDate: string;
  revisionNumber: number;
  revenueM: number;
  epsDiluted: number;
  grossMarginPct: number;
  operatingMarginPct: number;
  isRestated: boolean;
  restatementNote: string | null;
  sourceVendor: string;
}

interface CorporateAction {
  id: string;
  ticker: string;
  actionType: string;
  exDate: string;
  ratio: number | null;
  cashAmount: number | null;
  adjustmentFactor: number;
  description: string;
  sourceVendor: string;
}

interface DelistedSecurity {
  ticker: string;
  companyName: string;
  sector: string;
  exchange: string;
  delistDate: string;
  delistReason: string;
  finalPrice: number;
  peakMarketCapB: number;
  cumulativeReturnPct: number;
  successorTicker: string | null;
  notes: string;
}

export default function PitDataView() {
  const [asOfDate, setAsOfDate] = useState('2025-07-01');
  const [includeDelisted, setIncludeDelisted] = useState(true);
  const [syncTicker, setSyncTicker] = useState('NVDA');
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const [vendors, setVendors] = useState<VendorStatus[]>([]);
  const [pitRows, setPitRows] = useState<PitFundamental[]>([]);
  const [actions, setActions] = useState<CorporateAction[]>([]);
  const [delisted, setDelisted] = useState<DelistedSecurity[]>([]);
  const [survivorshipWarning, setSurvivorshipWarning] = useState('');
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async (date: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/pit/overview?asOfDate=${encodeURIComponent(date)}`);
      const data = await res.json();
      setVendors(data.vendors || []);
      setPitRows(data.fundamentalsSample || []);
      setActions(data.corporateActions || []);
      setDelisted(data.delistedSecurities || []);
      setSurvivorshipWarning(data.survivorshipWarning || '');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(asOfDate);
  }, [asOfDate, loadOverview]);

  async function handleSyncCorpActions() {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await fetch(`/api/pit/corporate-actions/${encodeURIComponent(syncTicker)}?sync=1`);
      const data = await res.json();
      setSyncMessage(`Synced ${data.synced ?? 0} live events for ${syncTicker.toUpperCase()} (${data.source}).`);
      await loadOverview(asOfDate);
    } catch {
      setSyncMessage('Corporate action sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-lg font-semibold text-white">Point-in-Time Data, Corporate Actions & Delisted Archive</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Look-ahead-free filing knowledge dates, split/dividend adjustments, and survivorship-bias controls.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2 text-slate-400">
            <CalendarClock className="h-3.5 w-3.5" />
            <span>As-Of Date</span>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="border border-slate-700 bg-[#0D1320] px-2 py-1 font-mono text-xs text-slate-100"
            />
          </label>
          <button
            onClick={() => setAsOfDate(new Date().toISOString().slice(0, 10))}
            className="border border-slate-700 px-2.5 py-1 text-slate-300 hover:border-slate-500"
          >
            Latest
          </button>
        </div>
      </div>

      {survivorshipWarning && (
        <div className="border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          {survivorshipWarning}
        </div>
      )}

      {/* Vendor Licensing Status */}
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
          <Database className="h-4 w-4 text-sky-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
            PIT & Institutional Vendor Connectors
          </h2>
        </div>
        <div className="grid gap-px bg-slate-800/60 md:grid-cols-2 lg:grid-cols-3">
          {vendors.map((v) => (
            <div key={v.vendor} className="bg-[#0D1320] p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-white">{v.vendor}</div>
                <span
                  className={`font-mono text-[10px] uppercase ${
                    v.status === 'Active'
                      ? 'text-emerald-400'
                      : v.status === 'Public Free'
                      ? 'text-sky-300'
                      : 'text-amber-400'
                  }`}
                >
                  {v.status}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">{v.dataset}</div>
              <div className="mt-2 font-mono text-[10px] text-slate-500">Key: {v.envVar}</div>
              <p className="mt-1.5 text-[11px] text-slate-500">{v.notes}</p>
            </div>
          ))}
        </div>
      </section>

      {/* PIT Fundamentals */}
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
            Point-in-Time Fundamentals (Knowledge Date ≤ {asOfDate})
          </h2>
          <span className="text-[11px] text-slate-500">
            Try switching As-Of Date between 2025-07-01 and 2025-10-01 to inspect NVDA FY2026 Q1 restatement!
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-[#090D16] text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Ticker</th>
                <th className="px-4 py-2.5">Period</th>
                <th className="px-4 py-2.5">Knowledge Date</th>
                <th className="px-4 py-2.5 text-right">Rev</th>
                <th className="px-4 py-2.5 text-right">Revenue ($M)</th>
                <th className="px-4 py-2.5 text-right">EPS</th>
                <th className="px-4 py-2.5 text-right">GM%</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                    Querying point-in-time ledger...
                  </td>
                </tr>
              ) : pitRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                    No filings known on or before {asOfDate}.
                  </td>
                </tr>
              ) : (
                pitRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 font-mono font-semibold text-white">{row.ticker}</td>
                    <td className="px-4 py-2.5 text-slate-300">{row.fiscalPeriod}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">{row.knowledgeDate}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-400">v{row.revisionNumber}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-100">
                      ${row.revenueM.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-100">${row.epsDiluted.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-300">{row.grossMarginPct.toFixed(1)}%</td>
                    <td className="px-4 py-2.5 text-[11px]">
                      {row.isRestated ? (
                        <span className="text-amber-300">Restated</span>
                      ) : (
                        <span className="text-emerald-400">As Reported</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Corporate Actions with Live Yahoo Sync */}
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
            Corporate Actions Ledger (Splits, Dividends, Spinoffs, Mergers)
          </h2>
          <div className="flex items-center gap-2">
            <input
              value={syncTicker}
              onChange={(e) => setSyncTicker(e.target.value.toUpperCase())}
              placeholder="Ticker"
              className="w-24 border border-slate-700 bg-[#090D16] px-2 py-1 font-mono text-xs text-white"
            />
            <button
              onClick={() => void handleSyncCorpActions()}
              disabled={syncing}
              className="flex items-center gap-1.5 bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
              Sync Live Events
            </button>
          </div>
        </div>
        {syncMessage && (
          <div className="border-b border-slate-800 bg-sky-500/10 px-4 py-2 text-[11px] text-sky-200">
            {syncMessage}
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-[#090D16] text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Ex-Date</th>
                <th className="px-4 py-2.5">Ticker</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Description</th>
                <th className="px-4 py-2.5 text-right">Adj Factor</th>
                <th className="px-4 py-2.5">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {actions.slice(0, 20).map((a) => (
                <tr key={a.id} className="hover:bg-slate-800/30">
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">{a.exDate}</td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-white">{a.ticker}</td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-sky-300">{a.actionType}</td>
                  <td className="px-4 py-2.5 text-slate-300">{a.description}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-slate-300">{a.adjustmentFactor.toFixed(4)}</td>
                  <td className="px-4 py-2.5 text-[11px] text-slate-500">{a.sourceVendor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Delisted Securities Archive */}
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Archive className="h-4 w-4 text-rose-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
              Delisted Securities Archive ({delisted.length})
            </h2>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={includeDelisted}
              onChange={(e) => setIncludeDelisted(e.target.checked)}
              className="accent-sky-500"
            />
            Include in survivorship-free screening
          </label>
        </div>
        {includeDelisted && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-[#090D16] text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Ticker</th>
                  <th className="px-4 py-2.5">Company</th>
                  <th className="px-4 py-2.5">Sector</th>
                  <th className="px-4 py-2.5">Delist Date</th>
                  <th className="px-4 py-2.5">Reason</th>
                  <th className="px-4 py-2.5 text-right">Final Price</th>
                  <th className="px-4 py-2.5 text-right">Peak MCap ($B)</th>
                  <th className="px-4 py-2.5 text-right">Cum. Return</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {delisted.map((d) => (
                  <tr key={d.ticker} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 font-mono font-semibold text-white">{d.ticker}</td>
                    <td className="px-4 py-2.5 text-slate-200">{d.companyName}</td>
                    <td className="px-4 py-2.5 text-slate-400">{d.sector}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">{d.delistDate}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`font-mono text-[11px] ${
                          d.delistReason === 'Bankruptcy' || d.delistReason === 'Regulatory'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                        }`}
                      >
                        {d.delistReason}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-200">${d.finalPrice.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-300">${d.peakMarketCapB.toFixed(1)}B</td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono ${
                        d.cumulativeReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {d.cumulativeReturnPct >= 0 ? '+' : ''}
                      {d.cumulativeReturnPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
