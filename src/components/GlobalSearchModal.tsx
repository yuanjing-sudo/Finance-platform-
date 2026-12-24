import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, Search, Sparkles, X } from 'lucide-react';
import type { SemanticSearchResult } from '../types/terminal';
import { fmtPrice, fmtSignedPct, pctColor, scoreColor } from '../lib/format';

export interface SummaryRow {
  ticker: string;
  company: string;
  sector: string;
  industry: string;
  price: number;
  changePct: number;
  setupScore: number;
  earlyMoveScore: number;
  earlyMoveState: string;
  pattern: string;
}

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  universe: SummaryRow[];
  onSelectTicker: (ticker: string) => void;
}

const EXAMPLE_QUERIES = [
  'companies similar to CRDO',
  'cheap AI power stocks with catalysts',
  'biotech clinical readout high short interest',
  'tight volatility contraction software',
];

export default function GlobalSearchModal({ open, onClose, universe, onSelectTicker }: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const [semanticResults, setSemanticResults] = useState<SemanticSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
      setError(null);
    } else {
      setQuery('');
      setSemanticResults([]);
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const quickMatches = q
    ? universe
        .filter(
          (s) =>
            s.ticker.toLowerCase().includes(q) ||
            s.company.toLowerCase().includes(q) ||
            s.sector.toLowerCase().includes(q) ||
            s.industry.toLowerCase().includes(q)
        )
        .slice(0, 6)
    : universe.slice(0, 6);

  async function runSemantic(customQuery?: string) {
    const target = (customQuery ?? query).trim();
    if (target.length < 2) return;
    if (customQuery) setQuery(customQuery);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/search/semantic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: target, limit: 8 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Semantic search failed.');
      setSemanticResults(data.results || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run semantic search.');
      setSemanticResults([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-20 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden border border-slate-700/80 bg-[#0F1522] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter' && query.trim().length >= 2) {
                runSemantic();
              }
            }}
            placeholder="Search tickers, themes, or ask e.g. 'companies similar to CRDO'..."
            className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            onClick={() => runSemantic()}
            disabled={loading || query.trim().length < 2}
            className="flex shrink-0 items-center gap-1.5 border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 transition-colors hover:bg-sky-500/20 disabled:opacity-40 whitespace-nowrap"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Semantic Match
          </button>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-200" aria-label="Close search">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-4">
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>Try:</span>
            {EXAMPLE_QUERIES.map((ex) => (
              <button
                key={ex}
                onClick={() => runSemantic(ex)}
                className="border border-slate-800 bg-slate-900/70 px-2 py-1 text-xs text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap"
              >
                {ex}
              </button>
            ))}
          </div>

          {error && (
            <div className="mb-4 border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {semanticResults.length > 0 && (
            <div className="mb-5">
              <div className="mb-2 flex items-center justify-between text-xs text-sky-300">
                <span className="font-medium">Semantic Similarity Matches</span>
                <span className="font-mono text-slate-400">Model: gemini-embedding-2</span>
              </div>
              <div className="divide-y divide-slate-800/80 border border-slate-800/80">
                {semanticResults.map((res) => (
                  <button
                    key={res.ticker}
                    onClick={() => {
                      onSelectTicker(res.ticker);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between gap-4 px-3 py-2.5 text-left transition-colors hover:bg-slate-800/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-white">{res.ticker}</span>
                        <span className="truncate text-xs text-slate-300">{res.company}</span>
                        <span className="text-xs text-slate-500">·</span>
                        <span className="text-xs text-slate-400">{res.sector}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-400">{res.matchReason}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-4 text-right font-mono text-xs tabular-nums">
                      <div>
                        <div className="text-sky-300">{(res.similarity * 100).toFixed(1)}% match</div>
                        <div className={scoreColor(res.setupScore)}>Setup {res.setupScore}</div>
                      </div>
                      <div className="w-20">
                        <div className="text-slate-100">{fmtPrice(res.price)}</div>
                        <div className={pctColor(res.changePct)}>{fmtSignedPct(res.changePct)}</div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-medium text-slate-400">
              {q ? 'Direct Universe Matches' : 'Top Ranked Setups'}
            </div>
            {quickMatches.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No direct ticker matches. Press Enter or click Semantic Match to rank the universe by meaning.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70 border border-slate-800/70">
                {quickMatches.map((s) => (
                  <button
                    key={s.ticker}
                    onClick={() => {
                      onSelectTicker(s.ticker);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between gap-4 px-3 py-2 text-left transition-colors hover:bg-slate-800/50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-white">{s.ticker}</span>
                        <span className="truncate text-xs text-slate-300">{s.company}</span>
                        <span className="text-xs text-slate-500">·</span>
                        <span className="text-xs text-slate-400">{s.sector}</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {s.pattern} · {s.earlyMoveState}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-4 text-right font-mono text-xs tabular-nums">
                      <span className={scoreColor(s.setupScore)}>Setup {s.setupScore}</span>
                      <span className="w-16 text-slate-100">{fmtPrice(s.price)}</span>
                      <span className={`w-16 ${pctColor(s.changePct)}`}>{fmtSignedPct(s.changePct)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
