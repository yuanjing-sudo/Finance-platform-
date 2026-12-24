import type { StructuredResearchReport } from '../../src/types/terminal.ts';
import { DATA_SOURCE_LABEL, SNAPSHOT_TIMESTAMP } from '../data/marketData.ts';
import { buildFilingsAndOwnership, buildOptionsChain } from './optionsAndFilingsEngine.ts';
import { getMarketRegime, getSecurityByTicker } from './quantEngine.ts';
import { buildTechnicalDeepDive } from './technicalLibrary.ts';

function fmtSigned(n: number, digits = 1): string {
  return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}`;
}

export function buildStructuredResearchReport(ticker: string): StructuredResearchReport | null {
  const sec = getSecurityByTicker(ticker);
  if (!sec) return null;

  const regime = getMarketRegime();
  const options = buildOptionsChain(sec.ticker);
  const filings = buildFilingsAndOwnership(sec.ticker);
  const tech = buildTechnicalDeepDive(sec.ticker);

  const frontExp = options?.expirations[0];
  const f = sec.fundamentals;
  const s = sec.structure;
  const t = sec.technicals;
  const nextCat = sec.catalysts[0];
  const targetUpsidePct = ((f.avgPriceTarget - sec.price) / sec.price) * 100;
  const invDistPct = ((sec.setup.invalidationLevel - sec.price) / sec.price) * 100;
  const analogueWins = sec.analogues.filter((a) => a.forwardReturn60d > 0).length;
  const analogueWinRate = Math.round((analogueWins / Math.max(1, sec.analogues.length)) * 100);
  const sorted60 = [...sec.analogues].sort((a, b) => a.forwardReturn60d - b.forwardReturn60d);
  const analogueMedian60 = sorted60[Math.floor(sorted60.length / 2)]?.forwardReturn60d ?? 0;

  const sections: StructuredResearchReport['sections'] = [
    {
      number: '01',
      title: 'Executive Summary',
      content: `${sec.company} (${sec.ticker}) trades at $${sec.price.toFixed(2)} (${fmtSigned(sec.changePct, 2)}% daily) with a ${sec.marketCapB.toFixed(1)}B market cap inside the ${sec.sector} / ${sec.industry} group. Under the current "${regime.primaryRegime}" tape (${regime.regimeScore}/100), ${sec.ticker} prints a Setup Score of ${sec.setup.total}/100 (${sec.setup.confidenceLabel} confidence, ${sec.setup.timeHorizon} horizon) and an Early Move Score of ${sec.earlyMove.score}/100 (${sec.earlyMove.state}).`,
      bullets: [
        `Primary Thesis: ${sec.setup.thesisSummary}`,
        `Risk/Reward Ratio: ${sec.setup.riskRewardRatio.toFixed(2)}x (Invalidation $${sec.setup.invalidationLevel.toFixed(2)} vs Target $${sec.setup.targetZoneLow.toFixed(2)}–$${sec.setup.targetZoneHigh.toFixed(2)})`,
        `Penalties Applied: ${sec.setup.penalties.length > 0 ? sec.setup.penalties.map((p) => `${p.label} (${p.deduction})`).join(', ') : 'None — clean anti-chase profile'}`,
      ],
    },
    {
      number: '02',
      title: 'Market Regime & Sector Context',
      content: `${regime.summary} ${sec.ticker} sits in the ${sec.sector} sector with beta ${sec.beta.toFixed(2)} and themes: ${sec.themeTags.join(', ')}.`,
      bullets: [
        `Breadth: ${regime.breadth.pctAbove50d.toFixed(1)}% above 50d SMA · A/D Ratio ${regime.breadth.adRatio.toFixed(2)} · Up Volume ${regime.breadth.upVolumePct.toFixed(1)}%`,
        `Macro Backdrop: Fed Funds ${regime.macro[0]?.value ?? '4.25%–4.50%'} · Core CPI ${regime.macro[1]?.value ?? '2.9%'} · HY Spread ${regime.macro[2]?.value ?? '298 bps'}`,
        `Direct Peers: ${sec.competitors.join(', ')}`,
      ],
    },
    {
      number: '03',
      title: 'Setup Score Factor Attribution',
      content: `Raw subtotal equals ${sec.setup.rawSubtotal}/100 before ${sec.setup.penaltyTotal} penalty points and ${fmtSigned(sec.setup.regimeAdjustment, 0)} regime adjustment.`,
      bullets: sec.setup.components.map((c) => `${c.label}: ${c.score}/${c.maxScore} — ${c.rationale}`),
    },
    {
      number: '04',
      title: 'Technical Structure, Volume Profile & Volatility',
      content: `${sec.ticker} exhibits a ${t.pattern} structure within a ${t.trend} regime. Spot sits ${fmtSigned(((sec.price - t.sma50) / t.sma50) * 100, 1)}% vs SMA50 ($${t.sma50.toFixed(2)}) and ${fmtSigned(((sec.price - t.sma200) / t.sma200) * 100, 1)}% vs SMA200 ($${t.sma200.toFixed(2)}).`,
      bullets: [
        `Momentum: RSI(14) ${t.rsi14} · MACD ${t.macd.toFixed(2)} (Hist ${t.macdHist.toFixed(2)}) · 1M RS ${fmtSigned(t.rs1m)}% · 3M RS ${fmtSigned(t.rs3m)}%`,
        `Volume Profile (120d): POC $${tech?.volumeProfile.poc.toFixed(2) ?? '—'} · Value Area $${tech?.volumeProfile.valueAreaLow.toFixed(2) ?? '—'}–$${tech?.volumeProfile.valueAreaHigh.toFixed(2) ?? '—'}`,
        `Trend Strength & Flow: ADX(14) ${tech?.oscillators.adx14 ?? '—'} · CMF(20) ${tech?.oscillators.cmf20 ?? '—'} · OBV ${tech?.oscillators.obvTrend ?? '—'} · Ichimoku: ${tech?.oscillators.ichimokuSignal ?? '—'}`,
        `Drawdown & Beta Asymmetry: Max 210d DD ${tech?.drawdownStats.maxDrawdown210dPct ?? '—'}% · Upside Beta ${tech?.drawdownStats.upsideBeta ?? '—'} / Downside Beta ${tech?.drawdownStats.downsideBeta ?? '—'}`,
      ],
    },
    {
      number: '05',
      title: 'Fundamental Quality & Estimate Revisions',
      content: `Revenue grew ${fmtSigned(f.revenueGrowthYoY)}% YoY (${fmtSigned(f.revenueAcceleration)}pp acceleration) with gross margin ${f.grossMargin.toFixed(1)}%, operating margin ${f.operatingMargin.toFixed(1)}%, and ROIC ${f.roic.toFixed(1)}%. Management guidance trend is ${f.guidanceTrend}.`,
      bullets: [
        `Balance Sheet: Cash $${f.cashAndEquivM.toLocaleString()}M vs Total Debt $${f.totalDebtM.toLocaleString()}M · Dilution Risk: ${f.dilutionRisk}`,
        `EPS Revisions (30d): ${fmtSigned(f.earningsRevision30dPct)}% · FCF Yield: ${f.fcfYield.toFixed(1)}%`,
        `Segment Mix: ${filings?.segments.map((sg) => `${sg.segment} (${sg.sharePct}%, ${fmtSigned(sg.yoyGrowthPct, 0)}% YoY)`).join(' · ') ?? 'N/A'}`,
      ],
    },
    {
      number: '06',
      title: 'Valuation & Street Expectations',
      content: `Valuation screens at ${f.forwardPE > 0 ? `${f.forwardPE.toFixed(1)}x forward P/E and ${f.peg.toFixed(2)} PEG` : `${f.evRevenue.toFixed(1)}x EV/Revenue (pre-profit profile)`} with EV/EBITDA ${f.evEbitda > 0 ? `${f.evEbitda.toFixed(1)}x` : 'N/A'}.`,
      bullets: [
        `Consensus Price Target: $${f.avgPriceTarget.toFixed(2)} (${fmtSigned(targetUpsidePct)}% vs spot)`,
        `Analyst Ratings: ${f.analystRatingCount.buy} Buy / ${f.analystRatingCount.hold} Hold / ${f.analystRatingCount.sell} Sell`,
        `Trailing 8Q Earnings Sample: ${filings ? `${filings.earningsHistory.filter((e) => e.epsSurprisePct > 0).length}/8 EPS beats` : 'Unavailable'}`,
      ],
    },
    {
      number: '07',
      title: 'Options Surface & Market Structure',
      content: `Implied volatility rank stands at the ${s.optionsIvRank}th percentile with ${s.unusualOptionsFlow} flow classification (${s.unusualOptionsNote}). Short interest is ${s.shortInterestPct.toFixed(1)}% of float (${s.shortRatioDays.toFixed(1)} days to cover, ${s.shortUtilizationPct.toFixed(1)}% utilization).`,
      bullets: [
        `Front Expiry (${frontExp?.expiration ?? '—'}, ${frontExp?.dte ?? 0}d): ATM IV ${frontExp?.atmIv ?? '—'}% · Expected Move ±${frontExp?.expectedMovePct ?? '—'}%`,
        `Dealer Positioning: Max Pain $${frontExp?.maxPainStrike ?? '—'} · Net GEX $${frontExp?.netGexM ?? '—'}M · Put/Call OI ${frontExp?.putCallOiRatio ?? '—'}`,
        `25-Delta Skew (Put−Call IV): ${options ? fmtSigned(options.skew25d) : '—'} vol pts`,
        `Ownership: Institutional ${s.institutionalOwnershipPct.toFixed(1)}% (${fmtSigned(s.institutionalChangeQoQPct)}% QoQ) · Net Insider 90d $${s.insiderNet90dM.toFixed(1)}M`,
      ],
    },
    {
      number: '08',
      title: 'Upcoming Catalysts & Event Scenarios',
      content: nextCat
        ? `Nearest dated catalyst is ${nextCat.eventType}: "${nextCat.title}" on ${nextCat.date} (${nextCat.daysAway} days away, ${nextCat.importance} importance, historical avg move ±${nextCat.historicalAvgMovePct}%).`
        : 'No high-importance company-specific catalyst is scheduled within the tracked 90-day window.',
      bullets: sec.catalysts.length
        ? sec.catalysts.map((c) => `${c.date} (${c.daysAway}d) · ${c.eventType}: ${c.title} | Bull: ${c.upsideScenario} | Bear: ${c.downsideScenario}`)
        : ['Monitor peer earnings read-throughs and macro CPI/FOMC windows for indirect volatility.'],
    },
    {
      number: '09',
      title: 'Recent SEC Filings & Insider Signal Log',
      content: `Latest filing corpus includes ${filings?.filings.length ?? 0} indexed reports (10-Q, 8-K, 10-K, DEF 14A) and ${filings?.insiderTransactions.length ?? 0} Form 4 entries.`,
      bullets: filings
        ? filings.filings.map((fl) => `${fl.form} (${fl.filedDate}): ${fl.headline} [Risk Flag: ${fl.riskChangeFlag}]`)
        : ['Filing digest unavailable.'],
    },
    {
      number: '10',
      title: 'Historical Analogue Distribution (Unfiltered Sample)',
      content: `Across ${sec.analogues.length} matched historical setups (including failed breakouts to reduce survivorship bias), the positive 60-day hit rate was ${analogueWinRate}% with a median 60-day return of ${fmtSigned(analogueMedian60)}%.`,
      bullets: sec.analogues
        .slice(0, 5)
        .map((a) => `${a.ticker} (${a.period}) · Sim ${a.similarityScore}% · Fwd 60d ${fmtSigned(a.forwardReturn60d)}% · Max DD ${a.maxDrawdown60d.toFixed(1)}% (${a.outcome})`),
    },
    {
      number: '11',
      title: 'Key Risks, Invalidation & Monitoring Plan',
      content: `All scores and scenarios represent probabilistic reference analysis, never certainty or financial advice. Simulated snapshot feeds do not equal live exchange executions.`,
      bullets: [
        ...sec.setup.keyRisks.map((r) => `Risk: ${r}`),
        ...sec.setup.invalidationConditions.map((inv) => `Invalidation: ${inv}`),
        `Hard Price Risk Threshold: $${sec.setup.invalidationLevel.toFixed(2)} (${invDistPct.toFixed(1)}% below spot)`,
      ],
    },
  ];

  const markdownLines: string[] = [
    `# Meridian Terminal — Institutional Research Memo: ${sec.ticker} (${sec.company})`,
    '',
    `**Snapshot:** ${SNAPSHOT_TIMESTAMP} · **Source:** ${DATA_SOURCE_LABEL} · **Confidence:** ${sec.setup.confidenceLabel}`,
    `**Spot:** $${sec.price.toFixed(2)} (${fmtSigned(sec.changePct, 2)}%) · **Setup Score:** ${sec.setup.total}/100 · **Early Move:** ${sec.earlyMove.score}/100 (${sec.earlyMove.state})`,
    '',
    '---',
    '',
  ];

  for (const section of sections) {
    markdownLines.push(`## ${section.number}. ${section.title}`);
    markdownLines.push('');
    markdownLines.push(section.content);
    if (section.bullets && section.bullets.length > 0) {
      markdownLines.push('');
      for (const b of section.bullets) {
        markdownLines.push(`- ${b}`);
      }
    }
    markdownLines.push('');
  }

  return {
    ticker: sec.ticker,
    company: sec.company,
    generatedAt: new Date().toISOString(),
    dataSource: DATA_SOURCE_LABEL,
    confidence: sec.setup.confidenceLabel,
    sections,
    markdown: markdownLines.join('\n'),
  };
}
