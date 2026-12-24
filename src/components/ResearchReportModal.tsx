import { useEffect, useState } from 'react';
import { Check, Copy, Download, Loader2, X } from 'lucide-react';
import type { StructuredResearchReport } from '../types/terminal';

interface ResearchReportModalProps {
  ticker: string;
  open: boolean;
  onClose: () => void;
}

export default function ResearchReportModal({ ticker, open, onClose }: ResearchReportModalProps) {
  const [report, setReport] = useState<StructuredResearchReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    setCopied(false);

    fetch('/api/research/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticker }),
    })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Failed to generate research memo');
        return j as StructuredResearchReport;
      })
      .then((res) => {
        if (active) setReport(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Report generation error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, ticker]);

  if (!open) return null;

  async function copyMarkdown() {
    if (!report) return;
    await navigator.clipboard.writeText(report.markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function downloadMarkdown() {
    if (!report) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.ticker}_research_memo.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col border border-slate-700 bg-[#0B101B]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Institutional Research Memo · {ticker}
            </h2>
            {report && (
              <div className="mt-0.5 text-[11px] text-slate-400">
                {report.company} · Confidence: {report.confidence} · {report.dataSource}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {report && (
              <>
                <button
                  onClick={copyMarkdown}
                  className="flex items-center gap-1.5 border border-slate-700 bg-[#0F1522] px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-500"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy Markdown'}
                </button>
                <button
                  onClick={downloadMarkdown}
                  className="flex items-center gap-1.5 bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export .md
                </button>
              </>
            )}
            <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white" aria-label="Close report">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex h-48 items-center justify-center text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" /> Compiling 11-section institutional memo for {ticker}...
            </div>
          ) : error ? (
            <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error}</div>
          ) : report ? (
            <div className="space-y-5">
              {report.sections.map((sec) => (
                <section key={sec.number} className="border-b border-slate-800/70 pb-4 last:border-b-0">
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-mono text-xs text-sky-400">{sec.number}</span>
                    <h3 className="text-sm font-semibold text-white">{sec.title}</h3>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{sec.content}</p>
                  {sec.bullets && sec.bullets.length > 0 && (
                    <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-slate-400">
                      {sec.bullets.map((b, i) => (
                        <li key={i}>• {b}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
