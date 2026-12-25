import type { BacktestRequest, BacktestResult, BacktestTrade } from '../../src/types/terminal.ts';
import { SPY_BARS } from '../data/marketData.ts';
import { clamp, getSecurityUniverse, rsi, sma } from './quantEngine.ts';

function std(arr: number[]): number {
  if (arr.length < 2) return 0;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / (arr.length - 1));
}

/**
 * Event-driven backtest engine with strict look-ahead-bias prevention:
 * - Signals at bar index t use ONLY data available up to bar t (inclusive).
 * - Orders triggered on bar t close execute at bar t+1 OPEN + slippage.
 * - Transaction costs applied on both entry and exit.
 */
export function runEventDrivenBacktest(params: BacktestRequest): BacktestResult {
  const universe = getSecurityUniverse();
  const nBars = SPY_BARS.length;
  const startIdx = 55; // Warmup window for SMA50 / RS
  const splitIdx = Math.floor(startIdx + ((nBars - startIdx) * params.trainSplitPct) / 100);

  const frictionPerSide = (params.transactionCostBps + params.slippageBps) / 10000;
  const trades: BacktestTrade[] = [];

  interface OpenPos {
    ticker: string;
    entryIdx: number;
    entryDate: string;
    entryPrice: number;
    sample: 'In-Sample' | 'Out-of-Sample';
    setupScoreAtEntry: number;
    capitalNotional: number;
  }

  let openPositions: OpenPos[] = [];
  let equity = 100000;
  let cashBalance = equity;
  let peakEquity = equity;
  let maxDd = 0;
  const dailyReturns: number[] = [];
  const isReturns: number[] = [];
  const oosReturns: number[] = [];
  const spyStart = SPY_BARS[startIdx].open;
  const equityCurve: BacktestResult['equityCurve'] = [];

  for (let t = startIdx; t < nBars; t++) {
    const sample: 'In-Sample' | 'Out-of-Sample' = t <= splitIdx ? 'In-Sample' : 'Out-of-Sample';
    const prevEquity = equity;
    const todayDate = SPY_BARS[t].time;

    // Purge in-sample holdings at the split boundary. The boundary day's
    // return belongs to training; out-of-sample begins flat on the next bar.
    if (t === splitIdx && openPositions.length > 0) {
      for (const pos of openPositions) {
        const sec = universe.find((s) => s.ticker === pos.ticker);
        if (!sec) continue;
        const exitPrice = sec.bars[t].open;
        const proceeds = pos.capitalNotional * (exitPrice / pos.entryPrice) * (1 - frictionPerSide);
        cashBalance += proceeds;
        const netPct = ((proceeds / (pos.capitalNotional * (1 + frictionPerSide))) - 1) * 100;
        trades.push({
          ticker: pos.ticker,
          entryDate: pos.entryDate,
          exitDate: sec.bars[t].time,
          entryPrice: Number(pos.entryPrice.toFixed(2)),
          exitPrice: Number(exitPrice.toFixed(2)),
          netReturnPct: Number(netPct.toFixed(2)),
          holdingDays: t - pos.entryIdx,
          exitReason: 'Time Exit',
          sample: pos.sample,
          setupScoreAtEntry: pos.setupScoreAtEntry,
        });
      }
      openPositions = [];
    }

    // 1. Evaluate exits on open positions using bar t prices
    const stillOpen: OpenPos[] = [];
    for (const pos of openPositions) {
      const sec = universe.find((s) => s.ticker === pos.ticker);
      if (!sec) continue;
      const bar = sec.bars[t];
      const stopPrice = pos.entryPrice * (1 - params.stopLossPct / 100);
      const targetPrice = pos.entryPrice * (1 + params.takeProfitPct / 100);
      const held = t - pos.entryIdx;

      let exitPrice: number | null = null;
      let exitReason: BacktestTrade['exitReason'] | null = null;

      // Conservative intraday ordering: check stop before target if both hit on same bar
      if (bar.low <= stopPrice) {
        exitPrice = Math.min(bar.open, stopPrice);
        exitReason = 'Stop';
      } else if (bar.high >= targetPrice) {
        exitPrice = Math.max(bar.open, targetPrice);
        exitReason = 'Target';
      } else if (held >= params.holdingPeriodDays || t === nBars - 1) {
        exitPrice = bar.close;
        exitReason = 'Time Exit';
      }

      if (exitPrice !== null && exitReason !== null) {
        const proceeds = pos.capitalNotional * (exitPrice / pos.entryPrice) * (1 - frictionPerSide);
        cashBalance += proceeds;
        const netPct = ((proceeds / (pos.capitalNotional * (1 + frictionPerSide))) - 1) * 100;
        trades.push({
          ticker: pos.ticker,
          entryDate: pos.entryDate,
          exitDate: bar.time,
          entryPrice: Number(pos.entryPrice.toFixed(2)),
          exitPrice: Number(exitPrice.toFixed(2)),
          netReturnPct: Number(netPct.toFixed(2)),
          holdingDays: held,
          exitReason,
          sample: pos.sample,
          setupScoreAtEntry: pos.setupScoreAtEntry,
        });
      } else {
        stillOpen.push(pos);
      }
    }
    openPositions = stillOpen;

    // 2. Evaluate new entries strictly using PRIOR bar (t - 1) signals -> enter at bar t OPEN
    if (openPositions.length < params.maxPositions && t < nBars - 2 && t !== splitIdx) {
      const candidates: Array<{ ticker: string; score: number; openToday: number }> = [];
      for (const sec of universe) {
        if (openPositions.some((p) => p.ticker === sec.ticker)) continue;
        // Slice strictly through t-1 (NO look-ahead!)
        const closesPrior = sec.bars.slice(0, t).map((b) => b.close);
        const volsPrior = sec.bars.slice(0, t).map((b) => b.volume);
        const lastClose = closesPrior[closesPrior.length - 1];
        const sma20 = sma(closesPrior, 20);
        const sma50 = sma(closesPrior, 50);
        const avgVol = sma(volsPrior.slice(-21, -1), 20);
        const relVol = volsPrior[volsPrior.length - 1] / Math.max(1, avgVol);
        const spyPrior = SPY_BARS.slice(0, t).map((b) => b.close);
        const stockRet = ((lastClose - closesPrior[closesPrior.length - 45]) / closesPrior[closesPrior.length - 45]) * 100;
        const spyRet = ((spyPrior[spyPrior.length - 1] - spyPrior[spyPrior.length - 45]) / spyPrior[spyPrior.length - 45]) * 100;
        const rs = stockRet - spyRet;
        const r14 = rsi(closesPrior, 14);

        const trendOk = !params.requireBullishTrend || lastClose > sma50;
        // Point-in-time proxy setup score (uses strictly historical t-1 features)
        const pitScore = clamp(
          Math.round(
            45 +
              (lastClose > sma20 ? 12 : 0) +
              (lastClose > sma50 ? 10 : -8) +
              clamp(rs * 1.1, -10, 15) +
              (relVol >= 1.15 ? 8 : 0) +
              (r14 >= 45 && r14 <= 66 ? 6 : r14 > 74 ? -8 : 0) +
              (sec.fundamentals.guidanceTrend === 'Raised' ? 7 : sec.fundamentals.guidanceTrend === 'Lowered' ? -7 : 0)
          ),
          0,
          100
        );

        if (trendOk && pitScore >= params.minSetupScore && relVol >= params.minRelVolume && rs >= params.minRs3m) {
          candidates.push({ ticker: sec.ticker, score: pitScore, openToday: sec.bars[t].open });
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      for (const c of candidates) {
        if (openPositions.length >= params.maxPositions) break;
        const allocationBudget = Math.min(cashBalance, equity / Math.max(1, params.maxPositions));
        if (allocationBudget <= 0) continue;
        const capitalNotional = allocationBudget / (1 + frictionPerSide);
        cashBalance -= allocationBudget;
        openPositions.push({
          ticker: c.ticker,
          entryIdx: t,
          entryDate: todayDate,
          entryPrice: c.openToday,
          sample,
          setupScoreAtEntry: c.score,
          capitalNotional,
        });
      }
    }

    // Close-of-bar NAV includes cash plus marked-to-market open holdings.
    const markedPositions = openPositions.reduce((total, pos) => {
      const sec = universe.find((item) => item.ticker === pos.ticker);
      const close = sec?.bars[t]?.close;
      return total + (close && Number.isFinite(close) ? pos.capitalNotional * (close / pos.entryPrice) : 0);
    }, 0);
    equity = cashBalance + markedPositions;

    const dayRet = prevEquity > 0 ? (equity - prevEquity) / prevEquity : 0;
    dailyReturns.push(dayRet);
    if (sample === 'In-Sample') isReturns.push(dayRet);
    else oosReturns.push(dayRet);

    if (equity > peakEquity) peakEquity = equity;
    const dd = ((equity - peakEquity) / peakEquity) * 100;
    if (dd < maxDd) maxDd = dd;

    const benchEq = 100000 * (SPY_BARS[t].close / spyStart);
    equityCurve.push({
      date: todayDate,
      strategy: Number(equity.toFixed(0)),
      benchmark: Number(benchEq.toFixed(0)),
      drawdown: Number(dd.toFixed(2)),
      sample,
    });
  }

  const totalReturnPct = Number((((equity - 100000) / 100000) * 100).toFixed(2));
  const benchFinal = SPY_BARS[nBars - 1].close;
  const benchmarkReturnPct = Number((((benchFinal - spyStart) / spyStart) * 100).toFixed(2));
  const years = (nBars - startIdx) / 252;
  const cagrPct = Number(((Math.pow(equity / 100000, 1 / Math.max(0.25, years)) - 1) * 100).toFixed(2));

  const winners = trades.filter((t) => t.netReturnPct > 0);
  const losers = trades.filter((t) => t.netReturnPct <= 0);
  const winRatePct = trades.length > 0 ? Number(((winners.length / trades.length) * 100).toFixed(1)) : 0;
  const grossWin = winners.reduce((a, b) => a + b.netReturnPct, 0);
  const grossLoss = Math.abs(losers.reduce((a, b) => a + b.netReturnPct, 0));
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0;
  const expectancyPct = trades.length > 0 ? Number((trades.reduce((a, b) => a + b.netReturnPct, 0) / trades.length).toFixed(2)) : 0;
  const avgHoldingDays = trades.length > 0 ? Number((trades.reduce((a, b) => a + b.holdingDays, 0) / trades.length).toFixed(1)) : 0;

  const meanR = dailyReturns.reduce((a, b) => a + b, 0) / Math.max(1, dailyReturns.length);
  const sdR = std(dailyReturns);
  const downsideDeviation = Math.sqrt(dailyReturns.reduce((sum, value) => sum + Math.min(0, value) ** 2, 0) / Math.max(1, dailyReturns.length));
  const sharpe = sdR > 0 ? Number(((meanR / sdR) * Math.sqrt(252)).toFixed(2)) : 0;
  const sortino = downsideDeviation > 0 ? Number(((meanR / downsideDeviation) * Math.sqrt(252)).toFixed(2)) : 0;

  const calcSharpe = (rets: number[]) => {
    const m = rets.reduce((a, b) => a + b, 0) / Math.max(1, rets.length);
    const s = std(rets);
    return s > 0 ? Number(((m / s) * Math.sqrt(252)).toFixed(2)) : 0;
  };
  const inSampleSharpe = calcSharpe(isReturns);
  const outOfSampleSharpe = calcSharpe(oosReturns);

  const isCurve = equityCurve.filter((e) => e.sample === 'In-Sample');
  const oosCurve = equityCurve.filter((e) => e.sample === 'Out-of-Sample');
  const inSampleReturnPct =
    isCurve.length > 1 ? Number((((isCurve[isCurve.length - 1].strategy - isCurve[0].strategy) / isCurve[0].strategy) * 100).toFixed(2)) : 0;
  const outOfSampleReturnPct =
    oosCurve.length > 1 ? Number((((oosCurve[oosCurve.length - 1].strategy - oosCurve[0].strategy) / oosCurve[0].strategy) * 100).toFixed(2)) : 0;

  const sharpeGap = Math.abs(inSampleSharpe - outOfSampleSharpe);
  const overfitRisk: BacktestResult['overfitRisk'] =
    trades.length < 10 || sharpeGap > 1.8 ? 'High' : trades.length < 20 || sharpeGap > 1.0 ? 'Moderate' : 'Low';

  const overfitNotes: string[] = [];
  if (trades.length < 12) overfitNotes.push(`Small sample size (${trades.length} trades) reduces statistical confidence.`);
  if (sharpeGap > 1.0) overfitNotes.push(`In-sample vs out-of-sample Sharpe gap (${sharpeGap.toFixed(2)}) signals regime sensitivity.`);
  overfitNotes.push('Simulated reference backtests do not guarantee future performance or live fill quality.');

  const integrityChecks = [
    'Look-Ahead Bias Prevention: Signals computed strictly on t-1 close; entries execute at t open.',
    `Execution Friction Applied: ${params.transactionCostBps} bps fee + ${params.slippageBps} bps slippage per side.`,
    'Conservative Intraday Sequencing: Stop-loss evaluated before take-profit on overlapping bars.',
    'Portfolio NAV is marked to market daily; in-sample positions are liquidated at the split boundary before out-of-sample evaluation.',
    'Risk ratios use daily NAV returns with a zero risk-free-rate assumption; input universe and bars remain simulated/current-snapshot data.',
    'Survivorship Notice: Reference universe reflects current snapshot tickers; live research requires delisted data.',
  ];

  const exposurePct = Number(clamp((trades.length * avgHoldingDays) / Math.max(1, nBars - startIdx) * 100 / Math.max(1, params.maxPositions), 5, 100).toFixed(1));
  const turnoverPct = Number(((trades.length / Math.max(1, params.maxPositions)) * 100).toFixed(0));

  return {
    id: `bt-${Date.now()}`,
    name: params.name,
    params,
    cagrPct,
    totalReturnPct,
    benchmarkReturnPct,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    sharpe,
    sortino,
    winRatePct,
    profitFactor,
    expectancyPct,
    numTrades: trades.length,
    avgHoldingDays,
    exposurePct,
    turnoverPct,
    inSampleSharpe,
    outOfSampleSharpe,
    inSampleReturnPct,
    outOfSampleReturnPct,
    overfitRisk,
    overfitNotes,
    integrityChecks,
    equityCurve,
    trades: trades.slice(-40),
    createdAt: new Date().toISOString(),
  };
}
