# XAVRIONKMD — implementation notes and production gates

This project has received a focused security and payment-verification hardening pass.

## Changes in this revision

- Removed the anonymous demo-user authentication fallback. Protected API routes now require a valid bearer token.
- Protected API routes now also verify that the token has a matching, unexpired server-side session.
- Registration now persists the issued session so a newly registered user can use authenticated endpoints.
- Added a customer billing-phone field and authenticated billing-profile API:
  - `GET /api/billing/profile`
  - `PUT /api/billing/profile` with `{ "phone": "+91XXXXXXXXXX" }`
- Cashfree LIVE order creation no longer sends a fabricated phone number, email, or customer ID. A valid customer billing profile is required.
- LIVE Razorpay verification now independently retrieves the payment from Razorpay and checks payment ID, order ID, INR amount, currency, captured status, and checkout signature.
- LIVE Cashfree verification now matches the exact payment ID to the order and checks SUCCESS status, amount, and currency.
- Payment verification checks the server-stored transaction total rather than trusting a client-supplied amount.
- Signed webhook receipt alone no longer activates a subscription. Activation requires the authenticated payment-verification flow and independent provider lookup.
- Removed misleading `AVAILABLE` status for Binance/Bybit/OKX order integrations that are not fully implemented and verified for live order + protective-stop workflows.
- Removed the sample GSTIN from the new-database default; set `BUSINESS_GSTIN` only to the actual registered business GSTIN.

## Required configuration

Set permanent random values for `JWT_SECRET` and `BROKER_ENCRYPTION_KEY` (at least 32 characters) before production startup. Keep `PAYMENT_MODE=sandbox` and `LIVE_TRADING_ENABLED=false` until payment provider credentials, webhook URLs, broker permissions, and risk controls are verified.

For Cashfree LIVE checkout, the signed-in user must save a real billing phone number using the billing-profile API before creating an order.

Set `BUSINESS_GSTIN` only if the business is registered and the value is verified. Do not use sample GSTIN values.

## Still not certified / must be completed before launch

- Full frontend billing-profile form is not yet wired to the new billing-profile API.
- Payment gateway end-to-end sandbox and production tests require merchant credentials and provider dashboards; they were not run in this environment.
- Cashfree and Razorpay webhook payload variants must be tested against the merchant's configured API version. Webhook events are recorded; subscription activation is intentionally gated behind provider payment lookup.
- No complete, verified live order execution + exchange-native stop-loss implementation is certified across the listed brokers. Live trading must remain disabled.
- SQLite is still the configured database. Plan and test PostgreSQL migration before a multi-user production launch.
- Automated dependency installation, TypeScript build, lint, and tests were not completed in this environment because dependency installation did not finish. Run `npm install`, `npm run lint`, `npm test`, and `npm run build` in the project environment before deployment.
- Review applicable Indian regulatory, tax, privacy, broker, exchange and app-store obligations with qualified professionals before offering live trading functionality.

## Safe defaults

- `PAYMENT_MODE=sandbox`
- `LIVE_TRADING_ENABLED=false`
- `BINANCE_TESTNET=true`
- `BYBIT_TESTNET=true`

Do not change these defaults merely to make the dashboard show a LIVE label.
