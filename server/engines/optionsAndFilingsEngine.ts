import type {
  EarningsHistoryPoint,
  FilingsAndOwnershipResponse,
  InsiderTransaction,
  InstitutionalHolder,
  OptionContract,
  OptionsChainResponse,
  OptionsExpirationChain,
  SecFilingEntry,
  SegmentRevenue,
} from '../../src/types/terminal.ts';
import { DATA_SOURCE_LABEL, SNAPSHOT_TIMESTAMP } from '../data/marketData.ts';
import { getSecurityByTicker } from './quantEngine.ts';

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Standard Normal CDF approximation (Abramowitz & Stegun)
function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const prob = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - prob : prob;
}

function normPdf(x: number): number {
  return 0.3989422804014327 * Math.exp((-x * x) / 2);
}

function blackScholes(
  spot: number,
  strike: number,
  years: number,
  rate: number,
  sigma: number,
  type: 'call' | 'put'
) {
  const t = Math.max(0.002, years);
  const s = Math.max(0.01, sigma);
  const sqrtT = Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + (rate + 0.5 * s * s) * t) / (s * sqrtT);
  const d2 = d1 - s * sqrtT;
  const pdf = normPdf(d1);

  const price =
    type === 'call'
      ? spot * normCdf(d1) - strike * Math.exp(-rate * t) * normCdf(d2)
      : strike * Math.exp(-rate * t) * normCdf(-d2) - spot * normCdf(-d1);

  const delta = type === 'call' ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdf / (spot * s * sqrtT);
  const theta =
    (-(spot * pdf * s) / (2 * sqrtT) -
      (type === 'call'
        ? rate * strike * Math.exp(-rate * t) * normCdf(d2)
        : -rate * strike * Math.exp(-rate * t) * normCdf(-d2))) /
    365;
  const vega = (spot * pdf * sqrtT) / 100;

  return {
    price: Math.max(0.05, Number(price.toFixed(2))),
    delta: Number(delta.toFixed(3)),
    gamma: Number(gamma.toFixed(4)),
    theta: Number(theta.toFixed(3)),
    vega: Number(vega.toFixed(3)),
  };
}

function pickStrikeStep(price: number): number {
  if (price >= 500) return 20;
  if (price >= 200) return 10;
  if (price >= 80) return 5;
  if (price >= 35) return 2.5;
  return 1;
}

