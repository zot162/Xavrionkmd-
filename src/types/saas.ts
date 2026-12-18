export type UserRole = 'USER' | 'ADMIN' | 'SUPER_ADMIN';

export type SubscriptionStatus =
  | 'ACTIVE'
  | 'TRIAL'
  | 'PENDING'
  | 'PAST_DUE'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'SUSPENDED';

export type BillingCycle = 'MONTHLY' | 'YEARLY' | 'CUSTOM';

export type PaymentProvider = 'RAZORPAY' | 'CASHFREE' | 'ADMIN_GRANT';

export type PaymentStatus = 'CREATED' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED';

export interface PlanFeature {
  id: string;
  planId: string;
  featureKey: string;
  featureLabel: string;
  limitValue: number | null; // null = boolean/unlimited when enabled
  isEnabled: boolean;
  unit: string;
}

export interface SubscriptionPlan {
  id: string;
  slug: string;
  name: string;
  audienceLabel: string;
  description: string;
  monthlyPriceInr: number;
  yearlyPriceInr: number;
  customIntervalDays: number | null;
  trialDays: number;
  gracePeriodDays: number;
  autoRenewEnabled: boolean;
  isActive: boolean;
  isArchived: boolean;
  isHighlighted: boolean;
  sortOrder: number;
  features: PlanFeature[];
}

export interface UserSubscription {
  id: string;
  userId: string;
  planId: string;
  planName: string;
  planSlug: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEnd: string | null;
  graceEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
}

export interface SubscriptionUsage {
  periodKey: string;
  aiAnalysesUsed: number;
  marketScansUsed: number;
  connectedAccountsCount: number;
  savedStrategiesCount: number;
}

export interface Coupon {
  id: string;
  code: string;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  maxUses: number;
  currentUses: number;
  expiresAt: string | null;
  applicablePlanIds: string[];
  isActive: boolean;
}

export interface PaymentTransaction {
  id: string;
  userId: string;
  userEmail?: string;
  planId: string;
  planName?: string;
  provider: PaymentProvider;
  providerOrderId: string;
  providerPaymentId: string | null;
  amountInr: number;
  discountInr: number;
  gstInr: number;
  totalInr: number;
  status: PaymentStatus;
  mode: 'SANDBOX' | 'LIVE';
  couponCode: string | null;
  createdAt: string;
}

export interface SubscriptionInvoice {
  id: string;
  invoiceNumber: string;
  userId: string;
  transactionId: string;
  planName: string;
  subtotalInr: number;
  discountInr: number;
  gstRatePct: number;
  gstAmountInr: number;
  totalInr: number;
  gstinCompany: string;
  billingName: string;
  status: 'PAID' | 'REFUNDED' | 'VOID';
  issuedAt: string;
}

export interface RevenueAnalytics {
  totalSubscribers: number;
  activeSubscriptions: number;
  freeUsers: number;
  paidUsers: number;
  trialUsers: number;
  expiredSubscriptions: number;
  actualCollectedRevenueInr: number;
  projectedMrrInr: number;
  projectedArrInr: number;
  failedPaymentsCount: number;
  refundTotalInr: number;
  planBreakdown: Array<{ planName: string; count: number; monthlyPriceInr: number }>;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  language: 'en' | 'hi';
  emailVerified: boolean;
  mfaEnabled: boolean;
}
