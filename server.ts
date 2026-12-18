import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { db, initDatabase } from './server/db';
import {
  assertProductionSecrets,
  decryptSecret,
  encryptSecret,
  getKeyManagementMode,
  hashPassword,
  sha256Hex,
  signJwt,
  verifyJwt,
  verifyPassword,
} from './server/crypto';
import {
  buildOtpAuthUri,
  consumeRecoveryCode,
  generateBackupRecoveryCodes,
  generateTotpSecret,
  verifyTotpCode,
} from './server/mfa';
import {
  appendSubscriptionAuditLog,
  appendSystemAuditLog,
  backupSqliteDatabase,
  verifyAuditChain,
} from './server/migrations';
import {
  fetchCandlesWithProvenance,
  generateSimulatedCandles,
  getInstrumentSnapshot,
  getMarketDataMode,
  searchInstruments,
} from './server/marketData';
import {
  BROKER_PROVIDERS,
  dispatchLiveBrokerOrder,
  isLiveTradingEnabled,
  syncExchangeAccountBalance,
  validateBrokerCredentials,
} from './server/brokers';
import {
  computeExpectedPaymentSignature,
  createProviderPaymentOrder,
  getPaymentMode,
  issueProviderRefund,
  verifyProviderPayment,
  verifyWebhookSignatureForProvider,
} from './server/payments';
import { generateTradingAssistantReply } from './server/gemini';
import { buildZipBuffer, collectProjectEntries } from './server/zipExport';
import { analyzeChartDeterministic, computeAllIndicators } from './src/engines/indicators';
import { validateOrderRisk } from './src/engines/riskEngine';
import {
  calculateCouponDiscount,
  calculateGstInvoice,
  calculateRevenueMetrics,
  checkFeatureEntitlement,
  evaluateSubscriptionLifecycle,
} from './src/engines/subscriptionEngine';
import type {
  AutoModeConfig,
  LeveragePolicy,
  RiskSettings,
  Timeframe,
} from './src/types/trading';
import type {
  AuthUser,
  BillingCycle,
  Coupon,
  PaymentTransaction,
  PlanFeature,
  SubscriptionPlan,
  SubscriptionStatus,
  SubscriptionUsage,
  UserRole,
  UserSubscription,
} from './src/types/saas';

assertProductionSecrets();
const STARTUP_INFO = initDatabase();

const app = express();
app.set('trust proxy', true);

// Capture raw body for webhook HMAC verification
app.use(
  express.json({
    limit: '1mb',
    verify: (req: Request & { rawBody?: string }, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);

// Simple in-memory rate limiter for auth & payment routes
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxHits: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxHits) {
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
    }
    bucket.count += 1;
    return next();
  };
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
  rawBody?: string;
}

function getUserById(userId: string): AuthUser | null {
  const row = db
    .prepare('SELECT id, email, name, role, language, email_verified, mfa_enabled FROM users WHERE id = ?')
    .get(userId) as
    | {
        id: string;
        email: string;
        name: string;
        role: UserRole;
        language: 'en' | 'hi';
        email_verified: number;
        mfa_enabled: number;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    language: row.language || 'en',
    emailVerified: Boolean(row.email_verified),
    mfaEnabled: Boolean(row.mfa_enabled),
  };
}

function attachAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  // Never silently authenticate an anonymous visitor as a demo or shared user.
  // Demo trading is available only after a user creates an account and explicitly selects
  // their own isolated demo account.
  return requireStrictAuth(req, res, next);
}

function requireStrictAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  const payload = verifyJwt(header.slice(7).trim());
  if (!payload) {
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
  const user = getUserById(payload.sub);
  if (!user) return res.status(401).json({ error: 'User account not found.' });
  const session = db.prepare(
    'SELECT id FROM sessions WHERE user_id = ? AND token_hash = ? AND expires_at > ?'
  ).get(user.id, sha256Hex(header.slice(7).trim()), new Date().toISOString());
  if (!session) return res.status(401).json({ error: 'Session expired or revoked. Please sign in again.' });
  req.authUser = user;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  requireStrictAuth(req, res, () => {
    if (!req.authUser || (req.authUser.role !== 'ADMIN' && req.authUser.role !== 'SUPER_ADMIN')) {
      return res.status(403).json({ error: 'Administrator privileges required.' });
    }
    next();
  });
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  requireStrictAuth(req, res, () => {
    if (!req.authUser || req.authUser.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ error: 'Super Admin privileges required.' });
    }
    next();
  });
}

function hydratePlans(includeArchived = false): SubscriptionPlan[] {
  const planRows = db
    .prepare(
      `SELECT * FROM subscription_plans ${includeArchived ? '' : 'WHERE is_archived = 0'} ORDER BY sort_order ASC, monthly_price_inr ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const featStmt = db.prepare('SELECT * FROM plan_features WHERE plan_id = ?');
  return planRows.map((p) => {
    const feats = featStmt.all(p.id as string) as Array<Record<string, unknown>>;
    return {
      id: p.id as string,
      slug: p.slug as string,
      name: p.name as string,
      audienceLabel: p.audience_label as string,
      description: p.description as string,
      monthlyPriceInr: Number(p.monthly_price_inr),
      yearlyPriceInr: Number(p.yearly_price_inr),
      customIntervalDays: p.custom_interval_days ? Number(p.custom_interval_days) : null,
      trialDays: Number(p.trial_days),
      gracePeriodDays: Number(p.grace_period_days),
      autoRenewEnabled: Boolean(p.auto_renew_enabled),
      isActive: Boolean(p.is_active),
      isArchived: Boolean(p.is_archived),
      isHighlighted: Boolean(p.is_highlighted),
      sortOrder: Number(p.sort_order),
      features: feats.map(
        (f): PlanFeature => ({
          id: f.id as string,
          planId: f.plan_id as string,
          featureKey: f.feature_key as string,
          featureLabel: f.feature_label as string,
          limitValue: f.limit_value === null ? null : Number(f.limit_value),
          isEnabled: Boolean(f.is_enabled),
          unit: f.unit as string,
        })
      ),
    };
  });
}

function getFeatureFlagEnabled(key: string): boolean {
  const row = db.prepare('SELECT enabled FROM feature_flags WHERE key = ?').get(key) as { enabled: number } | undefined;
  return Boolean(row?.enabled);
}

function getUserActiveSubscriptionAndUsage(userId: string): {
  subscription: UserSubscription | null;
  plan: SubscriptionPlan | null;
  usage: SubscriptionUsage;
} {
  let subRow = db
    .prepare(
      `SELECT us.*, sp.name as plan_name, sp.slug as plan_slug
       FROM user_subscriptions us
       JOIN subscription_plans sp ON sp.id = us.plan_id
       WHERE us.user_id = ?
       ORDER BY us.created_at DESC LIMIT 1`
    )
    .get(userId) as Record<string, unknown> | undefined;

  const periodKey = new Date().toISOString().slice(0, 10);
  let usageRow = db
    .prepare('SELECT * FROM subscription_usage WHERE user_id = ? AND period_key = ?')
    .get(userId, periodKey) as Record<string, unknown> | undefined;

  const connectedAccountsCount = (
    db.prepare('SELECT COUNT(*) as c FROM connected_accounts WHERE user_id = ? AND status = ?').get(userId, 'CONNECTED') as {
      c: number;
    }
  ).c;

  if (!usageRow) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO subscription_usage (id, user_id, period_key, ai_analyses_used, market_scans_used, connected_accounts_count, saved_strategies_count, updated_at)
       VALUES (?, ?, ?, 0, 0, ?, 1, ?)`
    ).run(id, userId, periodKey, connectedAccountsCount, now);
    usageRow = db.prepare('SELECT * FROM subscription_usage WHERE id = ?').get(id) as Record<string, unknown>;
  } else {
    db.prepare('UPDATE subscription_usage SET connected_accounts_count = ? WHERE id = ?').run(
      connectedAccountsCount,
      usageRow.id as string
    );
  }

  const plans = hydratePlans(true);
  const subPlanId = subRow ? (subRow.plan_id as string) : null;
  const plan = subPlanId ? plans.find((p) => p.id === subPlanId) ?? null : null;

  if (subRow && plan) {
    const lifecycle = evaluateSubscriptionLifecycle(
      {
        status: subRow.status as SubscriptionStatus,
        currentPeriodEnd: subRow.current_period_end as string,
        trialEnd: (subRow.trial_end as string) || null,
        graceEnd: (subRow.grace_end as string) || null,
        cancelAtPeriodEnd: Boolean(subRow.cancel_at_period_end),
      },
      plan.gracePeriodDays
    );
    if (lifecycle.changed) {
      const now = new Date().toISOString();
      db.prepare('UPDATE user_subscriptions SET status = ?, grace_end = ?, updated_at = ? WHERE id = ?').run(
        lifecycle.nextStatus,
        lifecycle.graceEnd,
        now,
        subRow.id as string
      );
      appendSubscriptionAuditLog(db, {
        actorUserId: 'SYSTEM',
        targetUserId: userId,
        action: `SUBSCRIPTION_LIFECYCLE_${lifecycle.nextStatus}`,
        detailsJson: JSON.stringify({ previousStatus: subRow.status, nextStatus: lifecycle.nextStatus }),
      });
      subRow = { ...subRow, status: lifecycle.nextStatus, grace_end: lifecycle.graceEnd };
    }
  }

  const subscription: UserSubscription | null = subRow
    ? {
        id: subRow.id as string,
        userId: subRow.user_id as string,
        planId: subRow.plan_id as string,
        planName: subRow.plan_name as string,
        planSlug: subRow.plan_slug as string,
        billingCycle: subRow.billing_cycle as BillingCycle,
        status: subRow.status as SubscriptionStatus,
        currentPeriodStart: subRow.current_period_start as string,
        currentPeriodEnd: subRow.current_period_end as string,
        trialEnd: (subRow.trial_end as string) || null,
        graceEnd: (subRow.grace_end as string) || null,
        cancelAtPeriodEnd: Boolean(subRow.cancel_at_period_end),
        cancelledAt: (subRow.cancelled_at as string) || null,
      }
    : null;

  return {
    subscription,
    plan,
    usage: {
      periodKey,
      aiAnalysesUsed: Number(usageRow.ai_analyses_used),
      marketScansUsed: Number(usageRow.market_scans_used),
      connectedAccountsCount,
      savedStrategiesCount: Number(usageRow.saved_strategies_count),
    },
  };
}

function getRiskSettings(userId: string): RiskSettings {
  const row = db.prepare('SELECT * FROM risk_settings WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!row) {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO risk_settings (user_id, updated_at) VALUES (?, ?)').run(userId, now);
    return getRiskSettings(userId);
  }
  return {
    maxRiskPerTradePct: Number(row.max_risk_per_trade_pct),
    maxDailyLossPct: Number(row.max_daily_loss_pct),
    maxOpenPositions: Number(row.max_open_positions),
    maxExposurePct: Number(row.max_exposure_pct),
    maxMarginUtilizationPct: Number(row.max_margin_utilization_pct),
    maxConsecutiveLosses: Number(row.max_consecutive_losses),
    maxSlippagePct: Number(row.max_slippage_pct),
    duplicateCooldownSec: Number(row.duplicate_cooldown_sec),
    killSwitchActive: Boolean(row.kill_switch),
  };
}

function getAutoConfig(userId: string): AutoModeConfig {
  const row = db.prepare('SELECT * FROM auto_mode_configs WHERE user_id = ?').get(userId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO auto_mode_configs (user_id, allowed_markets_json, updated_at) VALUES (?, ?, ?)').run(
      userId,
      JSON.stringify(['CRYPTO', 'INDIAN_STOCK', 'GLOBAL_STOCK']),
      now
    );
    return getAutoConfig(userId);
  }
  return {
    enabled: Boolean(row.enabled),
    accountId: (row.account_id as string) || '',
    targetTradesPerDay: Number(row.target_trades_per_day),
    maxTradesPerDay: Number(row.max_trades_per_day),
    minSetupQuality: Number(row.min_setup_quality),
    maxDailyLossPct: Number(row.max_daily_loss_pct),
    maxRiskPerTradePct: Number(row.max_risk_per_trade_pct),
    maxExposurePct: Number(row.max_exposure_pct),
    leveragePolicy: (row.leverage_policy as LeveragePolicy) || 'AI_SELECTED',
    userMaxLeverage: Number(row.user_max_leverage),
    allowedMarkets: JSON.parse((row.allowed_markets_json as string) || '[]'),
    tradingHours: (row.trading_hours as string) || '00:00-23:59',
    killSwitchActive: Boolean(row.kill_switch_active),
  };
}

async function notifyUser(userId: string, category: string, title: string, message: string): Promise<void> {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO notifications (id, user_id, category, title, message, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
    crypto.randomUUID(),
    userId,
    category,
    title,
    message,
    now
  );

  const tg = db.prepare('SELECT * FROM telegram_configs WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined;
  if (tg && Boolean(tg.enabled) && tg.bot_token_encrypted && tg.chat_id) {
    const cats: string[] = JSON.parse((tg.categories_json as string) || '[]');
    if (cats.includes(category)) {
      try {
        const token = decryptSecret(tg.bot_token_encrypted as string);
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tg.chat_id,
            text: `[XAVRIONKMD] ${title}\n${message}`,
          }),
        });
      } catch {
        // Non-blocking notification transport failure
      }
    }
  }
}

// =========================================================================
// HEALTH & AUTHENTICATION ROUTES
// =========================================================================
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'XAVRIONKMD',
    paymentMode: getPaymentMode(),
    liveTradingEnabled: isLiveTradingEnabled(),
    marketDataMode: getMarketDataMode(),
    keyManagementMode: getKeyManagementMode(),
    recoveryPausedAutoCount: STARTUP_INFO.recoveryPausedAutoCount,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/auth/bootstrap-status', (_req, res) => {
  const adminEmail = (process.env.SUPER_ADMIN_EMAIL || 'kamruddinkhan708@gmail.com').toLowerCase();
  const row = db.prepare('SELECT password_hash FROM users WHERE email = ?').get(adminEmail) as
    | { password_hash: string | null }
    | undefined;
  res.json({
    superAdminEmail: adminEmail,
    superAdminClaimed: Boolean(row?.password_hash),
  });
});

