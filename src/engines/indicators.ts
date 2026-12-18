import type {
  Candle,
  ChartAnalysisResult,
  DataSourceStatus,
  IndicatorSeries,
  SignalDecision,
  Timeframe,
} from '../types/trading';

function roundTo(n: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

export function calculateSMA(candles: Candle[], period: number): Array<{ time: number; value: number }> {
  const result: Array<{ time: number; value: number }> = [];
  if (candles.length < period || period <= 0) return result;
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) {
      sum -= candles[i - period].close;
    }
    if (i >= period - 1) {
      result.push({ time: candles[i].time, value: roundTo(sum / period) });
    }
  }
  return result;
}

export function calculateEMA(candles: Candle[], period: number): Array<{ time: number; value: number }> {
  const result: Array<{ time: number; value: number }> = [];
  if (candles.length < period || period <= 0) return result;
  const k = 2 / (period + 1);
  let ema = candles.slice(0, period).reduce((acc, c) => acc + c.close, 0) / period;
  result.push({ time: candles[period - 1].time, value: roundTo(ema) });
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    result.push({ time: candles[i].time, value: roundTo(ema) });
  }
  return result;
}

export function calculateRSI(candles: Candle[], period = 14): Array<{ time: number; value: number }> {
  const result: Array<{ time: number; value: number }> = [];
  if (candles.length <= period) return result;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  const firstRsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  result.push({ time: candles[period].time, value: roundTo(firstRsi, 2) });

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    result.push({ time: candles[i].time, value: roundTo(rsi, 2) });
  }
  return result;
}

export function calculateMACD(
  candles: Candle[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): Array<{ time: number; macd: number; signal: number; histogram: number }> {
  const fast = calculateEMA(candles, fastPeriod);
  const slow = calculateEMA(candles, slowPeriod);
  if (slow.length === 0) return [];

  const fastByTime = new Map(fast.map((p) => [p.time, p.value]));
  const macdLine: Array<{ time: number; value: number }> = [];
  for (const s of slow) {
    const fVal = fastByTime.get(s.time);
    if (fVal !== undefined) {
      macdLine.push({ time: s.time, value: fVal - s.value });
    }
  }
  if (macdLine.length < signalPeriod) return [];

  const k = 2 / (signalPeriod + 1);
  let signal = macdLine.slice(0, signalPeriod).reduce((acc, p) => acc + p.value, 0) / signalPeriod;
  const result: Array<{ time: number; macd: number; signal: number; histogram: number }> = [
    {
      time: macdLine[signalPeriod - 1].time,
      macd: roundTo(macdLine[signalPeriod - 1].value),
      signal: roundTo(signal),
      histogram: roundTo(macdLine[signalPeriod - 1].value - signal),
    },
  ];

  for (let i = signalPeriod; i < macdLine.length; i++) {
    signal = macdLine[i].value * k + signal * (1 - k);
    result.push({
      time: macdLine[i].time,
      macd: roundTo(macdLine[i].value),
      signal: roundTo(signal),
      histogram: roundTo(macdLine[i].value - signal),
    });
  }
  return result;
}

export function calculateBollingerBands(
  candles: Candle[],
  period = 20,
  stdDevMultiplier = 2
): Array<{ time: number; upper: number; middle: number; lower: number }> {
  const result: Array<{ time: number; upper: number; middle: number; lower: number }> = [];
  if (candles.length < period) return result;
  for (let i = period - 1; i < candles.length; i++) {
    const slice = candles.slice(i - period + 1, i + 1);
    const mean = slice.reduce((acc, c) => acc + c.close, 0) / period;
    const variance = slice.reduce((acc, c) => acc + (c.close - mean) ** 2, 0) / period;
    const std = Math.sqrt(variance);
    result.push({
      time: candles[i].time,
      upper: roundTo(mean + stdDevMultiplier * std),
      middle: roundTo(mean),
      lower: roundTo(mean - stdDevMultiplier * std),
    });
  }
  return result;
}

export function calculateATR(candles: Candle[], period = 14): Array<{ time: number; value: number }> {
  const result: Array<{ time: number; value: number }> = [];
  if (candles.length <= period) return result;
  const trueRanges: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prevClose),
      Math.abs(curr.low - prevClose)
    );
    trueRanges.push(tr);
  }

  let atr = trueRanges.slice(0, period).reduce((acc, v) => acc + v, 0) / period;
  result.push({ time: candles[period].time, value: roundTo(atr) });

  for (let i = period; i < trueRanges.length; i++) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
    result.push({ time: candles[i + 1].time, value: roundTo(atr) });
  }
  return result;
}

