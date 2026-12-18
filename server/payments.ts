import crypto from 'node:crypto';
import { verifyHmacSignature } from '../src/engines/subscriptionEngine';
import type { PaymentProvider } from '../src/types/saas';

const RUNTIME_SANDBOX_SECRET = crypto.randomBytes(32).toString('hex');

export interface CreateOrderResult {
  provider: PaymentProvider;
  mode: 'SANDBOX' | 'LIVE';
  providerOrderId: string;
  paymentSessionId?: string;
  keyIdPreview: string;
}

export function getPaymentMode(): 'SANDBOX' | 'LIVE' {
  const mode = process.env.PAYMENT_MODE?.toUpperCase();
  if (mode !== 'LIVE') return 'SANDBOX';
  const hasRazorpay = Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
  const hasCashfree = Boolean(process.env.CASHFREE_APP_ID?.trim() && process.env.CASHFREE_SECRET_KEY?.trim());
  return hasRazorpay || hasCashfree ? 'LIVE' : 'SANDBOX';
}

export function isProviderConfiguredForLive(provider: 'RAZORPAY' | 'CASHFREE'): boolean {
  if (provider === 'RAZORPAY') {
    return Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
  }
  return Boolean(process.env.CASHFREE_APP_ID?.trim() && process.env.CASHFREE_SECRET_KEY?.trim());
}

export function getWebhookSecret(provider: PaymentProvider): string {
  if (provider === 'RAZORPAY') {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || process.env.RAZORPAY_KEY_SECRET?.trim();
    if (secret) return secret;
  } else {
    const secret = process.env.CASHFREE_WEBHOOK_SECRET?.trim() || process.env.CASHFREE_SECRET_KEY?.trim();
    if (secret) return secret;
  }
  if (process.env.NODE_ENV === 'production' || getPaymentMode() === 'LIVE') {
    throw new Error(`${provider} webhook secret is not configured.`);
  }
  return RUNTIME_SANDBOX_SECRET;
}

export async function createProviderPaymentOrder(
  provider: 'RAZORPAY' | 'CASHFREE',
  amountInr: number,
  receiptId: string,
  customer?: { id: string; email: string; name: string; phone?: string }
): Promise<CreateOrderResult> {
  const mode = getPaymentMode();

  if (mode === 'LIVE') {
    if (provider === 'RAZORPAY') {
      if (!isProviderConfiguredForLive('RAZORPAY')) {
        throw new Error('Razorpay LIVE credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are unconfigured.');
      }
      const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const resp = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: Math.round(amountInr * 100),
          currency: 'INR',
          receipt: receiptId,
        }),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`Razorpay order creation failed (${resp.status}): ${body.slice(0, 140)}`);
      }
      const data = (await resp.json()) as { id: string };
      return {
        provider: 'RAZORPAY',
        mode: 'LIVE',
        providerOrderId: data.id,
        keyIdPreview: process.env.RAZORPAY_KEY_ID!.trim(),
      };
    }

    if (!isProviderConfiguredForLive('CASHFREE')) {
      throw new Error('Cashfree LIVE credentials (CASHFREE_APP_ID / CASHFREE_SECRET_KEY) are unconfigured.');
    }
    if (!customer?.email || !customer?.id || !customer?.name || !customer?.phone) {
      throw new Error('Cashfree LIVE checkout requires the customer account ID, name, email and verified phone number. Add these details to the billing profile; placeholder customer data is not permitted.');
    }
    const cfOrderId = `cf_${receiptId}_${Date.now()}`;
    const resp = await fetch('https://api.cashfree.com/pg/orders', {
      method: 'POST',
      headers: {
        'x-client-id': process.env.CASHFREE_APP_ID!.trim(),
        'x-client-secret': process.env.CASHFREE_SECRET_KEY!.trim(),
        'x-api-version': '2023-08-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        order_id: cfOrderId,
        order_amount: Number(amountInr.toFixed(2)),
        order_currency: 'INR',
        customer_details: {
          customer_id: customer.id,
          customer_email: customer.email,
          customer_phone: customer.phone,
          customer_name: customer.name,
        },
      }),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      throw new Error(`Cashfree order creation failed (${resp.status}): ${body.slice(0, 140)}`);
    }
    const data = (await resp.json()) as { order_id: string; payment_session_id?: string };
    return {
      provider: 'CASHFREE',
      mode: 'LIVE',
      providerOrderId: data.order_id,
      paymentSessionId: data.payment_session_id,
      keyIdPreview: process.env.CASHFREE_APP_ID!.trim(),
    };
  }

  // Sandbox adapter order (only when PAYMENT_MODE != LIVE)
  const prefix = provider === 'RAZORPAY' ? 'order_rzp_sbx_' : 'order_cf_sbx_';
  const providerOrderId = `${prefix}${crypto.randomBytes(6).toString('hex')}`;
  return {
    provider,
    mode: 'SANDBOX',
    providerOrderId,
    keyIdPreview: provider === 'RAZORPAY' ? 'rzp_test_sandbox' : 'cf_test_sandbox',
  };
}

