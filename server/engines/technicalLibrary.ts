import type { OHLCVBar, TechnicalDeepDive, VolumeProfileBucket } from '../../src/types/terminal.ts';
import { SNAPSHOT_TIMESTAMP, SPY_BARS } from '../data/marketData.ts';
import { getSecurityByTicker, stdDev } from './quantEngine.ts';

function logReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    out.push(Math.log(Math.max(0.01, closes[i]) / Math.max(0.01, closes[i - 1])));
  }
  return out;
}

function annualizedVol(rets: number[]): number {
  if (rets.length < 2) return 0;
  return Number((stdDev(rets) * Math.sqrt(252) * 100).toFixed(1));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function computeVolumeProfile(bars: OHLCVBar[], bins = 24) {
  const recent = bars.slice(-120);
  const minP = Math.min(...recent.map((b) => b.low));
  const maxP = Math.max(...recent.map((b) => b.high));
  const step = Math.max(0.01, (maxP - minP) / bins);

  const rawBuckets = Array.from({ length: bins }, (_, i) => ({
    priceLevel: Number((minP + step * (i + 0.5)).toFixed(2)),
    totalVolume: 0,
    buyVolume: 0,
    sellVolume: 0,
  }));

  for (const b of recent) {
    const typical = (b.high + b.low + b.close) / 3;
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((typical - minP) / step)));
    const isUp = b.close >= b.open;
    rawBuckets[idx].totalVolume += b.volume;
    if (isUp) rawBuckets[idx].buyVolume += b.volume;
    else rawBuckets[idx].sellVolume += b.volume;
  }

  let pocIdx = 0;
  for (let i = 1; i < rawBuckets.length; i++) {
    if (rawBuckets[i].totalVolume > rawBuckets[pocIdx].totalVolume) pocIdx = i;
  }

  // Value Area = 70% of total volume expanding around POC
  const totalVol = rawBuckets.reduce((s, b) => s + b.totalVolume, 0);
  const vaIndices = new Set<number>([pocIdx]);
  let accVol = rawBuckets[pocIdx].totalVolume;
  let lo = pocIdx - 1;
  let hi = pocIdx + 1;
  while (accVol < totalVol * 0.7 && (lo >= 0 || hi < bins)) {
    const loVol = lo >= 0 ? rawBuckets[lo].totalVolume : -1;
    const hiVol = hi < bins ? rawBuckets[hi].totalVolume : -1;
    if (hiVol >= loVol && hi < bins) {
      vaIndices.add(hi);
      accVol += hiVol;
      hi++;
    } else if (lo >= 0) {
      vaIndices.add(lo);
      accVol += loVol;
      lo--;
    }
  }

  const vaArr = Array.from(vaIndices).sort((a, b) => a - b);
  const buckets: VolumeProfileBucket[] = rawBuckets.map((b, i) => ({
    ...b,
    isValueArea: vaIndices.has(i),
    isPoc: i === pocIdx,
  }));

  return {
    poc: buckets[pocIdx].priceLevel,
    valueAreaLow: buckets[vaArr[0]].priceLevel,
    valueAreaHigh: buckets[vaArr[vaArr.length - 1]].priceLevel,
    buckets,
  };
}