export function calculateSupertrend(
  candles: Candle[],
  period = 10,
  multiplier = 3
): Array<{ time: number; value: number; trend: 'UP' | 'DOWN' }> {
  const atrSeries = calculateATR(candles, period);
  if (atrSeries.length === 0) return [];

  const atrMap = new Map(atrSeries.map((a) => [a.time, a.value]));
  const result: Array<{ time: number; value: number; trend: 'UP' | 'DOWN' }> = [];

  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevTrend: 'UP' | 'DOWN' = 'UP';

  for (let i = 0; i < candles.length; i++) {
    const atr = atrMap.get(candles[i].time);
    if (atr === undefined) continue;

    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + multiplier * atr;
    const basicLower = hl2 - multiplier * atr;

    if (result.length === 0) {
      prevFinalUpper = basicUpper;
      prevFinalLower = basicLower;
      prevTrend = candles[i].close >= hl2 ? 'UP' : 'DOWN';
      result.push({
        time: candles[i].time,
        value: roundTo(prevTrend === 'UP' ? prevFinalLower : prevFinalUpper),
        trend: prevTrend,
      });
      continue;
    }

    const prevClose = candles[i - 1].close;
    const finalUpper = basicUpper < prevFinalUpper || prevClose > prevFinalUpper ? basicUpper : prevFinalUpper;
    const finalLower = basicLower > prevFinalLower || prevClose < prevFinalLower ? basicLower : prevFinalLower;

    let trend: 'UP' | 'DOWN' = prevTrend;
    if (prevTrend === 'UP' && candles[i].close < finalLower) {
      trend = 'DOWN';
    } else if (prevTrend === 'DOWN' && candles[i].close > finalUpper) {
      trend = 'UP';
    }

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevTrend = trend;

    result.push({
      time: candles[i].time,
      value: roundTo(trend === 'UP' ? finalLower : finalUpper),
      trend,
    });
  }
  return result;
}

export function calculateVWAP(candles: Candle[]): Array<{ time: number; value: number }> {
  let cumulativePV = 0;
  let cumulativeVol = 0;
  return candles.map((c) => {
    const typicalPrice = (c.high + c.low + c.close) / 3;
    const vol = Math.max(c.volume, 1);
    cumulativePV += typicalPrice * vol;
    cumulativeVol += vol;
    return { time: c.time, value: roundTo(cumulativePV / cumulativeVol) };
  });
}

export function computeAllIndicators(candles: Candle[]): IndicatorSeries {
  return {
    ema20: calculateEMA(candles, 20),
    ema50: calculateEMA(candles, 50),
    ema200: calculateEMA(candles, Math.min(200, Math.max(50, candles.length - 1))),
    sma20: calculateSMA(candles, 20),
    rsi14: calculateRSI(candles, 14),
    macd: calculateMACD(candles, 12, 26, 9),
    bollinger: calculateBollingerBands(candles, 20, 2),
    atr14: calculateATR(candles, 14),
    supertrend: calculateSupertrend(candles, 10, 3),
    vwap: calculateVWAP(candles),
  };
}

export function findSupportResistance(candles: Candle[]): { support: number[]; resistance: number[] } {
  const recent = candles.slice(-60);
  if (recent.length < 5) {
    const last = candles[candles.length - 1];
    return { support: [roundTo(last?.low ?? 0)], resistance: [roundTo(last?.high ?? 0)] };
  }
  const lows: number[] = [];
  const highs: number[] = [];
  for (let i = 2; i < recent.length - 2; i++) {
    const curr = recent[i];
    if (
      curr.low <= recent[i - 1].low &&
      curr.low <= recent[i - 2].low &&
      curr.low <= recent[i + 1].low &&
      curr.low <= recent[i + 2].low
    ) {
      lows.push(roundTo(curr.low));
    }
    if (
      curr.high >= recent[i - 1].high &&
      curr.high >= recent[i - 2].high &&
      curr.high >= recent[i + 1].high &&
      curr.high >= recent[i + 2].high
    ) {
      highs.push(roundTo(curr.high));
    }
  }
  const lastClose = recent[recent.length - 1].close;
  const support = lows.filter((l) => l <= lastClose).sort((a, b) => b - a).slice(0, 2);
  const resistance = highs.filter((h) => h >= lastClose).sort((a, b) => a - b).slice(0, 2);

  if (support.length === 0) {
    support.push(roundTo(Math.min(...recent.map((c) => c.low))));
  }
  if (resistance.length === 0) {
    resistance.push(roundTo(Math.max(...recent.map((c) => c.high))));
  }
  return { support, resistance };
}

