import { useEffect, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { Candle, DataSourceStatus, IndicatorSeries, Timeframe } from '../types/trading';

interface TradingChartProps {
  symbol: string;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  candles: Candle[];
  indicators: IndicatorSeries | null;
  dataSourceStatus: DataSourceStatus;
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

export function TradingChart({
  symbol,
  timeframe,
  onTimeframeChange,
  candles,
  indicators,
  dataSourceStatus,
}: TradingChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const [chartType, setChartType] = useState<'CANDLE' | 'LINE' | 'AREA'>('CANDLE');
  const [showEma20, setShowEma20] = useState(true);
  const [showEma50, setShowEma50] = useState(true);
  const [showEma200, setShowEma200] = useState(false);
  const [showSma20, setShowSma20] = useState(false);
  const [showBollinger, setShowBollinger] = useState(false);
  const [showSupertrend, setShowSupertrend] = useState(true);
  const [showVwap, setShowVwap] = useState(false);
  const [showVolume, setShowVolume] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const latestRsi = indicators?.rsi14[indicators.rsi14.length - 1]?.value;
  const latestMacd = indicators?.macd[indicators.macd.length - 1];
  const latestAtr = indicators?.atr14[indicators.atr14.length - 1]?.value;
  const latestSupertrend = indicators?.supertrend[indicators.supertrend.length - 1];

  useEffect(() => {
    const el = containerRef.current;
    if (!el || candles.length === 0) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0B0F18' },
        textColor: '#94A3B8',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#6366F1', width: 1, style: 2 },
        horzLine: { color: '#6366F1', width: 1, style: 2 },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
        timeVisible: true,
        secondsVisible: timeframe === '1m',
      },
      width: el.clientWidth,
      height: isFullscreen ? Math.max(520, window.innerHeight - 160) : 420,
    });
    chartRef.current = chart;

    if (chartType === 'CANDLE') {
      const series = chart.addSeries(CandlestickSeries, {
        upColor: '#10B981',
        downColor: '#EF4444',
        borderVisible: false,
        wickUpColor: '#10B981',
        wickDownColor: '#EF4444',
      });
      series.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    } else if (chartType === 'LINE') {
      const series = chart.addSeries(LineSeries, {
        color: '#6366F1',
        lineWidth: 2,
      });
      series.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    } else {
      const series = chart.addSeries(AreaSeries, {
        lineColor: '#6366F1',
        topColor: 'rgba(99, 102, 241, 0.35)',
        bottomColor: 'rgba(99, 102, 241, 0.02)',
        lineWidth: 2,
      });
      series.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    }

    if (showVolume) {
      const volSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: '',
      });
      volSeries.priceScale().applyOptions({
        scaleMargins: { top: 0.82, bottom: 0 },
      });
      volSeries.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(16, 185, 129, 0.25)' : 'rgba(239, 68, 68, 0.25)',
        }))
      );
    }

    if (indicators) {
      if (showEma20 && indicators.ema20.length) {
        const s = chart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 1, title: 'EMA 20' });
        s.setData(indicators.ema20.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
      if (showEma50 && indicators.ema50.length) {
        const s = chart.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, title: 'EMA 50' });
        s.setData(indicators.ema50.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
      if (showEma200 && indicators.ema200.length) {
        const s = chart.addSeries(LineSeries, { color: '#A855F7', lineWidth: 1, title: 'EMA 200' });
        s.setData(indicators.ema200.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
      if (showSma20 && indicators.sma20.length) {
        const s = chart.addSeries(LineSeries, { color: '#E2E8F0', lineWidth: 1, lineStyle: 2, title: 'SMA 20' });
        s.setData(indicators.sma20.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
      if (showBollinger && indicators.bollinger.length) {
        const upper = chart.addSeries(LineSeries, { color: 'rgba(148, 163, 184, 0.45)', lineWidth: 1 });
        const lower = chart.addSeries(LineSeries, { color: 'rgba(148, 163, 184, 0.45)', lineWidth: 1 });
        upper.setData(indicators.bollinger.map((b) => ({ time: b.time as UTCTimestamp, value: b.upper })));
        lower.setData(indicators.bollinger.map((b) => ({ time: b.time as UTCTimestamp, value: b.lower })));
      }
      if (showSupertrend && indicators.supertrend.length) {
        const s = chart.addSeries(LineSeries, {
          color: latestSupertrend?.trend === 'UP' ? '#10B981' : '#EF4444',
          lineWidth: 2,
          title: 'Supertrend',
        });
        s.setData(indicators.supertrend.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
      if (showVwap && indicators.vwap.length) {
        const s = chart.addSeries(LineSeries, { color: '#EC4899', lineWidth: 1, title: 'VWAP' });
        s.setData(indicators.vwap.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
    }

    chart.timeScale().fitContent();

    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
      }
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
      chartRef.current = null;
    };
  }, [
    candles,
    indicators,
    chartType,
    showEma20,
    showEma50,
    showEma200,
    showSma20,
    showBollinger,
    showSupertrend,
    showVwap,
    showVolume,
    isFullscreen,
    timeframe,
    latestSupertrend?.trend,
  ]);

  const statusColor =
    dataSourceStatus === 'LIVE'
      ? 'text-emerald-400'
      : dataSourceStatus === 'DELAYED'
      ? 'text-amber-400'
      : dataSourceStatus === 'SIMULATED'
      ? 'text-indigo-400'
      : 'text-rose-400';

  return (
    <div
      className={`bg-[#0B0F18] border border-slate-800/90 rounded-xl overflow-hidden ${
        isFullscreen ? 'fixed inset-3 z-50 flex flex-col' : ''
      }`}
    >
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800/80 bg-[#0D111A]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold text-sm text-white">{symbol}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className={`font-mono text-xs font-medium ${statusColor}`} data-testid="chart-data-status">
              {dataSourceStatus}
            </span>
          </div>

          <div className="flex items-center gap-0.5 bg-[#070A10] p-0.5 rounded-md border border-slate-800">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange(tf)}
                className={`px-2 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  timeframe === tf
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5 bg-[#070A10] p-0.5 rounded-md border border-slate-800">
            {(['CANDLE', 'LINE', 'AREA'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setChartType(mode)}
                className={`px-2 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                  chartType === mode
                    ? 'bg-slate-800 text-white font-medium'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {mode === 'CANDLE' ? 'Candles' : mode === 'LINE' ? 'Line' : 'Area'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { label: 'EMA20', active: showEma20, toggle: () => setShowEma20((v) => !v) },
            { label: 'EMA50', active: showEma50, toggle: () => setShowEma50((v) => !v) },
            { label: 'EMA200', active: showEma200, toggle: () => setShowEma200((v) => !v) },
            { label: 'SMA20', active: showSma20, toggle: () => setShowSma20((v) => !v) },
            { label: 'BB', active: showBollinger, toggle: () => setShowBollinger((v) => !v) },
            { label: 'Supertrend', active: showSupertrend, toggle: () => setShowSupertrend((v) => !v) },
            { label: 'VWAP', active: showVwap, toggle: () => setShowVwap((v) => !v) },
            { label: 'Vol', active: showVolume, toggle: () => setShowVolume((v) => !v) },
          ].map((ind) => (
            <button
              key={ind.label}
              type="button"
              onClick={ind.toggle}
              className={`px-2 py-1 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 ${
                ind.active
                  ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                  : 'border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
            >
              {ind.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            aria-label={isFullscreen ? 'Exit fullscreen chart' : 'Fullscreen chart'}
            className="p-1.5 text-slate-400 hover:text-white rounded border border-slate-800 hover:border-slate-700"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Canvas mount or Honest Unavailable Banner */}
      {candles.length === 0 ? (
        <div
          data-testid="tradingview-chart-canvas"
          className="h-[420px] flex flex-col items-center justify-center p-6 text-center space-y-2 bg-[#0B0F18]"
        >
          <p className="font-mono text-sm font-semibold text-rose-400">
            Market Data Feed: {dataSourceStatus}
          </p>
          <p className="text-xs text-slate-400 max-w-md">
            Live market data adapter is not available or unreachable for {symbol}. In strict LIVE mode, synthetic placeholder candles are disabled.
          </p>
        </div>
      ) : (
        <div ref={containerRef} data-testid="tradingview-chart-canvas" className="w-full" />
      )}

      {/* Numeric Oscillator Telemetry Strip */}
      <div className="flex flex-wrap items-center gap-6 px-4 py-2 border-t border-slate-800/80 bg-[#0D111A] text-xs font-mono tabular-nums text-slate-400">
        <span>
          RSI(14):{' '}
          <strong className={latestRsi && latestRsi > 70 ? 'text-rose-400' : latestRsi && latestRsi < 30 ? 'text-emerald-400' : 'text-slate-200'}>
            {latestRsi ?? '—'}
          </strong>
        </span>
        <span>
          MACD:{' '}
          <strong className={latestMacd && latestMacd.histogram >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
            {latestMacd ? `${latestMacd.macd} / Sig ${latestMacd.signal}` : '—'}
          </strong>
        </span>
        <span>
          ATR(14): <strong className="text-slate-200">{latestAtr ?? '—'}</strong>
        </span>
        <span>
          Supertrend:{' '}
          <strong className={latestSupertrend?.trend === 'UP' ? 'text-emerald-400' : 'text-rose-400'}>
            {latestSupertrend ? `${latestSupertrend.trend} (${latestSupertrend.value})` : '—'}
          </strong>
        </span>
      </div>
    </div>
  );
}
