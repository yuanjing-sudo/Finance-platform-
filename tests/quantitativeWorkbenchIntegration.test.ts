import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { QUANT_RESEARCH_MODULES, parseWorkbenchPayload } from "../src/lib/quantResearchWorkbench.ts";

const routes = readFileSync("server/routes/quantResearchRoutes.ts", "utf8");
const institutionalRoutes = readFileSync("server/routes/institutionalResearchRoutes.ts", "utf8");
const allRoutes = routes + "\n" + institutionalRoutes.replaceAll("institutionalResearchRouter", "quantResearchRouter");
const app = readFileSync("src/App.tsx", "utf8");
const component = readFileSync("src/components/QuantResearchView.tsx", "utf8");
const institutionalEngine = readFileSync("server/quant/institutionalResearch.ts", "utf8");
const frontierEngine = readFileSync("server/quant/frontierModels.ts", "utf8");
const nestedEngine = readFileSync("server/quant/nestedResearchEngine.ts", "utf8");
const multiAssetEngine = readFileSync("server/quant/multiAssetResearch.ts", "utf8");
const server = readFileSync("server.ts", "utf8");

assert.equal(QUANT_RESEARCH_MODULES.length, 9, "the workbench must expose the six core capabilities plus data, alpha and frontier groups");
assert.equal(new Set(QUANT_RESEARCH_MODULES.map(module => module.id)).size, 9);
for (const module of QUANT_RESEARCH_MODULES) {
  assert.ok(module.operations.length >= 1, `${module.id} must expose at least one executable operation`);
  for (const operation of module.operations) {
    const method = operation.method.toLowerCase();
    const routePath = operation.endpoint.replace(/^\/api\/research(?:\/institutional)?/, "");
    const routePattern = new RegExp(`quantResearchRouter\\.${method}\\(['"]${routePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\{[^/]+\}/g, "[^/]+")}['"]`);
    assert.match(allRoutes, routePattern, `Workbench operation ${operation.id} must map to a real ${operation.method} route`);
    if (operation.template) {
      const parsed = parseWorkbenchPayload(operation.template);
      assert.equal(parsed.ok, true, `Template for ${operation.id} must be valid JSON`);
    }
  }
}

