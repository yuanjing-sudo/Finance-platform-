import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import type { ApiEndpointDoc } from '../types/terminal';

interface SchemaTableRow {
  table: string;
  domain: string;
  primaryKey: string;
  notes: string;
}

export default function ApiDocsView() {
  const [endpoints, setEndpoints] = useState<ApiEndpointDoc[]>([]);
  const [schemaTables, setSchemaTables] = useState<SchemaTableRow[]>([]);
  const [version, setVersion] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'GET' | 'POST' | 'DELETE'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [tab, setTab] = useState<'endpoints' | 'schema'>('endpoints');

  useEffect(() => {
    let active = true;
    fetch('/api/docs')
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Failed to load API catalog');
        return j;
      })
      .then((res) => {
        if (!active) return;
        setEndpoints(res.endpoints || []);
        setSchemaTables(res.schemaTables || []);
        setVersion(res.version || '2.0.0');
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load docs');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const categories = useMemo(() => ['ALL', ...Array.from(new Set(endpoints.map((e) => e.category)))], [endpoints]);

  const filteredEndpoints = useMemo(() => {
    const q = query.trim().toLowerCase();
    return endpoints.filter((e) => {
      if (methodFilter !== 'ALL' && e.method !== methodFilter) return false;
      if (categoryFilter !== 'ALL' && e.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        e.path.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q)
      );
    });
  }, [endpoints, methodFilter, categoryFilter, query]);

  const filteredTables = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return schemaTables;
    return schemaTables.filter(
      (t) => t.table.toLowerCase().includes(q) || t.domain.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q)
    );
  }, [schemaTables, query]);

  function methodTextColor(m: ApiEndpointDoc['method']): string {
    if (m === 'GET') return 'text-emerald-400';
    if (m === 'POST') return 'text-sky-400';
    return 'text-rose-400';
  }

  if (loading) {
    return (
      <div className="flex h-56 items-center justify-center text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" /> Loading API catalog & schema blueprint...
      </div>
    );
  }

  if (error) {
    return <div className="border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">{error}</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">API Reference & Data Schema Blueprint</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            REST API v{version} powering Meridian Terminal plus normalized relational schema design ({schemaTables.length} core entities).
          </p>
        </div>
        <div className="flex items-center gap-4 font-mono text-xs text-slate-400">
          <span>{endpoints.length} Endpoints</span>
          <span>{schemaTables.length} Schema Tables</span>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80">
        <div className="flex text-xs">
          <button
            onClick={() => setTab('endpoints')}
            className={`border-b-2 px-4 py-2.5 font-medium ${tab === 'endpoints' ? 'border-sky-400 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
          >
            REST Endpoints
          </button>
          <button
            onClick={() => setTab('schema')}
            className={`border-b-2 px-4 py-2.5 font-medium ${tab === 'schema' ? 'border-sky-400 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
          >
            Normalized Schema ({schemaTables.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pb-2 text-xs">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter path, table, or description..."
              className="w-60 border border-slate-700 bg-[#090D16] py-1.5 pr-3 pl-8 text-xs text-slate-100 focus:outline-none"
            />
          </div>
          {tab === 'endpoints' && (
            <>
              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value as typeof methodFilter)}
                className="border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="ALL">All Methods</option>
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="DELETE">DELETE</option>
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-100"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>{c === 'ALL' ? 'All Categories' : c}</option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {tab === 'endpoints' ? (
        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-3 py-2.5 w-20">Method</th>
                <th className="px-3 py-2.5">Endpoint Path</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5">Description</th>
                <th className="px-3 py-2.5">Response</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredEndpoints.map((ep) => (
                <tr key={`${ep.method}-${ep.path}`} className="hover:bg-slate-800/30">
                  <td className={`px-3 py-2.5 font-mono font-semibold ${methodTextColor(ep.method)}`}>{ep.method}</td>
                  <td className="px-3 py-2.5 font-mono text-white">
                    {ep.path}
                    {ep.params && <div className="text-[10px] text-slate-500">params: {ep.params}</div>}
                  </td>
                  <td className="px-3 py-2.5 text-slate-400 whitespace-nowrap">{ep.category}</td>
                  <td className="px-3 py-2.5 text-slate-300">{ep.description}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">{ep.responseSummary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-800/80 bg-[#0F1522]">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-3 py-2.5">Table Name</th>
                <th className="px-3 py-2.5">Domain</th>
                <th className="px-3 py-2.5">Primary Key</th>
                <th className="px-3 py-2.5">Purpose & Indexed Fields</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredTables.map((t) => (
                <tr key={t.table} className="hover:bg-slate-800/30">
                  <td className="px-3 py-2.5 font-mono font-semibold text-sky-300">{t.table}</td>
                  <td className="px-3 py-2.5 text-slate-400">{t.domain}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">{t.primaryKey}</td>
                  <td className="px-3 py-2.5 text-slate-300">{t.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