app.post('/api/auth/claim-super-admin', rateLimit(10, 60000), (req, res) => {
  const { email, password, name } = req.body as { email?: string; password?: string; name?: string };
  const adminEmail = (process.env.SUPER_ADMIN_EMAIL || 'kamruddinkhan708@gmail.com').toLowerCase();
  if (!email || email.toLowerCase().trim() !== adminEmail) {
    return res.status(403).json({ error: `Only the designated Super Admin email (${adminEmail}) can claim root access.` });
  }
  if (!password || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  const existing = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(adminEmail) as
    | { id: string; password_hash: string | null }
    | undefined;
  if (existing?.password_hash) {
    return res.status(409).json({ error: 'Super Admin credential has already been claimed. Please sign in.' });
  }
  db.prepare('UPDATE users SET password_hash = ?, name = ?, email_verified = 1 WHERE email = ?').run(
    hashPassword(password),
    name?.trim() || 'Super Admin',
    adminEmail
  );
  const user = getUserById(existing!.id)!;
  const token = signJwt({ sub: user.id, email: user.email, role: user.role });
  appendSystemAuditLog(db, {
    userId: user.id,
    action: 'SUPER_ADMIN_CLAIMED',
    category: 'AUTH',
    details: 'Initial Super Admin bootstrap credential claimed.',
  });
  res.json({ token, user });
});

app.post('/api/auth/register', rateLimit(15, 60000), (req, res) => {
  const { email, password, name, language } = req.body as {
    email?: string;
    password?: string;
    name?: string;
    language?: 'en' | 'hi';
  };
  if (!email || !email.includes('@') || !password || password.length < 8 || !name?.trim()) {
    return res.status(400).json({ error: 'Valid email, full name, and password (8+ chars) are required.' });
  }
  const normalized = email.toLowerCase().trim();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(normalized);
  if (exists) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  const otp = String(crypto.randomInt(100000, 999999));

  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, email_verified, otp_code, language, created_at)
     VALUES (?, ?, ?, ?, 'USER', 0, ?, ?, ?)`
  ).run(userId, normalized, name.trim(), hashPassword(password), otp, language === 'hi' ? 'hi' : 'en', now);

  // Assign Free plan by default
  const periodEnd = new Date(Date.now() + 86400000 * 365).toISOString();
  db.prepare(
    `INSERT INTO user_subscriptions (id, user_id, plan_id, billing_cycle, status, current_period_start, current_period_end, created_at, updated_at)
     VALUES (?, ?, 'plan_free', 'MONTHLY', 'ACTIVE', ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), userId, now, periodEnd, now, now);

  // Create default Demo Sandbox account & risk settings for onboarding
  db.prepare(
    `INSERT INTO connected_accounts (id, user_id, provider_id, provider_name, category, account_label, status, is_demo, currency, available_balance, margin_used, margin_available, realized_pnl, unrealized_pnl, max_leverage, supported_markets_json, supports_native_stop_loss, adapter_mode, last_synced_at, created_at)
     VALUES (?, ?, 'demo_sandbox', 'XAVRIONKMD Demo Sandbox', 'DEMO', 'Demo Sandbox Wallet (Virtual)', 'CONNECTED', 1, 'USD', 10000, 0, 10000, 0, 0, 100, ?, 1, 'SIMULATED', ?, ?)`
  ).run(
    crypto.randomUUID(),
    userId,
    JSON.stringify(['INDIAN_STOCK', 'INDIAN_FO', 'GLOBAL_STOCK', 'ETF', 'CRYPTO', 'FOREX', 'COMMODITY']),
    now,
    now
  );

  db.prepare('INSERT INTO risk_settings (user_id, updated_at) VALUES (?, ?)').run(userId, now);
  db.prepare('INSERT INTO auto_mode_configs (user_id, allowed_markets_json, updated_at) VALUES (?, ?, ?)').run(
    userId,
    JSON.stringify(['CRYPTO', 'INDIAN_STOCK', 'GLOBAL_STOCK']),
    now
  );

  const user = getUserById(userId)!;
  const token = signJwt({ sub: user.id, email: user.email, role: user.role });
  db.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
    crypto.randomUUID(), user.id, sha256Hex(token),
    new Date(Date.now() + 86400000).toISOString(), now
  );
  res.status(201).json({
    token,
    user,
    otpVerificationRequired: true,
    sandboxOtpPreview: process.env.NODE_ENV !== 'production' ? otp : undefined,
  });
});

app.post('/api/auth/verify-otp', requireStrictAuth, (req: AuthedRequest, res) => {
  const { otp } = req.body as { otp?: string };
  const row = db.prepare('SELECT otp_code FROM users WHERE id = ?').get(req.authUser!.id) as
    | { otp_code: string | null }
    | undefined;
  if (!row || !otp || row.otp_code !== otp.trim()) {
    return res.status(400).json({ error: 'Invalid verification OTP code.' });
  }
  db.prepare('UPDATE users SET email_verified = 1, otp_code = NULL WHERE id = ?').run(req.authUser!.id);
  res.json({ verified: true, user: getUserById(req.authUser!.id) });
});

app.post('/api/auth/login', rateLimit(20, 60000), (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  const normalized = email.toLowerCase().trim();
  const row = db
    .prepare('SELECT id, password_hash, role, email, mfa_enabled, totp_secret_encrypted FROM users WHERE email = ?')
    .get(normalized) as
    | {
        id: string;
        password_hash: string | null;
        role: UserRole;
        email: string;
        mfa_enabled: number;
        totp_secret_encrypted: string | null;
      }
    | undefined;

  if (!row || !row.password_hash || !verifyPassword(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const user = getUserById(row.id)!;
  if (Boolean(row.mfa_enabled) && row.totp_secret_encrypted) {
    const mfaChallengeToken = signJwt(
      { sub: user.id, email: user.email, role: user.role, purpose: 'MFA_CHALLENGE' },
      300
    );
    return res.json({ mfaRequired: true, mfaChallengeToken, user });
  }

  const token = signJwt({ sub: user.id, email: user.email, role: user.role });
  db.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
    crypto.randomUUID(),
    user.id,
    sha256Hex(token),
    new Date(Date.now() + 86400000).toISOString(),
    new Date().toISOString()
  );
  res.json({ token, user });
});

app.post('/api/auth/login-mfa', rateLimit(20, 60000), (req, res) => {
  const { mfaChallengeToken, code } = req.body as { mfaChallengeToken?: string; code?: string };
  if (!mfaChallengeToken || !code?.trim()) {
    return res.status(400).json({ error: 'MFA challenge token and 6-digit authenticator or recovery code are required.' });
  }
  const payload = verifyJwt(mfaChallengeToken, 'MFA_CHALLENGE');
  if (!payload) {
    return res.status(401).json({ error: 'MFA challenge expired or invalid. Please sign in again.' });
  }

  const row = db
    .prepare('SELECT id, totp_secret_encrypted, mfa_recovery_hashes_json FROM users WHERE id = ?')
    .get(payload.sub) as
    | { id: string; totp_secret_encrypted: string | null; mfa_recovery_hashes_json: string | null }
    | undefined;
  if (!row || !row.totp_secret_encrypted) {
    return res.status(400).json({ error: 'MFA is not configured for this account.' });
  }

  const secret = decryptSecret(row.totp_secret_encrypted);
  let verified = verifyTotpCode(secret, code.trim());
  let usedRecovery = false;

  if (!verified) {
    const hashes: string[] = JSON.parse(row.mfa_recovery_hashes_json || '[]');
    const recovery = consumeRecoveryCode(code.trim(), hashes);
    if (recovery.matched) {
      verified = true;
      usedRecovery = true;
      db.prepare('UPDATE users SET mfa_recovery_hashes_json = ? WHERE id = ?').run(
        JSON.stringify(recovery.remainingHashes),
        row.id
      );
    }
  }

  if (!verified) {
    appendSystemAuditLog(db, {
      userId: row.id,
      action: 'MFA_LOGIN_FAILED',
      category: 'AUTH',
      details: 'Invalid TOTP or recovery code submitted during login.',
    });
    return res.status(401).json({ error: 'Invalid 6-digit TOTP or backup recovery code.' });
  }

  const user = getUserById(row.id)!;
  const token = signJwt({ sub: user.id, email: user.email, role: user.role });
  db.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
    crypto.randomUUID(),
    user.id,
    sha256Hex(token),
    new Date(Date.now() + 86400000).toISOString(),
    new Date().toISOString()
  );
  appendSystemAuditLog(db, {
    userId: user.id,
    action: usedRecovery ? 'MFA_RECOVERY_LOGIN' : 'MFA_LOGIN_VERIFIED',
    category: 'AUTH',
    details: 'Two-factor authentication passed.',
  });
  res.json({ token, user });
});

app.post('/api/auth/mfa/setup', requireStrictAuth, (req: AuthedRequest, res) => {
  const secret = generateTotpSecret();
  const otpAuthUri = buildOtpAuthUri(req.authUser!.email, secret, 'XAVRIONKMD');
  db.prepare('UPDATE users SET totp_secret_encrypted = ? WHERE id = ?').run(
    encryptSecret(secret),
    req.authUser!.id
  );
  res.json({ secret, otpAuthUri });
});

app.post('/api/auth/mfa/enable', requireStrictAuth, (req: AuthedRequest, res) => {
  const { code } = req.body as { code?: string };
  if (!code?.trim()) {
    return res.status(400).json({ error: 'Enter the 6-digit code from your authenticator app.' });
  }
  const row = db.prepare('SELECT totp_secret_encrypted FROM users WHERE id = ?').get(req.authUser!.id) as
    | { totp_secret_encrypted: string | null }
    | undefined;
  if (!row?.totp_secret_encrypted) {
    return res.status(400).json({ error: 'Initialize MFA setup first.' });
  }
  const secret = decryptSecret(row.totp_secret_encrypted);
  if (!verifyTotpCode(secret, code.trim())) {
    return res.status(400).json({ error: 'Invalid 6-digit verification code. Check device clock and try again.' });
  }
  const { plaintextCodes, hashedCodes } = generateBackupRecoveryCodes(6);
  db.prepare('UPDATE users SET mfa_enabled = 1, mfa_recovery_hashes_json = ? WHERE id = ?').run(
    JSON.stringify(hashedCodes),
    req.authUser!.id
  );
  appendSystemAuditLog(db, {
    userId: req.authUser!.id,
    action: 'MFA_ENABLED',
    category: 'SECURITY',
    details: 'TOTP Two-Factor Authentication enabled.',
  });
  res.json({ mfaEnabled: true, recoveryCodes: plaintextCodes, user: getUserById(req.authUser!.id) });
});

app.post('/api/auth/mfa/disable', requireStrictAuth, (req: AuthedRequest, res) => {
  const { code, password } = req.body as { code?: string; password?: string };
  const row = db
    .prepare('SELECT password_hash, totp_secret_encrypted FROM users WHERE id = ?')
    .get(req.authUser!.id) as { password_hash: string | null; totp_secret_encrypted: string | null } | undefined;
  if (!row) return res.status(404).json({ error: 'Account not found.' });

  const totpOk = Boolean(row.totp_secret_encrypted && code && verifyTotpCode(decryptSecret(row.totp_secret_encrypted), code));
  const pwdOk = Boolean(row.password_hash && password && verifyPassword(password, row.password_hash));
  if (!totpOk && !pwdOk) {
    return res.status(401).json({ error: 'Valid TOTP code or account password required to disable MFA.' });
  }
  db.prepare("UPDATE users SET mfa_enabled = 0, totp_secret_encrypted = NULL, mfa_recovery_hashes_json = '[]' WHERE id = ?").run(
    req.authUser!.id
  );
  appendSystemAuditLog(db, {
    userId: req.authUser!.id,
    action: 'MFA_DISABLED',
    category: 'SECURITY',
    details: 'TOTP Two-Factor Authentication disabled.',
  });
  res.json({ mfaEnabled: false, user: getUserById(req.authUser!.id) });
});

app.get('/api/auth/me', attachAuth, (req: AuthedRequest, res) => {
  const isDemoGuest = !req.headers.authorization?.startsWith('Bearer ');
  const subInfo = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  res.json({
    user: req.authUser,
    isDemoGuest,
    subscription: subInfo.subscription,
    plan: subInfo.plan,
    usage: subInfo.usage,
  });
});

app.patch('/api/auth/preferences', attachAuth, (req: AuthedRequest, res) => {
  const { language } = req.body as { language?: 'en' | 'hi' };
  if (language === 'en' || language === 'hi') {
    db.prepare('UPDATE users SET language = ? WHERE id = ?').run(language, req.authUser!.id);
  }
  res.json({ user: getUserById(req.authUser!.id) });
});

app.get('/api/billing/profile', attachAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT name, email, billing_phone FROM users WHERE id = ?')
    .get(req.authUser!.id) as { name: string; email: string; billing_phone: string | null } | undefined;
  res.json({ billingProfile: row ? { name: row.name, email: row.email, phone: row.billing_phone || '' } : null });
});

app.put('/api/billing/profile', attachAuth, (req: AuthedRequest, res) => {
  const phone = String((req.body as { phone?: string })?.phone || '').replace(/[\s()-]/g, '');
  if (!/^\+?[1-9]\d{7,14}$/.test(phone)) {
    return res.status(400).json({ error: 'Enter a valid phone number in international format before using Cashfree checkout.' });
  }
  db.prepare('UPDATE users SET billing_phone = ? WHERE id = ?').run(phone, req.authUser!.id);
  res.json({ saved: true, phone });
});

// =========================================================================
// MARKETS, CHARTS & AI ANALYSIS ENGINE
// =========================================================================
app.get('/api/markets/search', attachAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '');
  const category = String(req.query.category || 'ALL');
  const results = searchInstruments(q, category);
  res.json({ instruments: results });
});

app.get('/api/markets/watchlist', attachAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT symbol, exchange FROM watchlists WHERE user_id = ? ORDER BY created_at ASC')
    .all(req.authUser!.id) as Array<{ symbol: string; exchange: string }>;
  const instruments = rows.map((r) => getInstrumentSnapshot(r.symbol)).filter(Boolean);
  res.json({ watchlist: instruments });
});