export function buildOptionsChain(ticker: string): OptionsChainResponse | null {
  const sec = getSecurityByTicker(ticker);
  if (!sec) return null;

  const spot = sec.price;
  const baseIvPct = Math.max(18, Math.min(115, sec.technicals.atrPct * 16.5 + sec.structure.optionsIvRank * 0.25));
  const rate = 0.0425;
  const step = pickStrikeStep(spot);
  const atmStrike = Math.round(spot / step) * step;

  const expMeta = [
    { expiration: '2027-01-15', dte: 22, termMult: 1.06 },
    { expiration: '2027-02-19', dte: 57, termMult: 1.0 },
    { expiration: '2027-03-19', dte: 85, termMult: 0.96 },
    { expiration: '2027-06-18', dte: 176, termMult: 0.91 },
  ];

  const rng = seededRng(hashString(sec.ticker + '_options'));
  const expirations: OptionsExpirationChain[] = [];

  for (const exp of expMeta) {
    const years = exp.dte / 365;
    const atmIv = Number((baseIvPct * exp.termMult).toFixed(1));
    const expectedMovePct = Number(((atmIv / 100) * Math.sqrt(years) * 100 * 0.85).toFixed(1));

    const calls: OptionContract[] = [];
    const puts: OptionContract[] = [];

    for (let k = -6; k <= 6; k++) {
      const strike = Number((atmStrike + k * step).toFixed(2));
      if (strike <= 0) continue;
      const moneyness = (strike - spot) / spot;
      // Realistic volatility smirk (elevated downside put wing)
      const callSmile = Math.max(0.75, 1 + moneyness * -0.35 + moneyness * moneyness * 2.2);
      const putSmile = Math.max(0.8, 1 + moneyness * -0.62 + moneyness * moneyness * 2.8);
      const callIv = Number((atmIv * callSmile).toFixed(1));
      const putIv = Number((atmIv * putSmile).toFixed(1));

      const bsC = blackScholes(spot, strike, years, rate, callIv / 100, 'call');
      const bsP = blackScholes(spot, strike, years, rate, putIv / 100, 'put');

      const proximityWeight = Math.exp(-Math.abs(k) * 0.34);
      const liqScale = Math.max(120, sec.structure.avgDollarVolumeM * 0.55);
      const callOi = Math.round(liqScale * proximityWeight * (0.7 + rng() * 0.9) * (sec.structure.optionsCallPutRatio > 1.5 ? 1.3 : 1));
      const putOi = Math.round(liqScale * proximityWeight * (0.55 + rng() * 0.8));

      const cSpread = Math.max(0.05, Number((bsC.price * 0.035).toFixed(2)));
      const pSpread = Math.max(0.05, Number((bsP.price * 0.035).toFixed(2)));

      calls.push({
        strike,
        expiration: exp.expiration,
        dte: exp.dte,
        bid: Math.max(0.01, Number((bsC.price - cSpread / 2).toFixed(2))),
        ask: Number((bsC.price + cSpread / 2).toFixed(2)),
        last: bsC.price,
        volume: Math.round(callOi * (0.08 + rng() * 0.22)),
        openInterest: callOi,
        iv: callIv,
        delta: bsC.delta,
        gamma: bsC.gamma,
        theta: bsC.theta,
        vega: bsC.vega,
        inTheMoney: strike < spot,
      });

      puts.push({
        strike,
        expiration: exp.expiration,
        dte: exp.dte,
        bid: Math.max(0.01, Number((bsP.price - pSpread / 2).toFixed(2))),
        ask: Number((bsP.price + pSpread / 2).toFixed(2)),
        last: bsP.price,
        volume: Math.round(putOi * (0.08 + rng() * 0.22)),
        openInterest: putOi,
        iv: putIv,
        delta: bsP.delta,
        gamma: bsP.gamma,
        theta: bsP.theta,
        vega: bsP.vega,
        inTheMoney: strike > spot,
      });
    }

    const totalCallOi = calls.reduce((s, c) => s + c.openInterest, 0);
    const totalPutOi = puts.reduce((s, p) => s + p.openInterest, 0);
    const putCallOiRatio = Number((totalPutOi / Math.max(1, totalCallOi)).toFixed(2));

    // Max Pain: strike minimizing total intrinsic payout across calls + puts
    let bestPain = Infinity;
    let maxPainStrike = atmStrike;
    for (const candidate of calls.map((c) => c.strike)) {
      let pain = 0;
      for (const c of calls) if (candidate > c.strike) pain += (candidate - c.strike) * c.openInterest;
      for (const p of puts) if (candidate < p.strike) pain += (p.strike - candidate) * p.openInterest;
      if (pain < bestPain) {
        bestPain = pain;
        maxPainStrike = candidate;
      }
    }

    // Dealer Net Gamma Exposure ($M per 1% move, simplified: calls positive, puts negative)
    const netGexRaw =
      calls.reduce((s, c) => s + c.gamma * c.openInterest * 100 * spot * spot * 0.01, 0) -
      puts.reduce((s, p) => s + p.gamma * p.openInterest * 100 * spot * spot * 0.01, 0);

    expirations.push({
      expiration: exp.expiration,
      dte: exp.dte,
      atmIv,
      expectedMovePct,
      putCallOiRatio,
      maxPainStrike,
      netGexM: Number((netGexRaw / 1_000_000).toFixed(1)),
      calls,
      puts,
    });
  }

  const front = expirations[0];
  const otmPutIv = front.puts.find((p) => p.delta <= -0.22 && p.delta >= -0.35)?.iv ?? front.atmIv + 3;
  const otmCallIv = front.calls.find((c) => c.delta >= 0.22 && c.delta <= 0.35)?.iv ?? front.atmIv;

  return {
    ticker: sec.ticker,
    spotPrice: spot,
    ivRank: sec.structure.optionsIvRank,
    ivPercentile: Math.min(99, Math.round(sec.structure.optionsIvRank * 0.96 + 3)),
    skew25d: Number((otmPutIv - otmCallIv).toFixed(1)),
    termStructure: expirations.map((e) => ({ expiration: e.expiration, dte: e.dte, atmIv: e.atmIv })),
    expirations,
    dataSource: `${DATA_SOURCE_LABEL} (Black-Scholes Model Surface)`,
    timestamp: SNAPSHOT_TIMESTAMP,
  };
}