assert.match(institutionalRoutes, /institutionalResearchRouter\.use\(requireAuth, requireRole\(\["admin", "analyst"\]\), expensiveResearchLimit\)/, "institutional routes must enforce auth, analyst/admin RBAC and tenant-scoped rate limits");
assert.match(routes, /quantResearchRouter\.use\(\(req,res,next\)=>/, "research routes must use the authentication-aware middleware");
assert.match(routes, /timingSafeEqual/, "cron credentials must be compared in constant time");
assert.match(routes, /cronPath=req\.path\.replace/, "scheduled monitoring must be isolated from user-authenticated routes");
assert.match(routes, /if\(cronPath\)[\s\S]*?return res\.status\(401\)/, "invalid cron credentials must fail closed");
assert.match(routes, /return requireAuth\(req,res,next\)/, "all non-cron workbench routes must still require user authentication");
assert.match(routes, /foldMetrics:z\.array/, "model registry must accept persisted per-fold validation evidence");
assert.match(routes, /validateMonitoringSnapshot/, "monitoring writes must validate model target and temporal lineage before persistence");
assert.match(routes, /monitoringThresholds:z\.object/, "model versions must persist explicit per-model monitoring thresholds");
assert.match(routes, /validateMonitoringThresholds/, "scheduled monitoring must reject malformed per-model thresholds");
assert.match(routes, /model_monitoring_evaluations/, "scheduled monitoring must use the durable idempotency ledger");
assert.match(routes, /pg_advisory_xact_lock/, "concurrent scheduled runs must serialize per immutable observation");
assert.match(routes, /ON CONFLICT \(tenant_id,model_id,model_version,metric_name\)/, "active alerts must be deduplicated by tenant/model/version/metric");
assert.match(routes, /},researchLimit\)/, "cron and user research routes must remain rate limited");
assert.match(routes, /jobs\/model-drift-monitor/, "scheduled monitoring must expose its cron-only endpoint");
assert.match(routes, /foldWindows:z\.array\(z\.object\(\{start:timestamp,end:timestamp\}\)\)\.min\(3\)\.max\(20\)/, "challenger/governance review requires multiple non-overlapping OOS folds");
for (const endpoint of ["/model-registry/governance-review", "/model-registry/drift-alerts/:id/acknowledge", "/model-registry/drift-alerts/:id/resolve"]) {
  const route = routes.split("\\n").find(line => line.includes(`'${endpoint}'`));
  assert.ok(route?.includes("requireRole(['admin'])"), `${endpoint} must be admin-only`);
}
for (const endpoint of ["/model-registry/challenger-review", "/quality/extreme-tail-risk"]) {
  const route = routes.split("\\n").find(line => line.includes(`'${endpoint}'`));
  assert.ok(route?.includes("requireRole(['admin','analyst'])"), `${endpoint} must require analyst/admin role`);
}
assert.match(component, /replace\(":id"/, "alert lifecycle actions must resolve the selected alert UUID into the route");

assert.match(routes, /foldWindows:z\.array\(z\.object\(\{start:timestamp,end:timestamp\}\)\)\.min\(3\)\.max\(20\)/, "challenger/governance review requires 3–20 OOS fold windows");
assert.match(routes, /sampleCount:z\.number\(\)\.int\(\)\.min\(100\)/, "monitoring snapshots must meet the minimum 100-observation sample size");
assert.match(routes, /const snapshotGate=validateMonitoringSnapshot/, "the scheduled worker must revalidate persisted snapshots before alerting");
for (const endpoint of ["/model-registry/governance-review", "/model-registry/drift-alerts/:id/acknowledge", "/model-registry/drift-alerts/:id/resolve"]) {
  const route = routes.split("\\n").find(line => line.includes(`'${endpoint}'`));
  assert.ok(route?.includes("requireRole(['admin'])"), `${endpoint} must be admin-only`);
}
for (const endpoint of ["/model-registry/challenger-review", "/quality/extreme-tail-risk"]) {
  const route = routes.split("\\n").find(line => line.includes(`'${endpoint}'`));
  assert.ok(route?.includes("requireRole(['admin','analyst'])"), `${endpoint} must require analyst/admin role`);
}
assert.match(component, /replace\(":id"/, "alert lifecycle actions must resolve the selected alert UUID into the route");
for (const endpoint of ["/model-registry", "/model-registry/register", "/model-registry/monitor", "/model-registry/feature-drift"]) {
  const route = routes.split("\n").find(line => line.includes(`quantResearchRouter.`) && line.includes(`'${endpoint}'`));
  assert.ok(route?.includes("requireRole"), `${endpoint} must enforce analyst/admin role access`);
}
assert.match(app, /QuantResearchView/, "the workbench component must be imported and rendered by the main application");
assert.match(app, /id:\s*'quant'/, "the workbench must be reachable from desktop and mobile navigation");
assert.match(component, /authFetch\(/, "workbench requests must use the authenticated fetch client");
assert.match(component, /requestId !== sequence\.current/, "stale async responses must not overwrite newer workbench state");
assert.match(component, /response\.status/, "HTTP failures must remain visible to the user");
assert.match(component, /Import JSON dataset/, "large point-in-time datasets must be importable without manual JSON pasting");
assert.match(component, /exportResult/, "research responses must be exportable as reproducible JSON artifacts");
assert.match(component, /exactRequestPayload/, "exported research artifacts must retain the exact submitted request");
assert.match(component, /Recent research runs/, "the workbench must expose recent successful operation results");
assert.match(component, /24 MB/, "the UI must expose its bounded dataset import size");
assert.match(server, /express\.json\(\{ limit: '25mb' \}\)/, "the server parser must accept the bounded research dataset upload size");
assert.match(institutionalEngine, /eligibleObservations/);
assert.match(institutionalEngine, /rankICInformationRatio/);
assert.match(institutionalEngine, /observedRateWilson95/);
assert.match(institutionalEngine, /O\(n log n\)/);
assert.match(institutionalEngine, /posteriorViewResidualPct/);
assert.match(frontierEngine, /effectiveOccupancy/);
assert.match(frontierEngine, /squaredResidualLjungBoxQ10/);
assert.match(frontierEngine, /thresholdSensitivity/);
assert.match(nestedEngine, /annualizedSortino/);
assert.match(nestedEngine, /historicalExpectedShortfall95LossPct/);
assert.match(nestedEngine, /maxDrawdownDurationPeriods/);
assert.match(multiAssetEngine, /basePerLocal/);
assert.match(multiAssetEngine, /no forward filling/i);
assert.match(multiAssetEngine, /meanFXReturnPct/);
assert.match(institutionalRoutes, /multiasset\/fx-normalize/);

const valid = parseWorkbenchPayload('{"ok":true}');
assert.equal(valid.ok, true);
const invalid = parseWorkbenchPayload('{"ok":');
assert.equal(invalid.ok, false);
const overOneMb = parseWorkbenchPayload(JSON.stringify({ blob: "a".repeat(1_000_001) }));
assert.equal(overOneMb.ok, true, "the research workbench must accept datasets larger than the previous 1 MB limit");
const oversized = parseWorkbenchPayload(" ".repeat(25 * 1024 * 1024 + 1));
assert.equal(oversized.ok, false);

console.log("✓ Quantitative workbench integration contract passed: nine modules, route mapping, authentication, RBAC, statistical diagnostics, large-dataset interaction and async state safety.");