app.post('/api/markets/watchlist', attachAuth, (req: AuthedRequest, res) => {
  const { symbol } = req.body as { symbol?: string };
  const inst = symbol ? getInstrumentSnapshot(symbol) : null;
  if (!inst) return res.status(404).json({ error: 'Instrument not found.' });
  db.prepare('INSERT OR IGNORE INTO watchlists (id, user_id, symbol, exchange, created_at) VALUES (?, ?, ?, ?, ?)').run(
    crypto.randomUUID(),
    req.authUser!.id,
    inst.symbol,
    inst.exchange,
    new Date().toISOString()
  );
  res.json({ added: inst.symbol });
});

app.delete('/api/markets/watchlist/:symbol', attachAuth, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM watchlists WHERE user_id = ? AND symbol = ?').run(req.authUser!.id, req.params.symbol);
  res.json({ removed: req.params.symbol });
});

app.get('/api/markets/candles', attachAuth, async (req: AuthedRequest, res) => {
  const symbol = String(req.query.symbol || 'BTCUSDT');
  const timeframe = (String(req.query.timeframe || '1h') as Timeframe) || '1h';
  const inst = getInstrumentSnapshot(symbol);
  if (!inst) return res.status(404).json({ error: `Unknown instrument: ${symbol}` });

  const feed = await fetchCandlesWithProvenance(inst.symbol, timeframe, 150);
  if (feed.dataSourceStatus === 'UNAVAILABLE' || feed.candles.length === 0) {
    return res.json({
      instrument: { ...inst, dataSourceStatus: 'UNAVAILABLE' },
      timeframe,
      dataSourceStatus: 'UNAVAILABLE',
      providerName: feed.providerName,
      candles: [],
      indicators: null,
    });
  }

  const indicators = computeAllIndicators(feed.candles);
  const latestClose = feed.candles[feed.candles.length - 1]?.close ?? inst.price;
  res.json({
    instrument: { ...inst, price: latestClose, dataSourceStatus: feed.dataSourceStatus },
    timeframe,
    dataSourceStatus: feed.dataSourceStatus,
    providerName: feed.providerName,
    candles: feed.candles,
    indicators,
  });
});

app.post('/api/analysis/chart', attachAuth, async (req: AuthedRequest, res) => {
  const { symbol, timeframe, accountId } = req.body as {
    symbol?: string;
    timeframe?: Timeframe;
    accountId?: string;
  };
  const inst = getInstrumentSnapshot(symbol || 'BTCUSDT');
  if (!inst) return res.status(404).json({ error: 'Instrument not found.' });

  const { subscription, plan, usage } = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const entitlement = checkFeatureEntitlement(subscription, plan, usage, 'ai_analyses_daily');
  if (!entitlement.allowed) {
    return res.status(403).json({
      error: entitlement.reason,
      requiredPlan: entitlement.requiredPlanHint,
      code: 'PLAN_UPGRADE_REQUIRED',
    });
  }

  let accountMaxLev = inst.maxExchangeLeverage;
  if (accountId) {
    const acc = db
      .prepare('SELECT max_leverage FROM connected_accounts WHERE id = ? AND user_id = ?')
      .get(accountId, req.authUser!.id) as { max_leverage: number } | undefined;
    if (acc) accountMaxLev = Math.min(accountMaxLev, Number(acc.max_leverage));
  }

  const tf: Timeframe = timeframe || '1h';
  const feed = await fetchCandlesWithProvenance(inst.symbol, tf, 150);
  if (feed.dataSourceStatus === 'UNAVAILABLE' || feed.candles.length < 30) {
    return res.status(422).json({
      error: `Market feed for ${inst.symbol} is currently UNAVAILABLE (${feed.providerName}). No synthetic prices generated in strict LIVE mode.`,
    });
  }

  const analysis = analyzeChartDeterministic(inst.symbol, tf, feed.candles, feed.dataSourceStatus, accountMaxLev);

  // Increment usage meter
  db.prepare(
    'UPDATE subscription_usage SET ai_analyses_used = ai_analyses_used + 1, updated_at = ? WHERE user_id = ? AND period_key = ?'
  ).run(new Date().toISOString(), req.authUser!.id, usage.periodKey);

  res.json({
    analysis,
    providerName: feed.providerName,
    remainingDailyAnalyses: entitlement.remaining === null ? null : (entitlement.remaining ?? 1) - 1,
  });
});

// =========================================================================
// BROKERS & CONNECTED ACCOUNTS
// =========================================================================
app.get('/api/brokers/providers', attachAuth, (_req, res) => {
  res.json({ providers: BROKER_PROVIDERS, liveTradingEnabled: isLiveTradingEnabled() });
});

app.get('/api/accounts', attachAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM connected_accounts WHERE user_id = ? ORDER BY is_demo DESC, created_at DESC')
    .all(req.authUser!.id) as Array<Record<string, unknown>>;

  // Never expose encrypted_credentials back to frontend!
  const accounts = rows.map((r) => ({
    id: r.id,
    providerId: r.provider_id,
    providerName: r.provider_name,
    category: r.category,
    accountLabel: r.account_label,
    status: r.status,
    isDemo: Boolean(r.is_demo),
    currency: r.currency,
    availableBalance: Number(r.available_balance),
    marginUsed: Number(r.margin_used),
    marginAvailable: Number(r.margin_available),
    realizedPnl: Number(r.realized_pnl),
    unrealizedPnl: Number(r.unrealized_pnl),
    maxLeverage: Number(r.max_leverage),
    supportedMarkets: JSON.parse(r.supported_markets_json as string),
    supportsNativeStopLoss: Boolean(r.supports_native_stop_loss),
    adapterMode: (r.adapter_mode as string) || (Boolean(r.is_demo) ? 'SIMULATED' : 'UNVERIFIED'),
    lastSyncError: (r.last_sync_error as string) || null,
    lastSyncedAt: r.last_synced_at,
  }));
  res.json({ accounts, liveTradingEnabled: isLiveTradingEnabled() });
});

app.post('/api/accounts', attachAuth, async (req: AuthedRequest, res) => {
  const { providerId, accountLabel, apiKey, apiSecret } = req.body as {
    providerId?: string;
    accountLabel?: string;
    apiKey?: string;
    apiSecret?: string;
  };
  const provider = BROKER_PROVIDERS.find((p) => p.id === providerId);
  if (!provider) return res.status(404).json({ error: 'Selected broker/exchange provider not found.' });

  const { subscription, plan, usage } = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const entitlement = checkFeatureEntitlement(subscription, plan, usage, 'max_connected_accounts');
  if (!entitlement.allowed) {
    return res.status(403).json({
      error: entitlement.reason,
      requiredPlan: entitlement.requiredPlanHint,
      code: 'PLAN_UPGRADE_REQUIRED',
    });
  }

  const check = validateBrokerCredentials(provider.id, apiKey, apiSecret);
  if (!check.valid) {
    return res.status(400).json({ error: check.reason, status: provider.integrationStatus });
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const isDemo = provider.type === 'DEMO';
  const encrypted = isDemo ? null : encryptSecret(JSON.stringify({ apiKey, apiSecret }));

  let syncedBalance = isDemo ? 10000 : 0;
  let adapterMode = isDemo ? 'SIMULATED' : 'UNVERIFIED';
  let syncError: string | null = null;
  let syncMessage = isDemo
    ? 'Virtual Demo Sandbox account created.'
    : `${provider.name} credentials encrypted at rest. Click Sync Balance to verify exchange connectivity.`;

  if (!isDemo && apiKey && apiSecret && (provider.id === 'binance' || provider.id === 'bybit')) {
    try {
      const syncRes = await syncExchangeAccountBalance(provider.id, apiKey.trim(), apiSecret.trim());
      if (syncRes.synced && syncRes.availableBalance !== undefined) {
        syncedBalance = syncRes.availableBalance;
        adapterMode = syncRes.mode;
        syncMessage = syncRes.message;
      } else {
        syncError = syncRes.message;
        syncMessage = `Credentials encrypted at rest, but exchange verification returned: ${syncRes.message}`;
      }
    } catch (err) {
      syncError = err instanceof Error ? err.message : 'Exchange network sync unreachable';
    }
  }

  db.prepare(
    `INSERT INTO connected_accounts (id, user_id, provider_id, provider_name, category, account_label, status, is_demo, currency, encrypted_credentials, available_balance, margin_used, margin_available, realized_pnl, unrealized_pnl, max_leverage, supported_markets_json, supports_native_stop_loss, adapter_mode, last_sync_error, last_synced_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'CONNECTED', ?, ?, ?, ?, 0, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.authUser!.id,
    provider.id,
    provider.name,
    provider.type,
    accountLabel?.trim() || `${provider.name} Account`,
    isDemo ? 1 : 0,
    provider.region === 'INDIA' ? 'INR' : 'USD',
    encrypted,
    syncedBalance,
    syncedBalance,
    provider.maxLeverage,
    JSON.stringify(provider.supportedMarkets),
    provider.supportsNativeStopLoss ? 1 : 0,
    adapterMode,
    syncError,
    now,
    now
  );

  appendSystemAuditLog(db, {
    userId: req.authUser!.id,
    action: 'BROKER_ACCOUNT_ADDED',
    category: 'BROKER',
    details: JSON.stringify({ providerId: provider.id, isDemo, adapterMode }),
  });

  res.status(201).json({
    id,
    permissions: check.permissions,
    adapterMode,
    availableBalance: syncedBalance,
    message: syncMessage,
  });
});

async function handleAccountSync(req: AuthedRequest, res: Response) {
  const acc = db
    .prepare('SELECT * FROM connected_accounts WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.authUser!.id) as Record<string, unknown> | undefined;
  if (!acc) return res.status(404).json({ error: 'Account not found.' });
  const now = new Date().toISOString();

  if (Boolean(acc.is_demo)) {
    db.prepare('UPDATE connected_accounts SET last_synced_at = ?, adapter_mode = ? WHERE id = ?').run(
      now,
      'SIMULATED',
      acc.id as string
    );
    return res.json({
      ok: true,
      status: acc.status,
      mode: 'SIMULATED',
      syncedAt: now,
      isDemo: true,
      availableBalance: Number(acc.available_balance),
      message: 'Demo Sandbox virtual balance verified.',
    });
  }

  if (!acc.encrypted_credentials) {
    return res.status(400).json({ ok: false, error: 'Account has no encrypted credentials stored.' });
  }

  try {
    const creds = JSON.parse(decryptSecret(acc.encrypted_credentials as string)) as {
      apiKey: string;
      apiSecret: string;
    };
    const syncRes = await syncExchangeAccountBalance(acc.provider_id as string, creds.apiKey, creds.apiSecret);
    if (syncRes.synced && syncRes.availableBalance !== undefined) {
      db.prepare(
        'UPDATE connected_accounts SET available_balance = ?, margin_available = ?, adapter_mode = ?, last_sync_error = NULL, last_synced_at = ? WHERE id = ?'
      ).run(syncRes.availableBalance, syncRes.availableBalance, syncRes.mode, now, acc.id as string);
      return res.json({
        ok: true,
        status: acc.status,
        mode: syncRes.mode,
        syncedAt: now,
        isDemo: false,
        availableBalance: syncRes.availableBalance,
        message: syncRes.message,
      });
    }
    db.prepare(
      'UPDATE connected_accounts SET adapter_mode = ?, last_sync_error = ?, last_synced_at = ? WHERE id = ?'
    ).run(syncRes.mode, syncRes.message, now, acc.id as string);
    return res.status(422).json({
      ok: false,
      status: acc.status,
      mode: syncRes.mode,
      syncedAt: now,
      isDemo: false,
      message: syncRes.message,
      error: syncRes.message,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to decrypt or reach exchange REST endpoint.';
    db.prepare('UPDATE connected_accounts SET last_sync_error = ?, last_synced_at = ? WHERE id = ?').run(
      msg,
      now,
      acc.id as string
    );
    return res.status(502).json({ ok: false, error: msg, message: msg });
  }
}

app.post('/api/accounts/:id/test', attachAuth, handleAccountSync);
app.post('/api/accounts/:id/sync', attachAuth, handleAccountSync);

app.patch('/api/accounts/:id/disconnect', attachAuth, (req: AuthedRequest, res) => {
  const acc = db
    .prepare('SELECT id, provider_name FROM connected_accounts WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.authUser!.id) as { id: string; provider_name: string } | undefined;
  if (!acc) return res.status(404).json({ error: 'Account not found.' });
  db.prepare("UPDATE connected_accounts SET status = 'DISCONNECTED' WHERE id = ?").run(acc.id);
  notifyUser(req.authUser!.id, 'CONNECTION_LOST', 'Account Disconnected', `${acc.provider_name} was disconnected.`);
  res.json({ ok: true, status: 'DISCONNECTED' });
});

app.delete('/api/accounts/:id', attachAuth, (req: AuthedRequest, res) => {
  const resDel = db
    .prepare('DELETE FROM connected_accounts WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.authUser!.id);
  if (resDel.changes === 0) return res.status(404).json({ error: 'Account not found.' });
  res.json({ deleted: true });
});

// =========================================================================
// RISK ENGINE, MANUAL TRADING & POSITIONS
// =========================================================================
app.get('/api/risk/settings', attachAuth, (req: AuthedRequest, res) => {
  res.json({ riskSettings: getRiskSettings(req.authUser!.id) });
});

app.put('/api/risk/settings', attachAuth, (req: AuthedRequest, res) => {
  const current = getRiskSettings(req.authUser!.id);
  const body = req.body as Partial<RiskSettings>;
  const updated: RiskSettings = {
    maxRiskPerTradePct: Math.max(0.25, Math.min(10, Number(body.maxRiskPerTradePct ?? current.maxRiskPerTradePct))),
    maxDailyLossPct: Math.max(0.5, Math.min(25, Number(body.maxDailyLossPct ?? current.maxDailyLossPct))),
    maxOpenPositions: Math.max(1, Math.min(25, Number(body.maxOpenPositions ?? current.maxOpenPositions))),
    maxExposurePct: Math.max(50, Math.min(1000, Number(body.maxExposurePct ?? current.maxExposurePct))),
    maxMarginUtilizationPct: Math.max(10, Math.min(95, Number(body.maxMarginUtilizationPct ?? current.maxMarginUtilizationPct))),
    maxConsecutiveLosses: Math.max(1, Math.min(10, Number(body.maxConsecutiveLosses ?? current.maxConsecutiveLosses))),
    maxSlippagePct: Math.max(0.05, Math.min(5, Number(body.maxSlippagePct ?? current.maxSlippagePct))),
    duplicateCooldownSec: Math.max(5, Math.min(300, Number(body.duplicateCooldownSec ?? current.duplicateCooldownSec))),
    killSwitchActive: Boolean(body.killSwitchActive ?? current.killSwitchActive),
  };

  db.prepare(
    `UPDATE risk_settings SET max_risk_per_trade_pct = ?, max_daily_loss_pct = ?, max_open_positions = ?, max_exposure_pct = ?, max_margin_utilization_pct = ?, max_consecutive_losses = ?, max_slippage_pct = ?, duplicate_cooldown_sec = ?, kill_switch = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(
    updated.maxRiskPerTradePct,
    updated.maxDailyLossPct,
    updated.maxOpenPositions,
    updated.maxExposurePct,
    updated.maxMarginUtilizationPct,
    updated.maxConsecutiveLosses,
    updated.maxSlippagePct,
    updated.duplicateCooldownSec,
    updated.killSwitchActive ? 1 : 0,
    new Date().toISOString(),
    req.authUser!.id
  );
  res.json({ riskSettings: updated });
});

function runRiskValidationForUser(
  userId: string,
  params: {
    accountId: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    quantity: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit?: number;
    requestedLeverage: number;
    leveragePolicy: LeveragePolicy;
    userMaxLeverage: number;
  }
) {
  const acc = db
    .prepare('SELECT * FROM connected_accounts WHERE id = ? AND user_id = ?')
    .get(params.accountId, userId) as Record<string, unknown> | undefined;
  if (!acc || acc.status !== 'CONNECTED') {
    throw new Error('Selected trading account is not connected.');
  }
  const inst = getInstrumentSnapshot(params.symbol);
  if (!inst) throw new Error('Instrument not found.');

  const riskSettings = getRiskSettings(userId);
  const openPos = db
    .prepare("SELECT quantity, entry_price FROM positions WHERE user_id = ? AND account_id = ? AND status = 'OPEN'")
    .all(userId, params.accountId) as Array<{ quantity: number; entry_price: number }>;

  const totalOpenNotional = openPos.reduce((accSum, p) => accSum + p.quantity * p.entry_price, 0);

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const closedToday = db
    .prepare("SELECT realized_pnl FROM positions WHERE user_id = ? AND account_id = ? AND status = 'CLOSED' AND closed_at LIKE ? ORDER BY closed_at DESC")
    .all(userId, params.accountId, `${todayPrefix}%`) as Array<{ realized_pnl: number }>;

  const todayRealizedPnl = closedToday.reduce((sum, r) => sum + Number(r.realized_pnl), 0);
  let consecutiveLosses = 0;
  for (const r of closedToday) {
    if (Number(r.realized_pnl) < 0) consecutiveLosses++;
    else break;
  }

  const cutoff = new Date(Date.now() - riskSettings.duplicateCooldownSec * 1000).toISOString();
  const dupCount = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM orders WHERE user_id = ? AND account_id = ? AND symbol = ? AND side = ? AND status IN ('FILLED', 'PENDING') AND created_at > ?"
      )
      .get(userId, params.accountId, params.symbol, params.side, cutoff) as { c: number }
  ).c;

  const validation = validateOrderRisk({
    symbol: inst.symbol,
    side: params.side,
    quantity: params.quantity,
    entryPrice: params.entryPrice,
    stopLoss: params.stopLoss,
    takeProfit: params.takeProfit,
    requestedLeverage: params.requestedLeverage,
    accountBalance: Number(acc.available_balance) + Number(acc.margin_used),
    accountMarginUsed: Number(acc.margin_used),
    accountMaxLeverage: Number(acc.max_leverage),
    instrumentMaxLeverage: inst.maxExchangeLeverage,
    leveragePolicy: params.leveragePolicy,
    userMaxLeverage: params.userMaxLeverage,
    tickSize: inst.tickSize,
    openPositionsCount: openPos.length,
    todayRealizedPnl,
    consecutiveLosses,
    totalOpenNotional,
    recentSameOrdersCount: dupCount,
    riskSettings,
    marketMarkPrice: inst.price,
    supportsNativeStopLoss: Boolean(acc.supports_native_stop_loss),
    isDemoAccount: Boolean(acc.is_demo),
  });

  return { acc, inst, validation };
}