export function buildFilingsAndOwnership(ticker: string): FilingsAndOwnershipResponse | null {
  const sec = getSecurityByTicker(ticker);
  if (!sec) return null;
  const rng = seededRng(hashString(sec.ticker + '_filings'));

  const latestRev = Math.max(80, sec.fundamentals.quarters[3]?.revenue ?? 500);
  const segTemplates: Record<string, string[]> = {
    Semiconductors: ['Data Center & AI Silicon', 'Networking / Interconnect', 'Edge & Client', 'Software & IP Licensing'],
    'AI Infrastructure': ['Hyperscale Systems', 'Thermal & Power Products', 'Enterprise Services', 'Aftermarket Support'],
    Software: ['Subscription / Cloud SaaS', 'Usage & AI Add-ons', 'Enterprise Services', 'International Licensing'],
    Cybersecurity: ['Core Platform Modules', 'Cloud & Identity Security', 'Next-Gen SIEM / SOC', 'Professional Services'],
    Healthcare: ['Core Franchise / Commercial', 'Pipeline & R&D Collaborations', 'International Markets', 'Diagnostics / Devices'],
    Financials: ['Institutional Markets / IB', 'Wealth & Asset Management', 'Consumer / Commercial', 'Treasury & Net Interest'],
    'Utilities & Power': ['Nuclear & Baseload Power', 'Regulated Grid & Transmission', 'Commercial PPA Contracts', 'Gas / Peaking Fleet'],
    'Defense & Aero': ['Defense Prime / Mission Systems', 'Commercial Aftermarket', 'Autonomous / Space', 'SaaS & Data Analytics'],
  };
  const segNames = segTemplates[sec.sector] ?? ['Core Products', 'Recurring Services', 'Enterprise Channel', 'International'];
  const weights = [0.49, 0.26, 0.16, 0.09];
  const segments: SegmentRevenue[] = segNames.map((segment, i) => ({
    segment,
    revenueM: Math.round(latestRev * weights[i]),
    sharePct: Number((weights[i] * 100).toFixed(1)),
    yoyGrowthPct: Number((sec.fundamentals.revenueGrowthYoY + (i === 0 ? 11 : i === 1 ? 4 : -6)).toFixed(1)),
    marginPct: Math.max(0, Number((sec.fundamentals.operatingMargin + (i === 0 ? 5 : i === 2 ? -4 : 1)).toFixed(1))),
  }));

  const filings: SecFilingEntry[] = [
    {
      form: '10-Q',
      filedDate: '2026-11-12',
      period: 'Q3 2026',
      headline: `Quarterly Report — ${sec.fundamentals.revenueGrowthYoY >= 0 ? 'Top-line expansion' : 'Revenue transition'} & liquidity update`,
      keyTakeaways: [
        `Cash & equivalents stood at $${sec.fundamentals.cashAndEquivM.toLocaleString()}M against $${sec.fundamentals.totalDebtM.toLocaleString()}M total debt.`,
        `Gross margin tracked ${sec.fundamentals.grossMargin.toFixed(1)}% with operating margin at ${sec.fundamentals.operatingMargin.toFixed(1)}%.`,
        `Dilution risk classified as ${sec.fundamentals.dilutionRisk} based on share-count cadence.`,
      ],
      riskChangeFlag: sec.fundamentals.guidanceTrend === 'Raised' ? 'Resolved' : 'Unchanged',
    },
    {
      form: '8-K',
      filedDate: '2026-11-06',
      period: 'Current Event',
      headline: `Earnings Release & Updated FY2027 Outlook (${sec.fundamentals.guidanceTrend})`,
      keyTakeaways: [
        `Management ${sec.fundamentals.guidanceTrend.toLowerCase()} forward guidance commentary.`,
        `30-day consensus EPS revisions shifted ${sec.fundamentals.earningsRevision30dPct >= 0 ? '+' : ''}${sec.fundamentals.earningsRevision30dPct.toFixed(1)}%.`,
      ],
      riskChangeFlag: 'Material Event',
    },
    {
      form: '10-K',
      filedDate: '2026-02-24',
      period: 'FY 2025',
      headline: 'Annual Report — Risk Factors, Customer Concentration & Capital Allocation',
      keyTakeaways: [
        `Highlighted competitive pressure from peers (${sec.competitors.slice(0, 3).join(', ')}).`,
        'Detailed R&D roadmap, supply-chain dependencies, and multi-year capacity commitments.',
      ],
      riskChangeFlag: sec.fundamentals.evRevenue > 40 ? 'Expanded' : 'Unchanged',
    },
    {
      form: 'DEF 14A',
      filedDate: '2026-04-09',
      period: 'Proxy 2026',
      headline: 'Executive Compensation Alignment & Equity Plan Proposal',
      keyTakeaways: [
        'Performance stock units tied to multi-year ROIC and revenue growth milestones.',
        'Board governance refresh maintained independent committee majority.',
      ],
      riskChangeFlag: 'Unchanged',
    },
  ];

  const instNames: Array<{ name: string; style: InstitutionalHolder['style']; basePct: number }> = [
    { name: 'Vanguard Group', style: 'Index / Passive', basePct: 8.6 },
    { name: 'BlackRock Institutional', style: 'Index / Passive', basePct: 7.4 },
    { name: 'Fidelity Management (FMR)', style: 'Long-Only Growth', basePct: 5.2 },
    { name: 'T. Rowe Price Associates', style: 'Long-Only Growth', basePct: 3.9 },
    { name: 'State Street Global Advisors', style: 'Index / Passive', basePct: 3.6 },
    { name: 'Coatue / Growth Hedge Cohort', style: 'Hedge Fund', basePct: 2.4 },
    { name: 'Norges Bank Investment Mgmt', style: 'Sovereign / Pension', basePct: 1.8 },
  ];
  const mktCapM = sec.marketCapB * 1000;
  const totalSharesM = Math.max(10, mktCapM / sec.price);
  const institutionalHolders: InstitutionalHolder[] = instNames.map((inst, i) => {
    const ownPct = Number((inst.basePct * (0.85 + rng() * 0.3)).toFixed(2));
    const qoq = Number(((sec.structure.institutionalChangeQoQPct * (i === 2 || i === 5 ? 1.8 : 0.4)) + (rng() - 0.35) * 4).toFixed(1));
    return {
      institution: inst.name,
      style: inst.style,
      sharesM: Number(((totalSharesM * ownPct) / 100).toFixed(2)),
      ownershipPct: ownPct,
      qoqChangePct: qoq,
      marketValueM: Math.round((mktCapM * ownPct) / 100),
      filingDate: '2026-11-14',
    };
  });

  const rawInsiders: InsiderTransaction[] = [
    {
      date: '2026-12-10',
      executive: 'Independent Board Director',
      role: 'Director',
      type: sec.structure.insiderNet90dM >= 0 ? 'Open Market Buy' : '10b5-1 Sale',
      shares: Math.round(1200 + rng() * 4800),
      price: Number((sec.price * (0.93 + rng() * 0.06)).toFixed(2)),
      valueUsd: 0,
      conviction: sec.structure.insiderNet90dM >= 0 ? 'High' : 'Routine',
    },
    {
      date: '2026-11-22',
      executive: 'Chief Financial Officer',
      role: 'CFO',
      type: '10b5-1 Sale',
      shares: Math.round(3500 + rng() * 14000),
      price: Number((sec.price * (0.88 + rng() * 0.08)).toFixed(2)),
      valueUsd: 0,
      conviction: 'Routine',
    },
    {
      date: '2026-11-18',
      executive: 'EVP, Engineering & Product',
      role: 'Officer',
      type: 'Option Exercise Hold',
      shares: Math.round(2500 + rng() * 6500),
      price: Number((sec.price * 0.62).toFixed(2)),
      valueUsd: 0,
      conviction: 'High',
    },
    {
      date: '2026-10-29',
      executive: 'Chief Executive Officer',
      role: 'CEO',
      type: '10b5-1 Sale',
      shares: Math.round(6000 + rng() * 22000),
      price: Number((sec.price * (0.84 + rng() * 0.1)).toFixed(2)),
      valueUsd: 0,
      conviction: 'Routine',
    },
  ];
  const insiderTransactions: InsiderTransaction[] = rawInsiders.map((tx) => ({
    ...tx,
    valueUsd: Math.round(tx.shares * tx.price),
  }));

  const qLabels = ['Q4 24', 'Q1 25', 'Q2 25', 'Q3 25', 'Q4 25', 'Q1 26', 'Q2 26', 'Q3 26'];
  const qDates = ['2025-01-28', '2025-04-29', '2025-07-30', '2025-10-30', '2026-01-29', '2026-04-28', '2026-07-29', '2026-11-05'];
  const latestEps = sec.fundamentals.quarters[3]?.eps ?? 1.0;
  const earningsHistory: EarningsHistoryPoint[] = qLabels.map((q, i) => {
    const revScale = Math.pow(1 + Math.max(-0.1, sec.fundamentals.revenueGrowthYoY / 450), i - 7);
    const revActual = Math.round(latestRev * revScale);
    const revSurp = Number(((rng() - 0.25) * 6.5).toFixed(1));
    const revEst = Math.round(revActual / (1 + revSurp / 100));

    const epsActual = Number((latestEps * (0.64 + i * 0.052)).toFixed(2));
    const epsSurp = Number(((rng() - 0.22) * 14.0).toFixed(1));
    const epsEst = Number((epsActual / (1 + epsSurp / 100)).toFixed(2));
    const move = Number(((epsSurp * 0.45) + (rng() - 0.48) * 7).toFixed(1));

    return {
      quarter: q,
      reportDate: qDates[i],
      epsEstimate: epsEst,
      epsActual,
      epsSurprisePct: epsSurp,
      revEstimateM: revEst,
      revActualM: revActual,
      revSurprisePct: revSurp,
      postEarningsMove1dPct: move,
    };
  });

  return {
    ticker: sec.ticker,
    company: sec.company,
    filings,
    segments,
    institutionalHolders,
    insiderTransactions,
    earningsHistory,
    dataSource: `${DATA_SOURCE_LABEL} (Reference Filings & 13F/Form 4)`,
    timestamp: SNAPSHOT_TIMESTAMP,
  };
}
