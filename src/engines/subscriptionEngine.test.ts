import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  calculateCouponDiscount,
  calculateGstInvoice,
  calculateRevenueMetrics,
  canTransitionSubscription,
  checkFeatureEntitlement,
  verifyHmacSignature,
} from './subscriptionEngine';
import type { Coupon, SubscriptionPlan, SubscriptionUsage, UserSubscription } from '../types/saas';

const starterPlan: SubscriptionPlan = {
  id: 'plan-starter',
  slug: 'starter',
  name: 'Starter',
  audienceLabel: 'For active retail traders',
  description: 'Entry paid plan',
  monthlyPriceInr: 99,
  yearlyPriceInr: 999,
  customIntervalDays: null,
  trialDays: 0,
  gracePeriodDays: 3,
  autoRenewEnabled: true,
  isActive: true,
  isArchived: false,
  isHighlighted: true,
  sortOrder: 2,
  features: [
    {
      id: 'f1',
      planId: 'plan-starter',
      featureKey: 'ai_analyses_daily',
      featureLabel: 'Daily AI Analyses',
      limitValue: 30,
      isEnabled: true,
      unit: 'analyses/day',
    },
    {
      id: 'f2',
      planId: 'plan-starter',
      featureKey: 'auto_trading',
      featureLabel: 'Automated Trading Mode',
      limitValue: null,
      isEnabled: false,
      unit: 'boolean',
    },
  ],
};

const activeSub: UserSubscription = {
  id: 'sub-1',
  userId: 'u-1',
  planId: 'plan-starter',
  planName: 'Starter',
  planSlug: 'starter',
  billingCycle: 'MONTHLY',
  status: 'ACTIVE',
  currentPeriodStart: new Date().toISOString(),
  currentPeriodEnd: new Date(Date.now() + 86400000 * 30).toISOString(),
  trialEnd: null,
  graceEnd: null,
  cancelAtPeriodEnd: false,
  cancelledAt: null,
};

const usageOk: SubscriptionUsage = {
  periodKey: '2026-12-17',
  aiAnalysesUsed: 5,
  marketScansUsed: 2,
  connectedAccountsCount: 1,
  savedStrategiesCount: 1,
};

test('entitlement check enforces disabled features, usage limits, and expired subscriptions', () => {
  const allowed = checkFeatureEntitlement(activeSub, starterPlan, usageOk, 'ai_analyses_daily');
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.remaining, 25);

  const blockedFeature = checkFeatureEntitlement(activeSub, starterPlan, usageOk, 'auto_trading');
  assert.equal(blockedFeature.allowed, false);
  assert.equal(blockedFeature.requiredPlanHint, 'Pro');

  const limitReached = checkFeatureEntitlement(
    activeSub,
    starterPlan,
    { ...usageOk, aiAnalysesUsed: 30 },
    'ai_analyses_daily'
  );
  assert.equal(limitReached.allowed, false);

  const expiredSub = checkFeatureEntitlement(
    { ...activeSub, status: 'EXPIRED' },
    starterPlan,
    usageOk,
    'ai_analyses_daily'
  );
  assert.equal(expiredSub.allowed, false);
});

test('coupon discount and GST invoice calculation are accurate', () => {
  const coupon: Coupon = {
    id: 'c1',
    code: 'START20',
    discountType: 'PERCENT',
    discountValue: 20,
    maxUses: 100,
    currentUses: 5,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    applicablePlanIds: ['plan-starter'],
    isActive: true,
  };
  const disc = calculateCouponDiscount(99, coupon, 'plan-starter');
  assert.equal(disc.valid, true);
  assert.equal(disc.discountInr, 20);

  const inv = calculateGstInvoice(99, disc.discountInr, 18);
  assert.equal(inv.taxableValueInr, 79);
  assert.equal(inv.gstAmountInr, 14.22);
  assert.equal(inv.totalInr, 93.22);
});

test('HMAC webhook signature verification rejects tampered payloads', () => {
  const secret = 'test-webhook-secret';
  const payload = JSON.stringify({ event: 'payment.captured', order_id: 'ord_123' });
  const validSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  assert.equal(verifyHmacSignature(payload, validSig, secret), true);
  assert.equal(verifyHmacSignature(payload, 'invalid_sig', secret), false);
  assert.equal(verifyHmacSignature(payload + ' ', validSig, secret), false);
});

test('subscription lifecycle transitions and revenue analytics separate actual vs projected', () => {
  assert.equal(canTransitionSubscription('PENDING', 'ACTIVE'), true);
  assert.equal(canTransitionSubscription('EXPIRED', 'PAST_DUE'), false);

  const metrics = calculateRevenueMetrics(
    [
      { status: 'ACTIVE', billingCycle: 'MONTHLY', planName: 'Starter', monthlyPriceInr: 99, yearlyPriceInr: 999 },
      { status: 'ACTIVE', billingCycle: 'MONTHLY', planName: 'Free', monthlyPriceInr: 0, yearlyPriceInr: 0 },
    ],
    [
      {
        id: 't1',
        userId: 'u1',
        planId: 'plan-starter',
        provider: 'RAZORPAY',
        providerOrderId: 'ord_1',
        providerPaymentId: 'pay_1',
        amountInr: 99,
        discountInr: 0,
        gstInr: 17.82,
        totalInr: 116.82,
        status: 'SUCCESS',
        mode: 'SANDBOX',
        couponCode: null,
        createdAt: new Date().toISOString(),
      },
      {
        id: 't2',
        userId: 'u2',
        planId: 'plan-starter',
        provider: 'CASHFREE',
        providerOrderId: 'ord_2',
        providerPaymentId: null,
        amountInr: 99,
        discountInr: 0,
        gstInr: 17.82,
        totalInr: 116.82,
        status: 'FAILED',
        mode: 'SANDBOX',
        couponCode: null,
        createdAt: new Date().toISOString(),
      },
    ]
  );

  assert.equal(metrics.actualCollectedRevenueInr, 116.82);
  assert.equal(metrics.projectedMrrInr, 99);
  assert.equal(metrics.failedPaymentsCount, 1);
  assert.equal(metrics.freeUsers, 1);
  assert.equal(metrics.paidUsers, 1);
});
