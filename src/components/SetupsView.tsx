import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { SetupPenalty, SetupScoreComponent } from '../types/terminal';
import { fmtPrice, fmtSignedPct, pctColor, scoreBarColor, scoreColor } from '../lib/format';

export interface SetupRowItem {
  ticker: string;
  company: string;
  sector: string;
  price: number;
  changePct: number;
  setupScore: number;
  setupConfidence: string;
  setupComponents: SetupScoreComponent[];
  setupPenalties: SetupPenalty[];
  earlyMoveScore: number;
  earlyMoveState: string;
  earlyMoveDelta: number;
  pattern: string;
  relVolume: number;
  rs3m: number;
  riskRewardRatio: number;
  invalidationLevel: number;
  whatChangedToday: string[];
}

interface SetupsViewProps {
  items: SetupRowItem[];
  onSelectTicker: (ticker: string) => void;
}

export default function SetupsView({ items, onSelectTicker }: SetupsViewProps) {
  const [selectedTicker, setSelectedTicker] = useState(items[0]?.ticker ?? 'CRDO');
  const [stateFilter, setStateFilter] = useState('All');

  const states = ['All', 'Volatility Contraction', 'Early Accumulation', 'Breakout Attempt', 'Base Formation', 'Extended'];
  const visible = stateFilter === 'All' ? items : items.filter((i) => i.earlyMoveState === stateFilter);
  const active = items.find((i) => i.ticker === selectedTicker) ?? items[0];

  const stateCounts = states.slice(1).map((st) => ({
    state: st,
    count: items.filter((i) => i.earlyMoveState === st).length,
  }));

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-xl font-semibold text-white">Setup Spotting Engine & Early Move Detector</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          Identifies accumulation-to-expansion transitions before parabolic moves, penalizing extended chase setups and exposing every score driver.
        </p>
      </div>

      {/* State Filter Strip */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => setStateFilter('All')}
          className={`border px-3 py-1.5 text-xs transition-colors whitespace-nowrap ${
            stateFilter === 'All' ? 'border-sky-500/50 bg-sky-500/15 text-sky-200' : 'border-slate-800 bg-[#0F1522] text-slate-400 hover:text-white'
          }`}
        >
          All States ({items.length})
        </button>
        {stateCounts.map((sc) => (
          <button
            key={sc.state}
            onClick={() => setStateFilter(sc.state)}
            className={`border px-3 py-1.5 text-xs transition-colors whitespace-nowrap ${
              stateFilter === sc.state ? 'border-sky-500/50 bg-sky-500/15 text-sky-200' : 'border-slate-800 bg-[#0F1522] text-slate-400 hover:text-white'
            }`}
          >
            {sc.state} ({sc.count})
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Ranked List */}
        <div className="divide-y divide-slate-800/70 border border-slate-800/80 bg-[#0F1522] xl:col-span-5">
          {visible.map((item) => {
            const isActive = item.ticker === active?.ticker;
            return (
              <button
                key={item.ticker}
                onClick={() => setSelectedTicker(item.ticker)}
                className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                  isActive ? 'bg-slate-800/60' : 'hover:bg-slate-800/30'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-white">{item.ticker}</span>
                    <span className="truncate text-xs text-slate-400">{item.company}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {item.earlyMoveState} · {item.pattern}
                    {item.setupPenalties.length > 0 && (
                      <span className="ml-1.5 text-rose-400">({item.setupPenalties.length} penalty)</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-4 text-right font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-500">Early</div>
                    <div className="text-xs text-sky-300">
                      {item.earlyMoveScore}
                      <span className={`ml-1 text-[10px] ${item.earlyMoveDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {item.earlyMoveDelta >= 0 ? '+' : ''}
                        {item.earlyMoveDelta}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Setup</div>
                    <div className={`text-sm font-semibold ${scoreColor(item.setupScore)}`}>{item.setupScore}</div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Explainability Inspector */}
        {active && (
          <div className="space-y-5 xl:col-span-7">
            <div className="border border-slate-800/80 bg-[#0F1522] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-mono text-2xl font-semibold text-white">{active.ticker}</h2>
                    <span className="text-sm text-slate-400">{active.company}</span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    {active.sector} · {active.earlyMoveState} · Confidence: {active.setupConfidence}
                  </div>
                </div>
                <div className="flex items-center gap-5">
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-xs text-slate-400">
                      {fmtPrice(active.price)}{' '}
                      <span className={pctColor(active.changePct)}>{fmtSignedPct(active.changePct)}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">Invalidation {fmtPrice(active.invalidationLevel)}</div>
                  </div>
                  <button
                    onClick={() => onSelectTicker(active.ticker)}
                    className="flex items-center gap-1 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 whitespace-nowrap"
                  >
                    Full Research <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* 7-Component Waterfall Decomposition */}
              <div className="mt-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">Setup Score Decomposition</h3>
                  <span className={`font-mono text-lg font-semibold tabular-nums ${scoreColor(active.setupScore)}`}>
                    {active.setupScore} / 100
                  </span>
                </div>
                <div className="space-y-3">
                  {active.setupComponents.map((comp) => {
                    const pct = (comp.score / comp.maxScore) * 100;
                    return (
                      <div key={comp.key}>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-200">{comp.label}</span>
                          <span className="font-mono tabular-nums text-slate-100">
                            +{comp.score} <span className="text-slate-500">/ {comp.maxScore}</span>
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full bg-slate-800">
                          <div className={`h-full ${scoreBarColor(pct)}`} style={{ width: `${pct}%` }} />
                        </div>
                        <div className="mt-1 text-[11px] text-slate-400">{comp.rationale}</div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Anti-Chase Penalties */}
              {active.setupPenalties.length > 0 && (
                <div className="mt-5 border border-rose-500/30 bg-rose-500/5 p-3.5">
                  <div className="text-xs font-semibold text-rose-300">Active Scoring Penalties</div>
                  <div className="mt-2 space-y-2 text-xs">
                    {active.setupPenalties.map((p, i) => (
                      <div key={i} className="flex items-start justify-between gap-3">
                        <div>
                          <span className="font-medium text-slate-200">{p.label}:</span>{' '}
                          <span className="text-slate-400">{p.reason}</span>
                        </div>
                        <span className="shrink-0 font-mono font-semibold text-rose-400">{p.deduction}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* What Changed */}
              <div className="mt-5 border-t border-slate-800 pt-4">
                <div className="text-xs font-semibold text-slate-200">What Changed Recently</div>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-400">
                  {active.whatChangedToday.map((line, i) => (
                    <li key={i}>• {line}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
