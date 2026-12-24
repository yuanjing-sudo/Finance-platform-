import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type Time,
} from 'lightweight-charts';
import type { OHLCVBar } from '../types/terminal';
import { fmtPrice } from '../lib/format';

interface InteractiveChartProps {
  ticker: string;
  bars: OHLCVBar[];
  benchmark?: Array<{ time: string; close: number }>;
  invalidationLevel?: number;
  targetZoneLow?: number;
  targetZoneHigh?: number;
}

type RangeKey = '1M' | '3M' | '6M' | 'ALL';

function computeSMA(bars: OHLCVBar[], period: number) {
  const out: Array<{ time: Time; value: number }> = [];
  for (let i = period - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    out.push({ time: bars[i].time as Time, value: Number((sum / period).toFixed(2)) });
  }
  return out;
}

function computeEMA(bars: OHLCVBar[], period: number) {
  const out: Array<{ time: Time; value: number }> = [];
  const k = 2 / (period + 1);
  let val = bars[0]?.close ?? 0;
  for (let i = 0; i < bars.length; i++) {
    val = bars[i].close * k + val * (1 - k);
    if (i >= period - 1) out.push({ time: bars[i].time as Time, value: Number(val.toFixed(2)) });
  }
  return out;
}

function computeBB(bars: OHLCVBar[], period = 20) {
  const upper: Array<{ time: Time; value: number }> = [];
  const lower: Array<{ time: Time; value: number }> = [];
  for (let i = period - 1; i < bars.length; i++) {
    const slice = bars.slice(i - period + 1, i + 1).map((b) => b.close);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period);
    upper.push({ time: bars[i].time as Time, value: Number((mean + 2 * sd).toFixed(2)) });
    lower.push({ time: bars[i].time as Time, value: Number((mean - 2 * sd).toFixed(2)) });
  }
  return { upper, lower };
}

function computeRSISeries(bars: OHLCVBar[], period = 14) {
  const out: Array<{ time: Time; value: number }> = [];
  for (let i = period; i < bars.length; i++) {
    let gain = 0;
    let loss = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = bars[j].close - bars[j - 1].close;
      if (diff >= 0) gain += diff;
      else loss -= diff;
    }
    const rs = loss === 0 ? 100 : gain / loss;
    out.push({ time: bars[i].time as Time, value: Number((100 - 100 / (1 + rs)).toFixed(2)) });
  }
  return out;
}

