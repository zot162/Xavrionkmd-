import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { assertProductionSecrets, hashPassword } from './crypto';
import { appendSystemAuditLog, runMigrations } from './migrations';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new DatabaseSync(path.join(DATA_DIR, 'globaltrading.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initDatabase(): { migrationsApplied: string[]; recoveryPausedAutoCount: number } {
  assertProductionSecrets();

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'USER',
      email_verified INTEGER NOT NULL DEFAULT 0,
      billing_phone TEXT,
      otp_code TEXT,
      mfa_enabled INTEGER NOT NULL DEFAULT 0,
      language TEXT NOT NULL DEFAULT 'en',
      force_password_change INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS connected_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      category TEXT NOT NULL,
      account_label TEXT NOT NULL,
      status TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      encrypted_credentials TEXT,
      available_balance REAL NOT NULL DEFAULT 0,
      margin_used REAL NOT NULL DEFAULT 0,
      margin_available REAL NOT NULL DEFAULT 0,
      realized_pnl REAL NOT NULL DEFAULT 0,
      unrealized_pnl REAL NOT NULL DEFAULT 0,
      max_leverage REAL NOT NULL DEFAULT 5,
      supported_markets_json TEXT NOT NULL,
      supports_native_stop_loss INTEGER NOT NULL DEFAULT 1,
      last_synced_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS watchlists (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      exchange TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, symbol),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_label TEXT NOT NULL,
      idempotency_key TEXT UNIQUE NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      order_type TEXT NOT NULL,
      quantity REAL NOT NULL,
      leverage REAL NOT NULL,
      entry_price REAL NOT NULL,
      stop_loss REAL NOT NULL,
      take_profit REAL NOT NULL,
      status TEXT NOT NULL,
      fee REAL NOT NULL DEFAULT 0,
      margin_used REAL NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'MANUAL',
      stop_loss_protection_status TEXT NOT NULL,
      rejection_reason TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES connected_accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS positions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_label TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      quantity REAL NOT NULL,
      entry_price REAL NOT NULL,
      mark_price REAL NOT NULL,
      leverage REAL NOT NULL,
      stop_loss REAL NOT NULL,
      take_profit REAL NOT NULL,
      liquidation_price REAL NOT NULL,
      unrealized_pnl REAL NOT NULL DEFAULT 0,
      realized_pnl REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'OPEN',
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES connected_accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS risk_settings (
      user_id TEXT PRIMARY KEY,
      max_risk_per_trade_pct REAL NOT NULL DEFAULT 2,
      max_daily_loss_pct REAL NOT NULL DEFAULT 5,
      max_open_positions INTEGER NOT NULL DEFAULT 5,
      max_exposure_pct REAL NOT NULL DEFAULT 300,
      max_margin_utilization_pct REAL NOT NULL DEFAULT 80,
      max_consecutive_losses INTEGER NOT NULL DEFAULT 3,
      max_slippage_pct REAL NOT NULL DEFAULT 0.5,
      duplicate_cooldown_sec INTEGER NOT NULL DEFAULT 15,
      kill_switch INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auto_mode_configs (
      user_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      account_id TEXT,
      target_trades_per_day INTEGER NOT NULL DEFAULT 5,
      max_trades_per_day INTEGER NOT NULL DEFAULT 5,
      min_setup_quality INTEGER NOT NULL DEFAULT 60,
      max_daily_loss_pct REAL NOT NULL DEFAULT 5,
      max_risk_per_trade_pct REAL NOT NULL DEFAULT 2,
      max_exposure_pct REAL NOT NULL DEFAULT 250,
      leverage_policy TEXT NOT NULL DEFAULT 'AI_SELECTED',
      user_max_leverage INTEGER NOT NULL DEFAULT 20,
      allowed_markets_json TEXT NOT NULL,
      trading_hours TEXT NOT NULL DEFAULT '00:00-23:59',
      kill_switch_active INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auto_mode_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      signal TEXT NOT NULL,
      signal_strength INTEGER NOT NULL,
      action TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS telegram_configs (
      user_id TEXT PRIMARY KEY,
      bot_token_encrypted TEXT,
      chat_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 0,
      categories_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    /* SaaS Subscription & Payment Tables */
    CREATE TABLE IF NOT EXISTS subscription_plans (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      audience_label TEXT NOT NULL,
      description TEXT NOT NULL,
      monthly_price_inr REAL NOT NULL,
      yearly_price_inr REAL NOT NULL,
      custom_interval_days INTEGER,
      trial_days INTEGER NOT NULL DEFAULT 0,
      grace_period_days INTEGER NOT NULL DEFAULT 3,
      auto_renew_enabled INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_archived INTEGER NOT NULL DEFAULT 0,
      is_highlighted INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plan_features (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      feature_key TEXT NOT NULL,
      feature_label TEXT NOT NULL,
      limit_value REAL,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'count',
      FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      current_period_start TEXT NOT NULL,
      current_period_end TEXT NOT NULL,
      trial_end TEXT,
      grace_end TEXT,
      cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
      cancelled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (plan_id) REFERENCES subscription_plans(id)
    );

    CREATE TABLE IF NOT EXISTS subscription_usage (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      period_key TEXT NOT NULL,
      ai_analyses_used INTEGER NOT NULL DEFAULT 0,
      market_scans_used INTEGER NOT NULL DEFAULT 0,
      connected_accounts_count INTEGER NOT NULL DEFAULT 0,
      saved_strategies_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, period_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      discount_type TEXT NOT NULL,
      discount_value REAL NOT NULL,
      max_uses INTEGER NOT NULL DEFAULT 100,
      current_uses INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      applicable_plan_ids_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS promotions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      discount_percent REAL NOT NULL,
      valid_until TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      subscription_id TEXT,
      plan_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_order_id TEXT UNIQUE NOT NULL,
      provider_payment_id TEXT,
      amount_inr REAL NOT NULL,
      discount_inr REAL NOT NULL DEFAULT 0,
      gst_inr REAL NOT NULL DEFAULT 0,
      total_inr REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'SANDBOX',
      coupon_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      event_id TEXT UNIQUE NOT NULL,
      event_type TEXT NOT NULL,
      signature_valid INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      processed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscription_invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      transaction_id TEXT NOT NULL,
      plan_name TEXT NOT NULL,
      subtotal_inr REAL NOT NULL,
      discount_inr REAL NOT NULL,
      gst_rate_pct REAL NOT NULL DEFAULT 18,
      gst_amount_inr REAL NOT NULL,
      total_inr REAL NOT NULL,
      gstin_company TEXT NOT NULL DEFAULT '',
      billing_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PAID',
      issued_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS refund_records (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount_inr REAL NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      processed_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscription_audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      target_user_id TEXT NOT NULL,
      action TEXT NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      action TEXT NOT NULL,
      category TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS feature_flags (
      key TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const migrationsApplied = runMigrations(db);
  seedInitialData();
  const recoveryPausedAutoCount = reconcileOnStartup();
  return { migrationsApplied, recoveryPausedAutoCount };
}

function reconcileOnStartup(): number {
  const now = new Date().toISOString();
  // Fail-safe restart recovery: never silently resume Auto Mode across process restarts
  const res = db
    .prepare('UPDATE auto_mode_configs SET enabled = 0, updated_at = ? WHERE enabled = 1')
    .run(now);
  const pausedCount = Number(res.changes || 0);

  // Sync any risk kill_switch = 1 into auto_mode_configs.kill_switch_active
  db.exec(`
    UPDATE auto_mode_configs
    SET kill_switch_active = 1, enabled = 0, updated_at = '${now}'
    WHERE user_id IN (SELECT user_id FROM risk_settings WHERE kill_switch = 1);
  `);

  appendSystemAuditLog(db, {
    userId: null,
    action: 'SYSTEM_RESTART_RECOVERY',
    category: 'SAFETY',
    details: JSON.stringify({
      pausedAutoModeConfigs: pausedCount,
      liveTradingEnabled: process.env.LIVE_TRADING_ENABLED === 'true',
    }),
  });

  return pausedCount;
}

function seedInitialData(): void {
  const now = new Date().toISOString();
  const planCount = (db.prepare('SELECT COUNT(*) as c FROM subscription_plans').get() as { c: number }).c;

  if (planCount === 0) {
    const plans = [
      {
        id: 'plan_free',
        slug: 'free',
        name: 'Free',
        audience: 'For beginners exploring demo mode',
        desc: 'Learn charting, technical indicators, and risk-managed paper trading in the sandbox.',
        monthly: 0,
        yearly: 0,
        trial: 0,
        highlighted: 0,
        order: 1,
        features: [
          ['max_connected_accounts', 'Connected Accounts', 1, 1, 'accounts'],
          ['ai_analyses_daily', 'Daily Chart Analyses', 10, 1, 'analyses/day'],
          ['market_scans_daily', 'Daily Market Scans', 15, 1, 'scans/day'],
          ['max_saved_strategies', 'Saved Strategies', 1, 1, 'strategies'],
          ['manual_trading', 'Manual Trading Terminal', null, 1, 'boolean'],
          ['auto_trading', 'Automated Trading Mode', null, 0, 'boolean'],
          ['advanced_indicators', 'Advanced Indicators (Supertrend, VWAP, BB)', null, 1, 'boolean'],
          ['daily_reports', 'Historical & Daily Reports', null, 1, 'boolean'],
          ['telegram_notifications', 'Telegram Trade Alerts', null, 0, 'boolean'],
          ['priority_support', 'Priority Support', null, 0, 'boolean'],
        ],
      },
      {
        id: 'plan_starter',
        slug: 'starter',
        name: 'Starter',
        audience: 'Starting paid plan for active traders',
        desc: 'Connect live broker or exchange accounts with multi-indicator analysis and daily performance reports.',
        monthly: 99,
        yearly: 999,
        trial: 7,
        highlighted: 1,
        order: 2,
        features: [
          ['max_connected_accounts', 'Connected Accounts', 2, 1, 'accounts'],
          ['ai_analyses_daily', 'Daily Chart Analyses', 40, 1, 'analyses/day'],
          ['market_scans_daily', 'Daily Market Scans', 60, 1, 'scans/day'],
          ['max_saved_strategies', 'Saved Strategies', 3, 1, 'strategies'],
          ['manual_trading', 'Manual Trading Terminal', null, 1, 'boolean'],
          ['auto_trading', 'Automated Trading Mode', null, 0, 'boolean'],
          ['advanced_indicators', 'Advanced Indicators (Supertrend, VWAP, BB)', null, 1, 'boolean'],
          ['daily_reports', 'Historical & Daily Reports', null, 1, 'boolean'],
          ['telegram_notifications', 'Telegram Trade Alerts', null, 1, 'boolean'],
          ['priority_support', 'Priority Support', null, 0, 'boolean'],
        ],
      },
      {
        id: 'plan_pro',
        slug: 'pro',
        name: 'Pro',
        audience: 'For systematic & automated traders',
        desc: 'Full Auto Mode scanning, multi-timeframe risk engine automation, and Telegram alerts.',
        monthly: 299,
        yearly: 2999,
        trial: 7,
        highlighted: 0,
        order: 3,
        features: [
          ['max_connected_accounts', 'Connected Accounts', 5, 1, 'accounts'],
          ['ai_analyses_daily', 'Daily Chart Analyses', 200, 1, 'analyses/day'],
          ['market_scans_daily', 'Daily Market Scans', 300, 1, 'scans/day'],
          ['max_saved_strategies', 'Saved Strategies', 10, 1, 'strategies'],
          ['manual_trading', 'Manual Trading Terminal', null, 1, 'boolean'],
          ['auto_trading', 'Automated Trading Mode', null, 1, 'boolean'],
          ['advanced_indicators', 'Advanced Indicators (Supertrend, VWAP, BB)', null, 1, 'boolean'],
          ['daily_reports', 'Historical & Daily Reports', null, 1, 'boolean'],
          ['telegram_notifications', 'Telegram Trade Alerts', null, 1, 'boolean'],
          ['priority_support', 'Priority Support', null, 0, 'boolean'],
        ],
      },
      {
        id: 'plan_premium',
        slug: 'premium',
        name: 'Premium',
        audience: 'For multi-account desk operations',
        desc: 'Unlimited chart analyses, up to 15 broker/exchange accounts, Auto Mode, and priority support.',
        monthly: 599,
        yearly: 5999,
        trial: 7,
        highlighted: 0,
        order: 4,
        features: [
          ['max_connected_accounts', 'Connected Accounts', 15, 1, 'accounts'],
          ['ai_analyses_daily', 'Daily Chart Analyses', null, 1, 'unlimited'],
          ['market_scans_daily', 'Daily Market Scans', null, 1, 'unlimited'],
          ['max_saved_strategies', 'Saved Strategies', null, 1, 'unlimited'],
          ['manual_trading', 'Manual Trading Terminal', null, 1, 'boolean'],
          ['auto_trading', 'Automated Trading Mode', null, 1, 'boolean'],
          ['advanced_indicators', 'Advanced Indicators (Supertrend, VWAP, BB)', null, 1, 'boolean'],
          ['daily_reports', 'Historical & Daily Reports', null, 1, 'boolean'],
          ['telegram_notifications', 'Telegram Trade Alerts', null, 1, 'boolean'],
          ['priority_support', 'Priority Support', null, 1, 'boolean'],
        ],
      },
    ];

    const insertPlan = db.prepare(`
      INSERT INTO subscription_plans (id, slug, name, audience_label, description, monthly_price_inr, yearly_price_inr, trial_days, grace_period_days, auto_renew_enabled, is_active, is_archived, is_highlighted, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 3, 1, 1, 0, ?, ?, ?, ?)
    `);
    const insertFeat = db.prepare(`
      INSERT INTO plan_features (id, plan_id, feature_key, feature_label, limit_value, is_enabled, unit)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of plans) {
      insertPlan.run(
        p.id,
        p.slug,
        p.name,
        p.audience,
        p.desc,
        p.monthly,
        p.yearly,
        p.trial,
        p.highlighted,
        p.order,
        now,
        now
      );
      for (const f of p.features) {
        insertFeat.run(
          crypto.randomUUID(),
          p.id,
          f[0] as string,
          f[1] as string,
          f[2] as number | null,
          f[3] as number,
          f[4] as string
        );
      }
    }

    db.prepare(`
      INSERT INTO coupons (id, code, discount_type, discount_value, max_uses, current_uses, expires_at, applicable_plan_ids_json, is_active, created_at)
      VALUES (?, 'START20', 'PERCENT', 20, 500, 0, ?, '[]', 1, ?)
    `).run(crypto.randomUUID(), new Date(Date.now() + 86400000 * 180).toISOString(), now);
  }

  const demoUser = db.prepare('SELECT id FROM users WHERE id = ?').get('demo_trader_1');
  if (!demoUser) {
    db.prepare(`
      INSERT INTO users (id, email, name, password_hash, role, email_verified, mfa_enabled, language, created_at)
      VALUES ('demo_trader_1', 'demo@xavrionkmd.com', 'Demo Trader', ?, 'USER', 1, 0, 'en', ?)
    `).run(hashPassword('DemoWorkspace!2026'), now);

    const periodEnd = new Date(Date.now() + 86400000 * 14).toISOString();
    db.prepare(`
      INSERT INTO user_subscriptions (id, user_id, plan_id, billing_cycle, status, current_period_start, current_period_end, trial_end, created_at, updated_at)
      VALUES ('sub_demo_1', 'demo_trader_1', 'plan_pro', 'MONTHLY', 'TRIAL', ?, ?, ?, ?, ?)
    `).run(now, periodEnd, periodEnd, now, now);

    db.prepare(`
      INSERT INTO connected_accounts (id, user_id, provider_id, provider_name, category, account_label, status, is_demo, currency, available_balance, margin_used, margin_available, realized_pnl, unrealized_pnl, max_leverage, supported_markets_json, supports_native_stop_loss, adapter_mode, last_synced_at, created_at)
      VALUES ('acc_demo_sandbox', 'demo_trader_1', 'demo_sandbox', 'XAVRIONKMD Demo Sandbox', 'DEMO', 'Demo Sandbox Wallet (Virtual)', 'CONNECTED', 1, 'USD', 10000, 0, 10000, 0, 0, 100, ?, 1, 'SIMULATED', ?, ?)
    `).run(
      JSON.stringify(['INDIAN_STOCK', 'INDIAN_FO', 'GLOBAL_STOCK', 'ETF', 'CRYPTO', 'FOREX', 'COMMODITY']),
      now,
      now
    );

    db.prepare(`
      INSERT INTO risk_settings (user_id, max_risk_per_trade_pct, max_daily_loss_pct, max_open_positions, max_exposure_pct, max_margin_utilization_pct, max_consecutive_losses, max_slippage_pct, duplicate_cooldown_sec, kill_switch, updated_at)
      VALUES ('demo_trader_1', 2, 5, 5, 300, 80, 3, 0.5, 15, 0, ?)
    `).run(now);

    db.prepare(`
      INSERT INTO auto_mode_configs (user_id, enabled, account_id, target_trades_per_day, max_trades_per_day, min_setup_quality, max_daily_loss_pct, max_risk_per_trade_pct, max_exposure_pct, leverage_policy, user_max_leverage, allowed_markets_json, trading_hours, kill_switch_active, updated_at)
      VALUES ('demo_trader_1', 0, 'acc_demo_sandbox', 5, 5, 58, 5, 2, 250, 'AI_SELECTED', 20, ?, '00:00-23:59', 0, ?)
    `).run(JSON.stringify(['CRYPTO', 'INDIAN_STOCK', 'GLOBAL_STOCK', 'COMMODITY']), now);

    db.prepare(`
      INSERT INTO telegram_configs (user_id, chat_id, enabled, categories_json, updated_at)
      VALUES ('demo_trader_1', '', 0, ?, ?)
    `).run(
      JSON.stringify(['AUTO_START', 'AUTO_STOP', 'NEW_TRADE', 'ORDER_FILLED', 'SL_HIT', 'TP_HIT', 'RISK_LIMIT', 'DAILY_REPORT']),
      now
    );

    const defaultWatch = [
      ['BTCUSDT', 'Binance'],
      ['ETHUSDT', 'Binance'],
      ['RELIANCE.NS', 'NSE'],
      ['NIFTY24DEC', 'NSE NFO'],
      ['AAPL', 'NASDAQ'],
      ['XAUUSD', 'COMEX'],
    ];
    const insWatch = db.prepare(
      'INSERT OR IGNORE INTO watchlists (id, user_id, symbol, exchange, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const [sym, ex] of defaultWatch) {
      insWatch.run(crypto.randomUUID(), 'demo_trader_1', sym, ex, now);
    }

    db.prepare(`
      INSERT INTO notifications (id, user_id, category, title, message, read, created_at)
      VALUES (?, 'demo_trader_1', 'ONBOARDING', 'Welcome to XAVRIONKMD Demo Sandbox', 'You are exploring the clearly labeled virtual sandbox ($10,000 simulated margin). Live real-money trading remains disabled unless explicitly enabled and verified.', 0, ?)
    `).run(crypto.randomUUID(), now);
  }

  const adminEmail = (process.env.SUPER_ADMIN_EMAIL || 'kamruddinkhan708@gmail.com').toLowerCase();
  const existingAdmin = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(adminEmail) as
    | { id: string; password_hash: string | null }
    | undefined;
  const envPasscode = process.env.SUPER_ADMIN_BOOTSTRAP_PASSCODE?.trim();

  if (!existingAdmin) {
    db.prepare(`
      INSERT INTO users (id, email, name, password_hash, role, email_verified, mfa_enabled, language, force_password_change, created_at)
      VALUES ('super_admin_root', ?, 'Super Admin', ?, 'SUPER_ADMIN', 1, 0, 'en', ?, ?)
    `).run(adminEmail, envPasscode ? hashPassword(envPasscode) : null, envPasscode ? 1 : 0, now);

    db.prepare(`
      INSERT INTO user_subscriptions (id, user_id, plan_id, billing_cycle, status, current_period_start, current_period_end, created_at, updated_at)
      VALUES ('sub_super_admin', 'super_admin_root', 'plan_premium', 'YEARLY', 'ACTIVE', ?, ?, ?, ?)
    `).run(now, new Date(Date.now() + 86400000 * 365).toISOString(), now, now);

    db.prepare('INSERT INTO risk_settings (user_id, updated_at) VALUES (?, ?)').run('super_admin_root', now);
    db.prepare('INSERT INTO auto_mode_configs (user_id, allowed_markets_json, updated_at) VALUES (?, ?, ?)').run(
      'super_admin_root',
      JSON.stringify(['CRYPTO', 'INDIAN_STOCK', 'GLOBAL_STOCK']),
      now
    );
  } else if (envPasscode) {
    db.prepare('UPDATE users SET password_hash = ? WHERE email = ?').run(hashPassword(envPasscode), adminEmail);
  }

  const flags = [
    ['maintenance_mode', 0, 'Put non-admin routes in read-only maintenance notice'],
    ['auto_trading_global', 1, 'Allow Auto Mode execution engine across eligible plans'],
    ['sandbox_payments_enabled', 1, 'Enable Razorpay & Cashfree sandbox test checkout'],
    ['live_payments_enabled', 0, 'Require production compliance verification before live charges'],
  ];
  const insFlag = db.prepare(
    'INSERT OR IGNORE INTO feature_flags (key, enabled, description, updated_at) VALUES (?, ?, ?, ?)'
  );
  for (const [k, en, desc] of flags) {
    insFlag.run(k as string, en as number, desc as string, now);
  }
}