export function buildTechnicalDeepDive(ticker: string): TechnicalDeepDive | null {
  const sec = getSecurityByTicker(ticker);
  if (!sec) return null;
  const bars = sec.bars;
  const closes = bars.map((b) => b.close);
  const n = bars.length;
  const last = bars[n - 1];
  const prev = bars[n - 2];

  // Volume Profile
  const volumeProfile = computeVolumeProfile(bars, 22);

  // Volatility Cone (10d, 20d, 60d, 120d)
  const rets = logReturns(closes);
  const windows = [
    { label: '10D', w: 10 },
    { label: '20D', w: 20 },
    { label: '60D', w: 60 },
    { label: '120D', w: 120 },
  ];
  const volatilityCone = windows.map(({ label, w }) => {
    const samples: number[] = [];
    for (let i = w; i <= rets.length; i++) {
      samples.push(annualizedVol(rets.slice(i - w, i)));
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const currentHv = annualizedVol(rets.slice(-w));
    return {
      window: label,
      currentHv,
      p10: percentile(sorted, 0.1),
      median: percentile(sorted, 0.5),
      p90: percentile(sorted, 0.9),
    };
  });

  // Classic & Fibonacci Pivots (from prior bar)
  const p = (prev.high + prev.low + prev.close) / 3;
  const range = Math.max(0.01, prev.high - prev.low);
  const pivots = {
    r3: Number((prev.high + 2 * (p - prev.low)).toFixed(2)),
    r2: Number((p + range).toFixed(2)),
    r1: Number((2 * p - prev.low).toFixed(2)),
    pivot: Number(p.toFixed(2)),
    s1: Number((2 * p - prev.high).toFixed(2)),
    s2: Number((p - range).toFixed(2)),
    s3: Number((prev.low - 2 * (prev.high - p)).toFixed(2)),
    fibR1: Number((p + 0.382 * range).toFixed(2)),
    fibR2: Number((p + 0.618 * range).toFixed(2)),
    fibS1: Number((p - 0.382 * range).toFixed(2)),
    fibS2: Number((p - 0.618 * range).toFixed(2)),
  };

  // OBV, CMF, MACD, ADX series over trailing 90 bars
  let obv = 0;
  let ema12 = closes[0];
  let ema26 = closes[0];
  let macdSig = 0;
  const indicatorSeries: TechnicalDeepDive['indicatorSeries'] = [];

  for (let i = 1; i < n; i++) {
    const b = bars[i];
    const pb = bars[i - 1];
    if (b.close > pb.close) obv += b.volume;
    else if (b.close < pb.close) obv -= b.volume;

    ema12 = b.close * (2 / 13) + ema12 * (11 / 13);
    ema26 = b.close * (2 / 27) + ema26 * (25 / 27);
    const macd = ema12 - ema26;
    macdSig = macd * (2 / 10) + macdSig * (8 / 10);

    // 20-bar CMF
    let mfv = 0;
    let volSum = 0;
    for (let j = Math.max(0, i - 19); j <= i; j++) {
      const bj = bars[j];
      const rng = Math.max(0.001, bj.high - bj.low);
      const mult = (bj.close - bj.low - (bj.high - bj.close)) / rng;
      mfv += mult * bj.volume;
      volSum += bj.volume;
    }
    const cmf = volSum > 0 ? mfv / volSum : 0;

    // Approximate ADX strength from smoothed directional move
    let dmPlus = 0;
    let dmMinus = 0;
    let trSum = 0;
    for (let j = Math.max(1, i - 13); j <= i; j++) {
      const curr = bars[j];
      const prevBar = bars[j - 1];
      const upMove = curr.high - prevBar.high;
      const dnMove = prevBar.low - curr.low;
      if (upMove > dnMove && upMove > 0) dmPlus += upMove;
      if (dnMove > upMove && dnMove > 0) dmMinus += dnMove;
      trSum += Math.max(curr.high - curr.low, Math.abs(curr.high - prevBar.close), Math.abs(curr.low - prevBar.close));
    }
    const diP = trSum > 0 ? (dmPlus / trSum) * 100 : 0;
    const diM = trSum > 0 ? (dmMinus / trSum) * 100 : 0;
    const adx = diP + diM > 0 ? (Math.abs(diP - diM) / (diP + diM)) * 100 : 0;

    if (i >= n - 90) {
      indicatorSeries.push({
        date: b.time,
        close: b.close,
        obv: Math.round(obv / 1_000_000),
        cmf: Number(cmf.toFixed(3)),
        macd: Number(macd.toFixed(2)),
        macdSignal: Number(macdSig.toFixed(2)),
        macdHist: Number((macd - macdSig).toFixed(2)),
        adx: Number(adx.toFixed(1)),
      });
    }
  }

  const latestInd = indicatorSeries[indicatorSeries.length - 1];
  const obvStart = indicatorSeries[0]?.obv ?? 0;
  const obvTrend =
    latestInd.obv > obvStart * 1.04 ? 'Accumulation' : latestInd.obv < obvStart * 0.96 ? 'Distribution' : 'Neutral';

  // Directional Movement snapshot
  let dmP = 0;
  let dmM = 0;
  let trS = 0;
  for (let j = n - 14; j < n; j++) {
    const up = bars[j].high - bars[j - 1].high;
    const dn = bars[j - 1].low - bars[j].low;
    if (up > dn && up > 0) dmP += up;
    if (dn > up && dn > 0) dmM += dn;
    trS += Math.max(bars[j].high - bars[j].low, Math.abs(bars[j].high - bars[j - 1].close), Math.abs(bars[j].low - bars[j - 1].close));
  }
  const diPlus14 = Number(((dmP / Math.max(0.01, trS)) * 100).toFixed(1));
  const diMinus14 = Number(((dmM / Math.max(0.01, trS)) * 100).toFixed(1));

  // Keltner Channels & Squeeze Detection
  const keltnerMid = sec.technicals.ema21;
  const keltnerUpper = Number((keltnerMid + 2 * sec.technicals.atr14).toFixed(2));
  const keltnerLower = Number((keltnerMid - 2 * sec.technicals.atr14).toFixed(2));
  const squeezeActive = sec.technicals.bbUpper <= keltnerUpper && sec.technicals.bbLower >= keltnerLower;

  // Ichimoku Cloud check (Tenkan 9, Kijun 26, Senkou A/B)
  const hiLoMid = (slice: OHLCVBar[]) => (Math.max(...slice.map((x) => x.high)) + Math.min(...slice.map((x) => x.low))) / 2;
  const tenkan = hiLoMid(bars.slice(-9));
  const kijun = hiLoMid(bars.slice(-26));
  const senkouA = (tenkan + kijun) / 2;
  const senkouB = hiLoMid(bars.slice(-52));
  const cloudTop = Math.max(senkouA, senkouB);
  const cloudBot = Math.min(senkouA, senkouB);
  const ichimokuSignal = last.close > cloudTop ? 'Above Cloud' : last.close < cloudBot ? 'Below Cloud' : 'Inside Cloud';

  // Gap analysis last 60 bars
  let gapCount60d = 0;
  let filled = 0;
  for (let i = Math.max(1, n - 60); i < n; i++) {
    const gapPct = Math.abs((bars[i].open - bars[i - 1].close) / bars[i - 1].close) * 100;
    if (gapPct >= 1.5) {
      gapCount60d++;
      const future = bars.slice(i);
      const target = bars[i - 1].close;
      const wasFilled =
        bars[i].open > target
          ? future.some((f) => f.low <= target)
          : future.some((f) => f.high >= target);
      if (wasFilled) filled++;
    }
  }
  const gapFillRatePct = gapCount60d > 0 ? Math.round((filled / gapCount60d) * 100) : 0;

  // Drawdown & Upside/Downside Beta vs SPY
  let peak = closes[0];
  let maxDd = 0;
  let underWaterDays = 0;
  let longestUw = 0;
  const recoveryRuns: number[] = [];
  for (const c of closes) {
    if (c >= peak) {
      if (underWaterDays > 0) recoveryRuns.push(underWaterDays);
      underWaterDays = 0;
      peak = c;
    } else {
      underWaterDays++;
      if (underWaterDays > longestUw) longestUw = underWaterDays;
      const dd = ((c - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }
  const avgRecoveryDays = recoveryRuns.length ? Math.round(recoveryRuns.reduce((a, b) => a + b, 0) / recoveryRuns.length) : 0;

  const spyRets = logReturns(SPY_BARS.map((b) => b.close));
  const upPairs = rets.map((r, i) => ({ s: r, b: spyRets[i] ?? 0 })).filter((x) => x.b > 0);
  const dnPairs = rets.map((r, i) => ({ s: r, b: spyRets[i] ?? 0 })).filter((x) => x.b < 0);
  const calcSlope = (pairs: Array<{ s: number; b: number }>) => {
    if (pairs.length < 5) return sec.beta;
    const mb = pairs.reduce((a, x) => a + x.b, 0) / pairs.length;
    const ms = pairs.reduce((a, x) => a + x.s, 0) / pairs.length;
    const cov = pairs.reduce((a, x) => a + (x.s - ms) * (x.b - mb), 0);
    const vr = pairs.reduce((a, x) => a + (x.b - mb) ** 2, 0);
    return vr > 0 ? Number((cov / vr).toFixed(2)) : sec.beta;
  };

  const stochBase = Math.max(0, Math.min(100, (sec.technicals.rsi14 - 28) * 1.9));

  return {
    ticker: sec.ticker,
    spotPrice: last.close,
    volumeProfile,
    volatilityCone,
    pivots,
    oscillators: {
      adx14: latestInd.adx,
      diPlus14,
      diMinus14,
      stochRsiK: Number(stochBase.toFixed(1)),
      stochRsiD: Number((stochBase * 0.94).toFixed(1)),
      cmf20: latestInd.cmf,
      obvTrend,
      keltnerUpper,
      keltnerMid,
      keltnerLower,
      squeezeActive,
      ichimokuSignal,
      gapCount60d,
      gapFillRatePct,
    },
    indicatorSeries,
    drawdownStats: {
      currentDrawdownPct: sec.technicals.drawdownFromHighPct,
      maxDrawdown210dPct: Number(maxDd.toFixed(2)),
      avgRecoveryDays,
      longestUnderWaterDays: longestUw,
      downsideBeta: calcSlope(dnPairs),
      upsideBeta: calcSlope(upPairs),
    },
    timestamp: SNAPSHOT_TIMESTAMP,
  };
}
