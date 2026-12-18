import crypto from 'node:crypto';
import type {
  Coupon,
  PaymentTransaction,
  SubscriptionPlan,
  SubscriptionStatus,
  SubscriptionUsage,
  UserSubscription,
} from '../types/saas';

export interface EntitlementResult {
  allowed: boolean;
  reason?: string;
  requiredPlanHint?: string;
  remaining?: number | null;
}

export function checkFeatureEntitlement(
  subscription: UserSubscription | null,
  plan: SubscriptionPlan | null,
  usage: SubscriptionUsage,
  featureKey: string
): EntitlementResult {
  if (!subscription || !plan) {
    return {
      allowed: false,
      reason: 'No active subscription found. Please select a plan to continue.',
      requiredPlanHint: 'Starter',
    };
  }

  const validStates: SubscriptionStatus[] = ['ACTIVE', 'TRIAL', 'PAST_DUE'];
  if (!validStates.includes(subscription.status)) {
    return {
      allowed: false,
      reason: `Subscription status is ${subscription.status}. Renew or upgrade to access this feature.`,
      requiredPlanHint: 'Starter',
    };
  }

  const feature = plan.features.find((f) => f.featureKey === featureKey);
  if (!feature || !feature.isEnabled) {
    return {
      allowed: false,
      reason: `Feature "${featureKey}" is not included in the ${plan.name} plan.`,
      requiredPlanHint: plan.slug === 'free' ? 'Starter' : 'Pro',
    };
  }

  if (feature.limitValue === null) {
    return { allowed: true, remaining: null };
  }

  let used = 0;
  if (featureKey === 'ai_analyses_daily') used = usage.aiAnalysesUsed;
  else if (featureKey === 'market_scans_daily') used = usage.marketScansUsed;
  else if (featureKey === 'max_connected_accounts') used = usage.connectedAccountsCount;
  else if (featureKey === 'max_saved_strategies') used = usage.savedStrategiesCount;

  if (used >= feature.limitValue) {
    return {
      allowed: false,
      reason: `Usage limit reached (${used}/${feature.limitValue}) for ${feature.featureLabel} on ${plan.name}.`,
      requiredPlanHint: plan.slug === 'free' ? 'Starter' : plan.slug === 'starter' ? 'Pro' : 'Premium',
      remaining: 0,
    };
  }

  return { allowed: true, remaining: feature.limitValue - used };
}

export function calculateCouponDiscount(
  subtotalInr: number,
  coupon: Coupon | null,
  planId: string,
  now = new Date()
): { valid: boolean; discountInr: number; reason?: string } {
  if (!coupon) return { valid: true, discountInr: 0 };
  if (!coupon.isActive) return { valid: false, discountInr: 0, reason: 'Coupon is inactive.' };
  if (coupon.expiresAt && new Date(coupon.expiresAt) < now) {
    return { valid: false, discountInr: 0, reason: 'Coupon has expired.' };
  }
  if (coupon.maxUses > 0 && coupon.currentUses >= coupon.maxUses) {
    return { valid: false, discountInr: 0, reason: 'Coupon redemption limit reached.' };
  }
  if (coupon.applicablePlanIds.length > 0 && !coupon.applicablePlanIds.includes(planId)) {
    return { valid: false, discountInr: 0, reason: 'Coupon is not valid for this plan.' };
  }

  const rawDiscount =
    coupon.discountType === 'PERCENT'
      ? Math.round((subtotalInr * coupon.discountValue) / 100)
      : coupon.discountValue;

  const discountInr = Math.max(0, Math.min(subtotalInr, rawDiscount));
  return { valid: true, discountInr };
}

export function calculateGstInvoice(
  subtotalInr: number,
  discountInr: number,
  gstRatePct = 18
): { taxableValueInr: number; gstAmountInr: number; totalInr: number } {
  const taxableValueInr = Math.max(0, Math.round((subtotalInr - discountInr) * 100) / 100);
  const gstAmountInr = Math.round(((taxableValueInr * gstRatePct) / 100) * 100) / 100;
  const totalInr = Math.round((taxableValueInr + gstAmountInr) * 100) / 100;
  return { taxableValueInr, gstAmountInr, totalInr };
}