app.post('/api/orders/preview', attachAuth, (req: AuthedRequest, res) => {
  try {
    const body = req.body;
    const { acc, inst, validation } = runRiskValidationForUser(req.authUser!.id, {
      accountId: body.accountId,
      symbol: body.symbol,
      side: body.side,
      quantity: Number(body.quantity),
      entryPrice: Number(body.entryPrice),
      stopLoss: Number(body.stopLoss),
      takeProfit: Number(body.takeProfit),
      requestedLeverage: Number(body.requestedLeverage),
      leveragePolicy: body.leveragePolicy || 'AI_SELECTED',
      userMaxLeverage: Number(body.userMaxLeverage || 50),
    });
    res.json({
      validation,
      accountLabel: acc.account_label,
      isDemo: Boolean(acc.is_demo),
      instrumentMaxLeverage: inst.maxExchangeLeverage,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to preview order.' });
  }
});

async function executeValidatedOrder(
  userId: string,
  params: {
    accountId: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    orderType: 'MARKET' | 'LIMIT';
    quantity: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    requestedLeverage: number;
    leveragePolicy: LeveragePolicy;
    userMaxLeverage: number;
    source: 'MANUAL' | 'AUTO';
    idempotencyKey?: string;
  }
) {
  if (getFeatureFlagEnabled('maintenance_mode')) {
    throw new Error('Platform is currently in maintenance mode. New orders are temporarily paused.');
  }

  const idemKey = params.idempotencyKey || crypto.randomUUID();
  const existing = db.prepare('SELECT * FROM orders WHERE idempotency_key = ?').get(idemKey) as
    | Record<string, unknown>
    | undefined;
  if (existing) {
    return { idempotentReplay: true, order: existing };
  }

  const { acc, inst, validation } = runRiskValidationForUser(userId, params);
  const now = new Date().toISOString();

  if (!validation.approved) {
    const rejId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO orders (id, user_id, account_id, account_label, idempotency_key, symbol, side, order_type, quantity, leverage, entry_price, stop_loss, take_profit, status, fee, margin_used, source, stop_loss_protection_status, market_data_source, rejection_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REJECTED', 0, 0, ?, 'UNSUPPORTED_MANUAL', ?, ?, ?)`
    ).run(
      rejId,
      userId,
      acc.id as string,
      acc.account_label as string,
      idemKey,
      params.symbol,
      params.side,
      params.orderType,
      params.quantity,
      validation.effectiveLeverage,
      params.entryPrice,
      params.stopLoss,
      params.takeProfit,
      params.source,
      inst.dataSourceStatus,
      validation.rejections.join(' | '),
      now
    );
    return { approved: false, validation, orderId: rejId };
  }

  const isDemo = Boolean(acc.is_demo);
  let protectionStatus: 'SIMULATED_PROTECTED' | 'EXCHANGE_CONFIRMED' | 'UNSUPPORTED_MANUAL' = 'SIMULATED_PROTECTED';

  if (!isDemo) {
    if (!acc.encrypted_credentials) {
      throw new Error('Live account lacks verified API credentials.');
    }
    const creds = JSON.parse(decryptSecret(acc.encrypted_credentials as string)) as {
      apiKey: string;
      apiSecret: string;
    };
    const liveDispatch = await dispatchLiveBrokerOrder({
      providerId: acc.provider_id as string,
      apiKey: creds.apiKey,
      apiSecret: creds.apiSecret,
      symbol: params.symbol,
      side: params.side,
      quantity: params.quantity,
      stopLoss: params.stopLoss,
    });

    if (!liveDispatch.executed) {
      const rejId = crypto.randomUUID();
      const reason = liveDispatch.reason || 'Live order routing rejected.';
      db.prepare(
        `INSERT INTO orders (id, user_id, account_id, account_label, idempotency_key, symbol, side, order_type, quantity, leverage, entry_price, stop_loss, take_profit, status, fee, margin_used, source, stop_loss_protection_status, market_data_source, rejection_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REJECTED', 0, 0, ?, 'UNSUPPORTED_MANUAL', ?, ?, ?)`
      ).run(
        rejId,
        userId,
        acc.id as string,
        acc.account_label as string,
        idemKey,
        params.symbol,
        params.side,
        params.orderType,
        params.quantity,
        validation.effectiveLeverage,
        params.entryPrice,
        params.stopLoss,
        params.takeProfit,
        params.source,
        inst.dataSourceStatus,
        reason,
        now
      );
      appendSystemAuditLog(db, {
        userId,
        action: 'LIVE_ORDER_BLOCKED',
        category: 'TRADING_SAFETY',
        details: JSON.stringify({ symbol: params.symbol, providerId: acc.provider_id, reason }),
      });
      return {
        approved: false,
        validation: {
          ...validation,
          approved: false,
          rejections: [...validation.rejections, reason],
        },
        orderId: rejId,
      };
    }

    protectionStatus = liveDispatch.nativeStopOrderId ? 'EXCHANGE_CONFIRMED' : 'UNSUPPORTED_MANUAL';
    if (!liveDispatch.nativeStopOrderId) {
      notifyUser(
        userId,
        'RISK_LIMIT',
        `Native SL Warning on ${params.symbol}`,
        liveDispatch.reason || 'Exchange filled entry order, but native Stop-Loss confirmation was not returned.'
      );
    }
  }

  const orderId = crypto.randomUUID();
  const posId = crypto.randomUUID();

  db.prepare(
    `INSERT INTO orders (id, user_id, account_id, account_label, idempotency_key, symbol, side, order_type, quantity, leverage, entry_price, stop_loss, take_profit, status, fee, margin_used, source, stop_loss_protection_status, market_data_source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FILLED', ?, ?, ?, ?, ?, ?)`
  ).run(
    orderId,
    userId,
    acc.id as string,
    acc.account_label as string,
    idemKey,
    params.symbol,
    params.side,
    params.orderType,
    params.quantity,
    validation.effectiveLeverage,
    params.entryPrice,
    params.stopLoss,
    params.takeProfit,
    validation.estimatedFee,
    validation.estimatedMargin,
    params.source,
    protectionStatus,
    inst.dataSourceStatus,
    now
  );

  db.prepare(
    `INSERT INTO positions (id, user_id, account_id, account_label, symbol, side, quantity, entry_price, mark_price, leverage, stop_loss, take_profit, liquidation_price, unrealized_pnl, realized_pnl, status, opened_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'OPEN', ?)`
  ).run(
    posId,
    userId,
    acc.id as string,
    acc.account_label as string,
    params.symbol,
    params.side,
    params.quantity,
    params.entryPrice,
    params.entryPrice,
    validation.effectiveLeverage,
    params.stopLoss,
    params.takeProfit,
    validation.liquidationPrice,
    now
  );

  db.prepare(
    'UPDATE connected_accounts SET available_balance = available_balance - ? - ?, margin_used = margin_used + ?, margin_available = available_balance - ? - ?, last_synced_at = ? WHERE id = ?'
  ).run(validation.estimatedMargin, validation.estimatedFee, validation.estimatedMargin, validation.estimatedMargin, validation.estimatedFee, now, acc.id as string);

  notifyUser(
    userId,
    'ORDER_FILLED',
    `${params.side} ${params.symbol} Filled (${isDemo ? 'DEMO' : 'LIVE'})`,
    `Qty ${params.quantity} @ ${params.entryPrice} (${validation.effectiveLeverage}x). SL: ${params.stopLoss} · TP: ${params.takeProfit}`
  );

  return { approved: true, validation, orderId, positionId: posId, stopLossProtectionStatus: protectionStatus };
}

app.post('/api/orders', attachAuth, async (req: AuthedRequest, res) => {
  const { subscription, plan, usage } = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const entitlement = checkFeatureEntitlement(subscription, plan, usage, 'manual_trading');
  if (!entitlement.allowed) {
    return res.status(403).json({ error: entitlement.reason, requiredPlan: entitlement.requiredPlanHint });
  }

  const body = req.body;
  if (!body.explicitConfirmed) {
    return res.status(400).json({ error: 'Manual trading requires explicit order confirmation.' });
  }
  try {
    const result = await executeValidatedOrder(req.authUser!.id, {
      accountId: body.accountId,
      symbol: body.symbol,
      side: body.side,
      orderType: body.orderType || 'MARKET',
      quantity: Number(body.quantity),
      entryPrice: Number(body.entryPrice),
      stopLoss: Number(body.stopLoss),
      takeProfit: Number(body.takeProfit),
      requestedLeverage: Number(body.requestedLeverage),
      leveragePolicy: body.leveragePolicy || 'AI_SELECTED',
      userMaxLeverage: Number(body.userMaxLeverage || 50),
      source: 'MANUAL',
      idempotencyKey: body.idempotencyKey,
    });
    if ('approved' in result && !result.approved) {
      const rejections = result.validation?.rejections ?? [];
      return res.status(422).json({
        error: rejections[rejections.length - 1] || 'Order blocked by Risk Management Engine.',
        validation: result.validation,
      });
    }
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Order execution failed.' });
  }
});

app.get('/api/orders', attachAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(req.authUser!.id) as Array<Record<string, unknown>>;
  res.json({
    orders: rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      accountLabel: r.account_label,
      symbol: r.symbol,
      side: r.side,
      orderType: r.order_type,
      quantity: Number(r.quantity),
      leverage: Number(r.leverage),
      entryPrice: Number(r.entry_price),
      stopLoss: Number(r.stop_loss),
      takeProfit: Number(r.take_profit),
      status: r.status,
      fee: Number(r.fee),
      marginUsed: Number(r.margin_used),
      source: r.source,
      stopLossProtectionStatus: r.stop_loss_protection_status,
      rejectionReason: r.rejection_reason,
      createdAt: r.created_at,
    })),
  });
});

