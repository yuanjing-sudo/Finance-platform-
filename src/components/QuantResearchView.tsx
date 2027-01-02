import { useMemo, useRef, useState } from "react";
import { Activity, AlertTriangle, BarChart3, Boxes, CheckCircle2, ClipboardList, Database, FileJson, Gauge, Play, RefreshCw, ShieldCheck, SlidersHorizontal, Sparkles } from "lucide-react";
import { authFetch } from "../lib/firebase";
import { parseWorkbenchPayload, QUANT_RESEARCH_MODULES, type WorkbenchModuleId, type WorkbenchOperation } from "../lib/quantResearchWorkbench";

type RunRecord = { key: string; endpoint: string; method: string; requestPayload: string | null; status: number; completedAt: string; result: unknown };
const iconByModule = {
  returns: Activity,
  robustness: ShieldCheck,
  portfolio: BarChart3,
  risk: Gauge,
  registry: ClipboardList,
  multiasset: Boxes,
  data: Database,
  alpha: Activity,
  frontier: Gauge,
  orchestrator: Sparkles,
  forecast: Activity,
};

function getResultSummary(value: unknown): Array<{ label: string; value: string }> {
  if (!value || typeof value !== "object") return [];
  const root = value as Record<string, unknown>;
  const result = root.result && typeof root.result === "object" ? root.result as Record<string, unknown> : root;
  const nested = result.outOfSample && typeof result.outOfSample === "object" ? result.outOfSample as Record<string, unknown> : {};
  const foldConsistency = result.foldConsistency && typeof result.foldConsistency === "object" ? result.foldConsistency as Record<string, unknown> : {};
  const summarySource = { ...result, ...nested, ...foldConsistency };
  const preferred = ["observations", "trainObservations", "testObservations", "incrementalOutOfSampleR2", "netTotalReturnPct", "bootstrapMedianTotalReturnPct", "annualizedVolatilityPct", "historicalVaRPct", "historicalExpectedShortfallPct", "populationStabilityIndex", "commonObservations", "eligible", "highOverlapPairs", "meanRankIC", "auc", "brierScore", "expectedCalibrationError", "eligiblePct", "foldCount", "annualizedForecastVolatility", "annualizedSortino", "calmarRatio", "maxDrawdownDurationPeriods", "historicalExpectedShortfall95LossPct", "brierSkillScore", "rankICInformationRatio", "effectiveNumberOfAssets", "diversificationRatio", "convergenceRatePct", "thresholdVaRSpreadPct", "meanOuterFoldSharpe", "positiveExcessFoldSharePct", "normalizedCandidateSelectionEntropy"];
  const summaries: Array<{ label: string; value: string }> = [];
  for (const key of preferred) {
    const item = summarySource[key];
    if (typeof item === "number" && Number.isFinite(item)) summaries.push({ label: key, value: Number(item.toFixed(4)).toString() });
    else if (typeof item === "boolean") summaries.push({ label: key, value: item ? "Yes" : "No" });
    if (summaries.length === 6) break;
  }
  return summaries;
}