export function verifyHmacSignature(payload: string, providedSignature: string, secret: string): boolean {
  if (!payload || !providedSignature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(providedSignature, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

const ALLOWED_TRANSITIONS: Record<SubscriptionStatus, SubscriptionStatus[]> = {
  PENDING: ['ACTIVE', 'TRIAL', 'EXPIRED', 'CANCELLED', 'SUSPENDED'],
  TRIAL: ['ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED', 'SUSPENDED'],
  ACTIVE: ['ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED', 'SUSPENDED'],
  PAST_DUE: ['ACTIVE', 'EXPIRED', 'CANCELLED', 'SUSPENDED'],
  CANCELLED: ['ACTIVE', 'EXPIRED'],
  EXPIRED: ['ACTIVE', 'TRIAL'],
  SUSPENDED: ['ACTIVE', 'CANCELLED', 'EXPIRED'],
};

export function canTransitionSubscription(current: SubscriptionStatus, next: SubscriptionStatus): boolean {
  return ALLOWED_TRANSITIONS[current]?.includes(next) ?? false;
}

export function evaluateSubscriptionLifecycle(
  subscription: Pick<UserSubscription, 'status' | 'currentPeriodEnd' | 'trialEnd' | 'graceEnd' | 'cancelAtPeriodEnd'>,
  gracePeriodDays = 3,
  now = new Date()
): { nextStatus: SubscriptionStatus; changed: boolean; graceEnd: string | null } {
  const currentStatus = subscription.status;
  if (currentStatus === 'CANCELLED' || currentStatus === 'EXPIRED' || currentStatus === 'SUSPENDED') {
    return { nextStatus: currentStatus, changed: false, graceEnd: subscription.graceEnd };
  }

  const periodEndMs = new Date(subscription.currentPeriodEnd).getTime();
  if (!Number.isFinite(periodEndMs)) {
    return { nextStatus: currentStatus, changed: false, graceEnd: subscription.graceEnd };
  }

  if (now.getTime() <= periodEndMs) {
    return { nextStatus: currentStatus, changed: false, graceEnd: subscription.graceEnd };
  }

  if (subscription.cancelAtPeriodEnd) {
    return { nextStatus: 'CANCELLED', changed: true, graceEnd: null };
  }

  const graceMs = Math.max(0, gracePeriodDays) * 86400000;
  const computedGraceEnd = subscription.graceEnd
    ? new Date(subscription.graceEnd)
    : new Date(periodEndMs + graceMs);

  if (graceMs > 0 && now.getTime() <= computedGraceEnd.getTime()) {
    return {
      nextStatus: 'PAST_DUE',
      changed: currentStatus !== 'PAST_DUE',
      graceEnd: computedGraceEnd.toISOString(),
    };
  }

  return {
    nextStatus: 'EXPIRED',
    changed: true,
    graceEnd: computedGraceEnd.toISOString(),
  };
}

export function calculateRevenueMetrics(
  subscriptions: Array<{ status: SubscriptionStatus; billingCycle: string; planName: string; monthlyPriceInr: number; yearlyPriceInr: number }>,
  transactions: PaymentTransaction[]
) {
  let activeSubscriptions = 0;
  let freeUsers = 0;
  let paidUsers = 0;
  let trialUsers = 0;
  let expiredSubscriptions = 0;
  let projectedMrrInr = 0;

  const planCountMap = new Map<string, { planName: string; count: number; monthlyPriceInr: number }>();

  for (const sub of subscriptions) {
    if (sub.status === 'ACTIVE') activeSubscriptions++;
    if (sub.status === 'TRIAL') trialUsers++;
    if (sub.status === 'EXPIRED' || sub.status === 'CANCELLED') expiredSubscriptions++;

    if (sub.monthlyPriceInr === 0) {
      freeUsers++;
    } else if (sub.status === 'ACTIVE') {
      paidUsers++;
      const monthlyEquivalent =
        sub.billingCycle === 'YEARLY' ? sub.yearlyPriceInr / 12 : sub.monthlyPriceInr;
      projectedMrrInr += monthlyEquivalent;
    }

    const existing = planCountMap.get(sub.planName) ?? {
      planName: sub.planName,
      count: 0,
      monthlyPriceInr: sub.monthlyPriceInr,
    };
    existing.count += 1;
    planCountMap.set(sub.planName, existing);
  }

  const actualCollectedRevenueInr = transactions
    .filter((t) => t.status === 'SUCCESS')
    .reduce((acc, t) => acc + t.totalInr, 0);

  const failedPaymentsCount = transactions.filter((t) => t.status === 'FAILED').length;
  const refundTotalInr = transactions
    .filter((t) => t.status === 'REFUNDED')
    .reduce((acc, t) => acc + t.totalInr, 0);

  return {
    totalSubscribers: subscriptions.length,
    activeSubscriptions,
    freeUsers,
    paidUsers,
    trialUsers,
    expiredSubscriptions,
    actualCollectedRevenueInr: Math.round(actualCollectedRevenueInr * 100) / 100,
    projectedMrrInr: Math.round(projectedMrrInr * 100) / 100,
    projectedArrInr: Math.round(projectedMrrInr * 12 * 100) / 100,
    failedPaymentsCount,
    refundTotalInr: Math.round(refundTotalInr * 100) / 100,
    planBreakdown: Array.from(planCountMap.values()),
  };
}