app.get('/api/positions', attachAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM positions WHERE user_id = ? ORDER BY status DESC, opened_at DESC LIMIT 100')
    .all(req.authUser!.id) as Array<Record<string, unknown>>;

  const positions = rows.map((r) => {
    const inst = getInstrumentSnapshot(r.symbol as string);
    const markPrice = r.status === 'OPEN' && inst ? inst.price : Number(r.mark_price);
    const qty = Number(r.quantity);
    const entry = Number(r.entry_price);
    const unrealized =
      r.status === 'OPEN'
        ? (r.side === 'LONG' ? markPrice - entry : entry - markPrice) * qty
        : 0;
    return {
      id: r.id,
      accountId: r.account_id,
      accountLabel: r.account_label,
      symbol: r.symbol,
      side: r.side,
      quantity: qty,
      entryPrice: entry,
      markPrice: Number(markPrice.toFixed(4)),
      leverage: Number(r.leverage),
      stopLoss: Number(r.stop_loss),
      takeProfit: Number(r.take_profit),
      liquidationPrice: Number(r.liquidation_price),
      unrealizedPnl: Number(unrealized.toFixed(2)),
      realizedPnl: Number(r.realized_pnl),
      status: r.status,
      openedAt: r.opened_at,
      closedAt: r.closed_at,
    };
  });
  res.json({ positions });
});

app.post('/api/positions/:id/close', attachAuth, (req: AuthedRequest, res) => {
  const pos = db
    .prepare("SELECT * FROM positions WHERE id = ? AND user_id = ? AND status = 'OPEN'")
    .get(req.params.id, req.authUser!.id) as Record<string, unknown> | undefined;
  if (!pos) return res.status(404).json({ error: 'Open position not found.' });

  const inst = getInstrumentSnapshot(pos.symbol as string);
  const exitPrice = inst ? inst.price : Number(pos.mark_price);
  const qty = Number(pos.quantity);
  const entry = Number(pos.entry_price);
  const lev = Number(pos.leverage);
  const grossPnl = (pos.side === 'LONG' ? exitPrice - entry : entry - exitPrice) * qty;
  const exitFee = qty * exitPrice * 0.0006;
  const netRealized = Number((grossPnl - exitFee).toFixed(2));
  const releasedMargin = Number(((qty * entry) / lev).toFixed(2));
  const now = new Date().toISOString();

  db.prepare(
    "UPDATE positions SET mark_price = ?, unrealized_pnl = 0, realized_pnl = ?, status = 'CLOSED', closed_at = ? WHERE id = ?"
  ).run(exitPrice, netRealized, now, pos.id as string);

  db.prepare(
    'UPDATE connected_accounts SET available_balance = available_balance + ? + ?, margin_used = MAX(0, margin_used - ?), realized_pnl = realized_pnl + ?, last_synced_at = ? WHERE id = ?'
  ).run(releasedMargin, netRealized, releasedMargin, netRealized, now, pos.account_id as string);

  res.json({ closed: true, exitPrice, realizedPnl: netRealized });
});

// =========================================================================
// AUTOMATED TRADING MODE (AUTO MODE) & EMERGENCY KILL SWITCH
// =========================================================================
app.get('/api/auto-mode', attachAuth, (req: AuthedRequest, res) => {
  const config = getAutoConfig(req.authUser!.id);
  const logs = db
    .prepare('SELECT * FROM auto_mode_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
    .all(req.authUser!.id) as Array<Record<string, unknown>>;
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayAutoCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM orders WHERE user_id = ? AND source = 'AUTO' AND status = 'FILLED' AND created_at LIKE ?")
      .get(req.authUser!.id, `${todayPrefix}%`) as { c: number }
  ).c;

  res.json({
    config,
    todayProgress: {
      target: config.targetTradesPerDay,
      completed: todayAutoCount,
      remaining: Math.max(0, config.targetTradesPerDay - todayAutoCount),
    },
    logs: logs.map((l) => ({
      id: l.id,
      symbol: l.symbol,
      signal: l.signal,
      signalStrength: Number(l.signal_strength),
      action: l.action,
      reason: l.reason,
      createdAt: l.created_at,
    })),
  });
});

