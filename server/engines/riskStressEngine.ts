import type {
  MonteCarloPoint,
  PortfolioStressResponse,
  StressScenarioResult,
} from '../../src/types/terminal.ts';
import { SNAPSHOT_TIMESTAMP } from '../data/marketData.ts';
import { computePortfolioAnalytics, type RawPositionState } from './portfolioEngine.ts';
import { getSecurityByTicker } from './quantEngine.ts';
import type { TradeJournalEntry } from '../../src/types/terminal.ts';

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Box-Muller Gaussian normal sample
function sampleNormal(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

interface ScenarioDef {
  id: string;
  name: string;
  description: string;
  shockSummary: string;
  equityShockPct: number;
  sectorMultipliers: Record<string, number>;
}

const MACRO_SCENARIOS: ScenarioDef[] = [
  {
    id: 'ai-capex-digestion',
    name: 'AI Capex Digestion (-25%)',
    description: 'Hyperscalers pause incremental GPU/interconnect orders for two quarters while digesting installed capacity.',
    shockSummary: 'Semis -24%, AI Infra -20%, Power -14%, Healthcare +1%',
    equityShockPct: -9,
    sectorMultipliers: {
      Semiconductors: -24,
      'AI Infrastructure': -20,
      'Utilities & Power': -14,
      Software: -11,
      Cybersecurity: -9,
      'Defense & Aero': -4,
      Financials: -6,
      Healthcare: 1,
      'Consumer Staples': 2,
      'Energy (Trad.)': -5,
    },
  },
  {
    id: 'hot-cpi-rates',
    name: 'Hot CPI & 10Y +55 bps',
    description: 'Core CPI surprises upside, pushing 10-year Treasury yields above 4.70% and compressing long-duration growth multiples.',
    shockSummary: 'High-multiple Software/Semis -14%, Financials -2%, Staples -3%',
    equityShockPct: -7,
    sectorMultipliers: {
      Semiconductors: -13,
      'AI Infrastructure': -12,
      Software: -14,
      Cybersecurity: -12,
      'Utilities & Power': -9,
      'Defense & Aero': -5,
      Healthcare: -4,
      Financials: -2,
      'Consumer Staples': -3,
      'Energy (Trad.)': 4,
    },
  },
  {
    id: 'broad-risk-off',
    name: '2022-Style Bear Drawdown',
    description: 'Multi-quarter tightening cycle compresses broad equity valuations alongside rising implied volatility (VIX >34).',
    shockSummary: 'Beta-weighted broad drawdown (-15% to -32%)',
    equityShockPct: -18,
    sectorMultipliers: {
      Semiconductors: -26,
      'AI Infrastructure': -24,
      Software: -25,
      Cybersecurity: -22,
      'Utilities & Power': -11,
      'Defense & Aero': -7,
      Healthcare: -6,
      Financials: -14,
      'Consumer Staples': -5,
      'Energy (Trad.)': 6,
    },
  },
  {
    id: 'liquidity-shock',
    name: 'Sharp Liquidity Panic (VIX 45)',
    description: 'Sudden deleveraging event forces cross-asset correlation toward 0.85 over 10 trading sessions.',
    shockSummary: 'Uniform risk liquidation (-16% to -28%)',
    equityShockPct: -16,
    sectorMultipliers: {
      Semiconductors: -22,
      'AI Infrastructure': -21,
      Software: -19,
      Cybersecurity: -18,
      'Utilities & Power': -14,
      'Defense & Aero': -12,
      Healthcare: -11,
      Financials: -18,
      'Consumer Staples': -8,
      'Energy (Trad.)': -15,
    },
  },
  {
    id: 'soft-landing-rally',
    name: 'Soft Landing & Rate Cut',
    description: 'Cooler inflation enables steady Fed easing alongside sustained earnings growth across tech and industrials.',
    shockSummary: 'Broad risk-on expansion (+8% to +18%)',
    equityShockPct: 9,
    sectorMultipliers: {
      Semiconductors: 15,
      'AI Infrastructure': 14,
      Software: 13,
      Cybersecurity: 12,
      'Utilities & Power': 10,
      'Defense & Aero': 7,
      Healthcare: 6,
      Financials: 11,
      'Consumer Staples': 4,
      'Energy (Trad.)': 3,
    },
  },
];

export function computePortfolioStress(
  cash: number,
  rawPositions: RawPositionState[],
  journal: TradeJournalEntry[]
): PortfolioStressResponse {
  const port = computePortfolioAnalytics(cash, rawPositions, journal);
  const totalValue = port.totalAccountValue;
  const annVol = port.annualizedVolPct / 100;
  const dailyVol = annVol / Math.sqrt(252);

  // Parametric VaR & CVaR on equity exposure
  const eqVal = port.equityValue;
  const var95Dollar = Math.round(eqVal * dailyVol * 1.645);
  const var99Dollar = Math.round(eqVal * dailyVol * 2.326);
  const cvar95Dollar = Math.round(eqVal * dailyVol * 2.063); // Normal tail expectation E[X | X > VaR95]

  const effectiveNumPositions = port.concentrationHHI > 0 ? Number((10000 / port.concentrationHHI).toFixed(1)) : 0;

  // Liquidity schedule
  const liquiditySchedule = port.positions.map((p) => {
    const sec = getSecurityByTicker(p.ticker);
    const advM = sec?.structure.avgDollarVolumeM ?? 500;
    const pctOfAdv = Number(((p.marketValue / (advM * 1_000_000)) * 100).toFixed(4));
    const daysToExit10PctAdv = Number((p.marketValue / (advM * 100_000)).toFixed(3));
    const liquidityTier: 'Instant' | 'High' | 'Moderate' =
      daysToExit10PctAdv < 0.05 ? 'Instant' : daysToExit10PctAdv < 0.25 ? 'High' : 'Moderate';
    return {
      ticker: p.ticker,
      marketValue: p.marketValue,
      avgDollarVolM: advM,
      pctOfAdv,
      daysToExit10PctAdv,
      liquidityTier,
    };
  });
  const avgDaysToLiquidate = liquiditySchedule.length
    ? Number((liquiditySchedule.reduce((s, x) => s + x.daysToExit10PctAdv, 0) / liquiditySchedule.length).toFixed(4))
    : 0;

  // Macro Stress Scenarios
  const scenarios: StressScenarioResult[] = MACRO_SCENARIOS.map((sc) => {
    const impacts = port.positions.map((p) => {
      const baseShock = sc.sectorMultipliers[p.sector] ?? sc.equityShockPct;
      const betaAdj = baseShock < 0 ? Math.max(-42, baseShock * (0.65 + p.beta * 0.28)) : baseShock * (0.7 + p.beta * 0.24);
      const pnlPct = Number(betaAdj.toFixed(1));
      const pnlDollar = Math.round(p.marketValue * (pnlPct / 100));
      return { ticker: p.ticker, sector: p.sector, pnlDollar, pnlPct };
    });

    const portfolioPnlDollar = impacts.reduce((s, x) => s + x.pnlDollar, 0);
    const portfolioPnlPct = totalValue > 0 ? Number(((portfolioPnlDollar / totalValue) * 100).toFixed(2)) : 0;
    const sorted = [...impacts].sort((a, b) => a.pnlDollar - b.pnlDollar);

    return {
      id: sc.id,
      name: sc.name,
      description: sc.description,
      shockSummary: sc.shockSummary,
      portfolioPnlDollar,
      portfolioPnlPct,
      worstPosition: sorted[0] ? { ticker: sorted[0].ticker, pnlDollar: sorted[0].pnlDollar, pnlPct: sorted[0].pnlPct } : { ticker: '—', pnlDollar: 0, pnlPct: 0 },
      bestPosition: sorted[sorted.length - 1]
        ? { ticker: sorted[sorted.length - 1].ticker, pnlDollar: sorted[sorted.length - 1].pnlDollar, pnlPct: sorted[sorted.length - 1].pnlPct }
        : { ticker: '—', pnlDollar: 0, pnlPct: 0 },
      positionImpacts: impacts,
    };
  });

  // Deterministic 1,000-path GBM Monte Carlo over 63 trading days (~1 quarter)
  const pathsCount = 1000;
  const horizonDays = 63;
  const driftDaily = 0.085 / 252; // Moderate equity expected drift assumption
  const eqShare = totalValue > 0 ? eqVal / totalValue : 0;
  const effDailyVol = dailyVol * eqShare;
  const rng = seededRng(20261224);

  const paths: number[][] = Array.from({ length: horizonDays + 1 }, () => []);
  let positiveCount = 0;
  let dd10Count = 0;

  for (let path = 0; path < pathsCount; path++) {
    let val = totalValue;
    let peak = val;
    let hitDd10 = false;
    paths[0].push(val);
    for (let d = 1; d <= horizonDays; d++) {
      const z = sampleNormal(rng);
      const stepRet = driftDaily - 0.5 * effDailyVol * effDailyVol + effDailyVol * z;
      val = val * Math.exp(stepRet);
      if (val > peak) peak = val;
      if ((val - peak) / peak <= -0.1) hitDd10 = true;
      paths[d].push(val);
    }
    if (val >= totalValue) positiveCount++;
    if (hitDd10) dd10Count++;
  }

  const pickPct = (arr: number[], p: number) => Math.round(arr[Math.min(arr.length - 1, Math.max(0, Math.floor((arr.length - 1) * p)))]);
  const fan: MonteCarloPoint[] = [];
  for (let d = 0; d <= horizonDays; d += 3) {
    const sorted = [...paths[d]].sort((a, b) => a - b);
    fan.push({
      day: d,
      p5: pickPct(sorted, 0.05),
      p25: pickPct(sorted, 0.25),
      p50: pickPct(sorted, 0.5),
      p75: pickPct(sorted, 0.75),
      p95: pickPct(sorted, 0.95),
    });
  }
  const finalSorted = [...paths[horizonDays]].sort((a, b) => a - b);

  return {
    totalAccountValue: totalValue,
    var95Dollar,
    var95Pct: totalValue > 0 ? Number(((var95Dollar / totalValue) * 100).toFixed(2)) : 0,
    var99Dollar,
    var99Pct: totalValue > 0 ? Number(((var99Dollar / totalValue) * 100).toFixed(2)) : 0,
    cvar95Dollar,
    cvar95Pct: totalValue > 0 ? Number(((cvar95Dollar / totalValue) * 100).toFixed(2)) : 0,
    dailyVolPct: Number((dailyVol * 100).toFixed(2)),
    annualizedVolPct: port.annualizedVolPct,
    effectiveNumPositions,
    avgDaysToLiquidate,
    liquiditySchedule,
    scenarios,
    monteCarlo: {
      pathsCount,
      horizonDays,
      expectedMedianValue: pickPct(finalSorted, 0.5),
      probPositivePct: Number(((positiveCount / pathsCount) * 100).toFixed(1)),
      probDrawdown10Pct: Number(((dd10Count / pathsCount) * 100).toFixed(1)),
      fan,
    },
    tailRiskNotes: [
      'Parametric VaR assumes normal daily return tails; real equity sell-offs exhibit fat tails and correlation spikes.',
      'Monte Carlo paths reflect a probabilistic reference distribution, not a prediction or return guarantee.',
      `Effective diversification equals ${effectiveNumPositions} equal-weighted positions based on portfolio HHI (${port.concentrationHHI}).`,
    ],
    timestamp: SNAPSHOT_TIMESTAMP,
  };
}
