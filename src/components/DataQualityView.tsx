import { CheckCircle2 } from 'lucide-react';
import type { DataQualityCheck } from '../types/terminal';

interface ModelEntry {
  name: string;
  version: string;
  type: string;
  features: number;
  horizon: string;
  leakageGuard: string;
  status: string;
}

interface DataQualityViewProps {
  checks: DataQualityCheck[];
  modelRegistry: ModelEntry[];
  timestamp: string;
}

export default function DataQualityView({ checks, modelRegistry, timestamp }: DataQualityViewProps) {
  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-xl font-semibold text-white">Data Quality & Model Registry</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          Verifies bar integrity, timestamps, split adjustments, news syndication deduplication, and versioned model metadata. Snapshot: {timestamp}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {checks.map((ds) => (
          <div key={ds.dataset} className="border border-slate-800/80 bg-[#0F1522] p-4 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">{ds.dataset}</h2>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {ds.source} · {ds.updateFrequency}
                </div>
              </div>
              <span className="font-mono font-medium text-emerald-400">{ds.status}</span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 border-y border-slate-800/70 py-2.5 font-mono tabular-nums">
              <div>
                <span className="block font-sans text-[10px] text-slate-500">Records</span>
                <span className="text-slate-100">{ds.recordCount.toLocaleString()}</span>
              </div>
              <div>
                <span className="block font-sans text-[10px] text-slate-500">Missing %</span>
                <span className="text-slate-100">{ds.missingDataPct}%</span>
              </div>
              <div>
                <span className="block font-sans text-[10px] text-slate-500">Deduped</span>
                <span className="text-slate-100">{ds.duplicatesRemoved}</span>
              </div>
            </div>
            <div className="mt-3 space-y-2">
              {ds.checks.map((c) => (
                <div key={c.name} className="flex items-start gap-2">
                  <CheckCircle2 className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${c.passed ? 'text-emerald-400' : 'text-rose-400'}`} />
                  <div>
                    <div className="font-medium text-slate-200">{c.name}</div>
                    <div className="text-[11px] text-slate-500">{c.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="border border-slate-800/80 bg-[#0F1522]">
        <div className="border-b border-slate-800 px-4 py-3 text-xs font-semibold text-white">
          Model & Feature Registry (ML-Ready Architecture)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-4 py-2.5">Model</th>
                <th className="px-4 py-2.5">Version</th>
                <th className="px-4 py-2.5">Architecture</th>
                <th className="px-4 py-2.5 text-right">Features</th>
                <th className="px-4 py-2.5">Horizon</th>
                <th className="px-4 py-2.5">Leakage Control</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {modelRegistry.map((m) => (
                <tr key={m.name}>
                  <td className="px-4 py-2.5 font-mono font-medium text-white">{m.name}</td>
                  <td className="px-4 py-2.5 font-mono text-sky-300">{m.version}</td>
                  <td className="px-4 py-2.5 text-slate-300">{m.type}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-200">{m.features}</td>
                  <td className="px-4 py-2.5 text-slate-400">{m.horizon}</td>
                  <td className="px-4 py-2.5 text-slate-400">{m.leakageGuard}</td>
                  <td className="px-4 py-2.5 font-medium text-emerald-400">{m.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
