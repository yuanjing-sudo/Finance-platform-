import type { PortfolioAnalytics, PortfolioPosition, TradeJournalEntry, SecurityProfile } from '../../src/types/terminal.ts';
import { getSecurityByTicker } from './quantEngine.ts';

function dailyReturns(closes: number[]): number[] {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    rets.push((closes[i] - closes[i - 1]) / Math.max(0.01, closes[i - 1]));
  }
  return rets;
}

function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 5) return 0;
  const xa = a.slice(-n);
  const xb = b.slice(-n);
  const ma = xa.reduce((s, v) => s + v, 0) / n;
  const mb = xb.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = xa[i] - ma;
    const y = xb[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const denom = Math.sqrt(da * db);
  return denom === 0 ? 0 : Number((num / denom).toFixed(2));
}

export interface RawPositionState {
  id: string;
  ticker: string;
  shares: number;
  avgEntry: number;
  stopLevel: number;
  strategyTag: string;
}


function historicalNavRisk(cash: number, positions: RawPositionState[]) {
  const series = positions.map((position) => {
    const security = getSecurityByTicker(position.ticker);
    if (!security || position.shares <= 0) return null;
    const prices = new Map(security.bars.map((bar) => [bar.time, bar.close]));
    return { shares: position.shares, prices };
  }).filter((item): item is { shares: number; prices: Map<string, number> } => item !== null);
  if (series.length === 0) return { annualizedVolPct: 0, maxDrawdownPct: 0, sharpe: 0, observations: 0 };
  let dates = [...series[0].prices.keys()];
  for (const item of series.slice(1)) {
    const available = new Set(item.prices.keys());
    dates = dates.filter((date) => available.has(date));
  }
  dates.sort();
  dates = dates.slice(-253);
  if (dates.length < 21) return { annualizedVolPct: 0, maxDrawdownPct: 0, sharpe: 0, observations: dates.length, insufficient: true };
  const nav = dates.map((date) => cash + series.reduce((sum, item) => sum + item.shares * (item.prices.get(date) ?? 0), 0));
  const returns = nav.slice(1).map((value, index) => value / nav[index] - 1).filter(Number.isFinite);
  if (returns.length < 20) return { annualizedVolPct: 0, maxDrawdownPct: 0, sharpe: 0, observations: returns.length, insufficient: true };
  const avg = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (returns.length - 1);
  const dailyVol = Math.sqrt(Math.max(0, variance));
  let peak = nav[0], maxDrawdown = 0;
  for (const value of nav) { peak = Math.max(peak, value); if (peak > 0) maxDrawdown = Math.min(maxDrawdown, value / peak - 1); }
  const dailyRiskFree = Math.pow(1.04, 1 / 252) - 1;
  const sharpe = dailyVol > 0 ? ((avg - dailyRiskFree) / dailyVol) * Math.sqrt(252) : 0;
  return { annualizedVolPct: dailyVol * Math.sqrt(252) * 100, maxDrawdownPct: maxDrawdown * 100, sharpe, observations: returns.length };
}

