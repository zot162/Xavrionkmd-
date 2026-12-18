import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertProductionSecrets, decryptSecret, encryptSecret, signJwt, verifyJwt } from '../../server/crypto';
import {
  computeTotpAt,
  consumeRecoveryCode,
  generateBackupRecoveryCodes,
  generateTotpSecret,
  verifyTotpCode,
} from '../../server/mfa';
import {
  appendSubscriptionAuditLog,
  appendSystemAuditLog,
  backupSqliteDatabase,
  runMigrations,
  verifyAuditChain,
} from '../../server/migrations';
import { verifyWebhookSignatureForProvider } from '../../server/payments';
import { dispatchLiveBrokerOrder } from '../../server/brokers';
import { evaluateSubscriptionLifecycle } from './subscriptionEngine';
import { validateOrderRisk } from './riskEngine';
import type { OrderValidationInput, RiskSettings } from '../types/trading';

test('assertProductionSecrets fails closed when production secrets are missing or < 32 chars', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevJwt = process.env.JWT_SECRET;
  const prevEnc = process.env.BROKER_ENCRYPTION_KEY;

  try {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'short-secret';
    process.env.BROKER_ENCRYPTION_KEY = '';
    assert.throws(() => assertProductionSecrets(), /FATAL SECURITY STARTUP/);

    process.env.JWT_SECRET = 'a'.repeat(32);
    process.env.BROKER_ENCRYPTION_KEY = 'b'.repeat(32);
    assert.doesNotThrow(() => assertProductionSecrets());

    // Encrypted secret roundtrip and JWT purpose separation
    const cipher = encryptSecret('api_secret_value_123456');
    assert.ok(cipher.startsWith('v1:'));
    assert.equal(decryptSecret(cipher), 'api_secret_value_123456');

    const mfaToken = signJwt({ sub: 'u1', email: 'u@x.com', role: 'SUPER_ADMIN', purpose: 'MFA_CHALLENGE' }, 60);
    assert.equal(verifyJwt(mfaToken, 'ACCESS'), null);
    assert.equal(verifyJwt(mfaToken, 'MFA_CHALLENGE')?.sub, 'u1');
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
    if (prevEnc === undefined) delete process.env.BROKER_ENCRYPTION_KEY;
    else process.env.BROKER_ENCRYPTION_KEY = prevEnc;
  }
});

test('RFC 6238 TOTP verification and one-time backup recovery codes work deterministically', () => {
  const secret = generateTotpSecret();
  const now = 1_760_000_000_000;
  const validCode = computeTotpAt(secret, now);
  assert.equal(validCode.length, 6);
  assert.equal(verifyTotpCode(secret, validCode, now), true);
  assert.equal(verifyTotpCode(secret, '000000', now), false);

  const { plaintextCodes, hashedCodes } = generateBackupRecoveryCodes(6);
  assert.equal(plaintextCodes.length, 6);
  const first = consumeRecoveryCode(plaintextCodes[0], hashedCodes);
  assert.equal(first.matched, true);
  assert.equal(first.remainingHashes.length, 5);
  // Replay of same recovery code must fail
  const replay = consumeRecoveryCode(plaintextCodes[0], first.remainingHashes);
  assert.equal(replay.matched, false);
});

