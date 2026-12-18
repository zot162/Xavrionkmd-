# XAVRIONKMD

Multi-broker trading execution terminal, deterministic risk management engine, automated market scanner, and configurable SaaS subscription platform.

## Architecture Overview

- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4, TradingView Lightweight Charts (`lightweight-charts`), bilingual English & Hindi i18n, memory-held JWT Bearer auth with TOTP MFA step.
- **Deterministic Engines (`src/engines/`)**:
  - `indicators.ts`: EMA 20/50/200, SMA 20, RSI(14), MACD, Bollinger Bands, ATR(14), Supertrend, VWAP, Support/Resistance, Candlestick patterns, and multi-factor chart analysis (`LONG` / `SHORT` / `WAIT`).
  - `riskEngine.ts`: Independent risk validator checking kill switch, per-trade risk %, daily loss %, open positions, leverage cap, liquidation distance, margin utilization, portfolio exposure, consecutive loss guard, slippage deviation vs mark price, native Stop-Loss capability on non-demo accounts, and duplicate order cooldown.
  - `subscriptionEngine.ts`: Plan entitlements, usage limits, coupon discount calculation, 18% GST invoicing, lifecycle transitions (`ACTIVE`/`TRIAL` -> `PAST_DUE` -> `EXPIRED`/`CANCELLED`), and revenue analytics.
- **Backend (`server.ts`, `server/`)**:
  - `crypto.ts`: Production startup guard requiring >= 32-char `JWT_SECRET` and `BROKER_ENCRYPTION_KEY`; `v1:` AES-256-GCM credential encryption; `scrypt` password hashing; JWT purpose separation (`ACCESS` vs `MFA_CHALLENGE`).
  - `mfa.ts`: RFC 6238 TOTP authenticator support and 6 one-time `scrypt`-hashed backup recovery codes.
  - `migrations.ts`: Tracked SQLite schema migrations (`schema_migrations`), SHA-256 hash-chained immutable audit logs with SQLite `BEFORE UPDATE`/`BEFORE DELETE` triggers, and online `VACUUM INTO` backups.
  - `payments.ts`: Razorpay & Cashfree PG (`2023-08-01`) live/sandbox order, verification, webhook signature verification, and refund integration.
  - `brokers.ts`: Signed Binance & Bybit balance sync and `LIVE_TRADING_ENABLED=false` execution safety lock.
  - `marketData.ts`: Modular market data adapters (`LIVE` Binance Public REST, `DELAYED` Alpha Vantage, `SIMULATED` fallback, or `UNAVAILABLE` in strict live mode).

## Environment Variables

Copy `.env.example` to `.env` and configure secrets before deploying (`NODE_ENV=production` fails closed if `JWT_SECRET` or `BROKER_ENCRYPTION_KEY` is missing or < 32 characters):

- `JWT_SECRET` & `BROKER_ENCRYPTION_KEY`: Required >= 32-char random secrets in production.
- `LIVE_TRADING_ENABLED`: Must stay `false` until live broker integrations and risk checks are verified.
- `PAYMENT_MODE`: Defaults to `sandbox`; set `live` with Razorpay/Cashfree keys and webhook secrets.
- `MARKET_DATA_MODE`: `auto` (live crypto + delayed equities where configured, simulated fallback for unconfigured feeds), `live` (strict live-only, marks unconfigured feeds `UNAVAILABLE`), or `simulated`.
- `SUPER_ADMIN_EMAIL`: Defaults to `kamruddinkhan708@gmail.com`. Claim root access via **Claim Admin** and enable TOTP MFA under Settings.

## Scripts

```bash
npm run dev      # Start Express + Vite dev server on port 3000
npm test         # Run deterministic unit & security tests (node:test via tsx)
npm run lint     # TypeScript type-check
npm run build    # Production bundle
npm run backup   # Create hot SQLite snapshot (VACUUM INTO) in data/backups/
npm start        # Serve production build on port 3000
```
