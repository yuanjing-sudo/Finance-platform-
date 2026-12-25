import { useState } from 'react';
import { Bell, Plus, Trash2 } from 'lucide-react';
import type { AlertRule, Watchlist } from '../types/terminal';
import { authFetch } from '../lib/firebase';
import { fmtPrice, fmtSignedPct, pctColor, scoreColor } from '../lib/format';

interface WatchlistSecurity {
  ticker: string;
  company: string;
  sector: string;
  price: number;
  changePct: number;
  setupScore: number;
  earlyMoveScore: number;
  earlyMoveState: string;
  relVolume: number;
}

interface WatchlistsAlertsViewProps {
  watchlists: Watchlist[];
  alerts: AlertRule[];
  securities: WatchlistSecurity[];
  onRefresh: () => Promise<void>;
  onSelectTicker: (ticker: string) => void;
}

export default function WatchlistsAlertsView({ watchlists, alerts, securities, onRefresh, onSelectTicker }: WatchlistsAlertsViewProps) {
  const [activeWlId, setActiveWlId] = useState(watchlists[0]?.id ?? '');
  const [newWlName, setNewWlName] = useState('');
  const [addTicker, setAddTicker] = useState(securities[0]?.ticker ?? 'CRDO');

  // Alert creation form
  const [alertTicker, setAlertTicker] = useState('CRDO');
  const [alertType, setAlertType] = useState<AlertRule['type']>('Setup Score');
  const [alertThreshold, setAlertThreshold] = useState('80');

  const activeWl = watchlists.find((w) => w.id === activeWlId) ?? watchlists[0];
  const wlRows = (activeWl?.tickers ?? [])
    .map((tk) => securities.find((s) => s.ticker === tk))
    .filter((s): s is WatchlistSecurity => Boolean(s));

  async function createWatchlist(e: React.FormEvent) {
    e.preventDefault();
    if (!newWlName.trim()) return;
    const res = await authFetch('/api/watchlists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newWlName.trim() }),
    });
    if (res.ok) {
      const created = await res.json();
      setNewWlName('');
      await onRefresh();
      setActiveWlId(created.id);
    }
  }

  async function toggleTicker(wlId: string, ticker: string) {
    await authFetch(`/api/watchlists/${encodeURIComponent(wlId)}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticker }),
    });
    await onRefresh();
  }

  async function createAlert(e: React.FormEvent) {
    e.preventDefault();
    const thr = Number(alertThreshold);
    const res = await authFetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticker: alertTicker,
        type: alertType,
        threshold: thr,
        conditionText: `Alert when ${alertTicker} ${alertType} reaches ${thr}`,
      }),
    });
    if (res.ok) await onRefresh();
  }

  async function deleteAlert(id: string) {
    await authFetch(`/api/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await onRefresh();
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-xl font-semibold text-white">Watchlists & Alert Engine</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          Curate multiple research lists with notes and configure rules for setup thresholds, relative volume spikes, catalyst windows, and portfolio risk.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Watchlists Panel */}
        <div className="space-y-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {watchlists.map((wl) => (
                <button
                  key={wl.id}
                  onClick={() => setActiveWlId(wl.id)}
                  className={`border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    wl.id === activeWl?.id ? 'border-sky-500/50 bg-sky-500/15 text-sky-200' : 'border-slate-800 bg-[#0F1522] text-slate-400 hover:text-white'
                  }`}
                >
                  {wl.name} ({wl.tickers.length})
                </button>
              ))}
            </div>
            <form onSubmit={createWatchlist} className="flex items-center gap-1.5 text-xs">
              <input
                type="text"
                value={newWlName}
                onChange={(e) => setNewWlName(e.target.value)}
                placeholder="New watchlist..."
                className="w-36 border border-slate-700 bg-[#090D16] px-2 py-1 text-slate-100"
              />
              <button type="submit" className="flex items-center gap-1 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700">
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </form>
          </div>

          {activeWl && (
            <div className="border border-slate-800/80 bg-[#0F1522]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5 text-xs">
                <span className="text-slate-400">{activeWl.description || 'Custom watchlist'}</span>
                <div className="flex items-center gap-1.5">
                  <select
                    value={addTicker}
                    onChange={(e) => setAddTicker(e.target.value)}
                    className="border border-slate-700 bg-[#090D16] px-2 py-1 font-mono text-white"
                  >
                    {securities.map((s) => <option key={s.ticker}>{s.ticker}</option>)}
                  </select>
                  <button
                    onClick={() => toggleTicker(activeWl.id, addTicker)}
                    className="bg-sky-600 px-2.5 py-1 text-white hover:bg-sky-500"
                  >
                    Toggle Ticker
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[580px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                      <th className="px-3 py-2">Ticker</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-right">1D %</th>
                      <th className="px-3 py-2 text-right">Setup</th>
                      <th className="px-3 py-2">State</th>
                      <th className="px-3 py-2">Note</th>
                      <th className="px-3 py-2 text-right">Rm</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {wlRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          No tickers in this watchlist yet.
                        </td>
                      </tr>
                    ) : (
                      wlRows.map((s) => (
                        <tr key={s.ticker} className="hover:bg-slate-800/30">
                          <td className="cursor-pointer px-3 py-2.5 font-mono font-semibold text-white" onClick={() => onSelectTicker(s.ticker)}>
                            {s.ticker}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{fmtPrice(s.price)}</td>
                          <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${pctColor(s.changePct)}`}>{fmtSignedPct(s.changePct)}</td>
                          <td className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${scoreColor(s.setupScore)}`}>{s.setupScore}</td>
                          <td className="px-3 py-2.5 text-slate-300">{s.earlyMoveState}</td>
                          <td className="max-w-[200px] truncate px-3 py-2.5 text-[11px] text-slate-400">{activeWl.notes[s.ticker] || '—'}</td>
                          <td className="px-3 py-2.5 text-right">
                            <button onClick={() => toggleTicker(activeWl.id, s.ticker)} className="text-slate-500 hover:text-rose-400">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Alerts Engine Panel */}
        <div className="space-y-4 xl:col-span-5">
          <form onSubmit={createAlert} className="space-y-3 border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <Bell className="h-4 w-4 text-sky-400" /> Create Signal Alert
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={alertTicker} onChange={(e) => setAlertTicker(e.target.value)} className="border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white">
                <option value="PORTFOLIO">PORTFOLIO</option>
                {securities.map((s) => <option key={s.ticker}>{s.ticker}</option>)}
              </select>
              <select value={alertType} onChange={(e) => setAlertType(e.target.value as AlertRule['type'])} className="border border-slate-700 bg-[#090D16] px-2 py-1.5 text-white">
                <option>Setup Score</option>
                <option>Relative Volume</option>
                <option>Early Move</option>
                <option>Price Above</option>
                <option>Price Below</option>
                <option>Catalyst Window</option>
                <option>Thesis Change</option>
                <option>Portfolio Risk</option>
              </select>
              <input type="number" step="0.1" value={alertThreshold} onChange={(e) => setAlertThreshold(e.target.value)} className="border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
            </div>
            <button type="submit" className="w-full bg-sky-600 py-1.5 font-medium text-white hover:bg-sky-500">
              Add Alert Rule
            </button>
          </form>

          <div className="divide-y divide-slate-800/70 border border-slate-800/80 bg-[#0F1522]">
            {alerts.map((a) => (
              <div key={a.id} className="p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-white">{a.ticker}</span>
                    <span className="text-slate-400">· {a.type}</span>
                    <span className={`font-medium ${a.status === 'Triggered' ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {a.status}
                    </span>
                  </div>
                  <button onClick={() => deleteAlert(a.id)} className="text-slate-500 hover:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1 text-slate-300">{a.conditionText}</div>
                {a.lastMessage && <div className="mt-1 text-[11px] text-amber-300/90">{a.lastMessage}</div>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