test('migrations, immutable audit log triggers, hash chain verification, and VACUUM INTO backup work', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xavrionkmd-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new DatabaseSync(dbPath);

  try {
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT);
      CREATE TABLE connected_accounts (id TEXT PRIMARY KEY, provider_id TEXT, provider_name TEXT);
      CREATE TABLE notifications (id TEXT PRIMARY KEY, title TEXT, message TEXT);
      CREATE TABLE orders (id TEXT PRIMARY KEY, symbol TEXT);
      CREATE TABLE payment_transactions (id TEXT PRIMARY KEY, user_id TEXT);
      CREATE TABLE system_audit_logs (
        id TEXT PRIMARY KEY, user_id TEXT, action TEXT NOT NULL, category TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE subscription_audit_logs (
        id TEXT PRIMARY KEY, actor_user_id TEXT NOT NULL, target_user_id TEXT NOT NULL, action TEXT NOT NULL, details_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
    `);

    const applied = runMigrations(db);
    assert.equal(applied.length, 5);
    assert.equal(runMigrations(db).length, 0);

    appendSystemAuditLog(db, { userId: 'u1', action: 'LOGIN', category: 'AUTH', details: 'ok' });
    appendSystemAuditLog(db, { userId: 'u1', action: 'PLAN_EDIT', category: 'ADMIN', details: '99' });
    appendSubscriptionAuditLog(db, {
      actorUserId: 'admin1',
      targetUserId: 'u1',
      action: 'SUB_ACTIVATED',
      detailsJson: '{"plan":"starter"}',
    });

    const sysVerify = verifyAuditChain(db, 'system_audit_logs');
    const subVerify = verifyAuditChain(db, 'subscription_audit_logs');
    assert.equal(sysVerify.valid, true);
    assert.equal(sysVerify.totalEntries, 2);
    assert.equal(subVerify.valid, true);
    assert.equal(subVerify.totalEntries, 1);

    // Immutability SQLite triggers reject UPDATE and DELETE
    assert.throws(() => db.exec("UPDATE system_audit_logs SET details = 'tampered'"), /immutable/);
    assert.throws(() => db.exec('DELETE FROM subscription_audit_logs'), /immutable/);

    // Hot online VACUUM INTO backup produces readable snapshot + valid SHA-256
    const backup = backupSqliteDatabase(db, path.join(tmpDir, 'backups'));
    assert.ok(backup.bytes > 0);
    assert.equal(backup.sha256.length, 64);
    assert.ok(fs.existsSync(backup.filePath));
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cashfree timestamp+body base64 HMAC and Razorpay hex HMAC webhook verification reject invalid signatures', () => {
  const prevRzp = process.env.RAZORPAY_WEBHOOK_SECRET;
  const prevCf = process.env.CASHFREE_WEBHOOK_SECRET;
  try {
    process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_wh_test_secret_1234567890';
    process.env.CASHFREE_WEBHOOK_SECRET = 'cf_wh_test_secret_1234567890';

    const rawBody = JSON.stringify({ event: 'payment.captured', order_id: 'ord_99' });
    const rzpSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest('hex');
    assert.equal(verifyWebhookSignatureForProvider('RAZORPAY', rawBody, { 'x-razorpay-signature': rzpSig }), true);
    assert.equal(verifyWebhookSignatureForProvider('RAZORPAY', rawBody, { 'x-razorpay-signature': 'bad' }), false);

    const ts = '1760000000';
    const cfSig = crypto
      .createHmac('sha256', process.env.CASHFREE_WEBHOOK_SECRET)
      .update(`${ts}${rawBody}`)
      .digest('base64');
    assert.equal(
      verifyWebhookSignatureForProvider('CASHFREE', rawBody, {
        'x-webhook-timestamp': ts,
        'x-webhook-signature': cfSig,
      }),
      true
    );
    assert.equal(
      verifyWebhookSignatureForProvider('CASHFREE', rawBody, {
        'x-webhook-timestamp': ts,
        'x-webhook-signature': 'tampered',
      }),
      false
    );
  } finally {
    if (prevRzp === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevRzp;
    if (prevCf === undefined) delete process.env.CASHFREE_WEBHOOK_SECRET;
    else process.env.CASHFREE_WEBHOOK_SECRET = prevCf;
  }
});

test('subscription lifecycle handles grace period -> expiry and cancelAtPeriodEnd cleanly', () => {
  const now = new Date('2026-12-17T12:00:00.000Z');
  const pastDue = evaluateSubscriptionLifecycle(
    {
      status: 'ACTIVE',
      currentPeriodEnd: '2026-12-16T12:00:00.000Z',
      trialEnd: null,
      graceEnd: null,
      cancelAtPeriodEnd: false,
    },
    3,
    now
  );
  assert.equal(pastDue.nextStatus, 'PAST_DUE');
  assert.equal(pastDue.changed, true);

  const expired = evaluateSubscriptionLifecycle(
    {
      status: 'PAST_DUE',
      currentPeriodEnd: '2026-12-10T12:00:00.000Z',
      trialEnd: null,
      graceEnd: '2026-12-13T12:00:00.000Z',
      cancelAtPeriodEnd: false,
    },
    3,
    now
  );
  assert.equal(expired.nextStatus, 'EXPIRED');

  const cancelled = evaluateSubscriptionLifecycle(
    {
      status: 'ACTIVE',
      currentPeriodEnd: '2026-12-16T12:00:00.000Z',
      trialEnd: null,
      graceEnd: null,
      cancelAtPeriodEnd: true,
    },
    3,
    now
  );
  assert.equal(cancelled.nextStatus, 'CANCELLED');
});

test('risk engine blocks excessive slippage and missing native Stop-Loss on non-demo accounts, and live gate blocks orders when disabled', async () => {
  const baseRisk: RiskSettings = {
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
  const baseInput: OrderValidationInput = {
    symbol: 'BTCUSDT',
    side: 'LONG',
    quantity: 0.1,
    entryPrice: 50000,
    stopLoss: 49500,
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
    riskSettings: baseRisk,
    marketMarkPrice: 50000,
    supportsNativeStopLoss: true,
    isDemoAccount: false,
  };

  // Slippage > 0.5% blocked
  const highSlippage = validateOrderRisk({ ...baseInput, entryPrice: 51000, stopLoss: 50500, marketMarkPrice: 50000 });
  assert.equal(highSlippage.approved, false);
  assert.ok(highSlippage.rejections.some((r) => r.toLowerCase().includes('slippage')));

  // Missing native Stop-Loss support on non-demo account blocked
  const noNativeSl = validateOrderRisk({ ...baseInput, supportsNativeStopLoss: false, isDemoAccount: false });
  assert.equal(noNativeSl.approved, false);
  assert.ok(noNativeSl.rejections.some((r) => r.includes('native Stop-Loss')));

  // Live trading safety lock blocks dispatchLiveBrokerOrder when LIVE_TRADING_ENABLED != true
  const prevLive = process.env.LIVE_TRADING_ENABLED;
  try {
    process.env.LIVE_TRADING_ENABLED = 'false';
    const liveRes = await dispatchLiveBrokerOrder({
      providerId: 'binance',
      apiKey: 'dummy_key_1234567890',
      apiSecret: 'dummy_sec_1234567890',
      symbol: 'BTCUSDT',
      side: 'LONG',
      quantity: 0.01,
      stopLoss: 49000,
    });
    assert.equal(liveRes.executed, false);
    assert.ok(liveRes.reason?.includes('LIVE_TRADING_ENABLED=false'));
  } finally {
    if (prevLive === undefined) delete process.env.LIVE_TRADING_ENABLED;
    else process.env.LIVE_TRADING_ENABLED = prevLive;
  }
});
