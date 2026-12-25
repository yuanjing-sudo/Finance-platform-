import { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PaperOrder, PortfolioAnalytics, TradeJournalEntry } from '../types/terminal';
import StressTestPanel from './StressTestPanel';
import CorrelatedMcPanel from './CorrelatedMcPanel';
import { authFetch } from '../lib/firebase';
import { fmtPrice, fmtSignedPct, fmtUsd, pctColor } from '../lib/format';

interface PortfolioViewProps {
  analytics: PortfolioAnalytics;
  orders: PaperOrder[];
  journal: TradeJournalEntry[];
  tickers: string[];
  signedIn?: boolean;
  onRefresh: () => Promise<void>;
  onSelectTicker: (ticker: string) => void;
}

export default function PortfolioView({ analytics, orders, journal, tickers, signedIn = false, onRefresh, onSelectTicker }: PortfolioViewProps) {
  const [subTab, setSubTab] = useState<'positions' | 'risk' | 'stress' | 'paper' | 'journal'>('positions');
  const [ticker, setTicker] = useState(tickers[0] || 'CRDO');
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT' | 'STOP'>('MARKET');
  const [quantity, setQuantity] = useState('25');
  const [limitPrice, setLimitPrice] = useState('');
  const [strategyTag, setStrategyTag] = useState('VCP Breakout');
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submitOrder(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await authFetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticker,
        side,
        orderType,
        quantity: Number(quantity),
        limitPrice: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
        stopPrice: orderType === 'STOP' ? Number(limitPrice) : undefined,
        strategyTag,
        notes,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setMsg({ ok: false, text: json.error || 'Order rejected' });
      return;
    }
    setMsg({ ok: true, text: `Paper order ${json.order.status}: ${json.order.side} ${json.order.quantity} ${json.order.ticker}` });
    setNotes('');
    await onRefresh();
  }

  async function cancelOrder(id: string) {
    const res = await authFetch(`/api/orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) await onRefresh();
  }

  function corrColor(val: number): string {
    if (val >= 0.75) return 'bg-rose-500/35 text-rose-100';
    if (val >= 0.45) return 'bg-amber-500/25 text-amber-100';
    if (val >= 0.15) return 'bg-sky-500/20 text-sky-100';
    return 'bg-slate-800/60 text-slate-300';
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Portfolio Intelligence & Paper Trading</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Monitors factor overlap, hidden concentration, correlation, risk contribution to stop, and simulated paper execution.
          </p>
        </div>
        <div className="text-[11px] text-amber-400">Paper simulation only — simulated results do not equal live performance</div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-3 lg:grid-cols-6">
        {[
          ['Total Account', fmtUsd(analytics.totalAccountValue), 'text-white'],
          ['Cash Available', fmtUsd(analytics.cash), 'text-slate-200'],
          ['Unrealized P&L', fmtUsd(analytics.unrealizedPnl), pctColor(analytics.unrealizedPnl)],
          ['Realized P&L', fmtUsd(analytics.realizedPnl), pctColor(analytics.realizedPnl)],
          ['Portfolio Beta / Vol', `${analytics.portfolioBeta.toFixed(2)} / ${analytics.annualizedVolPct}%`, 'text-slate-200'],
          ['Sharpe Est. / HHI', `${analytics.sharpeEstimate.toFixed(2)} / ${analytics.concentrationHHI}`, 'text-sky-300'],
        ].map(([label, val, cls]) => (
          <div key={label} className="bg-[#0F1522] px-3.5 py-3">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${cls}`}>{val}</div>
          </div>
        ))}
      </div>

      {/* Hidden Factor Concentration Banner */}
      {analytics.hiddenConcentrationAlerts.map((alert, i) => (
        <div key={i} className="flex items-start gap-3 border border-amber-500/35 bg-amber-500/5 px-4 py-3 text-xs">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <div className="font-semibold text-amber-300">
              Hidden Concentration Detected · {alert.theme} ({alert.combinedWeightPct}% combined weight)
            </div>
            <p className="mt-0.5 text-slate-300">{alert.explanation}</p>
          </div>
        </div>
      ))}

      {/* Sub-navigation */}
      <div className="flex border-b border-slate-800/80 text-xs">
        {[
          ['positions', 'Positions & Risk'],
          ['risk', 'Exposure & Correlation'],
          ['stress', 'Stress & VaR'],
          ['paper', 'Order Ticket & Book'],
          ['journal', 'Trade Journal & Stats'],
        ].map(([k, label]) => (
          <button
            key={k}
            onClick={() => setSubTab(k as typeof subTab)}
            className={`border-b-2 px-4 py-2.5 font-medium whitespace-nowrap ${
              subTab === k ? 'border-sky-400 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* SUBTAB: Positions */}
      {subTab === 'positions' && (
        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
          <table className="w-full min-w-[1000px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-3 py-2.5">Position</th>
                <th className="px-3 py-2.5 text-right">Shares</th>
                <th className="px-3 py-2.5 text-right">Entry</th>
                <th className="px-3 py-2.5 text-right">Last</th>
                <th className="px-3 py-2.5 text-right">Weight</th>
                <th className="px-3 py-2.5 text-right">Unreal. P&L</th>
                <th className="px-3 py-2.5 text-right">Stop</th>
                <th className="px-3 py-2.5 text-right">Max Loss</th>
                <th className="px-3 py-2.5 text-right">Risk Share</th>
                <th className="px-3 py-2.5 text-right">R/R</th>
                <th className="px-3 py-2.5">Next Catalyst</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {analytics.positions.map((p) => (
                <tr key={p.id} onClick={() => onSelectTicker(p.ticker)} className="cursor-pointer hover:bg-slate-800/40">
                  <td className="px-3 py-2.5">
                    <div className="font-mono font-semibold text-white">{p.ticker}</div>
                    <div className="text-[11px] text-slate-500">{p.sector} · {p.strategyTag}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200">{p.shares}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">{fmtPrice(p.avgEntry)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-white">{fmtPrice(p.currentPrice)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200">{p.weightPct.toFixed(1)}%</td>
                  <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${pctColor(p.unrealizedPnl)}`}>
                    {fmtUsd(p.unrealizedPnl)} ({fmtSignedPct(p.unrealizedPnlPct, 1)})
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-300">{fmtPrice(p.stopLevel)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-400">-{fmtUsd(p.maxLossToStop)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-300">{p.riskContributionPct.toFixed(1)}%</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-400">{p.riskReward.toFixed(2)}x</td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-400">
                    {p.nextCatalyst ? `${p.nextCatalyst.daysAway}d · ${p.nextCatalyst.date}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SUBTAB: Exposure & Correlation */}
      {subTab === 'risk' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <div className="border border-slate-800/80 bg-[#0F1522] p-4">
            <h3 className="mb-3 text-xs font-semibold text-white">Sector Exposure (% of Account)</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.sectorExposure} layout="vertical" margin={{ left: 30 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis type="number" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                  <YAxis dataKey="name" type="category" width={115} tick={{ fill: '#CBD5E1', fontSize: 11 }} />
                  <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 12 }} />
                  <Bar dataKey="weightPct" fill="#38BDF8" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="border border-slate-800/80 bg-[#0F1522] p-4">
            <h3 className="mb-3 text-xs font-semibold text-white">Factor Tilts & Catalyst Window Concentration</h3>
            <div className="space-y-3 text-xs">
              {analytics.factorExposure.map((f) => (
                <div key={f.factor}>
                  <div className="flex justify-between">
                    <span className="text-slate-200">{f.factor}</span>
                    <span className="font-mono text-sky-300">{f.score}/100</span>
                  </div>
                  <div className="mt-1 h-1.5 bg-slate-800">
                    <div className="h-full bg-sky-500" style={{ width: `${f.score}%` }} />
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{f.description}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-800 pt-3 text-xs">
              {analytics.catalystConcentration.map((cw) => (
                <div key={cw.window} className="bg-[#0B101B] p-2.5">
                  <div className="text-[10px] text-slate-500">{cw.window}</div>
                  <div className="mt-0.5 font-mono font-semibold text-white">{cw.weightPct}%</div>
                  <div className="text-[10px] text-slate-400">{cw.tickers.join(', ') || 'None'}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Correlation Matrix */}
          <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522] p-4 xl:col-span-2">
            <h3 className="mb-3 text-xs font-semibold text-white">60-Day Return Correlation Matrix</h3>
            <table className="w-full min-w-[540px] border-separate border-spacing-1 text-center font-mono text-xs tabular-nums">
              <thead>
                <tr>
                  <th className="p-1.5" />
                  {analytics.correlationMatrix.tickers.map((t) => (
                    <th key={t} className="p-1.5 text-slate-400">{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {analytics.correlationMatrix.tickers.map((rowT, i) => (
                  <tr key={rowT}>
                    <td className="p-1.5 text-right font-semibold text-slate-300">{rowT}</td>
                    {analytics.correlationMatrix.values[i].map((val, j) => (
                      <td key={j} className={`p-2 ${i === j ? 'bg-slate-700/40 text-slate-300' : corrColor(val)}`}>
                        {val.toFixed(2)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB: Stress & VaR */}
      {subTab === 'stress' && (
        <div className="space-y-6">
          <CorrelatedMcPanel signedIn={signedIn} />
          <StressTestPanel signedIn={signedIn} />
        </div>
      )}

      {/* SUBTAB: Order Ticket & Book */}
      {subTab === 'paper' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <form onSubmit={submitOrder} className="space-y-3 border border-slate-800/80 bg-[#0F1522] p-4 text-xs xl:col-span-4">
            <h3 className="font-semibold text-white">Submit Paper Order</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Ticker</label>
                <select value={ticker} onChange={(e) => setTicker(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white">
                  {tickers.map((t) => <option key={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Side</label>
                <select value={side} onChange={(e) => setSide(e.target.value as 'BUY' | 'SELL')} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-white">
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Type</label>
                <select value={orderType} onChange={(e) => setOrderType(e.target.value as typeof orderType)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-white">
                  <option value="MARKET">MARKET</option>
                  <option value="LIMIT">LIMIT</option>
                  <option value="STOP">STOP</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Quantity</label>
                <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
              </div>
            </div>
            {orderType !== 'MARKET' && (
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">{orderType} Price ($)</label>
                <input type="number" step="0.01" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-white" />
              </div>
            )}
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Strategy Tag</label>
              <input type="text" value={strategyTag} onChange={(e) => setStrategyTag(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-white" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Thesis Note</label>
              <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Entry rationale & invalidation" className="w-full border border-slate-700 bg-[#090D16] px-2 py-1.5 text-white" />
            </div>
            <button type="submit" className="w-full bg-sky-600 py-2 font-semibold text-white hover:bg-sky-500">
              Place Paper {side}
            </button>
            {msg && <div className={msg.ok ? 'text-emerald-400' : 'text-rose-400'}>{msg.text}</div>}
          </form>

          <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522] xl:col-span-8">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                  <th className="px-3 py-2.5">Ticker</th>
                  <th className="px-3 py-2.5">Side / Type</th>
                  <th className="px-3 py-2.5 text-right">Qty</th>
                  <th className="px-3 py-2.5 text-right">Price</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Strategy</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="px-3 py-2.5 font-mono font-semibold text-white">{o.ticker}</td>
                    <td className={`px-3 py-2.5 ${o.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>{o.side} · {o.orderType}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{o.quantity}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{fmtPrice(o.filledPrice ?? o.limitPrice ?? o.stopPrice)}</td>
                    <td className="px-3 py-2.5 text-slate-300">{o.status}</td>
                    <td className="px-3 py-2.5 text-slate-400">{o.strategyTag}</td>
                    <td className="px-3 py-2.5 text-right">
                      {o.status === 'OPEN' && (
                        <button onClick={() => cancelOrder(o.id)} className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300">
                          <X className="h-3.5 w-3.5" /> Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB: Trade Journal & Stats */}
      {subTab === 'journal' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-6">
            {[
              ['Win Rate', `${analytics.tradeStats.winRatePct}%`],
              ['Profit Factor', analytics.tradeStats.profitFactor.toFixed(2)],
              ['Expectancy', fmtUsd(analytics.tradeStats.expectancy)],
              ['Avg Winner', fmtUsd(analytics.tradeStats.avgWinner)],
              ['Avg Loser', `-${fmtUsd(analytics.tradeStats.avgLoser)}`],
              ['Avg Hold', `${analytics.tradeStats.avgHoldingDays}d`],
            ].map(([k, v]) => (
              <div key={k} className="bg-[#0F1522] p-3">
                <div className="text-[11px] text-slate-500">{k}</div>
                <div className="mt-1 font-mono text-sm font-semibold text-white">{v}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="border border-slate-800/80 bg-[#0F1522] p-4">
              <h3 className="mb-3 text-xs font-semibold text-white">P&L Attribution by Strategy</h3>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.tradeStats.byStrategy}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="name" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                    <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 12 }} />
                    <Bar dataKey="pnl">
                      {analytics.tradeStats.byStrategy.map((s, idx) => (
                        <Cell key={idx} fill={s.pnl >= 0 ? '#10B981' : '#EF4444'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                    <th className="px-3 py-2">Closed Trade</th>
                    <th className="px-3 py-2">Strategy</th>
                    <th className="px-3 py-2 text-right">Hold</th>
                    <th className="px-3 py-2 text-right">Realized P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {journal.map((j) => (
                    <tr key={j.id}>
                      <td className="px-3 py-2.5">
                        <div className="font-mono font-semibold text-white">{j.ticker}</div>
                        <div className="text-[11px] text-slate-500">{j.notes}</div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-300">{j.strategyTag}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-400">{j.holdingDays}d</td>
                      <td className={`px-3 py-2.5 text-right font-mono font-medium ${pctColor(j.realizedPnl)}`}>
                        {fmtUsd(j.realizedPnl)} ({fmtSignedPct(j.realizedPnlPct, 1)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