app.put('/api/auto-mode/config', attachAuth, (req: AuthedRequest, res) => {
  if (!getFeatureFlagEnabled('auto_trading_global')) {
    return res.status(403).json({ error: 'Auto Mode is globally paused by platform administration.' });
  }
  const { subscription, plan, usage } = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const entitlement = checkFeatureEntitlement(subscription, plan, usage, 'auto_trading');
  if (!entitlement.allowed) {
    return res.status(403).json({
      error: entitlement.reason,
      requiredPlan: entitlement.requiredPlanHint,
      code: 'PLAN_UPGRADE_REQUIRED',
    });
  }

  const current = getAutoConfig(req.authUser!.id);
  const body = req.body as Partial<AutoModeConfig> & { explicitConfirmed?: boolean };

  if (body.enabled === true && !current.enabled && !body.explicitConfirmed) {
    return res.status(400).json({ error: 'Starting Auto Mode requires explicit user confirmation.' });
  }

  const next: AutoModeConfig = {
    enabled: Boolean(body.enabled ?? current.enabled),
    accountId: body.accountId ?? current.accountId,
    targetTradesPerDay: Math.max(1, Math.min(20, Number(body.targetTradesPerDay ?? current.targetTradesPerDay))),
    maxTradesPerDay: Math.max(1, Math.min(25, Number(body.maxTradesPerDay ?? current.maxTradesPerDay))),
    minSetupQuality: Math.max(40, Math.min(95, Number(body.minSetupQuality ?? current.minSetupQuality))),
    maxDailyLossPct: Math.max(0.5, Math.min(20, Number(body.maxDailyLossPct ?? current.maxDailyLossPct))),
    maxRiskPerTradePct: Math.max(0.25, Math.min(5, Number(body.maxRiskPerTradePct ?? current.maxRiskPerTradePct))),
    maxExposurePct: Math.max(50, Math.min(500, Number(body.maxExposurePct ?? current.maxExposurePct))),
    leveragePolicy: body.leveragePolicy ?? current.leveragePolicy,
    userMaxLeverage: Math.max(1, Math.min(200, Number(body.userMaxLeverage ?? current.userMaxLeverage))),
    allowedMarkets: body.allowedMarkets ?? current.allowedMarkets,
    tradingHours: body.tradingHours ?? current.tradingHours,
    killSwitchActive: body.enabled ? false : current.killSwitchActive,
  };

  db.prepare(
    `UPDATE auto_mode_configs SET enabled = ?, account_id = ?, target_trades_per_day = ?, max_trades_per_day = ?, min_setup_quality = ?, max_daily_loss_pct = ?, max_risk_per_trade_pct = ?, max_exposure_pct = ?, leverage_policy = ?, user_max_leverage = ?, allowed_markets_json = ?, trading_hours = ?, kill_switch_active = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(
    next.enabled ? 1 : 0,
    next.accountId,
    next.targetTradesPerDay,
    next.maxTradesPerDay,
    next.minSetupQuality,
    next.maxDailyLossPct,
    next.maxRiskPerTradePct,
    next.maxExposurePct,
    next.leveragePolicy,
    next.userMaxLeverage,
    JSON.stringify(next.allowedMarkets),
    next.tradingHours,
    next.killSwitchActive ? 1 : 0,
    new Date().toISOString(),
    req.authUser!.id
  );

  if (next.enabled && !current.enabled) {
    notifyUser(req.authUser!.id, 'AUTO_START', 'Auto Mode Started', `Target ${next.targetTradesPerDay} trades/day · Min Quality ${next.minSetupQuality}/100`);
  } else if (!next.enabled && current.enabled) {
    notifyUser(req.authUser!.id, 'AUTO_STOP', 'Auto Mode Paused', 'Automated scanner paused by user.');
  }
  res.json({ config: next });
});

app.post('/api/auto-mode/emergency-stop', attachAuth, (req: AuthedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare('UPDATE auto_mode_configs SET enabled = 0, kill_switch_active = 1, updated_at = ? WHERE user_id = ?').run(
    now,
    req.authUser!.id
  );
  db.prepare('UPDATE risk_settings SET kill_switch = 1, updated_at = ? WHERE user_id = ?').run(now, req.authUser!.id);
  db.prepare(
    "INSERT INTO auto_mode_logs (id, user_id, symbol, signal, signal_strength, action, reason, created_at) VALUES (?, ?, 'SYSTEM', 'WAIT', 0, 'STOPPED', 'Emergency STOP triggered by user. Kill switch engaged.', ?)"
  ).run(crypto.randomUUID(), req.authUser!.id, now);
  notifyUser(req.authUser!.id, 'AUTO_STOP', 'Emergency Stop Activated', 'Auto Mode stopped and Risk Kill Switch engaged.');
  res.json({ stopped: true, killSwitchActive: true });
});

app.post('/api/auto-mode/scan-cycle', attachAuth, async (req: AuthedRequest, res) => {
  if (!getFeatureFlagEnabled('auto_trading_global')) {
    return res.status(403).json({ error: 'Auto Mode is globally paused by platform administration.' });
  }
  const { subscription, plan, usage } = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const entitlement = checkFeatureEntitlement(subscription, plan, usage, 'auto_trading');
  if (!entitlement.allowed) {
    return res.status(403).json({ error: entitlement.reason, requiredPlan: entitlement.requiredPlanHint });
  }

  const config = getAutoConfig(req.authUser!.id);
  if (config.killSwitchActive) {
    return res.status(400).json({ error: 'Emergency Kill Switch is active. Reset it in Risk Settings before scanning.' });
  }

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayAutoCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM orders WHERE user_id = ? AND source = 'AUTO' AND status = 'FILLED' AND created_at LIKE ?")
      .get(req.authUser!.id, `${todayPrefix}%`) as { c: number }
  ).c;

  if (todayAutoCount >= config.maxTradesPerDay) {
    return res.json({
      scanned: 0,
      executed: 0,
      message: `Daily trade limit (${config.maxTradesPerDay}) reached. No additional trades forced.`,
    });
  }

  const candidates = searchInstruments('', 'ALL')
    .filter((i) => config.allowedMarkets.includes(i.category))
    .slice(0, 6);

  const accId = config.accountId || 'acc_demo_sandbox';
  const accRow = db.prepare('SELECT * FROM connected_accounts WHERE id = ? AND user_id = ?').get(accId, req.authUser!.id) as
    | Record<string, unknown>
    | undefined;
  if (!accRow) {
    return res.status(400).json({ error: 'No valid connected account selected for Auto Mode.' });
  }

  const cycleResults: Array<{ symbol: string; action: string; reason: string }> = [];
  const insLog = db.prepare(
    'INSERT INTO auto_mode_logs (id, user_id, symbol, signal, signal_strength, action, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const now = new Date().toISOString();

  for (const inst of candidates) {
    const feed = await fetchCandlesWithProvenance(inst.symbol, '15m', 120);
    if (feed.dataSourceStatus === 'UNAVAILABLE' || feed.candles.length < 30) {
      const reason = `Skipped ${inst.symbol}: market feed UNAVAILABLE.`;
      insLog.run(crypto.randomUUID(), req.authUser!.id, inst.symbol, 'WAIT', 0, 'SKIPPED', reason, now);
      cycleResults.push({ symbol: inst.symbol, action: 'SKIPPED', reason });
      continue;
    }

    const analysis = analyzeChartDeterministic(inst.symbol, '15m', feed.candles, feed.dataSourceStatus, Number(accRow.max_leverage));

    if (analysis.decision === 'WAIT' || analysis.signalStrength < config.minSetupQuality) {
      const reason =
        analysis.decision === 'WAIT'
          ? `Signal is WAIT (strength ${analysis.signalStrength}/100). Never forcing a trade to meet daily target.`
          : `Signal strength ${analysis.signalStrength} below minimum threshold ${config.minSetupQuality}.`;
      insLog.run(crypto.randomUUID(), req.authUser!.id, inst.symbol, analysis.decision, analysis.signalStrength, 'SKIPPED', reason, now);
      cycleResults.push({ symbol: inst.symbol, action: 'SKIPPED', reason });
      continue;
    }

    // Size position conservatively to ~1% risk of available balance
    const avail = Math.max(100, Number(accRow.available_balance));
    const riskBudget = avail * (config.maxRiskPerTradePct / 100);
    const stopDist = Math.max(Math.abs(analysis.currentPrice - analysis.stopLoss), inst.tickSize * 4);
    const rawQty = Math.max(inst.minQty, Number((riskBudget / stopDist).toFixed(inst.minQty < 1 ? 3 : 0)));

    try {
      const execRes = await executeValidatedOrder(req.authUser!.id, {
        accountId: accId,
        symbol: inst.symbol,
        side: analysis.decision,
        orderType: 'MARKET',
        quantity: rawQty,
        entryPrice: analysis.currentPrice,
        stopLoss: analysis.stopLoss,
        takeProfit: analysis.targets[1] ?? analysis.targets[0],
        requestedLeverage: Math.min(analysis.suggestedLeverage, config.userMaxLeverage),
        leveragePolicy: config.leveragePolicy,
        userMaxLeverage: config.userMaxLeverage,
        source: 'AUTO',
      });

      if ('approved' in execRes && execRes.approved) {
        const msg = `Executed ${analysis.decision} (strength ${analysis.signalStrength}/100) @ ${analysis.currentPrice}.`;
        insLog.run(crypto.randomUUID(), req.authUser!.id, inst.symbol, analysis.decision, analysis.signalStrength, 'EXECUTED', msg, now);
        cycleResults.push({ symbol: inst.symbol, action: 'EXECUTED', reason: msg });
        break; // Execute at most 1 verified setup per scan cycle
      } else {
        const rejReason = ('validation' in execRes && execRes.validation ? execRes.validation.rejections.join('; ') : '') || 'Risk check rejected.';
        insLog.run(crypto.randomUUID(), req.authUser!.id, inst.symbol, analysis.decision, analysis.signalStrength, 'REJECTED', rejReason, now);
        cycleResults.push({ symbol: inst.symbol, action: 'REJECTED', reason: rejReason });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Execution error';
      insLog.run(crypto.randomUUID(), req.authUser!.id, inst.symbol, analysis.decision, analysis.signalStrength, 'REJECTED', msg, now);
      cycleResults.push({ symbol: inst.symbol, action: 'REJECTED', reason: msg });
    }
  }

  db.prepare('UPDATE subscription_usage SET market_scans_used = market_scans_used + 1, updated_at = ? WHERE user_id = ? AND period_key = ?').run(
    now,
    req.authUser!.id,
    usage.periodKey
  );

  res.json({ cycleResults });
});

// =========================================================================
// REPORTS, NOTIFICATIONS, TELEGRAM & AI ASSISTANT
// =========================================================================
app.get('/api/reports/daily', attachAuth, (req: AuthedRequest, res) => {
  const { subscription, plan, usage } = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const entitlement = checkFeatureEntitlement(subscription, plan, usage, 'daily_reports');
  if (!entitlement.allowed) {
    return res.status(403).json({ error: entitlement.reason, requiredPlan: entitlement.requiredPlanHint });
  }
  const dateStr = String(req.query.date || new Date().toISOString().slice(0, 10));
  const closedPositions = db
    .prepare("SELECT * FROM positions WHERE user_id = ? AND status = 'CLOSED' AND closed_at LIKE ?")
    .all(req.authUser!.id, `${dateStr}%`) as Array<Record<string, unknown>>;

  const openPositions = db
    .prepare("SELECT * FROM positions WHERE user_id = ? AND status = 'OPEN'")
    .all(req.authUser!.id) as Array<Record<string, unknown>>;

  const dayOrders = db
    .prepare("SELECT fee, status FROM orders WHERE user_id = ? AND created_at LIKE ? AND status = 'FILLED'")
    .all(req.authUser!.id, `${dateStr}%`) as Array<{ fee: number; status: string }>;

  const skippedLogs = db
    .prepare("SELECT symbol, reason, created_at FROM auto_mode_logs WHERE user_id = ? AND action IN ('SKIPPED', 'REJECTED') AND created_at LIKE ? ORDER BY created_at DESC LIMIT 15")
    .all(req.authUser!.id, `${dateStr}%`) as Array<{ symbol: string; reason: string; created_at: string }>;

  const wins = closedPositions.filter((p) => Number(p.realized_pnl) > 0);
  const losses = closedPositions.filter((p) => Number(p.realized_pnl) < 0);
  const netRealizedPnl = closedPositions.reduce((s, p) => s + Number(p.realized_pnl), 0);
  const fees = dayOrders.reduce((s, o) => s + Number(o.fee), 0);
  const grossPnl = netRealizedPnl + fees;

  let unrealizedPnl = 0;
  for (const op of openPositions) {
    const inst = getInstrumentSnapshot(op.symbol as string);
    const mark = inst ? inst.price : Number(op.mark_price);
    const diff = op.side === 'LONG' ? mark - Number(op.entry_price) : Number(op.entry_price) - mark;
    unrealizedPnl += diff * Number(op.quantity);
  }

  res.json({
    report: {
      date: dateStr,
      accountLabel: 'All Connected Accounts',
      totalTrades: closedPositions.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      openPositions: openPositions.length,
      grossPnl: Number(grossPnl.toFixed(2)),
      fees: Number(fees.toFixed(2)),
      fundingCosts: 0,
      netRealizedPnl: Number(netRealizedPnl.toFixed(2)),
      unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
      winRatePct: closedPositions.length ? Number(((wins.length / closedPositions.length) * 100).toFixed(1)) : 0,
      averageProfit: wins.length ? Number((wins.reduce((s, p) => s + Number(p.realized_pnl), 0) / wins.length).toFixed(2)) : 0,
      averageLoss: losses.length ? Number((losses.reduce((s, p) => s + Number(p.realized_pnl), 0) / losses.length).toFixed(2)) : 0,
      largestLoss: losses.length ? Math.min(...losses.map((p) => Number(p.realized_pnl))) : 0,
      stopLossEvents: 0,
      skippedSignalsCount: skippedLogs.length,
      skippedReasons: skippedLogs.map((l) => ({ symbol: l.symbol, reason: l.reason, time: l.created_at })),
    },
  });
});

app.get('/api/notifications', attachAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(req.authUser!.id) as Array<Record<string, unknown>>;
  res.json({
    notifications: rows.map((r) => ({
      id: r.id,
      category: r.category,
      title: r.title,
      message: r.message,
      read: Boolean(r.read),
      createdAt: r.created_at,
    })),
  });
});

app.post('/api/notifications/read-all', attachAuth, (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.authUser!.id);
  res.json({ ok: true });
});

app.get('/api/telegram/config', attachAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT chat_id, enabled, categories_json FROM telegram_configs WHERE user_id = ?').get(req.authUser!.id) as
    | Record<string, unknown>
    | undefined;
  res.json({
    config: {
      chatId: (row?.chat_id as string) || '',
      enabled: Boolean(row?.enabled),
      hasBotToken: Boolean(
        (db.prepare('SELECT bot_token_encrypted FROM telegram_configs WHERE user_id = ?').get(req.authUser!.id) as Record<string, unknown> | undefined)
          ?.bot_token_encrypted
      ),
      categories: row ? JSON.parse(row.categories_json as string) : ['AUTO_START', 'ORDER_FILLED', 'RISK_LIMIT'],
    },
  });
});

app.put('/api/telegram/config', attachAuth, (req: AuthedRequest, res) => {
  const { botToken, chatId, enabled, categories } = req.body as {
    botToken?: string;
    chatId?: string;
    enabled?: boolean;
    categories?: string[];
  };
  const { subscription, plan, usage } = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const entitlement = checkFeatureEntitlement(subscription, plan, usage, 'telegram_notifications');
  if (enabled && !entitlement.allowed) {
    return res.status(403).json({ error: entitlement.reason, requiredPlan: entitlement.requiredPlanHint });
  }

  const now = new Date().toISOString();
  const existing = db.prepare('SELECT bot_token_encrypted FROM telegram_configs WHERE user_id = ?').get(req.authUser!.id) as
    | { bot_token_encrypted: string | null }
    | undefined;
  const encToken = botToken?.trim() ? encryptSecret(botToken.trim()) : existing?.bot_token_encrypted ?? null;

  db.prepare(
    `INSERT INTO telegram_configs (user_id, bot_token_encrypted, chat_id, enabled, categories_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET bot_token_encrypted = excluded.bot_token_encrypted, chat_id = excluded.chat_id, enabled = excluded.enabled, categories_json = excluded.categories_json, updated_at = excluded.updated_at`
  ).run(req.authUser!.id, encToken, chatId?.trim() || '', enabled ? 1 : 0, JSON.stringify(categories || []), now);
  res.json({ saved: true });
});

app.post('/api/ai/chat', attachAuth, async (req: AuthedRequest, res) => {
  const { message, pageContext, activeSymbol, timeframe, analysisSummary } = req.body as {
    message?: string;
    pageContext?: string;
    activeSymbol?: string;
    timeframe?: string;
    analysisSummary?: string;
  };
  if (!message?.trim()) return res.status(400).json({ error: 'Message cannot be empty.' });

  const accounts = db
    .prepare('SELECT account_label, status, is_demo, available_balance, currency FROM connected_accounts WHERE user_id = ?')
    .all(req.authUser!.id) as Array<Record<string, unknown>>;
  const accountSummary = accounts
    .map((a) => `${a.account_label} (${a.status}, ${a.is_demo ? 'DEMO' : 'LIVE'}, ${a.currency} ${a.available_balance})`)
    .join('; ');

  const result = await generateTradingAssistantReply({
    message: message.trim(),
    pageContext: pageContext || 'Dashboard',
    language: req.authUser!.language,
    activeSymbol,
    timeframe,
    analysisSummary,
    accountSummary,
  });

  res.json(result);
});

// =========================================================================
// CUSTOMER SUBSCRIPTION, CHECKOUT, WEBHOOKS & INVOICES
// =========================================================================
app.get('/api/subscriptions/plans', (_req, res) => {
  res.json({
    plans: hydratePlans(false).filter((p) => p.isActive),
    paymentMode: getPaymentMode(),
  });
});

app.get('/api/subscriptions/me', attachAuth, (req: AuthedRequest, res) => {
  const subInfo = getUserActiveSubscriptionAndUsage(req.authUser!.id);
  const transactions = db
    .prepare(
      `SELECT pt.*, sp.name as plan_name FROM payment_transactions pt
       LEFT JOIN subscription_plans sp ON sp.id = pt.plan_id
       WHERE pt.user_id = ? ORDER BY pt.created_at DESC`
    )
    .all(req.authUser!.id) as Array<Record<string, unknown>>;

  const invoices = db
    .prepare('SELECT * FROM subscription_invoices WHERE user_id = ? ORDER BY issued_at DESC')
    .all(req.authUser!.id) as Array<Record<string, unknown>>;

  res.json({
    ...subInfo,
    transactions: transactions.map((t) => ({
      id: t.id,
      userId: t.user_id,
      planId: t.plan_id,
      planName: t.plan_name,
      provider: t.provider,
      providerOrderId: t.provider_order_id,
      providerPaymentId: t.provider_payment_id,
      amountInr: Number(t.amount_inr),
      discountInr: Number(t.discount_inr),
      gstInr: Number(t.gst_inr),
      totalInr: Number(t.total_inr),
      status: t.status,
      mode: t.mode,
      couponCode: t.coupon_code,
      createdAt: t.created_at,
    })),
    invoices: invoices.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoice_number,
      userId: i.user_id,
      transactionId: i.transaction_id,
      planName: i.plan_name,
      subtotalInr: Number(i.subtotal_inr),
      discountInr: Number(i.discount_inr),
      gstRatePct: Number(i.gst_rate_pct),
      gstAmountInr: Number(i.gst_amount_inr),
      totalInr: Number(i.total_inr),
      gstinCompany: i.gstin_company,
      billingName: i.billing_name,
      status: i.status,
      issuedAt: i.issued_at,
    })),
  });
});

app.post('/api/subscriptions/validate-coupon', attachAuth, (req: AuthedRequest, res) => {
  const { code, planId, billingCycle } = req.body as {
    code?: string;
    planId?: string;
    billingCycle?: BillingCycle;
  };
  const plan = hydratePlans(false).find((p) => p.id === planId);
  if (!plan) return res.status(404).json({ error: 'Plan not found.' });
  const subtotal = billingCycle === 'YEARLY' ? plan.yearlyPriceInr : plan.monthlyPriceInr;

  const row = db.prepare('SELECT * FROM coupons WHERE UPPER(code) = ?').get((code || '').trim().toUpperCase()) as
    | Record<string, unknown>
    | undefined;
  if (!row) return res.status(404).json({ error: 'Coupon code not found.' });

  const coupon: Coupon = {
    id: row.id as string,
    code: row.code as string,
    discountType: row.discount_type as 'PERCENT' | 'FLAT',
    discountValue: Number(row.discount_value),
    maxUses: Number(row.max_uses),
    currentUses: Number(row.current_uses),
    expiresAt: (row.expires_at as string) || null,
    applicablePlanIds: JSON.parse(row.applicable_plan_ids_json as string),
    isActive: Boolean(row.is_active),
  };

  const disc = calculateCouponDiscount(subtotal, coupon, plan.id);
  if (!disc.valid) return res.status(400).json({ error: disc.reason });
  const gst = calculateGstInvoice(subtotal, disc.discountInr, 18);
  res.json({ valid: true, coupon, subtotalInr: subtotal, discountInr: disc.discountInr, ...gst });
});

app.post('/api/payments/create-order', attachAuth, rateLimit(20, 60000), async (req: AuthedRequest, res) => {
  const { planId, billingCycle, provider, couponCode, idempotencyKey } = req.body as {
    planId?: string;
    billingCycle?: BillingCycle;
    provider?: 'RAZORPAY' | 'CASHFREE';
    couponCode?: string;
    idempotencyKey?: string;
  };
  const plan = hydratePlans(false).find((p) => p.id === planId && p.isActive);
  if (!plan) return res.status(404).json({ error: 'Selected plan not found or inactive.' });

  const cycle: BillingCycle = billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const subtotal = cycle === 'YEARLY' ? plan.yearlyPriceInr : plan.monthlyPriceInr;

  // Free plan activation
  if (subtotal === 0) {
    const now = new Date().toISOString();
    const end = new Date(Date.now() + 86400000 * 365).toISOString();
    db.prepare('UPDATE user_subscriptions SET plan_id = ?, billing_cycle = ?, status = ?, current_period_start = ?, current_period_end = ?, cancel_at_period_end = 0, cancelled_at = NULL, updated_at = ? WHERE user_id = ?').run(
      plan.id,
      cycle,
      'ACTIVE',
      now,
      end,
      now,
      req.authUser!.id
    );
    return res.json({ freeActivated: true, plan });
  }

  // Idempotency check on checkout order creation
  const cleanIdem = idempotencyKey?.trim();
  if (cleanIdem) {
    const existingTx = db
      .prepare("SELECT * FROM payment_transactions WHERE user_id = ? AND idempotency_key = ? AND status IN ('CREATED', 'PENDING', 'SUCCESS')")
      .get(req.authUser!.id, cleanIdem) as Record<string, unknown> | undefined;
    if (existingTx) {
      return res.status(200).json({
        idempotentReplay: true,
        transactionId: existingTx.id,
        provider: existingTx.provider,
        mode: existingTx.mode,
        providerOrderId: existingTx.provider_order_id,
        billingCycle: existingTx.billing_cycle || cycle,
        subtotalInr: Number(existingTx.amount_inr),
        discountInr: Number(existingTx.discount_inr),
        gstAmountInr: Number(existingTx.gst_inr),
        totalInr: Number(existingTx.total_inr),
        planName: plan.name,
        status: existingTx.status,
      });
    }
  }

  let discountInr = 0;
  let validCouponCode: string | null = null;
  if (couponCode?.trim()) {
    const row = db.prepare('SELECT * FROM coupons WHERE UPPER(code) = ?').get(couponCode.trim().toUpperCase()) as
      | Record<string, unknown>
      | undefined;
    if (row) {
      const coupon: Coupon = {
        id: row.id as string,
        code: row.code as string,
        discountType: row.discount_type as 'PERCENT' | 'FLAT',
        discountValue: Number(row.discount_value),
        maxUses: Number(row.max_uses),
        currentUses: Number(row.current_uses),
        expiresAt: (row.expires_at as string) || null,
        applicablePlanIds: JSON.parse(row.applicable_plan_ids_json as string),
        isActive: Boolean(row.is_active),
      };
      const disc = calculateCouponDiscount(subtotal, coupon, plan.id);
      if (!disc.valid) return res.status(400).json({ error: disc.reason });
      discountInr = disc.discountInr;
      validCouponCode = coupon.code;
    }
  }

  const gst = calculateGstInvoice(subtotal, discountInr, 18);
  const chosenProvider = provider === 'CASHFREE' ? 'CASHFREE' : 'RAZORPAY';
  const txId = crypto.randomUUID();
  let orderResult;
  try {
    orderResult = await createProviderPaymentOrder(chosenProvider, gst.totalInr, txId.slice(0, 12), {
      id: req.authUser!.id,
      email: req.authUser!.email,
      name: req.authUser!.name,
      phone: (db.prepare('SELECT billing_phone FROM users WHERE id = ?').get(req.authUser!.id) as { billing_phone: string | null } | undefined)?.billing_phone || undefined,
    });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Payment gateway order creation failed.' });
  }
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO payment_transactions (id, user_id, plan_id, billing_cycle, idempotency_key, provider, provider_order_id, amount_inr, discount_inr, gst_inr, total_inr, currency, status, mode, coupon_code, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INR', 'CREATED', ?, ?, ?, ?)`
  ).run(
    txId,
    req.authUser!.id,
    plan.id,
    cycle,
    cleanIdem || null,
    chosenProvider,
    orderResult.providerOrderId,
    subtotal,
    discountInr,
    gst.gstAmountInr,
    gst.totalInr,
    orderResult.mode,
    validCouponCode,
    now,
    now
  );

  res.status(201).json({
    transactionId: txId,
    provider: chosenProvider,
    mode: orderResult.mode,
    providerOrderId: orderResult.providerOrderId,
    paymentSessionId: orderResult.paymentSessionId,
    keyIdPreview: orderResult.keyIdPreview,
    billingCycle: cycle,
    subtotalInr: subtotal,
    discountInr,
    gstAmountInr: gst.gstAmountInr,
    totalInr: gst.totalInr,
    planName: plan.name,
  });
});

function activateVerifiedPayment(
  txRow: Record<string, unknown>,
  providerPaymentId: string,
  billingCycle?: BillingCycle
) {
  const now = new Date().toISOString();
  const effectiveCycle: BillingCycle =
    billingCycle || ((txRow.billing_cycle as BillingCycle) === 'YEARLY' ? 'YEARLY' : 'MONTHLY');
  const plan = hydratePlans(true).find((p) => p.id === (txRow.plan_id as string));
  const durationDays = effectiveCycle === 'YEARLY' ? 365 : plan?.customIntervalDays || 30;
  const periodEnd = new Date(Date.now() + 86400000 * durationDays).toISOString();

  db.prepare("UPDATE payment_transactions SET status = 'SUCCESS', provider_payment_id = ?, updated_at = ? WHERE id = ?").run(
    providerPaymentId,
    now,
    txRow.id as string
  );

  if (txRow.coupon_code) {
    db.prepare('UPDATE coupons SET current_uses = current_uses + 1 WHERE UPPER(code) = ?').run(
      String(txRow.coupon_code).toUpperCase()
    );
  }

  const existingSub = db.prepare('SELECT id FROM user_subscriptions WHERE user_id = ?').get(txRow.user_id as string) as
    | { id: string }
    | undefined;
  let subId: string;
  if (existingSub) {
    subId = existingSub.id;
    db.prepare(
      `UPDATE user_subscriptions SET plan_id = ?, billing_cycle = ?, status = 'ACTIVE', current_period_start = ?, current_period_end = ?, grace_end = NULL, cancel_at_period_end = 0, cancelled_at = NULL, updated_at = ? WHERE id = ?`
    ).run(txRow.plan_id as string, effectiveCycle, now, periodEnd, now, subId);
  } else {
    subId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO user_subscriptions (id, user_id, plan_id, billing_cycle, status, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`
    ).run(subId, txRow.user_id as string, txRow.plan_id as string, effectiveCycle, now, periodEnd, now, now);
  }

  const user = getUserById(txRow.user_id as string);
  const invNum = `XK-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
  db.prepare(
    `INSERT INTO subscription_invoices (id, invoice_number, user_id, transaction_id, plan_name, subtotal_inr, discount_inr, gst_rate_pct, gst_amount_inr, total_inr, gstin_company, billing_name, status, issued_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 18, ?, ?, ?, ?, 'PAID', ?)`
  ).run(
    crypto.randomUUID(),
    invNum,
    txRow.user_id as string,
    txRow.id as string,
    plan?.name || 'Subscription',
    Number(txRow.amount_inr),
    Number(txRow.discount_inr),
    Number(txRow.gst_inr),
    Number(txRow.total_inr),
    process.env.BUSINESS_GSTIN?.trim() || '',
    user?.name || 'Customer',
    now
  );

  appendSubscriptionAuditLog(db, {
    actorUserId: txRow.user_id as string,
    targetUserId: txRow.user_id as string,
    action: 'SUBSCRIPTION_ACTIVATED',
    detailsJson: JSON.stringify({
      planId: txRow.plan_id,
      billingCycle: effectiveCycle,
      totalInr: txRow.total_inr,
      providerPaymentId,
    }),
  });

  return { subId, invNum, billingCycle: effectiveCycle };
}

// Sandbox test helper: simulates gateway callback signature ONLY in SANDBOX mode
app.post('/api/payments/sandbox-complete', attachAuth, async (req: AuthedRequest, res) => {
  if (getPaymentMode() !== 'SANDBOX') {
    return res.status(403).json({ error: 'Sandbox completion disabled in LIVE mode.' });
  }
  const { transactionId, outcome, billingCycle } = req.body as {
    transactionId?: string;
    outcome?: 'SUCCESS' | 'FAILED';
    billingCycle?: BillingCycle;
  };
  const tx = db
    .prepare('SELECT * FROM payment_transactions WHERE id = ? AND user_id = ?')
    .get(transactionId || '', req.authUser!.id) as Record<string, unknown> | undefined;
  if (!tx) return res.status(404).json({ error: 'Transaction not found.' });
  if (tx.status === 'SUCCESS') return res.json({ alreadyProcessed: true, status: 'SUCCESS' });

  if (outcome === 'FAILED') {
    db.prepare("UPDATE payment_transactions SET status = 'FAILED', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      tx.id as string
    );
    return res.status(402).json({ status: 'FAILED', error: 'Sandbox payment declined as requested.' });
  }

  const providerPaymentId = `pay_sbx_${crypto.randomBytes(5).toString('hex')}`;
  const sig = computeExpectedPaymentSignature(
    tx.provider as 'RAZORPAY' | 'CASHFREE',
    tx.provider_order_id as string,
    providerPaymentId
  );

  // Verify signature using exact production verification path
  const verification = await verifyProviderPayment(
    tx.provider as 'RAZORPAY' | 'CASHFREE',
    tx.provider_order_id as string,
    providerPaymentId,
    sig,
    Number(tx.total_inr)
  );
  if (!verification.verified) {
    return res.status(400).json({ error: verification.reason || 'Signature verification failed.' });
  }

  const activated = activateVerifiedPayment(tx, providerPaymentId, billingCycle || (tx.billing_cycle as BillingCycle));
  res.json({ status: 'SUCCESS', providerPaymentId, ...activated });
});

app.post('/api/payments/verify', attachAuth, async (req: AuthedRequest, res) => {
  const { transactionId, providerPaymentId, signature, billingCycle } = req.body as {
    transactionId?: string;
    providerPaymentId?: string;
    signature?: string;
    billingCycle?: BillingCycle;
  };
  const tx = db
    .prepare('SELECT * FROM payment_transactions WHERE id = ? AND user_id = ?')
    .get(transactionId || '', req.authUser!.id) as Record<string, unknown> | undefined;
  if (!tx) return res.status(404).json({ error: 'Payment transaction not found.' });
  if (tx.status === 'SUCCESS') return res.json({ status: 'SUCCESS', alreadyProcessed: true });

  const verification = await verifyProviderPayment(
    tx.provider as 'RAZORPAY' | 'CASHFREE',
    tx.provider_order_id as string,
    providerPaymentId || '',
    signature || '',
    Number(tx.total_inr)
  );
  if (!verification.verified) {
    db.prepare("UPDATE payment_transactions SET status = 'FAILED', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      tx.id as string
    );
    return res.status(400).json({ error: verification.reason || 'Invalid payment signature. Subscription not activated.' });
  }

  const activated = activateVerifiedPayment(
    tx,
    providerPaymentId || `cf_${tx.provider_order_id}`,
    billingCycle || (tx.billing_cycle as BillingCycle)
  );
  res.json({ status: 'SUCCESS', ...activated });
});

app.post('/api/payments/webhook/:provider', (req: AuthedRequest, res) => {
  const provider = req.params.provider.toUpperCase() === 'CASHFREE' ? 'CASHFREE' : 'RAZORPAY';
  const raw = req.rawBody || JSON.stringify(req.body);
  const valid = verifyWebhookSignatureForProvider(provider, raw, req.headers);

  const eventId = String(req.body?.event_id || req.body?.id || crypto.createHash('sha256').update(raw).digest('hex'));
  const eventType = String(req.body?.event || req.body?.type || 'payment.captured');
  const now = new Date().toISOString();

  if (!valid) {
    db.prepare(
      'INSERT OR IGNORE INTO payment_webhook_events (id, provider, event_id, event_type, signature_valid, payload_json, processed, created_at) VALUES (?, ?, ?, ?, 0, ?, 0, ?)'
    ).run(crypto.randomUUID(), provider, `${eventId}_${Date.now()}`, eventType, raw, now);
    return res.status(401).json({ error: 'Invalid webhook HMAC signature.' });
  }

  // Idempotency guard
  const existing = db.prepare('SELECT id FROM payment_webhook_events WHERE event_id = ?').get(eventId);
  if (existing) {
    return res.json({ status: 'duplicate_ignored', eventId });
  }

  db.prepare(
    'INSERT INTO payment_webhook_events (id, provider, event_id, event_type, signature_valid, payload_json, processed, created_at) VALUES (?, ?, ?, ?, 1, ?, 1, ?)'
  ).run(crypto.randomUUID(), provider, eventId, eventType, raw, now);

  const orderId =
    req.body?.order_id ||
    req.body?.data?.order?.order_id ||
    req.body?.payload?.payment?.entity?.order_id;
  const paymentId =
    req.body?.payment_id ||
    req.body?.data?.payment?.cf_payment_id ||
    req.body?.payload?.payment?.entity?.id ||
    `pay_wh_${crypto.randomBytes(4).toString('hex')}`;

  if (orderId) {
    const tx = db.prepare('SELECT * FROM payment_transactions WHERE provider_order_id = ?').get(orderId) as
      | Record<string, unknown>
      | undefined;
    if (tx) {
      if ((eventType === 'payment.captured' || eventType === 'PAYMENT_SUCCESS_WEBHOOK') && tx.status !== 'SUCCESS') {
        // Record the signed event only. Subscription activation requires the authenticated
        // checkout verification endpoint to independently confirm payment ID, order, amount and currency.
        db.prepare('UPDATE payment_webhook_events SET processed = 0 WHERE event_id = ?').run(eventId);
      } else if ((eventType === 'payment.failed' || eventType === 'PAYMENT_FAILED_WEBHOOK') && tx.status === 'CREATED') {
        db.prepare("UPDATE payment_transactions SET status = 'FAILED', updated_at = ? WHERE id = ?").run(
          now,
          tx.id as string
        );
      } else if ((eventType === 'refund.processed' || eventType === 'REFUND_PROCESSED_WEBHOOK') && tx.status === 'SUCCESS') {
        db.prepare("UPDATE payment_transactions SET status = 'REFUNDED', updated_at = ? WHERE id = ?").run(
          now,
          tx.id as string
        );
        db.prepare("UPDATE subscription_invoices SET status = 'REFUNDED' WHERE transaction_id = ?").run(tx.id as string);
      }
    }
  }

  res.json({ status: 'processed', eventId });
});

app.post('/api/subscriptions/cancel', attachAuth, (req: AuthedRequest, res) => {
  const { immediate } = (req.body || {}) as { immediate?: boolean };
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM user_subscriptions WHERE user_id = ?').get(req.authUser!.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    return res.status(404).json({ error: 'No subscription found.' });
  }

  if (immediate) {
    db.prepare(
      "UPDATE user_subscriptions SET cancel_at_period_end = 1, cancelled_at = ?, status = 'CANCELLED', updated_at = ? WHERE id = ?"
    ).run(now, now, existing.id as string);
  } else {
    db.prepare('UPDATE user_subscriptions SET cancel_at_period_end = 1, cancelled_at = ?, updated_at = ? WHERE id = ?').run(
      now,
      now,
      existing.id as string
    );
  }

  appendSubscriptionAuditLog(db, {
    actorUserId: req.authUser!.id,
    targetUserId: req.authUser!.id,
    action: immediate ? 'SUBSCRIPTION_CANCELLED_IMMEDIATE' : 'SUBSCRIPTION_CANCEL_AT_PERIOD_END',
    detailsJson: JSON.stringify({ subscriptionId: existing.id, periodEnd: existing.current_period_end }),
  });

  // Never disconnect broker accounts or close live open positions on subscription cancel/expiry!
  res.json({
    cancelled: true,
    cancelAtPeriodEnd: true,
    accessUntil: immediate ? now : existing.current_period_end,
    note: immediate
      ? 'Subscription cancelled immediately. Broker connections and open positions remain untouched.'
      : `Auto-renewal disabled. Access continues until ${String(existing.current_period_end).slice(0, 10)}. Broker connections remain untouched.`,
  });
});

app.post('/api/subscriptions/renew', attachAuth, (req: AuthedRequest, res) => {
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM user_subscriptions WHERE user_id = ?').get(req.authUser!.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    return res.status(404).json({ error: 'No subscription found.' });
  }
  db.prepare('UPDATE user_subscriptions SET cancel_at_period_end = 0, cancelled_at = NULL, updated_at = ? WHERE id = ?').run(
    now,
    existing.id as string
  );
  appendSubscriptionAuditLog(db, {
    actorUserId: req.authUser!.id,
    targetUserId: req.authUser!.id,
    action: 'SUBSCRIPTION_RENEWAL_REENABLED',
    detailsJson: JSON.stringify({ subscriptionId: existing.id }),
  });
  res.json({ renewed: true, message: 'Auto-renewal re-enabled for upcoming billing cycle.' });
});

// =========================================================================
// SUPER ADMIN & ADMIN PANEL ROUTES
// =========================================================================
app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const plans = hydratePlans(true);
  const subs = db
    .prepare(
      `SELECT us.status, us.billing_cycle, sp.name as plan_name, sp.monthly_price_inr, sp.yearly_price_inr
       FROM user_subscriptions us JOIN subscription_plans sp ON sp.id = us.plan_id`
    )
    .all() as Array<Record<string, unknown>>;

  const txs = db.prepare('SELECT * FROM payment_transactions ORDER BY created_at DESC').all() as Array<
    Record<string, unknown>
  >;

  const analytics = calculateRevenueMetrics(
    subs.map((s) => ({
      status: s.status as SubscriptionStatus,
      billingCycle: s.billing_cycle as string,
      planName: s.plan_name as string,
      monthlyPriceInr: Number(s.monthly_price_inr),
      yearlyPriceInr: Number(s.yearly_price_inr),
    })),
    txs.map(
      (t): PaymentTransaction => ({
        id: t.id as string,
        userId: t.user_id as string,
        planId: t.plan_id as string,
        provider: t.provider as PaymentTransaction['provider'],
        providerOrderId: t.provider_order_id as string,
        providerPaymentId: (t.provider_payment_id as string) || null,
        amountInr: Number(t.amount_inr),
        discountInr: Number(t.discount_inr),
        gstInr: Number(t.gst_inr),
        totalInr: Number(t.total_inr),
        status: t.status as PaymentTransaction['status'],
        mode: t.mode as 'SANDBOX' | 'LIVE',
        couponCode: (t.coupon_code as string) || null,
        createdAt: t.created_at as string,
      })
    )
  );

  const users = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.email_verified, u.mfa_enabled, u.created_at, sp.name as plan_name, us.status as sub_status, us.current_period_end
       FROM users u
       LEFT JOIN user_subscriptions us ON us.user_id = u.id
       LEFT JOIN subscription_plans sp ON sp.id = us.plan_id
       ORDER BY u.created_at DESC`
    )
    .all();

  const coupons = db.prepare('SELECT * FROM coupons ORDER BY created_at DESC').all();
  const auditLogs = db
    .prepare('SELECT * FROM subscription_audit_logs ORDER BY created_at DESC LIMIT 50')
    .all();
  const flags = db.prepare('SELECT * FROM feature_flags').all();
  const migrations = db.prepare('SELECT * FROM schema_migrations ORDER BY version ASC').all();

  res.json({
    analytics,
    plans,
    users,
    transactions: txs,
    coupons,
    auditLogs,
    flags,
    migrations,
    providers: BROKER_PROVIDERS,
    liveTradingEnabled: isLiveTradingEnabled(),
    keyManagementMode: getKeyManagementMode(),
    auditChainStatus: {
      system: verifyAuditChain(db, 'system_audit_logs'),
      subscription: verifyAuditChain(db, 'subscription_audit_logs'),
    },
  });
});

app.post('/api/admin/plans', requireSuperAdmin, (req: AuthedRequest, res) => {
  const { name, slug, audienceLabel, description, monthlyPriceInr, yearlyPriceInr, trialDays, gracePeriodDays, isHighlighted, features } =
    req.body;
  if (!name?.trim() || !slug?.trim()) {
    return res.status(400).json({ error: 'Plan name and slug are required.' });
  }
  const id = `plan_${slug.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString().slice(-4)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO subscription_plans (id, slug, name, audience_label, description, monthly_price_inr, yearly_price_inr, trial_days, grace_period_days, auto_renew_enabled, is_active, is_archived, is_highlighted, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, 10, ?, ?)`
  ).run(
    id,
    slug.toLowerCase().trim(),
    name.trim(),
    audienceLabel || 'Custom subscription tier',
    description || '',
    Math.max(0, Number(monthlyPriceInr ?? 0)),
    Math.max(0, Number(yearlyPriceInr ?? 0)),
    Math.max(0, Number(trialDays ?? 0)),
    Math.max(0, Number(gracePeriodDays ?? 3)),
    isHighlighted ? 1 : 0,
    now,
    now
  );

  if (Array.isArray(features)) {
    const ins = db.prepare(
      'INSERT INTO plan_features (id, plan_id, feature_key, feature_label, limit_value, is_enabled, unit) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const f of features) {
      ins.run(
        crypto.randomUUID(),
        id,
        f.featureKey,
        f.featureLabel,
        f.limitValue === '' || f.limitValue === null ? null : Number(f.limitValue),
        f.isEnabled ? 1 : 0,
        f.unit || 'count'
      );
    }
  }

  appendSubscriptionAuditLog(db, {
    actorUserId: req.authUser!.id,
    targetUserId: req.authUser!.id,
    action: 'PLAN_CREATED',
    detailsJson: JSON.stringify({ id, name, monthlyPriceInr }),
  });

  res.status(201).json({ plan: hydratePlans(true).find((p) => p.id === id) });
});

app.put('/api/admin/plans/:id', requireSuperAdmin, (req: AuthedRequest, res) => {
  const existing = hydratePlans(true).find((p) => p.id === req.params.id);
  if (!existing) return res.status(404).json({ error: 'Plan not found.' });
  const body = req.body;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE subscription_plans SET name = ?, audience_label = ?, description = ?, monthly_price_inr = ?, yearly_price_inr = ?, trial_days = ?, grace_period_days = ?, is_active = ?, is_archived = ?, is_highlighted = ?, updated_at = ? WHERE id = ?`
  ).run(
    body.name ?? existing.name,
    body.audienceLabel ?? existing.audienceLabel,
    body.description ?? existing.description,
    Math.max(0, Number(body.monthlyPriceInr ?? existing.monthlyPriceInr)),
    Math.max(0, Number(body.yearlyPriceInr ?? existing.yearlyPriceInr)),
    Math.max(0, Number(body.trialDays ?? existing.trialDays)),
    Math.max(0, Number(body.gracePeriodDays ?? existing.gracePeriodDays)),
    body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.isActive ? 1 : 0,
    body.isArchived !== undefined ? (body.isArchived ? 1 : 0) : existing.isArchived ? 1 : 0,
    body.isHighlighted !== undefined ? (body.isHighlighted ? 1 : 0) : existing.isHighlighted ? 1 : 0,
    now,
    existing.id
  );

  if (Array.isArray(body.features)) {
    db.prepare('DELETE FROM plan_features WHERE plan_id = ?').run(existing.id);
    const ins = db.prepare(
      'INSERT INTO plan_features (id, plan_id, feature_key, feature_label, limit_value, is_enabled, unit) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const f of body.features) {
      ins.run(
        crypto.randomUUID(),
        existing.id,
        f.featureKey,
        f.featureLabel,
        f.limitValue === '' || f.limitValue === null ? null : Number(f.limitValue),
        f.isEnabled ? 1 : 0,
        f.unit || 'count'
      );
    }
  }

  appendSubscriptionAuditLog(db, {
    actorUserId: req.authUser!.id,
    targetUserId: req.authUser!.id,
    action: 'PLAN_UPDATED',
    detailsJson: JSON.stringify({ id: existing.id, monthlyPriceInr: body.monthlyPriceInr, name: body.name }),
  });

  res.json({ plan: hydratePlans(true).find((p) => p.id === existing.id) });
});

