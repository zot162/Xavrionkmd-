import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateLiquidationPrice, validateOrderRisk } from './riskEngine';
import type { OrderValidationInput, RiskSettings } from '../types/trading';

const defaultRisk: RiskSettings = {
  maxRiskPerTradePct: 2,
  maxDailyLossPct: 5,
  maxOpenPositions: 5,
  maxExposurePct: 300,
  maxMarginUtilizationPct: 80,
  maxConsecutiveLosses: 3,
  maxSlippagePct: 0.5,
  duplicateCooldownSec: 15,
  killSwitchActive: false,
};

function makeValidOrder(overrides: Partial<OrderValidationInput> = {}): OrderValidationInput {
  return {
    symbol: 'BTCUSDT',
    side: 'LONG',
    quantity: 0.1,
    entryPrice: 50000,
    stopLoss: 49500, // max loss ~ 50 + fees < 2% of 10000 (=200)
    takeProfit: 51500,
    requestedLeverage: 10,
    accountBalance: 10000,
    accountMarginUsed: 0,
    accountMaxLeverage: 100,
    instrumentMaxLeverage: 50,
    leveragePolicy: 'AI_SELECTED',
    userMaxLeverage: 50,
    tickSize: 0.1,
    openPositionsCount: 0,
    todayRealizedPnl: 0,
    consecutiveLosses: 0,
    totalOpenNotional: 0,
    recentSameOrdersCount: 0,
    riskSettings: defaultRisk,
    ...overrides,
  };
}

test('approves compliant order within risk and leverage limits', () => {
  const res = validateOrderRisk(makeValidOrder());
  assert.equal(res.approved, true);
  assert.equal(res.rejections.length, 0);
  assert.equal(res.estimatedMargin, 500);
  assert.ok(res.liquidationPrice < 49500);
});

test('blocks orders when emergency kill switch is active', () => {
  const res = validateOrderRisk(
    makeValidOrder({ riskSettings: { ...defaultRisk, killSwitchActive: true } })
  );
  assert.equal(res.approved, false);
  assert.ok(res.rejections.some((r) => r.includes('kill switch')));
});

test('blocks orders with wrong-side Stop-Loss or excessive leverage near liquidation', () => {
  const badSl = validateOrderRisk(makeValidOrder({ stopLoss: 50500 }));
  assert.equal(badSl.approved, false);
  assert.ok(badSl.rejections.some((r) => r.includes('Invalid Stop-Loss')));

  const badLev = validateOrderRisk(makeValidOrder({ requestedLeverage: 200 }));
  assert.equal(badLev.approved, false);
  assert.ok(badLev.rejections.some((r) => r.includes('exceeds permitted limit')));
});

test('blocks revenge trading after consecutive losses or daily loss limit', () => {
  const consec = validateOrderRisk(makeValidOrder({ consecutiveLosses: 3 }));
  assert.equal(consec.approved, false);
  assert.ok(consec.rejections.some((r) => r.includes('revenge trading')));

  const dailyLoss = validateOrderRisk(makeValidOrder({ todayRealizedPnl: -600 }));
  assert.equal(dailyLoss.approved, false);
  assert.ok(dailyLoss.rejections.some((r) => r.includes('Daily loss limit')));
});

test('blocks duplicate orders within cooldown window', () => {
  const dup = validateOrderRisk(makeValidOrder({ recentSameOrdersCount: 1 }));
  assert.equal(dup.approved, false);
  assert.ok(dup.rejections.some((r) => r.includes('Duplicate')));
});

test('liquidation price math moves inward as leverage increases', () => {
  const liq10x = calculateLiquidationPrice('LONG', 1000, 10);
  const liq50x = calculateLiquidationPrice('LONG', 1000, 50);
  assert.ok(liq50x > liq10x);
});