export default function InteractiveChart({
  ticker,
  bars,
  benchmark,
  invalidationLevel,
  targetZoneLow,
  targetZoneHigh,
}: InteractiveChartProps) {
  const mainRef = useRef<HTMLDivElement>(null);
  const rsiRef = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<RangeKey>('6M');
  const [showSma20, setShowSma20] = useState(true);
  const [showSma50, setShowSma50] = useState(true);
  const [showEma21, setShowEma21] = useState(false);
  const [showBB, setShowBB] = useState(false);
  const [showLevels, setShowLevels] = useState(true);
  const [showBenchmark, setShowBenchmark] = useState(false);
  const [hovered, setHovered] = useState<OHLCVBar | null>(null);

  const sliceBars = (data: OHLCVBar[]) => {
    if (range === '1M') return data.slice(-22);
    if (range === '3M') return data.slice(-64);
    if (range === '6M') return data.slice(-128);
    return data;
  };

  useEffect(() => {
    if (!mainRef.current || bars.length === 0) return;

    const visibleBars = sliceBars(bars);
    const chart: IChartApi = createChart(mainRef.current, {
      height: 390,
      layout: {
        background: { type: ColorType.Solid, color: '#0B101B' },
        textColor: '#94A3B8',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(51, 65, 85, 0.25)' },
        horzLines: { color: 'rgba(51, 65, 85, 0.25)' },
      },
      rightPriceScale: {
        borderColor: 'rgba(51, 65, 85, 0.6)',
      },
      timeScale: {
        borderColor: 'rgba(51, 65, 85, 0.6)',
        timeVisible: false,
      },
      crosshair: {
        vertLine: { color: 'rgba(56, 189, 248, 0.45)', labelBackgroundColor: '#1E293B' },
        horzLine: { color: 'rgba(56, 189, 248, 0.45)', labelBackgroundColor: '#1E293B' },
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
    });

    candleSeries.setData(
      visibleBars.map((b) => ({
        time: b.time as Time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }))
    );

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volSeries.setData(
      visibleBars.map((b) => ({
        time: b.time as Time,
        value: b.volume,
        color: b.close >= b.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
      }))
    );

    const visibleStart = visibleBars[0].time;
    if (showSma20) {
      const s20 = chart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 1, title: 'SMA20' });
      s20.setData(computeSMA(bars, 20).filter((p) => String(p.time) >= visibleStart));
    }
    if (showSma50) {
      const s50 = chart.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, title: 'SMA50' });
      s50.setData(computeSMA(bars, 50).filter((p) => String(p.time) >= visibleStart));
    }
    if (showEma21) {
      const e21 = chart.addSeries(LineSeries, { color: '#A78BFA', lineWidth: 1, title: 'EMA21' });
      e21.setData(computeEMA(bars, 21).filter((p) => String(p.time) >= visibleStart));
    }
    if (showBB) {
      const bb = computeBB(bars, 20);
      const u = chart.addSeries(LineSeries, { color: 'rgba(148, 163, 184, 0.5)', lineWidth: 1, lineStyle: 2 });
      const l = chart.addSeries(LineSeries, { color: 'rgba(148, 163, 184, 0.5)', lineWidth: 1, lineStyle: 2 });
      u.setData(bb.upper.filter((p) => String(p.time) >= visibleStart));
      l.setData(bb.lower.filter((p) => String(p.time) >= visibleStart));
    }
    if (showBenchmark && benchmark && benchmark.length > 0) {
      const benchMap = new Map(benchmark.map((b) => [b.time, b.close]));
      const baseStock = visibleBars[0].close;
      const baseBench = benchMap.get(visibleStart) ?? benchmark[0].close;
      const bSeries = chart.addSeries(LineSeries, { color: '#64748B', lineWidth: 1, lineStyle: 1, title: 'SPY (Indexed)' });
      bSeries.setData(
        visibleBars
          .filter((b) => benchMap.has(b.time))
          .map((b) => ({
            time: b.time as Time,
            value: Number(((benchMap.get(b.time)! / baseBench) * baseStock).toFixed(2)),
          }))
      );
    }

    if (showLevels) {
      if (invalidationLevel) {
        candleSeries.createPriceLine({
          price: invalidationLevel,
          color: '#EF4444',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: 'Invalidation',
        });
      }
      if (targetZoneLow) {
        candleSeries.createPriceLine({
          price: targetZoneLow,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: 'Target Base',
        });
      }
      if (targetZoneHigh) {
        candleSeries.createPriceLine({
          price: targetZoneHigh,
          color: '#34D399',
          lineWidth: 1,
          lineStyle: 3,
          axisLabelVisible: true,
          title: 'Target Bull',
        });
      }
    }

    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHovered(null);
        return;
      }
      const match = visibleBars.find((b) => b.time === String(param.time));
      setHovered(match ?? null);
    });

    const handleResize = () => {
      if (mainRef.current) chart.applyOptions({ width: mainRef.current.clientWidth });
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
    };
  }, [bars, benchmark, range, showSma20, showSma50, showEma21, showBB, showLevels, showBenchmark, invalidationLevel, targetZoneLow, targetZoneHigh]);

  useEffect(() => {
    if (!rsiRef.current || bars.length === 0) return;
    const visibleBars = sliceBars(bars);
    const visibleStart = visibleBars[0].time;
    const rChart = createChart(rsiRef.current, {
      height: 110,
      layout: {
        background: { type: ColorType.Solid, color: '#0B101B' },
        textColor: '#64748B',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(51, 65, 85, 0.2)' },
        horzLines: { color: 'rgba(51, 65, 85, 0.2)' },
      },
      rightPriceScale: { borderColor: 'rgba(51, 65, 85, 0.5)' },
      timeScale: { borderColor: 'rgba(51, 65, 85, 0.5)', timeVisible: false },
    });
    const rSeries = rChart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 1, title: 'RSI(14)' });
    rSeries.setData(computeRSISeries(bars, 14).filter((p) => String(p.time) >= visibleStart));
    rSeries.createPriceLine({ price: 70, color: 'rgba(239, 68, 68, 0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
    rSeries.createPriceLine({ price: 30, color: 'rgba(16, 185, 129, 0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
    rChart.timeScale().fitContent();
    const handleResize = () => {
      if (rsiRef.current) rChart.applyOptions({ width: rsiRef.current.clientWidth });
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      rChart.remove();
    };
  }, [bars, range]);

  const activeBar = hovered ?? bars[bars.length - 1];

  return (
    <div className="border border-slate-800 bg-[#0B101B]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-3 py-2">
        <div className="flex items-center gap-1">
          {(['1M', '3M', '6M', 'ALL'] as RangeKey[]).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`px-2.5 py-1 font-mono text-xs transition-colors ${
                range === r ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {[
            { label: 'SMA 20', active: showSma20, toggle: () => setShowSma20((v) => !v) },
            { label: 'SMA 50', active: showSma50, toggle: () => setShowSma50((v) => !v) },
            { label: 'EMA 21', active: showEma21, toggle: () => setShowEma21((v) => !v) },
            { label: 'Bollinger', active: showBB, toggle: () => setShowBB((v) => !v) },
            { label: 'Setup Levels', active: showLevels, toggle: () => setShowLevels((v) => !v) },
            { label: 'vs SPY', active: showBenchmark, toggle: () => setShowBenchmark((v) => !v) },
          ].map((btn) => (
            <button
              key={btn.label}
              onClick={btn.toggle}
              className={`border px-2 py-1 text-xs transition-colors whitespace-nowrap ${
                btn.active
                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 text-slate-400 hover:border-slate-600 hover:text-slate-200'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* OHLCV Readout */}
      {activeBar && (
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-800/50 px-3 py-1.5 font-mono text-xs tabular-nums text-slate-400">
          <span className="font-semibold text-white">{ticker}</span>
          <span>{activeBar.time}</span>
          <span>
            O <span className="text-slate-200">{fmtPrice(activeBar.open)}</span>
          </span>
          <span>
            H <span className="text-slate-200">{fmtPrice(activeBar.high)}</span>
          </span>
          <span>
            L <span className="text-slate-200">{fmtPrice(activeBar.low)}</span>
          </span>
          <span>
            C <span className={activeBar.close >= activeBar.open ? 'text-emerald-400' : 'text-rose-400'}>{fmtPrice(activeBar.close)}</span>
          </span>
          <span>
            Vol <span className="text-slate-200">{(activeBar.volume / 1_000_000).toFixed(2)}M</span>
          </span>
          {activeBar.vwap && (
            <span>
              VWAP <span className="text-slate-200">{fmtPrice(activeBar.vwap)}</span>
            </span>
          )}
        </div>
      )}

      <div ref={mainRef} className="w-full" />
      <div className="border-t border-slate-800/70">
        <div className="px-3 py-1 font-mono text-[10px] text-slate-500">RSI (14) · Overbought 70 / Oversold 30</div>
        <div ref={rsiRef} className="w-full" />
      </div>
    </div>
  );
}
