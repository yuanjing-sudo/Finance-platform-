import { useState } from 'react';
import { Calendar, List } from 'lucide-react';
import type { CatalystEvent } from '../types/terminal';

interface CatalystsViewProps {
  catalysts: CatalystEvent[];
  onSelectTicker: (ticker: string) => void;
}

export default function CatalystsView({ catalysts, onSelectTicker }: CatalystsViewProps) {
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [eventType, setEventType] = useState('All');
  const [importance, setImportance] = useState('All');

  const types = ['All', ...Array.from(new Set(catalysts.map((c) => c.eventType)))];
  const filtered = catalysts.filter((c) => {
    if (eventType !== 'All' && c.eventType !== eventType) return false;
    if (importance !== 'All' && c.importance !== importance) return false;
    return true;
  });

  // Group by week bucket for calendar timeline
  const janWeeks = [
    { label: 'Dec 24 – Jan 05', min: 0, max: 12 },
    { label: 'Jan 06 – Jan 15', min: 13, max: 22 },
    { label: 'Jan 16 – Jan 31', min: 23, max: 38 },
    { label: 'Feb 01 – Mar 15', min: 39, max: 120 },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Catalyst Database & Event Calendar</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Centralized earnings, FDA/clinical readouts, product events, contracts, regulatory rulings, and macro prints with explicit scenario asymmetry.
          </p>
        </div>
        <div className="flex items-center border border-slate-800 bg-[#0F1522] p-0.5 text-xs">
          <button
            onClick={() => setViewMode('list')}
            className={`flex items-center gap-1.5 px-3 py-1.5 ${viewMode === 'list' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'}`}
          >
            <List className="h-3.5 w-3.5" /> List
          </button>
          <button
            onClick={() => setViewMode('calendar')}
            className={`flex items-center gap-1.5 px-3 py-1.5 ${viewMode === 'calendar' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'}`}
          >
            <Calendar className="h-3.5 w-3.5" /> Calendar
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <select
          value={eventType}
          onChange={(e) => setEventType(e.target.value)}
          className="border border-slate-700 bg-[#0F1522] px-3 py-1.5 text-slate-100"
        >
          {types.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          value={importance}
          onChange={(e) => setImportance(e.target.value)}
          className="border border-slate-700 bg-[#0F1522] px-3 py-1.5 text-slate-100"
        >
          {['All', 'High', 'Medium', 'Low'].map((imp) => (
            <option key={imp}>{imp === 'All' ? 'All Importance' : imp}</option>
          ))}
        </select>
        <span className="text-slate-500">{filtered.length} scheduled events</span>
      </div>

      {viewMode === 'list' ? (
        <div className="divide-y divide-slate-800/70 border border-slate-800/80 bg-[#0F1522]">
          {filtered.map((c) => (
            <div key={c.id} className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-12">
              <div className="lg:col-span-3">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => c.ticker !== 'MACRO' && onSelectTicker(c.ticker)}
                    className={`font-mono text-sm font-semibold ${c.ticker !== 'MACRO' ? 'text-sky-400 hover:text-sky-300' : 'text-amber-300'}`}
                  >
                    {c.ticker}
                  </button>
                  <span className="text-xs text-slate-400">· {c.eventType}</span>
                </div>
                <div className="mt-1 font-mono text-xs text-slate-300">
                  {c.date} <span className="text-amber-400">({c.daysAway}d away)</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Importance: {c.importance} · Avg move +/-{c.historicalAvgMovePct}% · {c.source}
                </div>
              </div>
              <div className="lg:col-span-9">
                <h3 className="text-sm font-semibold text-white">{c.title}</h3>
                <p className="mt-1 text-xs text-slate-400">
                  <span className="text-slate-300">Consensus:</span> {c.consensusExpectation}
                </p>
                <div className="mt-2.5 grid grid-cols-1 gap-3 border-t border-slate-800/70 pt-2.5 text-xs md:grid-cols-2">
                  <div>
                    <span className="font-medium text-emerald-400">Upside Scenario:</span>{' '}
                    <span className="text-slate-300">{c.upsideScenario}</span>
                  </div>
                  <div>
                    <span className="font-medium text-rose-400">Downside Scenario:</span>{' '}
                    <span className="text-slate-300">{c.downsideScenario}</span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {janWeeks.map((bucket) => {
            const evts = filtered.filter((c) => c.daysAway >= bucket.min && c.daysAway <= bucket.max);
            return (
              <div key={bucket.label} className="border border-slate-800/80 bg-[#0F1522] p-4">
                <div className="mb-3 border-b border-slate-800 pb-2">
                  <div className="text-xs font-semibold text-white">{bucket.label}</div>
                  <div className="text-[11px] text-slate-500">{evts.length} events</div>
                </div>
                <div className="space-y-3">
                  {evts.length === 0 ? (
                    <div className="text-xs text-slate-600">No filtered catalysts in this window.</div>
                  ) : (
                    evts.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => c.ticker !== 'MACRO' && onSelectTicker(c.ticker)}
                        className="block w-full border border-slate-800/70 bg-[#0B101B] p-3 text-left transition-colors hover:border-slate-600"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-semibold text-white">{c.ticker}</span>
                          <span className="font-mono text-[11px] text-slate-400">{c.date}</span>
                        </div>
                        <div className="mt-1 text-xs text-slate-200">{c.title}</div>
                        <div className="mt-1 text-[11px] text-slate-500">
                          {c.eventType} · {c.importance} · +/-{c.historicalAvgMovePct}%
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