export default function QuantResearchView() {
  const [active, setActive] = useState<WorkbenchModuleId>("returns");
  const [operationIds, setOperationIds] = useState<Record<WorkbenchModuleId, string>>({
    returns: "factor-structure",
    robustness: "block-bootstrap",
    portfolio: "risk-parity",
    risk: "advanced-risk",
    registry: "registry-list",
    multiasset: "multiasset-dependence",
    data: "pit-data-audit",
    alpha: "alpha-discovery",
    frontier: "frontier-suite",
    orchestrator: "institutional-orchestrator",
    forecast: "forecast-calibration",
  });
  const [payloads, setPayloads] = useState<Record<string, string>>(() => Object.fromEntries(
    QUANT_RESEARCH_MODULES.flatMap(module => module.operations.filter(operation => operation.template).map(operation => [operation.id, operation.template!])),
  ));
  const [results, setResults] = useState<Record<string, RunRecord>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const sequence = useRef(0);

  const module = useMemo(() => QUANT_RESEARCH_MODULES.find(item => item.id === active)!, [active]);
  const operation = useMemo(() => module.operations.find(item => item.id === operationIds[active])!, [module, operationIds, active]);
  const currentPayload = payloads[operation.id] ?? operation.template ?? "";
  const currentResult = results[operation.id];

  function selectModule(id: WorkbenchModuleId) {
    setLoadedFileName(null);
    setActive(id);
    setError(null);
    setNotice(null);
  }
  function selectOperation(item: WorkbenchOperation) {
    setLoadedFileName(null);
    setOperationIds(previous => ({ ...previous, [active]: item.id }));
    setError(null);
    setNotice(null);
  }
  function updatePayload(value: string) {
    setLoadedFileName(null);
    setPayloads(previous => ({ ...previous, [operation.id]: value }));
    setError(null);
    setNotice(null);
  }
  function resetPayload() {
    setPayloads(previous => ({ ...previous, [operation.id]: operation.template ?? "" }));
    setError(null);
    setNotice("Example request restored. Replace placeholder data with real, correctly timestamped observations before running.");
  }
  async function importDataset(event: { currentTarget: HTMLInputElement }) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > 24 * 1024 * 1024) {
      setError("Dataset file exceeds the 24 MB workbench import limit.");
      return;
    }
    try {
      const source = await file.text();
      const parsed = parseWorkbenchPayload(source);
      if (!parsed.ok) throw new Error(parsed.message);
      setPayloads(previous => ({ ...previous, [operation.id]: JSON.stringify(parsed.value, null, 2) }));
      setLoadedFileName(file.name);
      setError(null);
      setNotice(`Imported ${file.name}. Review the payload and server-side validation before running.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not import this JSON dataset.");
    }
  }

  function exportResult() {
    if (!currentResult) return;
    const artifact = {
      artifactSchema: "quant-research-run/v1",
      operationId: currentResult.key,
      endpoint: currentResult.endpoint,
      method: currentResult.method,
      completedAt: currentResult.completedAt,
      exportedAt: new Date().toISOString(),
      exactRequestPayload: currentResult.requestPayload,
      result: currentResult.result,
      persistence: "CLIENT_EXPORTED_ARTIFACT_ONLY",
    };
    const blob = new Blob([JSON.stringify(artifact, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `quant-research-${currentResult.key}-${currentResult.completedAt.replace(/[:.]/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function formatPayload() {
    const parsed = parseWorkbenchPayload(currentPayload);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setPayloads(previous => ({ ...previous, [operation.id]: JSON.stringify(parsed.value, null, 2) }));
    setError(null);
    setNotice("JSON formatted. Server-side schema validation still applies.");
  }

  async function execute() {
    setError(null);
    setNotice(null);
    const requestId = ++sequence.current;
    setBusyKey(operation.id);
    try {
      let endpoint = operation.endpoint;
      const options: RequestInit = { method: operation.method };
      if (operation.method === "GET" && (operation.id === "registry-history" || operation.id === "review-history")) {
        const parsed = parseWorkbenchPayload(currentPayload);
        if (!parsed.ok) throw new Error(parsed.message);
        const params = parsed.value as { modelId?: unknown; version?: unknown };
        if (typeof params.modelId !== "string" || !params.modelId.trim() || typeof params.version !== "string" || !params.version.trim()) {
          throw new Error("History lookup requires non-empty modelId and version strings.");
        }
        endpoint = endpoint.replace(":modelId", encodeURIComponent(params.modelId)).replace(":version", encodeURIComponent(params.version));
      } else if (operation.id === "drift-alert-acknowledge" || operation.id === "drift-alert-resolve") {
        const parsed = parseWorkbenchPayload(currentPayload);
        if (!parsed.ok) throw new Error(parsed.message);
        const params = parsed.value as { alertId?: unknown };
        if (typeof params.alertId !== "string" || !/^[0-9a-f-]{36}$/i.test(params.alertId)) {
          throw new Error("Enter the 36-character alert UUID from the drift-alert inventory.");
        }
        endpoint = endpoint.replace(":id", encodeURIComponent(params.alertId));
      } else if (operation.method === "POST") {
        const parsed = parseWorkbenchPayload(currentPayload);
        if (!parsed.ok) throw new Error(parsed.message);
        options.headers = { "Content-Type": "application/json" };
        options.body = JSON.stringify(parsed.value);
      }

      const response = await authFetch(endpoint, options);
      const raw = await response.text();
      let body: unknown = {};
      if (raw) {
        try { body = JSON.parse(raw) as unknown; }
        catch { body = { error: raw.slice(0, 4000) }; }
      }
      if (!response.ok) {
        const detail = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "The research API rejected the request.";
        if (response.status === 401) throw new Error("Authentication required. Sign in, then retry this research request.");
        if (response.status === 403) throw new Error("Your account role does not have permission for this registry or governance operation.");
        throw new Error(`HTTP ${response.status}: ${detail}`);
      }
      if (requestId !== sequence.current) return;
      const record: RunRecord = { key: operation.id, endpoint, method: operation.method, requestPayload: typeof options.body === "string" ? options.body : null, status: response.status, completedAt: new Date().toISOString(), result: body };
      setResults(previous => ({ ...previous, [operation.id]: record }));
      setNotice("Completed. The response below is from the authenticated research API; inspect its warnings and methodology fields.");
    } catch (cause) {
      if (requestId !== sequence.current) return;
      setError(cause instanceof Error ? cause.message : "Research request failed.");
    } finally {
      if (requestId === sequence.current) setBusyKey(null);
    }
  }

  const summary = currentResult ? getResultSummary(currentResult.result) : [];

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-sky-400"><Sparkles className="h-3.5 w-3.5" /> Quantitative research infrastructure</div>
          <h1 className="mt-1 text-xl font-semibold text-white">Quantitative Research Workbench</h1>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">Eleven connected research groups, routed to the platform's authenticated quantitative APIs. Supply reproducible datasets, inspect server-calculated outputs and retain methodology caveats alongside every result.</p>
        </div>
        <div className="flex items-center gap-2 border border-slate-800 bg-[#0D1320] px-3 py-2 text-[10px] text-slate-400"><Database className="h-3.5 w-3.5 text-sky-400" /> Authenticated · tenant-scoped APIs</div>
      </header>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-3">
        {QUANT_RESEARCH_MODULES.map(item => {
          const Icon = iconByModule[item.id];
          const selected = active === item.id;
          return (
            <button key={item.id} type="button" onClick={() => selectModule(item.id)} aria-pressed={selected}
              className={`min-h-[108px] border p-3 text-left transition-colors ${selected ? "border-sky-500/60 bg-sky-500/10" : "border-slate-800 bg-[#0D1320] hover:border-slate-600"}`}>
              <Icon className={`h-4 w-4 ${selected ? "text-sky-300" : "text-slate-500"}`} />
              <div className="mt-3 text-[11px] font-semibold text-slate-100">{item.title}</div>
              <div className="mt-1 text-[10px] leading-4 text-slate-500">{item.subtitle}</div>
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <section className="min-w-0 border border-slate-800 bg-[#0D1320]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div><div className="text-sm font-semibold text-white">{module.title}</div><div className="mt-0.5 text-[10px] text-slate-500">{module.description}</div></div>
            <span className="shrink-0 border border-slate-700 px-2 py-1 text-[9px] uppercase tracking-wider text-slate-400">{operation.method}</span>
          </div>
          <div className="p-4">
            <div className="mb-3 flex flex-wrap gap-1.5">
              {module.operations.map(item => (
                <button key={item.id} type="button" onClick={() => selectOperation(item)} aria-pressed={operation.id === item.id}
                  className={`border px-2.5 py-1.5 text-[10px] ${operation.id === item.id ? "border-sky-500/60 bg-sky-500/10 text-sky-200" : "border-slate-700 text-slate-400 hover:border-slate-500"}`}>
                  {item.label}
                </button>
              ))}
            </div>
            <div className="mb-3 text-[10px] text-slate-500">{operation.endpoint}</div>
            <p className="mb-3 text-xs leading-5 text-slate-400">{operation.description}</p>
            <div className="mb-3 flex items-start gap-2 border border-sky-500/20 bg-sky-500/5 p-3 text-[10px] leading-5 text-sky-100/80">
              <SlidersHorizontal className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span><strong>Input contract:</strong> {operation.requirements}</span>
            </div>
            {operation.method === "POST" || operation.template ? (
              <>
                <label htmlFor="quant-research-json" className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Request payload · JSON</label>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 border border-slate-700 px-3 py-2 text-[10px] text-slate-300 hover:border-sky-500/60">
                    <Database className="h-3.5 w-3.5" /> Import JSON dataset
                    <input type="file" accept=".json,application/json" onChange={importDataset} className="sr-only" />
                  </label>
                  <span className="text-[10px] text-slate-500">{loadedFileName ? `Loaded: ${loadedFileName}` : `Up to 24 MB · ${new TextEncoder().encode(currentPayload).length.toLocaleString()} bytes`}</span>
                </div>
                <textarea id="quant-research-json" aria-label="Research request JSON" value={currentPayload} onChange={event => updatePayload(event.target.value)}
                  spellCheck={false} autoCapitalize="off" autoCorrect="off"
                  className="min-h-[340px] w-full resize-y border border-slate-800 bg-[#080C14] p-3 font-mono text-[10px] leading-5 text-slate-300 outline-none focus:border-sky-500/60" />
              </>
            ) : (
              <div className="mb-3 border border-slate-800 bg-[#080C14] p-4 text-xs text-slate-400">No request body required. The API scopes returned records to the authenticated tenant.</div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void execute()} disabled={busyKey !== null}
                className="inline-flex items-center gap-2 bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50">
                {busyKey === operation.id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                {busyKey === operation.id ? "Running…" : operation.method === "GET" ? "Load records" : "Run analysis"}
              </button>
              {operation.template && <button type="button" onClick={resetPayload} disabled={busyKey !== null} className="border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-slate-500 disabled:opacity-50">Reset template</button>}
              {operation.template && <button type="button" onClick={formatPayload} disabled={busyKey !== null} className="border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-slate-500 disabled:opacity-50">Format JSON</button>}
            </div>
            {error && <div role="alert" className="mt-3 flex items-start gap-2 border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div>}
            {notice && <div role="status" className="mt-3 flex items-start gap-2 text-xs text-emerald-300"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /><span>{notice}</span></div>}
          </div>
        </section>

        <section className="min-w-0 border border-slate-800 bg-[#0D1320]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div><div className="text-sm font-semibold text-white">Research output</div><div className="mt-0.5 text-[10px] text-slate-500">{currentResult ? `${currentResult.endpoint} · HTTP ${currentResult.status}` : operation.id}</div></div>
            <div className="flex items-center gap-2"><button type="button" onClick={exportResult} disabled={!currentResult} className="border border-slate-700 px-2 py-1 text-[10px] text-slate-300 disabled:opacity-40">Export JSON</button><FileJson className="h-4 w-4 text-slate-500" /></div>
          </div>
          <div className="p-4">
            {currentResult ? (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500"><span>Completed {new Date(currentResult.completedAt).toLocaleString()}</span><span>Response retained for this operation during this session</span></div>
                {summary.length > 0 && <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-3">{summary.map(item => <div key={item.label} className="border border-slate-800 bg-[#080C14] p-2"><div className="text-[9px] uppercase tracking-wide text-slate-500">{item.label}</div><div className="mt-1 break-all font-mono text-xs text-slate-100">{item.value}</div></div>)}</div>}
                <pre className="max-h-[640px] overflow-auto whitespace-pre-wrap break-words border border-slate-800 bg-[#080C14] p-3 font-mono text-[10px] leading-5 text-slate-300">{JSON.stringify(currentResult.result, null, 2)}</pre>
              </>
            ) : (
              <div className="flex min-h-[300px] flex-col items-center justify-center text-center"><BarChart3 className="h-8 w-8 text-slate-700" /><div className="mt-3 text-xs font-medium text-slate-400">No result for this operation yet</div><p className="mt-1 max-w-xs text-[10px] leading-4 text-slate-600">Submit a complete dataset. The API response includes computed values, validation output and caveats where provided.</p></div>
            )}
          </div>
        </section>
      </div>

      {Object.keys(results).length > 0 && (
        <section className="border border-slate-800 bg-[#0D1320] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-sm font-semibold text-white">Recent research runs</h2><p className="mt-1 text-[10px] text-slate-500">Latest successful response retained per operation in this browser session.</p></div>
            <button type="button" onClick={() => setResults({})} className="border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:border-slate-500">Clear session history</button>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {Object.values(results).sort((a,b)=>Date.parse(b.completedAt)-Date.parse(a.completedAt)).slice(0,8).map(record => {
              const owner = QUANT_RESEARCH_MODULES.find(item => item.operations.some(op => op.id === record.key));
              const selected = operation.id === record.key;
              return <button key={record.key} type="button" onClick={() => { if (owner) { setActive(owner.id); setOperationIds(previous => ({ ...previous, [owner.id]: record.key })); setError(null); setNotice(null); } }}
                className={`flex items-center justify-between gap-3 border px-3 py-2 text-left ${selected ? "border-sky-500/50 bg-sky-500/5" : "border-slate-800 hover:border-slate-600"}`}>
                <span className="min-w-0"><span className="block truncate text-[11px] font-medium text-slate-200">{record.key}</span><span className="block truncate text-[9px] text-slate-500">{record.endpoint}</span></span>
                <span className="shrink-0 text-right text-[9px] text-slate-500">HTTP {record.status}<br />{new Date(record.completedAt).toLocaleString()}</span>
              </button>;
            })}
          </div>
        </section>
      )}

      <div className="flex items-start gap-2 border border-amber-500/20 bg-amber-500/5 p-3 text-[10px] leading-5 text-amber-200/80"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>Research diagnostics are not forecasts or trade instructions. Empty arrays and example identifiers are placeholders, not empirical evidence. Results depend on input quality, point-in-time lineage, adjustment policy, currency conversion and model assumptions. Registry actions are role-restricted and do not automatically promote or deploy a model.</span></div>
    </div>
  );
}