export function computeExpectedPaymentSignature(
  provider: 'RAZORPAY' | 'CASHFREE',
  providerOrderId: string,
  providerPaymentId: string
): string {
  const secret =
    provider === 'RAZORPAY'
      ? process.env.RAZORPAY_KEY_SECRET?.trim() || RUNTIME_SANDBOX_SECRET
      : process.env.CASHFREE_SECRET_KEY?.trim() || RUNTIME_SANDBOX_SECRET;
  if ((process.env.NODE_ENV === 'production' || getPaymentMode() === 'LIVE') && secret === RUNTIME_SANDBOX_SECRET) {
    throw new Error(`${provider} secret is required in production/LIVE mode.`);
  }
  return crypto.createHmac('sha256', secret).update(`${providerOrderId}|${providerPaymentId}`).digest('hex');
}

export async function verifyProviderPayment(
  provider: 'RAZORPAY' | 'CASHFREE',
  providerOrderId: string,
  providerPaymentId: string,
  providedSignature: string,
  expectedAmountInr: number
): Promise<{ verified: boolean; reason?: string }> {
  if (!providerOrderId || !providerPaymentId || !Number.isFinite(expectedAmountInr) || expectedAmountInr <= 0) {
    return { verified: false, reason: 'Payment verification requires an order ID, payment ID and valid expected amount.' };
  }

  if (getPaymentMode() !== 'LIVE') {
    const secret =
      provider === 'RAZORPAY'
        ? process.env.RAZORPAY_KEY_SECRET?.trim() || RUNTIME_SANDBOX_SECRET
        : process.env.CASHFREE_SECRET_KEY?.trim() || RUNTIME_SANDBOX_SECRET;
    if ((process.env.NODE_ENV === 'production') && secret === RUNTIME_SANDBOX_SECRET) {
      return { verified: false, reason: `${provider} signing secret is not configured.` };
    }
    const ok = verifyHmacSignature(`${providerOrderId}|${providerPaymentId}`, providedSignature, secret);
    return ok ? { verified: true } : { verified: false, reason: 'HMAC signature mismatch.' };
  }

  if (provider === 'RAZORPAY') {
    if (!isProviderConfiguredForLive('RAZORPAY')) {
      return { verified: false, reason: 'Razorpay LIVE credentials are unconfigured.' };
    }
    const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID!.trim()}:${process.env.RAZORPAY_KEY_SECRET!.trim()}`).toString('base64');
    const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!resp.ok) return { verified: false, reason: `Razorpay payment lookup failed (${resp.status}).` };
    const payment = await resp.json() as { id?: string; order_id?: string; amount?: number; currency?: string; status?: string };
    const expectedPaise = Math.round(expectedAmountInr * 100);
    if (payment.id !== providerPaymentId) return { verified: false, reason: 'Razorpay payment ID mismatch.' };
    if (payment.order_id !== providerOrderId) return { verified: false, reason: 'Razorpay order ID mismatch.' };
    if (payment.amount !== expectedPaise || payment.currency !== 'INR') return { verified: false, reason: 'Razorpay amount or currency mismatch.' };
    if (payment.status !== 'captured') return { verified: false, reason: 'Razorpay payment is not captured.' };
    const signatureSecret = process.env.RAZORPAY_KEY_SECRET!.trim();
    const signatureOk = verifyHmacSignature(`${providerOrderId}|${providerPaymentId}`, providedSignature, signatureSecret);
    return signatureOk ? { verified: true } : { verified: false, reason: 'Razorpay checkout signature mismatch.' };
  }

  if (!isProviderConfiguredForLive('CASHFREE')) {
    return { verified: false, reason: 'Cashfree LIVE credentials are unconfigured.' };
  }
  const resp = await fetch(`https://api.cashfree.com/pg/orders/${encodeURIComponent(providerOrderId)}/payments`, {
    headers: {
      'x-client-id': process.env.CASHFREE_APP_ID!.trim(),
      'x-client-secret': process.env.CASHFREE_SECRET_KEY!.trim(),
      'x-api-version': '2023-08-01',
    },
  });
  if (!resp.ok) return { verified: false, reason: `Cashfree verification failed (${resp.status}).` };
  const payments = await resp.json() as Array<{
    cf_payment_id?: string | number;
    order_id?: string;
    payment_status?: string;
    payment_amount?: number;
    payment_currency?: string;
  }>;
  const payment = payments.find((p) => String(p.cf_payment_id) === providerPaymentId);
  if (!payment) return { verified: false, reason: 'Cashfree payment ID does not belong to this order.' };
  if (payment.order_id && payment.order_id !== providerOrderId) return { verified: false, reason: 'Cashfree order ID mismatch.' };
  if (payment.payment_status !== 'SUCCESS') return { verified: false, reason: 'Cashfree payment is not SUCCESS.' };
  if (Number(payment.payment_amount) !== Number(expectedAmountInr) || (payment.payment_currency && payment.payment_currency !== 'INR')) {
    return { verified: false, reason: 'Cashfree amount or currency mismatch.' };
  }
  return { verified: true };
}

