import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { QUANT_RESEARCH_MODULES, parseWorkbenchPayload } from "../src/lib/quantResearchWorkbench.ts";

const routes = readFileSync("server/routes/quantResearchRoutes.ts", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const component = readFileSync("src/components/QuantResearchView.tsx", "utf8");

assert.equal(QUANT_RESEARCH_MODULES.length, 6, "the workbench must expose all six requested capability groups");
assert.equal(new Set(QUANT_RESEARCH_MODULES.map(module => module.id)).size, 6);
for (const module of QUANT_RESEARCH_MODULES) {
  assert.ok(module.operations.length >= 1, `${module.id} must expose at least one executable operation`);
  for (const operation of module.operations) {
    const method = operation.method.toLowerCase();
    const routePath = operation.endpoint.replace(/^\/api\/research/, "");
    const routePattern = new RegExp(`quantResearchRouter\\.${method}\\(['"]${routePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\{[^/]+\}/g, "[^/]+")}['"]`);
    assert.match(routes, routePattern, `Workbench operation ${operation.id} must map to a real ${operation.method} route`);
    if (operation.template) {
      const parsed = parseWorkbenchPayload(operation.template);
      assert.equal(parsed.ok, true, `Template for ${operation.id} must be valid JSON`);
    }
  }
}

assert.match(routes, /quantResearchRouter\.use\(requireAuth,\s*researchLimit\)/, "all workbench routes must inherit authentication and rate limiting");
assert.match(routes, /foldMetrics:z\.array/, "model registry must accept persisted per-fold validation evidence");
assert.match(routes, /validateMonitoringSnapshot/, "monitoring writes must validate model target and temporal lineage before persistence");
for (const endpoint of ["/model-registry", "/model-registry/register", "/model-registry/monitor", "/model-registry/feature-drift"]) {
  const route = routes.split("\n").find(line => line.includes(`quantResearchRouter.`) && line.includes(`'${endpoint}'`));
  assert.ok(route?.includes("requireRole"), `${endpoint} must enforce analyst/admin role access`);
}
assert.match(app, /QuantResearchView/, "the workbench component must be imported and rendered by the main application");
assert.match(app, /id:\s*'quant'/, "the workbench must be reachable from desktop and mobile navigation");
assert.match(component, /authFetch\(/, "workbench requests must use the authenticated fetch client");
assert.match(component, /requestId !== sequence\.current/, "stale async responses must not overwrite newer workbench state");
assert.match(component, /response\.status/, "HTTP failures must remain visible to the user");

const valid = parseWorkbenchPayload('{"ok":true}');
assert.equal(valid.ok, true);
const invalid = parseWorkbenchPayload('{"ok":');
assert.equal(invalid.ok, false);
const oversized = parseWorkbenchPayload(" ".repeat(1_000_001));
assert.equal(oversized.ok, false);

console.log("✓ Quantitative workbench integration contract passed: six modules, route mapping, authentication, RBAC, JSON templates and async state safety.");