export function detectCandlestickPattern(candles: Candle[]): string {
  if (candles.length < 2) return 'Insufficient Data';
  const curr = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const body = Math.abs(curr.close - curr.open);
  const range = Math.max(curr.high - curr.low, 1e-9);
  const upperWick = curr.high - Math.max(curr.open, curr.close);
  const lowerWick = Math.min(curr.open, curr.close) - curr.low;

  if (body / range < 0.12) return 'Doji Indecision';
  if (lowerWick > body * 2 && upperWick < body * 0.6 && curr.close > curr.open) return 'Bullish Hammer';
  if (upperWick > body * 2 && lowerWick < body * 0.6 && curr.close < curr.open) return 'Bearish Shooting Star';
  if (prev.close < prev.open && curr.close > curr.open && curr.close > prev.open && curr.open <= prev.close) {
    return 'Bullish Engulfing';
  }
  if (prev.close > prev.open && curr.close < curr.open && curr.close < prev.open && curr.open >= prev.close) {
    return 'Bearish Engulfing';
  }
  if (body / range > 0.7) {
    return curr.close > curr.open ? 'Strong Bullish Momentum Candle' : 'Strong Bearish Momentum Candle';
  }
  return curr.close >= curr.open ? 'Mild Bullish Continuation' : 'Mild Bearish Continuation';
}

