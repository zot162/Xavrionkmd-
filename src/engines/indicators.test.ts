import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeChartDeterministic,
  calculateATR,
  calculateBollingerBands,
  calculateEMA,
  calculateMACD,
  calculateRSI,
  calculateSupertrend,
  calculateVWAP,
} from './indicators';
import type { Candle } from '../types/trading';

function makeTrendingCandles(count: number, direction: 'UP' | 'DOWN'): Candle[] {
  const candles: Candle[] = [];
  let price = 100;
  const start = 1700000000;
  for (let i = 0; i < count; i++) {
    const delta = direction === 'UP' ? 0.65 + (i % 3) * 0.1 : -0.65 - (i % 3) * 0.1;
    const open = price;
    const close = Math.max(10, price + delta);
    const high = Math.max(open, close) + 0.5;
    const low = Math.min(open, close) - 0.5;
    candles.push({
      time: start + i * 3600,
      open,
      high,
      low,
      close,
      volume: 1000 + (i === count - 1 ? 1500 : i * 10),
    });
    price = close;
  }
  return candles;
}

test('technical indicators compute valid aligned series', () => {
  const candles = makeTrendingCandles(80, 'UP');
  const ema20 = calculateEMA(candles, 20);
  const rsi = calculateRSI(candles, 14);
  const macd = calculateMACD(candles);
  const bb = calculateBollingerBands(candles);
  const atr = calculateATR(candles, 14);
  const supertrend = calculateSupertrend(candles, 10, 3);
  const vwap = calculateVWAP(candles);

  assert.equal(ema20.length, 61);
  assert.ok(rsi.length > 50);
  assert.ok(rsi[rsi.length - 1].value > 60);
  assert.ok(macd.length > 20);
  assert.ok(bb[bb.length - 1].upper > bb[bb.length - 1].lower);
  assert.ok(atr[atr.length - 1].value > 0);
  assert.equal(supertrend[supertrend.length - 1].trend, 'UP');
  assert.equal(vwap.length, candles.length);
});

test('chart analysis identifies uptrend LONG setup with valid Stop-Loss and targets', () => {
  const upCandles = makeTrendingCandles(80, 'UP');
  const analysis = analyzeChartDeterministic('BTCUSDT', '1h', upCandles, 'SIMULATED', 50);

  assert.equal(analysis.decision, 'LONG');
  assert.ok(analysis.stopLoss < analysis.currentPrice);
  assert.ok(analysis.targets[0] > analysis.currentPrice);
  assert.ok(analysis.targets[2] > analysis.targets[0]);
  assert.ok(analysis.confidenceMethod.includes('Not a statistically calibrated probability'));
});

test('chart analysis identifies downtrend SHORT setup with Stop-Loss above price', () => {
  const downCandles = makeTrendingCandles(80, 'DOWN');
  const analysis = analyzeChartDeterministic('BTCUSDT', '1h', downCandles, 'SIMULATED', 20);

  assert.equal(analysis.decision, 'SHORT');
  assert.ok(analysis.stopLoss > analysis.currentPrice);
  assert.ok(analysis.targets[0] < analysis.currentPrice);
  assert.ok(analysis.suggestedLeverage <= 20);
});