export function verifyWebhookSignatureForProvider(
  provider: 'RAZORPAY' | 'CASHFREE',
  rawBody: string,
  headers: Record<string, string | string[] | undefined>
): boolean {
  let secret: string;
  try {
    secret = getWebhookSecret(provider);
  } catch {
    return false;
  }

  if (provider === 'RAZORPAY') {
    const sig = String(headers['x-razorpay-signature'] || headers['x-webhook-signature'] || '');
    if (!sig) return false;
    return verifyHmacSignature(rawBody, sig, secret);
  }

  // Cashfree v2023-08-01 webhook signature: base64(HMAC-SHA256(timestamp + rawBody, secret))
  const cfTimestamp = String(headers['x-webhook-timestamp'] || '');
  const cfSig = String(headers['x-webhook-signature'] || '');
  if (!cfSig) return false;
  if (cfTimestamp) {
    const expectedBase64 = crypto.createHmac('sha256', secret).update(`${cfTimestamp}${rawBody}`).digest('base64');
    const a = Buffer.from(cfSig);
    const b = Buffer.from(expectedBase64);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  // Also support hex HMAC fallback in sandbox unit tests
  return verifyHmacSignature(rawBody, cfSig, secret);
}

export async function issueProviderRefund(
  provider: 'RAZORPAY' | 'CASHFREE',
  mode: 'SANDBOX' | 'LIVE',
  providerOrderId: string,
  providerPaymentId: string | null,
  amountInr: number,
  reason: string
): Promise<{ ok: boolean; status: 'PROCESSED' | 'SANDBOX_REFUNDED'; providerRefundId: string }> {
  if (mode === 'SANDBOX') {
    return {
      ok: true,
      status: 'SANDBOX_REFUNDED',
      providerRefundId: `rfnd_sbx_${crypto.randomBytes(5).toString('hex')}`,
    };
  }

  if (provider === 'RAZORPAY') {
    if (!isProviderConfiguredForLive('RAZORPAY') || !providerPaymentId) {
      throw new Error('Razorpay refund requires live credentials and providerPaymentId.');
    }
    const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
    const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}/refund`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ amount: Math.round(amountInr * 100), notes: { reason } }),
    });
    if (!resp.ok) {
      throw new Error(`Razorpay refund API failed (${resp.status}).`);
    }
    const data = (await resp.json()) as { id: string };
    return { ok: true, status: 'PROCESSED', providerRefundId: data.id };
  }

  if (!isProviderConfiguredForLive('CASHFREE')) {
    throw new Error('Cashfree refund requires live credentials.');
  }
  const refundId = `rfnd_cf_${Date.now()}`;
  const resp = await fetch(`https://api.cashfree.com/pg/orders/${encodeURIComponent(providerOrderId)}/refunds`, {
    method: 'POST',
    headers: {
      'x-client-id': process.env.CASHFREE_APP_ID!.trim(),
      'x-client-secret': process.env.CASHFREE_SECRET_KEY!.trim(),
      'x-api-version': '2023-08-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      refund_amount: Number(amountInr.toFixed(2)),
      refund_id: refundId,
      refund_note: reason,
    }),
  });
  if (!resp.ok) {
    throw new Error(`Cashfree refund API failed (${resp.status}).`);
  }
  return { ok: true, status: 'PROCESSED', providerRefundId: refundId };
}