export function computePortfolioAnalytics(
  cash: number,
  rawPositions: RawPositionState[],
  journal: TradeJournalEntry[]
): PortfolioAnalytics {
  const realizedPnl = Number(journal.reduce((s, t) => s + t.realizedPnl, 0).toFixed(2));

  let equityValue = 0;
  let totalCost = 0;
  let weightedBeta = 0;

  const built: PortfolioPosition[] = [];
  for (const rp of rawPositions) {
    const sec = getSecurityByTicker(rp.ticker);
    if (!sec || rp.shares <= 0) continue;
    const marketValue = rp.shares * sec.price;
    const costBasis = rp.shares * rp.avgEntry;
    equityValue += marketValue;
    totalCost += costBasis;
    const unrealizedPnl = marketValue - costBasis;
    const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;
    const maxLossToStop = Math.max(0, (sec.price - rp.stopLevel) * rp.shares);
    const targetBase = sec.setup.targetZoneLow;
    const targetBull = sec.setup.targetZoneHigh;
    const targetBear = rp.stopLevel;
    const riskPerShare = Math.max(0.5, sec.price - rp.stopLevel);
    const rr = Number(((targetBase - sec.price) / riskPerShare).toFixed(2));
    const nextCat = sec.catalysts[0];

    built.push({
      id: rp.id,
      ticker: sec.ticker,
      company: sec.company,
      sector: sec.sector,
      theme: sec.themeTags[0] || sec.sector,
      shares: rp.shares,
      avgEntry: rp.avgEntry,
      currentPrice: sec.price,
      stopLevel: rp.stopLevel,
      targetBase,
      targetBull,
      targetBear,
      marketValue: Number(marketValue.toFixed(2)),
      costBasis: Number(costBasis.toFixed(2)),
      unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
      unrealizedPnlPct: Number(unrealizedPnlPct.toFixed(2)),
      weightPct: 0,
      riskContributionPct: 0,
      maxLossToStop: Number(maxLossToStop.toFixed(2)),
      riskReward: rr,
      beta: sec.beta,
      nextCatalyst: nextCat ? { title: nextCat.title, date: nextCat.date, daysAway: nextCat.daysAway } : undefined,
      strategyTag: rp.strategyTag,
    });
  }

  const totalAccountValue = equityValue + cash;
  const totalRiskDollars = built.reduce((s, p) => s + p.maxLossToStop, 0);

  for (const p of built) {
    p.weightPct = totalAccountValue > 0 ? Number(((p.marketValue / totalAccountValue) * 100).toFixed(1)) : 0;
    p.riskContributionPct = totalRiskDollars > 0 ? Number(((p.maxLossToStop / totalRiskDollars) * 100).toFixed(1)) : 0;
    weightedBeta += (p.marketValue / Math.max(1, equityValue)) * p.beta;
  }

  const unrealizedPnl = Number(built.reduce((s, p) => s + p.unrealizedPnl, 0).toFixed(2));
  const totalPnl = Number((unrealizedPnl + realizedPnl).toFixed(2));
  const startingCapital = Math.max(1, totalAccountValue - totalPnl);
  const totalPnlPct = Number(((totalPnl / startingCapital) * 100).toFixed(2));

  // Sector & Market-Cap exposure
  const sectorMap = new Map<string, { weight: number; pnl: number }>();
  const capMap = new Map<string, number>();
  const themeMap = new Map<string, { tickers: string[]; weight: number }>();

  for (const p of built) {
    const sec = getSecurityByTicker(p.ticker);
    if (!sec) continue;
    const sEntry = sectorMap.get(sec.sector) ?? { weight: 0, pnl: 0 };
    sEntry.weight += p.weightPct;
    sEntry.pnl += p.unrealizedPnl;
    sectorMap.set(sec.sector, sEntry);

    capMap.set(sec.marketCapTier, (capMap.get(sec.marketCapTier) ?? 0) + p.weightPct);

    for (const tag of sec.themeTags) {
      const tEntry = themeMap.get(tag) ?? { tickers: [], weight: 0 };
      if (!tEntry.tickers.includes(p.ticker)) tEntry.tickers.push(p.ticker);
      tEntry.weight += p.weightPct;
      themeMap.set(tag, tEntry);
    }
  }

  const hiddenConcentrationAlerts: PortfolioAnalytics['hiddenConcentrationAlerts'] = [];
  for (const [theme, info] of themeMap.entries()) {
    if (info.tickers.length >= 2 && info.weight >= 32) {
      hiddenConcentrationAlerts.push({
        theme,
        tickers: info.tickers,
        combinedWeightPct: Number(info.weight.toFixed(1)),
        severity: info.weight >= 48 ? 'High' : 'Moderate',
        explanation: `Your portfolio appears diversified by ticker (${info.tickers.join(', ')}), yet ${info.weight.toFixed(1)}% of total equity shares common ${theme} factor exposure.`,
      });
    }
  }
  hiddenConcentrationAlerts.sort((a, b) => b.combinedWeightPct - a.combinedWeightPct);

  // Concentration HHI (0-10000)
  const concentrationHHI = Math.round(built.reduce((s, p) => s + p.weightPct ** 2, 0));

  // Correlation Matrix (60-day returns)
  const corrTickers = built.map((p) => p.ticker).slice(0, 8);
  const retsByTicker = corrTickers.map((t) => {
    const sec = getSecurityByTicker(t);
    return sec ? dailyReturns(sec.bars.slice(-61).map((b) => b.close)) : [];
  });
  const values = corrTickers.map((_, i) => corrTickers.map((__, j) => (i === j ? 1 : pearson(retsByTicker[i], retsByTicker[j]))));

  // Catalyst Concentration
  const catWindows = [
    { window: 'Next 14 Days', max: 14 },
    { window: '15–30 Days', max: 30 },
    { window: '31–60 Days', max: 60 },
  ];
  const catalystConcentration = catWindows.map((cw, idx) => {
    const min = idx === 0 ? 0 : catWindows[idx - 1].max + 1;
    const matched = built.filter((p) => p.nextCatalyst && p.nextCatalyst.daysAway >= min && p.nextCatalyst.daysAway <= cw.max);
    return {
      window: cw.window,
      count: matched.length,
      weightPct: Number(matched.reduce((s, p) => s + p.weightPct, 0).toFixed(1)),
      tickers: matched.map((p) => p.ticker),
    };
  });

  // Trade Journal Performance Stats
  const winners = journal.filter((t) => t.realizedPnl > 0);
  const losers = journal.filter((t) => t.realizedPnl <= 0);
  const avgWinner = winners.length ? winners.reduce((s, t) => s + t.realizedPnl, 0) / winners.length : 0;
  const avgLoser = losers.length ? Math.abs(losers.reduce((s, t) => s + t.realizedPnl, 0) / losers.length) : 0;
  const winRatePct = journal.length ? (winners.length / journal.length) * 100 : 0;
  const grossWin = winners.reduce((s, t) => s + t.realizedPnl, 0);
  const grossLoss = Math.abs(losers.reduce((s, t) => s + t.realizedPnl, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;
  const expectancy = journal.length ? journal.reduce((s, t) => s + t.realizedPnl, 0) / journal.length : 0;
  const avgHoldingDays = journal.length ? journal.reduce((s, t) => s + t.holdingDays, 0) / journal.length : 0;

  const groupStats = (keyFn: (t: TradeJournalEntry) => string) => {
    const map = new Map<string, { trades: number; wins: number; pnl: number }>();
    for (const t of journal) {
      const k = keyFn(t);
      const curr = map.get(k) ?? { trades: 0, wins: 0, pnl: 0 };
      curr.trades += 1;
      if (t.realizedPnl > 0) curr.wins += 1;
      curr.pnl += t.realizedPnl;
      map.set(k, curr);
    }
    return Array.from(map.entries()).map(([name, v]) => ({
      name,
      trades: v.trades,
      pnl: Number(v.pnl.toFixed(2)),
      winRate: Number(((v.wins / v.trades) * 100).toFixed(0)),
    }));
  };

  const byStrategy = groupStats((t) => t.strategyTag).sort((a, b) => b.pnl - a.pnl);
  const bySector = groupStats((t) => t.sector).sort((a, b) => b.pnl - a.pnl);

  const navRisk = historicalNavRisk(cash, rawPositions);
  const annualizedVolPct = Number(navRisk.annualizedVolPct.toFixed(2));
  const sharpeEstimate = Number(navRisk.sharpe.toFixed(3));
  const analyticsWarnings = navRisk.insufficient
    ? ['Fewer than 20 aligned daily portfolio NAV returns are available; volatility, Sharpe and drawdown are reported as zero rather than fabricated.']
    : navRisk.observations === 0
      ? ['No aligned historical price series is available for the current holdings.']
      : ['Portfolio risk metrics are computed from aligned historical position NAV and cash; data quality inherits the underlying security-bar source.'];

  const weighted = built.map((p) => {
    const security = getSecurityByTicker(p.ticker);
    return security ? { position: p, security, weight: equityValue > 0 ? p.marketValue / equityValue : 0 } : null;
  }).filter((item): item is { position: PortfolioPosition; security: SecurityProfile; weight: number } => item !== null);
  const weightedMean = (selector: (security: SecurityProfile) => number) =>
    weighted.reduce((sum, item) => sum + selector(item.security) * item.weight, 0);
  const clampScore = (value: number) => Math.max(0, Math.min(100, value));
  const aiExposurePct = weighted.reduce((sum, item) =>
    sum + (/(AI|Compute|Data Center|Semiconductor|Networking|Power Infrastructure)/i.test([item.security!.sector, ...item.security!.themeTags].join(' ')) ? item.position.weightPct : 0), 0);
  const factorExposure = [
    { factor: 'AI / Compute Theme Exposure', score: Number(clampScore(aiExposurePct).toFixed(1)), description: 'Measured percentage of portfolio equity allocated to securities tagged to AI, compute, data-centre, semiconductor, networking or power-infrastructure themes.' },
    { factor: 'Momentum (3M Relative Strength)', score: Number(clampScore(50 + weightedMean((security) => security.technicals.rs3m)).toFixed(1)), description: 'Weighted score derived from each holding’s three-month relative return versus SPY; 50 represents zero excess return.' },
    { factor: 'Fundamental Quality (ROIC Proxy)', score: Number(clampScore(50 + weightedMean((security) => security.fundamentals.roic) * 1.25).toFixed(1)), description: 'Weighted score derived from reported/reference ROIC; input freshness and provenance follow the fundamentals feed.' },
    { factor: 'Valuation / Duration Sensitivity Proxy', score: Number(clampScore(weightedMean((security) => security.fundamentals.forwardPE > 0 ? security.fundamentals.forwardPE / 60 * 100 : security.fundamentals.evRevenue / 40 * 100)).toFixed(1)), description: 'Weighted valuation-multiple proxy; this is not a fitted interest-rate beta or a causal duration estimate.' },
  ];

  return {
    cash: Number(cash.toFixed(2)),
    equityValue: Number(equityValue.toFixed(2)),
    totalAccountValue: Number(totalAccountValue.toFixed(2)),
    realizedPnl,
    unrealizedPnl,
    totalPnl,
    totalPnlPct,
    portfolioBeta: Number(weightedBeta.toFixed(2)),
    annualizedVolPct,
    maxDrawdownPct: Number(navRisk.maxDrawdownPct.toFixed(2)),
    sharpeEstimate,
    concentrationHHI,
    hiddenConcentrationAlerts,
    sectorExposure: Array.from(sectorMap.entries()).map(([name, v]) => ({
      name,
      weightPct: Number(v.weight.toFixed(1)),
      pnl: Number(v.pnl.toFixed(2)),
    })),
    marketCapExposure: Array.from(capMap.entries()).map(([name, weightPct]) => ({
      name,
      weightPct: Number(weightPct.toFixed(1)),
    })),
    factorExposure,
    catalystConcentration,
    correlationMatrix: { tickers: corrTickers, values },
    positions: built.sort((a, b) => b.weightPct - a.weightPct),
    analyticsWarnings,
    tradeStats: {
      totalTrades: journal.length,
      winRatePct: Number(winRatePct.toFixed(1)),
      avgWinner: Number(avgWinner.toFixed(2)),
      avgLoser: Number(avgLoser.toFixed(2)),
      profitFactor: Number(profitFactor.toFixed(2)),
      expectancy: Number(expectancy.toFixed(2)),
      avgHoldingDays: Number(avgHoldingDays.toFixed(1)),
      bestStrategy: byStrategy[0]?.name ?? 'N/A',
      worstStrategy: byStrategy[byStrategy.length - 1]?.name ?? 'N/A',
      byStrategy,
      bySector,
    },
  };
}
