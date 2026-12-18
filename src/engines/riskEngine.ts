import type { OrderValidationInput, OrderValidationResult, RiskCheckItem } from '../types/trading';

function roundTo(n: number, decimals = 4): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

export function calculateLiquidationPrice(
  side: 'LONG' | 'SHORT',
  entryPrice: number,
  leverage: number,
  maintenanceMarginRate = 0.005
): number {
  const safeLev = Math.max(1, leverage);
  if (side === 'LONG') {
    return roundTo(Math.max(0, entryPrice * (1 - 1 / safeLev + maintenanceMarginRate)), 4);
  }
  return roundTo(entryPrice * (1 + 1 / safeLev - maintenanceMarginRate), 4);
}

export function validateOrderRisk(input: OrderValidationInput): OrderValidationResult {
  const checks: RiskCheckItem[] = [];
  const rejections: string[] = [];

  const addCheck = (rule: string, passed: boolean, detail: string) => {
    checks.push({ rule, passed, detail });
    if (!passed) rejections.push(detail);
  };

  // 1. Emergency Kill Switch
  addCheck(
    'Emergency Kill Switch',
    !input.riskSettings.killSwitchActive,
    input.riskSettings.killSwitchActive
      ? 'Emergency kill switch is active. All new orders are blocked.'
      : 'Kill switch inactive.'
  );

  // 2. Quantity & Price sanity
  const validQtyPrice = Number.isFinite(input.quantity) && input.quantity > 0 && Number.isFinite(input.entryPrice) && input.entryPrice > 0;
  addCheck(
    'Order Size & Price',
    validQtyPrice,
    validQtyPrice ? `Qty ${input.quantity} @ ${input.entryPrice}` : 'Quantity and entry price must be positive numbers.'
  );

  // 3. Stop-Loss Direction & Minimum Distance Validation
  const minDistance = Math.max(input.tickSize * 2, input.entryPrice * 0.001);
  const slDirectionValid =
    input.side === 'LONG'
      ? input.stopLoss > 0 && input.stopLoss <= input.entryPrice - minDistance
      : input.stopLoss >= input.entryPrice + minDistance;
  addCheck(
    'Stop-Loss Direction & Distance',
    slDirectionValid,
    slDirectionValid
      ? `Stop-Loss ${input.stopLoss} protects ${input.side} entry ${input.entryPrice}.`
      : `Invalid Stop-Loss (${input.stopLoss}) for ${input.side} @ ${input.entryPrice}. Minimum distance is ${roundTo(minDistance, 4)}.`
  );

  // 4. Leverage Policy & Platform Cap (never silently increase leverage)
  const platformCap = Math.min(input.accountMaxLeverage, input.instrumentMaxLeverage);
  const policyCap =
    input.leveragePolicy === 'USER_MAX'
      ? Math.min(platformCap, Math.max(1, input.userMaxLeverage))
      : platformCap;

  const effectiveLeverage = Math.max(1, input.requestedLeverage);
  const leverageWithinCap = effectiveLeverage <= policyCap;
  addCheck(
    'Leverage Cap',
    leverageWithinCap,
    leverageWithinCap
      ? `Requested ${effectiveLeverage}x is within permitted limit (${policyCap}x).`
      : `Requested ${effectiveLeverage}x exceeds permitted limit of ${policyCap}x (policy: ${input.leveragePolicy}).`
  );

  // 5. Liquidation Safety Distance (Stop-loss must trigger well before liquidation)
  const liquidationPrice = calculateLiquidationPrice(input.side, input.entryPrice, effectiveLeverage);
  const liqSafe =
    input.side === 'LONG'
      ? input.stopLoss > liquidationPrice * 1.002
      : input.stopLoss < liquidationPrice * 0.998;
  addCheck(
    'Liquidation Distance',
    liqSafe,
    liqSafe
      ? `Stop-Loss (${input.stopLoss}) triggers safely before est. liquidation (${liquidationPrice}).`
      : `Leverage ${effectiveLeverage}x puts liquidation (${liquidationPrice}) too close to or inside Stop-Loss (${input.stopLoss}). Reduce leverage or tighten position.`
  );

  // 6. Balance, Margin Utilization & Exposure
  const estimatedNotional = roundTo(input.quantity * input.entryPrice, 2);
  const estimatedMargin = roundTo(estimatedNotional / effectiveLeverage, 2);
  const estimatedFee = roundTo(estimatedNotional * 0.0006, 2); // 0.06% taker estimate

  const balancePositive = input.accountBalance > 0 && estimatedMargin + estimatedFee <= input.accountBalance;
  addCheck(
    'Available Balance',
    balancePositive,
    balancePositive
      ? `Required margin + fee (${roundTo(estimatedMargin + estimatedFee, 2)}) fits within balance (${input.accountBalance}).`
      : `Insufficient balance: need ${roundTo(estimatedMargin + estimatedFee, 2)}, available ${input.accountBalance}.`
  );

  const projectedMarginUsed = input.accountMarginUsed + estimatedMargin;
  const marginUtilPct = input.accountBalance > 0 ? (projectedMarginUsed / input.accountBalance) * 100 : 100;
  const marginOk = marginUtilPct <= input.riskSettings.maxMarginUtilizationPct;
  addCheck(
    'Max Margin Utilization',
    marginOk,
    marginOk
      ? `Projected margin utilization ${roundTo(marginUtilPct, 1)}% <= ${input.riskSettings.maxMarginUtilizationPct}%.`
      : `Projected margin utilization ${roundTo(marginUtilPct, 1)}% exceeds limit ${input.riskSettings.maxMarginUtilizationPct}%.`
  );

  const projectedExposurePct =
    input.accountBalance > 0 ? ((input.totalOpenNotional + estimatedNotional) / input.accountBalance) * 100 : 1000;
  const exposureOk = projectedExposurePct <= input.riskSettings.maxExposurePct;
  addCheck(
    'Max Portfolio Exposure',
    exposureOk,
    exposureOk
      ? `Projected exposure ${roundTo(projectedExposurePct, 1)}% <= ${input.riskSettings.maxExposurePct}%.`
      : `Projected exposure ${roundTo(projectedExposurePct, 1)}% exceeds max ${input.riskSettings.maxExposurePct}%.`
  );

  // 7. Max Risk Per Trade
  const stopDistance = Math.abs(input.entryPrice - input.stopLoss);
  const estimatedMaxLoss = roundTo(stopDistance * input.quantity + estimatedFee * 2, 2);
  const riskPctOfBalance = input.accountBalance > 0 ? roundTo((estimatedMaxLoss / input.accountBalance) * 100, 2) : 100;
  const perTradeRiskOk = riskPctOfBalance <= input.riskSettings.maxRiskPerTradePct;
  addCheck(
    'Max Risk Per Trade',
    perTradeRiskOk,
    perTradeRiskOk
      ? `Estimated max loss ${estimatedMaxLoss} (${riskPctOfBalance}%) <= ${input.riskSettings.maxRiskPerTradePct}% cap.`
      : `Estimated max loss (${riskPctOfBalance}% of balance) exceeds per-trade risk limit (${input.riskSettings.maxRiskPerTradePct}%).`
  );

  // 8. Max Daily Loss Limit
  const dailyLossPct =
    input.todayRealizedPnl < 0 && input.accountBalance > 0
      ? (Math.abs(input.todayRealizedPnl) / input.accountBalance) * 100
      : 0;
  const dailyLossOk = dailyLossPct < input.riskSettings.maxDailyLossPct;
  addCheck(
    'Max Daily Loss',
    dailyLossOk,
    dailyLossOk
      ? `Current daily loss ${roundTo(dailyLossPct, 2)}% is below ${input.riskSettings.maxDailyLossPct}% limit.`
      : `Daily loss limit (${input.riskSettings.maxDailyLossPct}%) reached. Trading halted for protection.`
  );

  // 9. Max Open Positions
  const positionsOk = input.openPositionsCount < input.riskSettings.maxOpenPositions;
  addCheck(
    'Max Open Positions',
    positionsOk,
    positionsOk
      ? `Open positions (${input.openPositionsCount}) < limit (${input.riskSettings.maxOpenPositions}).`
      : `Max open positions (${input.riskSettings.maxOpenPositions}) reached.`
  );

  // 10. Consecutive Loss Protection (no revenge trading)
  const consecOk = input.consecutiveLosses < input.riskSettings.maxConsecutiveLosses;
  addCheck(
    'Consecutive Loss Guard',
    consecOk,
    consecOk
      ? `Consecutive losses (${input.consecutiveLosses}) < limit (${input.riskSettings.maxConsecutiveLosses}).`
      : `Consecutive loss cooldown triggered (${input.consecutiveLosses} losses). Prevents revenge trading.`
  );

  // 11. Duplicate Order Protection
  const dupOk = input.recentSameOrdersCount === 0;
  addCheck(
    'Duplicate Order Protection',
    dupOk,
    dupOk
      ? 'No duplicate order detected within cooldown window.'
      : `Duplicate ${input.side} order on ${input.symbol} blocked within ${input.riskSettings.duplicateCooldownSec}s cooldown.`
  );

  // 12. Slippage Tolerance Check (against live/snapshot mark price)
  if (input.marketMarkPrice && input.marketMarkPrice > 0) {
    const deviationPct = roundTo(
      (Math.abs(input.entryPrice - input.marketMarkPrice) / input.marketMarkPrice) * 100,
      3
    );
    const slippageOk = deviationPct <= input.riskSettings.maxSlippagePct;
    addCheck(
      'Slippage Tolerance',
      slippageOk,
      slippageOk
        ? `Order price deviation ${deviationPct}% <= max slippage ${input.riskSettings.maxSlippagePct}%.`
        : `Price deviation ${deviationPct}% exceeds max slippage tolerance (${input.riskSettings.maxSlippagePct}%).`
    );
  }

  // 13. Native Stop-Loss Support Requirement for Live Accounts
  if (input.isDemoAccount === false && input.supportsNativeStopLoss === false) {
    addCheck(
      'Native Exchange Stop-Loss',
      false,
      'Live broker/exchange adapter does not confirm native Stop-Loss support. Order blocked for capital safety.'
    );
  }

  return {
    approved: rejections.length === 0,
    checks,
    rejections,
    effectiveLeverage,
    estimatedNotional,
    estimatedMargin,
    estimatedFee,
    estimatedMaxLoss,
    riskPctOfBalance,
    liquidationPrice,
  };
}
