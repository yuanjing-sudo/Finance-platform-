import { useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { LiveCryptoResponse } from '../types/terminal';
import { fmtSignedPct, pctColor } from '../lib/format';

function fmtCryptoUsd(val: number | null): string {
  if (val == null || !Number.isFinite(val)) return '—';
  if (val >= 1000) return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (val >= 1) return `$${val.toFixed(2)}`;
  return `$${val.toFixed(4)}`;
}

function fmtBigUsd(val: number): string {
  if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  return `$${val.toLocaleString('en-US')}`;
}

export default function CryptoMarketsView() {
  const [data, setData] = useState<LiveCryptoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [selectedId, setSelectedId] = useState<string>('bitcoin');
  const [days, setDays] = useState<number>(30);
  const [chartPoints, setChartPoints] = useState<Array<{ date: string; price: number; volume: number }>>([]);
  const [chartLoading, setChartLoading] = useState(false);

  async function loadCrypto(force = false) {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const r = await fetch(`/api/live/crypto${force ? '?refresh=1' : ''}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Failed to load live crypto markets');
      setData(j as LiveCryptoResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach live crypto feeds');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void loadCrypto(false);
  }, []);

  useEffect(() => {
    let active = true;
    setChartLoading(true);
    fetch(`/api/live/crypto/${encodeURIComponent(selectedId)}/chart?days=${days}`)
      .then((r) => r.json())
      .then((j) => {
        if (active) setChartPoints(j.points || []);
      })
      .catch(() => {
        if (active) setChartPoints([]);
      })
      .finally(() => {
        if (active) setChartLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId, days]);

  const filteredAssets = useMemo(() => {
    const list = data?.assets ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((a) => a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
  }, [data, search]);

  const selectedAsset = data?.assets.find((a) => a.id === selectedId);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
        Fetching live crypto feeds from CoinGecko, Coinbase & Binance...
      </div>
    );
  }

  if (error || !data) {
    return <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error || 'Live crypto feeds unavailable'}</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Live Crypto Markets & Cross-Venue Verification</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Streaming live from {data.sourcesActive.join(' · ') || 'public feeds'} · Last sync: {data.updatedAt.slice(0, 19).replace('T', ' ')} UTC
          </p>
        </div>
        <button
          onClick={() => void loadCrypto(true)}
          disabled={refreshing}
          className="flex items-center gap-1.5 border border-slate-700 bg-[#0F1522] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Live Feeds
        </button>
      </div>

      {/* Global KPI Strip */}
      {data.global && (
        <div className="grid grid-cols-2 gap-px bg-slate-800/80 md:grid-cols-3 lg:grid-cols-6">
          {[
            ['Total Market Cap', fmtBigUsd(data.global.totalMarketCapUsd), 'text-white'],
            ['24h Cap Change', fmtSignedPct(data.global.marketCapChange24hPct, 2), pctColor(data.global.marketCapChange24hPct)],
            ['24h Spot Volume', fmtBigUsd(data.global.totalVolume24hUsd), 'text-slate-200'],
            ['BTC Dominance', `${data.global.btcDominancePct.toFixed(1)}%`, 'text-amber-300'],
            ['ETH Dominance', `${data.global.ethDominancePct.toFixed(1)}%`, 'text-sky-300'],
            ['Active Assets', data.global.activeCryptos.toLocaleString(), 'text-slate-200'],
          ].map(([label, val, cls]) => (
            <div key={label} className="bg-[#0F1522] px-3.5 py-3">
              <div className="text-[11px] text-slate-500">{label}</div>
              <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${cls}`}>{val}</div>
            </div>
          ))}
        </div>
      )}

      {/* Selected Asset Live Chart + Cross-Venue Verification */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="border border-slate-800/80 bg-[#0F1522] p-4 xl:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                {selectedAsset ? `${selectedAsset.name} (${selectedAsset.symbol})` : selectedId} · {selectedAsset ? fmtCryptoUsd(selectedAsset.price) : ''}
              </h2>
              <div className="text-[11px] text-slate-500">Live historical curve via CoinGecko</div>
            </div>
            <div className="flex items-center gap-1 text-[11px]">
              {[7, 30, 90, 365].map((d) => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={`border px-2 py-1 font-mono ${days === d ? 'border-sky-500/60 bg-sky-500/15 text-sky-200' : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'}`}
                >
                  {d === 365 ? '1Y' : `${d}D`}
                </button>
              ))}
            </div>
          </div>
          <div className="h-56">
            {chartLoading ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading live chart...
              </div>
            ) : chartPoints.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">Chart temporarily rate-limited by CoinGecko.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartPoints}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 10 }} minTickGap={22} />
                  <YAxis domain={['auto', 'auto']} tick={{ fill: '#94A3B8', fontSize: 10 }} />
                  <Tooltip contentStyle={{ backgroundColor: '#0F1522', borderColor: '#334155', fontSize: 11 }} />
                  <Area type="monotone" dataKey="price" name="USD Price" stroke="#38BDF8" fill="#38BDF8" fillOpacity={0.14} strokeWidth={1.8} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522] xl:col-span-5">
          <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold text-white">
            Cross-Venue Price Verification (Live Spot)
          </div>
          <table className="w-full min-w-[420px] text-right font-mono text-[11px] tabular-nums">
            <thead>
              <tr className="border-b border-slate-800 font-sans text-[10px] font-medium text-slate-500">
                <th className="px-3 py-2 text-left">Pair</th>
                <th className="px-2 py-2">CoinGecko</th>
                <th className="px-2 py-2">Coinbase</th>
                <th className="px-2 py-2">Binance</th>
                <th className="px-3 py-2">Spread</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {data.crossVenue.map((cv) => (
                <tr key={cv.symbol} className="hover:bg-slate-800/30">
                  <td className="px-3 py-2 text-left font-semibold text-white">{cv.symbol}/USD</td>
                  <td className="px-2 py-2 text-slate-200">{fmtCryptoUsd(cv.coinGeckoPrice)}</td>
                  <td className="px-2 py-2 text-sky-300">{fmtCryptoUsd(cv.coinbasePrice)}</td>
                  <td className="px-2 py-2 text-amber-200">{fmtCryptoUsd(cv.binancePrice)}</td>
                  <td className={`px-3 py-2 ${cv.maxSpreadBps != null && cv.maxSpreadBps > 50 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {cv.maxSpreadBps != null ? `${cv.maxSpreadBps.toFixed(1)} bps` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-slate-800 px-4 py-2 text-[10px] text-slate-500">
            CoinMarketCap Pro quotes appear automatically when COINMARKETCAP_API_KEY is configured. CoinCap v2 is currently unreachable from this host.
          </div>
        </div>
      </div>

      {/* Search & Top 25 Table */}
      <div className="border border-slate-800/80 bg-[#0F1522]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div className="text-xs font-semibold text-white">Top 25 Crypto Assets by Market Cap (Live CoinGecko)</div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter BTC, SOL, ETH..."
              className="w-52 border border-slate-700 bg-[#090D16] py-1.5 pr-3 pl-8 text-xs text-slate-100 focus:outline-none"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] font-medium text-slate-400">
                <th className="px-3 py-2.5">#</th>
                <th className="px-3 py-2.5">Asset</th>
                <th className="px-3 py-2.5 text-right">Spot Price</th>
                <th className="px-3 py-2.5 text-right">24h %</th>
                <th className="px-3 py-2.5 text-right">7d %</th>
                <th className="px-3 py-2.5 text-right">Market Cap</th>
                <th className="px-3 py-2.5 text-right">24h Volume</th>
                <th className="px-3 py-2.5 text-right">vs ATH</th>
                <th className="px-3 py-2.5 text-center w-32">7D Trend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredAssets.map((a) => {
                const sparkData = a.sparkline7d.map((v, i) => ({ i, v }));
                const isSelected = a.id === selectedId;
                return (
                  <tr
                    key={a.id}
                    onClick={() => setSelectedId(a.id)}
                    className={`cursor-pointer transition-colors hover:bg-slate-800/40 ${isSelected ? 'bg-sky-500/10' : ''}`}
                  >
                    <td className="px-3 py-2 font-mono text-slate-500">{a.marketCapRank}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-white">{a.symbol}</span>
                        <span className="text-[11px] text-slate-400">{a.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-white">{fmtCryptoUsd(a.price)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${pctColor(a.change24hPct)}`}>{fmtSignedPct(a.change24hPct, 2)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${pctColor(a.change7dPct)}`}>{fmtSignedPct(a.change7dPct, 2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-200">{fmtBigUsd(a.marketCap)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-400">{fmtBigUsd(a.volume24h)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-rose-400">{a.athChangePct.toFixed(1)}%</td>
                    <td className="px-3 py-1">
                      <div className="h-8 w-28">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={sparkData}>
                            <Line
                              type="monotone"
                              dataKey="v"
                              dot={false}
                              strokeWidth={1.4}
                              stroke={a.change7dPct >= 0 ? '#10B981' : '#EF4444'}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
