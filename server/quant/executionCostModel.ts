/**
 * Shared research-simulation execution primitives.
 *
 * Inspired by LEAN's separation of fill, fee and slippage models. This is an
 * independently implemented cost/capacity estimator, not a broker adapter or
 * order-routing system. Inputs are assumptions supplied by the research caller.
 */
export interface OrderCapacityInput {
  orderNotional: number;
  averageDailyDollarVolume: number;
  maxParticipationPct: number;
}
export interface OrderCapacityEstimate {
  requestedNotional: number;
  maximumDailyFillNotional: number;
  estimatedOneDayFillNotional: number;
  estimatedUnfilledNotional: number;
  oneDayFillRatioPct: number;
  estimatedLiquidationDays: number;
  assumedParticipationPct: number;
}
export interface ExecutionCostInput {
  filledNotional: number;
  quotedSpreadBps?: number;
  commissionBpsPerSide?: number;
  fixedSlippageBps?: number;
  dailyVolatilityDecimal?: number;
  participationRate?: number;
  impactCoefficient?: number;
}
export interface ExecutionCostEstimate {
  filledNotional: number;
  spreadCostBps: number;
  commissionCostBps: number;
  fixedSlippageCostBps: number;
  marketImpactCostBps: number;
  totalOneWayCostBps: number;
  estimatedOneWayCost: number;
  components: {
    spreadConvention: string;
    impactConvention: string;
  };
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function bounded(value: number, minimum: number, maximum: number, label: string) {
  if (!finite(value) || value < minimum || value > maximum) throw new Error(label + ' is outside the supported finite range.');
}

export function estimateOrderCapacity(input: OrderCapacityInput): OrderCapacityEstimate {
  bounded(input.orderNotional, 0, 1e15, 'orderNotional');
  bounded(input.averageDailyDollarVolume, Number.MIN_VALUE, 1e18, 'averageDailyDollarVolume');
  bounded(input.maxParticipationPct, Number.MIN_VALUE, 50, 'maxParticipationPct');
  if (input.orderNotional <= 0) throw new Error('orderNotional must be positive.');
  const participation = input.maxParticipationPct / 100;
  const maximumDailyFillNotional = input.averageDailyDollarVolume * participation;
  const estimatedOneDayFillNotional = Math.min(input.orderNotional, maximumDailyFillNotional);
  const estimatedUnfilledNotional = Math.max(0, input.orderNotional - estimatedOneDayFillNotional);
  const estimatedLiquidationDays = input.orderNotional / maximumDailyFillNotional;
  const values = [maximumDailyFillNotional, estimatedOneDayFillNotional, estimatedUnfilledNotional, estimatedLiquidationDays];
  if (!values.every(finite)) throw new Error('Order capacity calculation overflowed.');
  return {
    requestedNotional: input.orderNotional, maximumDailyFillNotional, estimatedOneDayFillNotional,
    estimatedUnfilledNotional, oneDayFillRatioPct: estimatedOneDayFillNotional / input.orderNotional * 100,
    estimatedLiquidationDays, assumedParticipationPct: input.maxParticipationPct,
  };
}

export function estimateSquareRootImpactBps(
  dailyVolatilityDecimal: number, participationRate: number, impactCoefficient = 0.75,
): number {
  bounded(dailyVolatilityDecimal, 0, 1, 'dailyVolatilityDecimal');
  // Participation is a fraction (0.10 = 10%), not a percentage.
  bounded(participationRate, 0, 0.5, 'participationRate');
  bounded(impactCoefficient, 0, 3, 'impactCoefficient');
  const impactBps = impactCoefficient * dailyVolatilityDecimal * Math.sqrt(participationRate) * 10000;
  if (!finite(impactBps)) throw new Error('Market impact estimate overflowed.');
  return impactBps;
}

export function estimateExecutionCost(input: ExecutionCostInput): ExecutionCostEstimate {
  bounded(input.filledNotional, Number.MIN_VALUE, 1e15, 'filledNotional');
  const spread = input.quotedSpreadBps ?? 0;
  const commission = input.commissionBpsPerSide ?? 0;
  const slippage = input.fixedSlippageBps ?? 0;
  const volatility = input.dailyVolatilityDecimal ?? 0;
  const participation = input.participationRate ?? 0;
  const coefficient = input.impactCoefficient ?? 0.75;
  bounded(spread, 0, 10000, 'quotedSpreadBps');
  bounded(commission, 0, 10000, 'commissionBpsPerSide');
  bounded(slippage, 0, 10000, 'fixedSlippageBps');
  const spreadCostBps = spread / 2;
  const marketImpactCostBps = estimateSquareRootImpactBps(volatility, participation, coefficient);
  const totalOneWayCostBps = spreadCostBps + commission + slippage + marketImpactCostBps;
  const estimatedOneWayCost = input.filledNotional * totalOneWayCostBps / 10000;
  if (![totalOneWayCostBps, estimatedOneWayCost].every(finite)) throw new Error('Execution cost estimate overflowed.');
  return {
    filledNotional: input.filledNotional, spreadCostBps, commissionCostBps: commission,
    fixedSlippageCostBps: slippage, marketImpactCostBps, totalOneWayCostBps, estimatedOneWayCost,
    components: {
      spreadConvention: 'Half of the quoted bid-ask spread per one-way fill.',
      impactConvention: 'Coefficient × daily volatility (decimal) × sqrt(order participation as a fraction) × 10,000 bps.',
    },
  };
}


export interface MultiDayLiquidationInput {
  orderNotional: number;
  averageDailyDollarVolume: number;
  maxParticipationPct: number;
  dailyVolatilityDecimal: number;
  commissionBpsPerSide: number;
  fixedSlippageBpsPerSide: number;
  impactCoefficient?: number;
}
export interface MultiDayLiquidationEstimate {
  requestedNotional: number;
  estimatedLiquidationDays: number;
  estimatedLiquidationSessions: number;
  maximumDailyFillNotional: number;
  estimatedOneWayCost: number;
  estimatedOneWayCostBps: number;
  pricePathAssumption: string;
}

/** Capacity-constrained terminal liquidation with static price/volatility across the estimated sessions. */
export function estimateMultiDayLiquidationCost(input: MultiDayLiquidationInput): MultiDayLiquidationEstimate {
  const capacity = estimateOrderCapacity({
    orderNotional: input.orderNotional,
    averageDailyDollarVolume: input.averageDailyDollarVolume,
    maxParticipationPct: input.maxParticipationPct,
  });
  bounded(input.dailyVolatilityDecimal, 0, 1, 'dailyVolatilityDecimal');
  const impactCoefficient = input.impactCoefficient ?? 0.75;
  bounded(impactCoefficient, 0, 3, 'impactCoefficient');
  const baseCostBps = estimateFixedFrictionBps(input.commissionBpsPerSide, input.fixedSlippageBpsPerSide);
  if (!finite(capacity.estimatedLiquidationDays) || capacity.estimatedLiquidationDays > 10_000) {
    throw new Error('Terminal liquidation exceeds the 10,000-session capacity limit.');
  }
  const dailyCapacity = capacity.maximumDailyFillNotional;
  const ratio = input.orderNotional / dailyCapacity;
  let fullSessions = Math.floor(ratio + 1e-12);
  let remainder = input.orderNotional - fullSessions * dailyCapacity;
  const tolerance = Math.max(1e-8, input.orderNotional * 1e-12);
  if (remainder <= tolerance) remainder = 0;
  else if (dailyCapacity - remainder <= tolerance) {
    fullSessions += 1;
    remainder = 0;
  }
  const fullDayParticipation = input.maxParticipationPct / 100;
  const fullDayImpactBps = estimateSquareRootImpactBps(input.dailyVolatilityDecimal, fullDayParticipation, impactCoefficient);
  let cost = fullSessions * dailyCapacity * (baseCostBps + fullDayImpactBps) / 10_000;
  if (remainder > 0) {
    const partialParticipation = remainder / input.averageDailyDollarVolume;
    const partialImpactBps = estimateSquareRootImpactBps(input.dailyVolatilityDecimal, partialParticipation, impactCoefficient);
    cost += remainder * (baseCostBps + partialImpactBps) / 10_000;
  }
  if (!finite(cost) || cost < 0) throw new Error('Terminal liquidation cost overflowed.');
  const sessions = Math.max(1, Math.ceil(capacity.estimatedLiquidationDays - 1e-12));
  return {
    requestedNotional: input.orderNotional,
    estimatedLiquidationDays: capacity.estimatedLiquidationDays,
    estimatedLiquidationSessions: sessions,
    maximumDailyFillNotional: dailyCapacity,
    estimatedOneWayCost: cost,
    estimatedOneWayCostBps: cost / input.orderNotional * 10_000,
    pricePathAssumption: 'Static price and volatility during capacity-constrained liquidation; all estimated costs are charged at the fold boundary.',
  };
}

export function estimateFixedFrictionBps(commissionOrTransactionCostBpsPerSide: number, fixedSlippageBpsPerSide: number): number {
  bounded(commissionOrTransactionCostBpsPerSide, 0, 10000, 'commissionOrTransactionCostBpsPerSide');
  bounded(fixedSlippageBpsPerSide, 0, 10000, 'fixedSlippageBpsPerSide');
  return commissionOrTransactionCostBpsPerSide + fixedSlippageBpsPerSide;
}