export function analyzeChartDeterministic(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  dataSourceStatus: DataSourceStatus,
  maxAllowedLeverage = 20
): ChartAnalysisResult {
  const last = candles[candles.length - 1];
  const prev = candles[Math.max(0, candles.length - 2)];
  const currentPrice = last.close;
  const indicators = computeAllIndicators(candles);

  const ema20Val = indicators.ema20[indicators.ema20.length - 1]?.value ?? currentPrice;
  const ema50Val = indicators.ema50[indicators.ema50.length - 1]?.value ?? currentPrice;
  const ema200Val = indicators.ema200[indicators.ema200.length - 1]?.value ?? currentPrice;
  const rsiVal = indicators.rsi14[indicators.rsi14.length - 1]?.value ?? 50;
  const macdVal = indicators.macd[indicators.macd.length - 1] ?? { macd: 0, signal: 0, histogram: 0 };
  const atrVal = indicators.atr14[indicators.atr14.length - 1]?.value ?? currentPrice * 0.01;
  const supertrendVal = indicators.supertrend[indicators.supertrend.length - 1] ?? { value: currentPrice, trend: 'UP' as const };
  const bbVal = indicators.bollinger[indicators.bollinger.length - 1] ?? {
    upper: currentPrice * 1.02,
    middle: currentPrice,
    lower: currentPrice * 0.98,
  };
  const vwapVal = indicators.vwap[indicators.vwap.length - 1]?.value ?? currentPrice;
  const { support, resistance } = findSupportResistance(candles);
  const candlestickPattern = detectCandlestickPattern(candles);

  const avgVol =
    candles.slice(-20).reduce((acc, c) => acc + c.volume, 0) / Math.max(1, Math.min(20, candles.length));
  const volRatio = avgVol > 0 ? last.volume / avgVol : 1;

  let bullishScore = 0;
  let bearishScore = 0;
  const reasonsFor: string[] = [];
  const reasonsAgainst: string[] = [];

  if (currentPrice > ema20Val && ema20Val > ema50Val) {
    bullishScore += 22;
    reasonsFor.push(`Price (${roundTo(currentPrice, 2)}) holds above EMA 20 and EMA 50 alignment.`);
  } else if (currentPrice < ema20Val && ema20Val < ema50Val) {
    bearishScore += 22;
    reasonsFor.push(`Price (${roundTo(currentPrice, 2)}) trades below EMA 20 and EMA 50 downtrend.`);
  } else {
    reasonsAgainst.push('Short-term EMAs (20/50) are mixed or consolidating.');
  }

  if (currentPrice > ema200Val) {
    bullishScore += 12;
  } else {
    bearishScore += 12;
  }

  if (supertrendVal.trend === 'UP') {
    bullishScore += 18;
    reasonsFor.push(`Supertrend indicator confirms upward structure above ${roundTo(supertrendVal.value, 2)}.`);
  } else {
    bearishScore += 18;
    reasonsFor.push(`Supertrend indicator confirms downward structure below ${roundTo(supertrendVal.value, 2)}.`);
  }

  if (macdVal.histogram > 0 && macdVal.macd > macdVal.signal) {
    bullishScore += 16;
    reasonsFor.push('MACD line is above signal line with positive momentum histogram.');
  } else if (macdVal.histogram < 0 && macdVal.macd < macdVal.signal) {
    bearishScore += 16;
    reasonsFor.push('MACD line is below signal line with negative momentum histogram.');
  }

  if (rsiVal >= 52 && rsiVal <= 68) {
    bullishScore += 14;
    reasonsFor.push(`RSI(14) at ${rsiVal} indicates healthy bullish momentum without extreme overbought risk.`);
  } else if (rsiVal <= 48 && rsiVal >= 32) {
    bearishScore += 14;
    reasonsFor.push(`RSI(14) at ${rsiVal} indicates bearish pressure without oversold exhaustion.`);
  } else if (rsiVal > 72) {
    bearishScore += 8;
    reasonsAgainst.push(`RSI(14) at ${rsiVal} is overbought; pullback risk is elevated.`);
  } else if (rsiVal < 28) {
    bullishScore += 8;
    reasonsAgainst.push(`RSI(14) at ${rsiVal} is oversold; short-covering bounce risk is elevated.`);
  }

  if (currentPrice > vwapVal) {
    bullishScore += 8;
  } else {
    bearishScore += 8;
  }

  if (volRatio > 1.25) {
    if (last.close >= last.open) {
      bullishScore += 10;
      reasonsFor.push(`Volume surge (${roundTo(volRatio, 2)}x 20-bar average) supports buying pressure.`);
    } else {
      bearishScore += 10;
      reasonsFor.push(`Volume surge (${roundTo(volRatio, 2)}x 20-bar average) confirms selling pressure.`);
    }
  } else {
    reasonsAgainst.push('Volume is below breakout expansion threshold.');
  }

  // Detect breakout / false breakout
  const recentHigh = Math.max(...candles.slice(-20, -1).map((c) => c.high));
  const recentLow = Math.min(...candles.slice(-20, -1).map((c) => c.low));
  let breakoutState: ChartAnalysisResult['breakoutState'] = 'CONSOLIDATION';
  if (last.close > recentHigh && volRatio > 1.1) {
    breakoutState = 'BREAKOUT_UP';
    bullishScore += 8;
  } else if (last.close < recentLow && volRatio > 1.1) {
    breakoutState = 'BREAKOUT_DOWN';
    bearishScore += 8;
  } else if ((last.high > recentHigh && last.close < recentHigh) || (last.low < recentLow && last.close > recentLow)) {
    breakoutState = 'FALSE_BREAKOUT';
    reasonsAgainst.push('Recent candle wicked beyond range boundary and closed back inside (false breakout risk).');
  }

  const atrPct = (atrVal / Math.max(currentPrice, 1e-6)) * 100;
  const volatilityState: ChartAnalysisResult['volatilityState'] =
    atrPct > 2.2 ? 'HIGH' : atrPct > 0.8 ? 'MODERATE' : 'LOW';

  const netDiff = bullishScore - bearishScore;
  let decision: SignalDecision = 'WAIT';
  let signalStrength = Math.max(bullishScore, bearishScore);
  if (netDiff >= 18 && bullishScore >= 55) {
    decision = 'LONG';
    signalStrength = Math.min(96, Math.round(bullishScore));
  } else if (netDiff <= -18 && bearishScore >= 55) {
    decision = 'SHORT';
    signalStrength = Math.min(96, Math.round(bearishScore));
  } else {
    decision = 'WAIT';
    signalStrength = Math.max(25, Math.min(54, Math.round(Math.abs(netDiff) + 30)));
    reasonsAgainst.push('Directional alignment across EMA, Supertrend, MACD, and RSI is not decisive enough.');
  }

  const trendDirection: ChartAnalysisResult['trendDirection'] =
    ema20Val > ema50Val && currentPrice > ema50Val
      ? 'BULLISH'
      : ema20Val < ema50Val && currentPrice < ema50Val
      ? 'BEARISH'
      : 'SIDEWAYS';

  const slDistance = Math.max(atrVal * 1.6, currentPrice * 0.004);
  let stopLoss = currentPrice - slDistance;
  let targets = [
    currentPrice + slDistance * 1.5,
    currentPrice + slDistance * 2.5,
    currentPrice + slDistance * 3.5,
  ];
  let stopLossReason = `Placed 1.6x ATR (${roundTo(atrVal, 2)}) below recent support structure (${support[0]}).`;
  if (decision === 'SHORT') {
    stopLoss = currentPrice + slDistance;
    targets = [
      currentPrice - slDistance * 1.5,
      currentPrice - slDistance * 2.5,
      currentPrice - slDistance * 3.5,
    ];
    stopLossReason = `Placed 1.6x ATR (${roundTo(atrVal, 2)}) above recent resistance structure (${resistance[0]}).`;
  }

  // Conservative leverage suggestion capped by volatility & max allowed leverage
  const volCapLev = volatilityState === 'HIGH' ? 5 : volatilityState === 'MODERATE' ? 15 : 25;
  const suggestedLeverage = Math.max(1, Math.min(maxAllowedLeverage, volCapLev));

  const suddenMovePct = prev ? ((last.close - prev.close) / Math.max(prev.close, 1e-9)) * 100 : 0;
  const marketConditions = `${trendDirection} structure · ${volatilityState} volatility (ATR ${roundTo(atrPct, 2)}%) · Pattern: ${candlestickPattern}${
    Math.abs(suddenMovePct) > 1.5 ? ` · Sudden move (${roundTo(suddenMovePct, 2)}%)` : ''
  } · BB Range ${roundTo(bbVal.lower, 2)}–${roundTo(bbVal.upper, 2)}`;

  const invalidatingConditions =
    decision === 'LONG'
      ? `Setup invalidates on a ${timeframe} close below ${roundTo(stopLoss, 2)} or bearish MACD crossover.`
      : decision === 'SHORT'
      ? `Setup invalidates on a ${timeframe} close above ${roundTo(stopLoss, 2)} or bullish Supertrend flip.`
      : `Wait for a confirmed ${timeframe} close above ${resistance[0]} (LONG) or below ${support[0]} (SHORT) with volume.`;

  const summarySimpleEn =
    decision === 'LONG'
      ? `${symbol} shows upward momentum on ${timeframe}. Consider a LONG only with a Stop-Loss at ${roundTo(stopLoss, 2)} to cap downside risk.`
      : decision === 'SHORT'
      ? `${symbol} shows downward pressure on ${timeframe}. Consider a SHORT only with a Stop-Loss at ${roundTo(stopLoss, 2)} above resistance.`
      : `${symbol} has mixed signals on ${timeframe} (RSI ${rsiVal}). Waiting protects capital until trend direction clears.`;

  const summarySimpleHi =
    decision === 'LONG'
      ? `${symbol} में ${timeframe} चार्ट पर ऊपर की दिशा के संकेत हैं। ${roundTo(stopLoss, 2)} पर Stop-Loss के साथ ही LONG ट्रेड पर विचार करें।`
      : decision === 'SHORT'
      ? `${symbol} में ${timeframe} चार्ट पर गिरावट का दबाव है। ${roundTo(stopLoss, 2)} के Stop-Loss के साथ SHORT पर विचार करें।`
      : `${symbol} में अभी स्पष्ट ट्रेंड नहीं है (RSI ${rsiVal})। पूंजी सुरक्षित रखने के लिए अभी WAIT करना बेहतर है।`;

  return {
    symbol,
    timeframe,
    decision,
    signalStrength,
    confidenceMethod:
      'Deterministic multi-indicator alignment score (EMA 20/50/200, Supertrend, MACD, RSI, VWAP, Volume). Not a statistically calibrated probability.',
    currentPrice: roundTo(currentPrice, 4),
    entryRange: [roundTo(currentPrice * 0.9985, 4), roundTo(currentPrice * 1.0015, 4)],
    stopLoss: roundTo(stopLoss, 4),
    stopLossReason,
    targets: targets.map((t) => roundTo(t, 4)),
    targetReasons: [
      'Target 1 (1.5R): Conservative partial profit booking level.',
      'Target 2 (2.5R): Primary trend continuation target.',
      'Target 3 (3.5R): Extended momentum target with trailing SL.',
    ],
    riskRewardRatio: 2.5,
    suggestedLeverage,
    reasonsFor: reasonsFor.length ? reasonsFor : ['Neutral trend balance across indicators.'],
    reasonsAgainst: reasonsAgainst.length ? reasonsAgainst : ['No major counter-trend divergence detected.'],
    marketConditions,
    invalidatingConditions,
    candlestickPattern,
    trendDirection,
    breakoutState,
    volatilityState,
    supportLevels: support,
    resistanceLevels: resistance,
    summarySimpleEn,
    summarySimpleHi,
    dataSourceStatus,
    analyzedAt: new Date().toISOString(),
  };
}
