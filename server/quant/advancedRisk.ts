export interface RegimeReturnObservation {
  time: string;
  value: number;
  regime: string;
}

export interface LiquidityPositionInput {
  symbol: string;
  currency: string;
  marketValue: number;
  averageDailyDollarVolume: number;
  dailyVolatilityPct: number;
  quotedSpreadBps: number;
  maxParticipationPct: number;
  stressedGapPct: number;
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
function strictTimestamp(value: string): number {
  const pattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
  if (typeof value !== "string" || !pattern.test(value)) throw new Error("Regime observation time must be timezone-qualified ISO-8601.");
  const time = Date.parse(value), datePart = value.slice(0, 10), dateMs = Date.parse(datePart + "T00:00:00.000Z");
  const offset = value.match(/[+-](\d{2}):(\d{2})$/);
  if (!Number.isFinite(time) || !Number.isFinite(dateMs) ||
      new Date(dateMs).toISOString().slice(0, 10) !== datePart ||
      (offset && Number(offset[1]) === 14 && Number(offset[2]) !== 0)) throw new Error("Regime observation time is invalid.");
  return time;
}
const quantile = (sorted: number[], p: number): number => {
  const k = (sorted.length - 1) * p;
  const lo = Math.floor(k);
  const hi = Math.ceil(k);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (k - lo);
};

/**
 * Empirical one-period loss distributions conditional on caller-supplied,
 * timestamped regime labels. Does not concatenate disjoint regimes into a
 * synthetic return path or fit an uncalibrated parametric tail distribution.
 */
export function calculateRegimeConditionalTailRisk(
  observations: RegimeReturnObservation[],
  confidenceLevels: number[] = [0.95, 0.99],
  minimumRegimeObservations = 30,
) {
  if (!Array.isArray(observations) || observations.length < 60 || observations.length > 100000 ||
      !Number.isInteger(minimumRegimeObservations) || minimumRegimeObservations < 20 ||
      minimumRegimeObservations > 1000 || !Array.isArray(confidenceLevels) || confidenceLevels.length < 1 || confidenceLevels.length > 3 ||
      confidenceLevels.some(x => !finite(x) || x <= 0.5 || x >= 1) ||
      new Set(confidenceLevels).size !== confidenceLevels.length) {
    throw new Error("Invalid regime-conditioned tail-risk inputs.");
  }
  if (observations.some(x => !x || typeof x.time !== "string" || typeof x.regime !== "string" || !x.regime.trim() || x.regime.length > 80)) {
    throw new Error("Regime observations require non-empty regime labels of at most 80 characters.");
  }
  const rows = observations.map(x => ({
    time: strictTimestamp(x.time),
    value: x.value,
    regime: typeof x.regime === "string" ? x.regime.trim() : "",
  }));
  if (rows.some(x => !Number.isFinite(x.time) || !finite(x.value) || x.value <= -1 || !x.regime) ||
      rows.some((x, i) => i > 0 && x.time <= rows[i - 1].time)) {
    throw new Error("Regime observations must be finite, uniquely chronological and labelled.");
  }
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    const bucket = groups.get(row.regime) ?? [];
    bucket.push(-row.value);
    groups.set(row.regime, bucket);
  }
  const regimes = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([regime, losses]) => {
    const sorted = [...losses].sort((a, b) => a - b);
    if (sorted.length < minimumRegimeObservations) {
      return {
        regime, observations: sorted.length, status: "INSUFFICIENT_SAMPLE" as const,
        varAndExpectedShortfall: [], maximumObservedLossPct: sorted.reduce((maximum, loss) => Math.max(maximum, loss), 0) * 100,
      };
    }
    return {
      regime,
      observations: sorted.length,
      status: "AVAILABLE" as const,
      varAndExpectedShortfall: confidenceLevels.map(confidence => {
        const varLoss = quantile(sorted, confidence);
        const tail = sorted.filter(loss => loss >= varLoss);
        return {
          confidence,
          empiricalVaRLossPct: Math.max(0, varLoss) * 100,
          empiricalExpectedShortfallLossPct: Math.max(0, tail.reduce((s, x) => s + x, 0) / tail.length) * 100,
          tailObservationCount: tail.length,
        };
      }),
      maximumObservedLossPct: Math.max(0, ...sorted) * 100,
    };
  });
  return {
    observations: rows.length,
    regimeCount: regimes.length,
    regimes,
    warnings: [
      "Regime labels are caller-supplied; this function does not infer regimes or validate their point-in-time availability.",
      "Conditional empirical tails are descriptive and sample-limited; they are not EVT forecasts or guarantees.",
      "Disjoint regime observations are never compounded as a continuous path.",
    ],
  };
}

/**
 * Transparent liquidation-capacity and cost diagnostic using user-supplied ADV,
 * daily volatility, quoted spread and participation assumptions. Square-root
 * impact is a stylised approximation, not an execution-cost calibration.
 */