app.post('/api/admin/coupons', requireSuperAdmin, (req: AuthedRequest, res) => {
  const { code, discountType, discountValue, maxUses, expiresAt } = req.body;
  if (!code?.trim()) return res.status(400).json({ error: 'Coupon code is required.' });
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO coupons (id, code, discount_type, discount_value, max_uses, current_uses, expires_at, applicable_plan_ids_json, is_active, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1, ?)'
  ).run(
    id,
    code.trim().toUpperCase(),
    discountType === 'FLAT' ? 'FLAT' : 'PERCENT',
    Math.max(1, Number(discountValue || 10)),
    Math.max(1, Number(maxUses || 100)),
    expiresAt || new Date(Date.now() + 86400000 * 90).toISOString(),
    '[]',
    now
  );
  res.status(201).json({ id, code: code.trim().toUpperCase() });
});

app.post('/api/admin/subscriptions/override', requireSuperAdmin, (req: AuthedRequest, res) => {
  const { targetUserId, planId, status, extendDays } = req.body as {
    targetUserId?: string;
    planId?: string;
    status?: SubscriptionStatus;
    extendDays?: number;
  };
  if (!targetUserId || !planId) return res.status(400).json({ error: 'Target user and plan are required.' });
  const now = new Date().toISOString();
  const periodEnd = new Date(Date.now() + 86400000 * Math.max(1, Number(extendDays || 30))).toISOString();

  const existing = db.prepare('SELECT id FROM user_subscriptions WHERE user_id = ?').get(targetUserId) as
    | { id: string }
    | undefined;
  if (existing) {
    db.prepare('UPDATE user_subscriptions SET plan_id = ?, status = ?, current_period_end = ?, updated_at = ? WHERE id = ?').run(
      planId,
      status || 'ACTIVE',
      periodEnd,
      now,
      existing.id
    );
  } else {
    db.prepare(
      'INSERT INTO user_subscriptions (id, user_id, plan_id, billing_cycle, status, current_period_start, current_period_end, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), targetUserId, planId, 'MONTHLY', status || 'ACTIVE', now, periodEnd, now, now);
  }

  appendSubscriptionAuditLog(db, {
    actorUserId: req.authUser!.id,
    targetUserId,
    action: 'ADMIN_SUBSCRIPTION_OVERRIDE',
    detailsJson: JSON.stringify({ planId, status, extendDays }),
  });
  res.json({ updated: true });
});

app.post('/api/admin/refunds', requireSuperAdmin, async (req: AuthedRequest, res) => {
  const { transactionId, reason } = req.body as { transactionId?: string; reason?: string };
  const tx = db.prepare('SELECT * FROM payment_transactions WHERE id = ?').get(transactionId || '') as
    | Record<string, unknown>
    | undefined;
  if (!tx || tx.status !== 'SUCCESS') {
    return res.status(400).json({ error: 'Only successful transactions can be refunded.' });
  }

  let refundOutcome;
  try {
    refundOutcome = await issueProviderRefund(
      tx.provider === 'CASHFREE' ? 'CASHFREE' : 'RAZORPAY',
      tx.mode === 'LIVE' ? 'LIVE' : 'SANDBOX',
      tx.provider_order_id as string,
      (tx.provider_payment_id as string) || null,
      Number(tx.total_inr),
      reason || 'Admin refund'
    );
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Gateway refund failed.' });
  }

  const now = new Date().toISOString();
  db.prepare("UPDATE payment_transactions SET status = 'REFUNDED', updated_at = ? WHERE id = ?").run(now, tx.id as string);
  db.prepare("UPDATE subscription_invoices SET status = 'REFUNDED' WHERE transaction_id = ?").run(tx.id as string);
  db.prepare(
    'INSERT INTO refund_records (id, transaction_id, user_id, amount_inr, reason, status, processed_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    crypto.randomUUID(),
    tx.id as string,
    tx.user_id as string,
    Number(tx.total_inr),
    `${reason || 'Admin refund'} (${refundOutcome.providerRefundId})`,
    refundOutcome.status,
    req.authUser!.id,
    now
  );
  appendSubscriptionAuditLog(db, {
    actorUserId: req.authUser!.id,
    targetUserId: tx.user_id as string,
    action: 'ADMIN_REFUND_ISSUED',
    detailsJson: JSON.stringify({
      transactionId: tx.id,
      amountInr: tx.total_inr,
      providerRefundId: refundOutcome.providerRefundId,
      mode: tx.mode,
    }),
  });
  res.json({ refunded: true, providerRefundId: refundOutcome.providerRefundId, status: refundOutcome.status });
});

app.put('/api/admin/flags/:key', requireSuperAdmin, (req: AuthedRequest, res) => {
  const { enabled } = req.body as { enabled?: boolean };
  db.prepare('UPDATE feature_flags SET enabled = ?, updated_at = ? WHERE key = ?').run(
    enabled ? 1 : 0,
    new Date().toISOString(),
    req.params.key
  );
  appendSystemAuditLog(db, {
    userId: req.authUser!.id,
    action: 'FEATURE_FLAG_UPDATED',
    category: 'ADMIN',
    details: JSON.stringify({ key: req.params.key, enabled: Boolean(enabled) }),
  });
  res.json({ ok: true });
});

app.post('/api/admin/backup', requireSuperAdmin, (req: AuthedRequest, res) => {
  const backup = backupSqliteDatabase(db);
  appendSystemAuditLog(db, {
    userId: req.authUser!.id,
    action: 'DATABASE_BACKUP_CREATED',
    category: 'OPERATIONS',
    details: JSON.stringify({ fileName: backup.fileName, bytes: backup.bytes, sha256: backup.sha256 }),
  });
  res.status(201).json({ backup });
});

app.get('/api/admin/export-source.zip', requireSuperAdmin, (_req: AuthedRequest, res) => {
  const entries = collectProjectEntries(process.cwd(), 'XAVRIONKMD');
  const zipBuf = buildZipBuffer(entries);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="XAVRIONKMD-fullstack.zip"');
  res.setHeader('Content-Length', String(zipBuf.length));
  res.send(zipBuf);
});

app.get('/api/dev/export-status', (_req, res) => {
  res.json({ available: process.env.NODE_ENV !== 'production' });
});

if (process.env.NODE_ENV !== 'production') {
  app.get('/api/dev/export-source.zip', (_req, res) => {
    const entries = collectProjectEntries(process.cwd(), 'XAVRIONKMD');
    const zipBuf = buildZipBuffer(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="XAVRIONKMD-fullstack.zip"');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.send(zipBuf);
  });
}

// =========================================================================
// VITE DEV MIDDLEWARE / PRODUCTION STATIC HOSTING
// =========================================================================
async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`XAVRIONKMD server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