export function calculateLiquidityRisk(
  positions: LiquidityPositionInput[],
  impactCoefficient = 0.75,
) {
  if (!Array.isArray(positions) || positions.length < 1 || positions.length > 100 ||
      positions.some(x => !x || typeof x.symbol !== "string") ||
      new Set(positions.map(x => x.symbol.trim().toUpperCase())).size !== positions.length ||
      !finite(impactCoefficient) || impactCoefficient <= 0 || impactCoefficient > 3) {
    throw new Error("Invalid liquidity-risk configuration.");
  }
  for (const p of positions) {
    if (!p.symbol.trim() || !/^[A-Z]{3}$/.test(p.currency) || !finite(p.marketValue) || p.marketValue <= 0 ||
        !finite(p.averageDailyDollarVolume) || p.averageDailyDollarVolume <= 0 ||
        !finite(p.dailyVolatilityPct) || p.dailyVolatilityPct < 0 || p.dailyVolatilityPct > 100 ||
        !finite(p.quotedSpreadBps) || p.quotedSpreadBps < 0 || p.quotedSpreadBps > 10000 ||
        !finite(p.maxParticipationPct) || p.maxParticipationPct <= 0 || p.maxParticipationPct > 50 ||
        !finite(p.stressedGapPct) || p.stressedGapPct < 0 || p.stressedGapPct > 100) {
      throw new Error("Liquidity positions require positive market value/ADV and bounded finite market assumptions.");
    }
  }
  const currencies = [...new Set(positions.map(p => p.currency))];
  if (currencies.length !== 1) throw new Error('All liquidity positions must use the same reporting currency.');
  const items = positions.map(p => {
    const participation = p.maxParticipationPct / 100;
    const advShare = p.marketValue / p.averageDailyDollarVolume;
    const liquidationDays = advShare / participation;
    const halfSpreadBps = p.quotedSpreadBps / 2;
    const squareRootImpactBps = impactCoefficient * (p.dailyVolatilityPct / 100) * Math.sqrt(participation) * 10000;
    const estimatedOneWayCostBps = halfSpreadBps + squareRootImpactBps;
    return {
      symbol: p.symbol,
      currency: p.currency,
      marketValue: p.marketValue,
      advMultiple: advShare,
      maxParticipationPct: p.maxParticipationPct,
      estimatedLiquidationDays: liquidationDays,
      halfSpreadCostBps: halfSpreadBps,
      squareRootImpactCostBps: squareRootImpactBps,
      estimatedOneWayCostBps,
      estimatedOneWayCost: p.marketValue * estimatedOneWayCostBps / 10000,
      stressedGapLossPct: p.stressedGapPct,
      stressedGapLoss: p.marketValue * p.stressedGapPct / 100,
      flags: [
        ...(liquidationDays > 5 ? ["LIQUIDATION_OVER_5_DAYS"] : []),
        ...(p.quotedSpreadBps > 100 ? ["WIDE_SPREAD_OVER_100_BPS"] : []),
        ...(p.dailyVolatilityPct > 10 ? ["DAILY_VOLATILITY_OVER_10_PCT"] : []),
      ],
    };
  });
  if (items.some(x => ![x.advMultiple,x.estimatedLiquidationDays,x.estimatedOneWayCostBps,x.estimatedOneWayCost,x.stressedGapLoss].every(finite))) {
    throw new Error('Liquidity assumptions overflow the supported numeric range.');
  }
  const grossMarketValue = items.reduce((s, x) => s + x.marketValue, 0);
  const totalEstimatedCost = items.reduce((s, x) => s + x.estimatedOneWayCost, 0);
  const totalGapLoss = items.reduce((s, x) => s + x.stressedGapLoss, 0);
  if (![grossMarketValue,totalEstimatedCost,totalGapLoss].every(finite)) throw new Error('Portfolio liquidity aggregates overflow the supported numeric range.');
  return {
    positions: items,
    portfolio: {
      currency: currencies[0],
      grossMarketValue,
      totalEstimatedOneWayCost: totalEstimatedCost,
      estimatedOneWayCostPct: grossMarketValue ? totalEstimatedCost / grossMarketValue * 100 : 0,
      totalStressedGapLoss: totalGapLoss,
      stressedGapLossPct: grossMarketValue ? totalGapLoss / grossMarketValue * 100 : 0,
      maximumEstimatedLiquidationDays: Math.max(...items.map(x => x.estimatedLiquidationDays)),
      illiquidPositionCount: items.filter(x => x.estimatedLiquidationDays > 5).length,
    },
    assumptions: {
      impactModel: "Square-root: coefficient × daily volatility × sqrt(order participation)",
      impactCoefficient,
      costScope: "Estimated one-way spread plus market-impact cost; excludes commissions, taxes, borrow, funding and intraday path.",
    },
    warnings: [
      "ADV, spread, volatility, participation and gap assumptions are user-supplied and are not independently verified.",
      "Square-root market impact is a stylised approximation; real costs depend on order schedule, venue, volatility, order-book depth and market state.",
      "Liquidation days assume stable ADV and constant participation; they do not model halts, price limits or correlated liquidation.",
    ],
  };
}
