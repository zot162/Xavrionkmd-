import { useEffect, useState } from 'react';
import { Check, CreditCard, Download, FileText, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../services/api';
import type {
  BillingCycle,
  PaymentTransaction,
  SubscriptionInvoice,
  SubscriptionPlan,
  SubscriptionUsage,
  UserSubscription,
} from '../types/saas';

interface SubscriptionPageProps {
  onRefreshAuth: () => Promise<void>;
}

export function SubscriptionPage({ onRefreshAuth }: SubscriptionPageProps) {
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [paymentMode, setPaymentMode] = useState<'SANDBOX' | 'LIVE'>('SANDBOX');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('MONTHLY');
  const [currentSub, setCurrentSub] = useState<UserSubscription | null>(null);
  const [currentPlan, setCurrentPlan] = useState<SubscriptionPlan | null>(null);
  const [usage, setUsage] = useState<SubscriptionUsage | null>(null);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [invoices, setInvoices] = useState<SubscriptionInvoice[]>([]);

  const [checkoutPlan, setCheckoutPlan] = useState<SubscriptionPlan | null>(null);
  const [checkoutIdemKey, setCheckoutIdemKey] = useState<string>('');
  const [provider, setProvider] = useState<'RAZORPAY' | 'CASHFREE'>('RAZORPAY');
  const [couponCode, setCouponCode] = useState('');
  const [couponPreview, setCouponPreview] = useState<{
    subtotalInr: number;
    discountInr: number;
    gstAmountInr: number;
    totalInr: number;
  } | null>(null);
  const [pendingOrder, setPendingOrder] = useState<{
    transactionId: string;
    providerOrderId: string;
    totalInr: number;
    gstAmountInr: number;
    discountInr: number;
    subtotalInr: number;
  } | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<SubscriptionInvoice | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadBilling() {
    const [plansRes, meRes] = await Promise.all([
      apiRequest<{ plans: SubscriptionPlan[]; paymentMode: 'SANDBOX' | 'LIVE' }>('/api/subscriptions/plans'),
      apiRequest<{
        subscription: UserSubscription | null;
        plan: SubscriptionPlan | null;
        usage: SubscriptionUsage;
        transactions: PaymentTransaction[];
        invoices: SubscriptionInvoice[];
      }>('/api/subscriptions/me'),
    ]);
    setPlans(plansRes.plans);
    setPaymentMode(plansRes.paymentMode);
    setCurrentSub(meRes.subscription);
    setCurrentPlan(meRes.plan);
    setUsage(meRes.usage);
    setTransactions(meRes.transactions);
    setInvoices(meRes.invoices);
  }

  useEffect(() => {
    loadBilling().catch(() => {});
  }, []);

  async function applyCoupon() {
    if (!checkoutPlan || !couponCode.trim()) return;
    setError('');
    try {
      const res = await apiRequest<{
        subtotalInr: number;
        discountInr: number;
        gstAmountInr: number;
        totalInr: number;
      }>('/api/subscriptions/validate-coupon', {
        method: 'POST',
        body: JSON.stringify({ code: couponCode, planId: checkoutPlan.id, billingCycle }),
      });
      setCouponPreview(res);
    } catch (err) {
      setCouponPreview(null);
      setError(err instanceof Error ? err.message : 'Invalid coupon code.');
    }
  }

  async function createOrder() {
    if (!checkoutPlan) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{
        freeActivated?: boolean;
        transactionId?: string;
        providerOrderId?: string;
        subtotalInr?: number;
        discountInr?: number;
        gstAmountInr?: number;
        totalInr?: number;
      }>('/api/payments/create-order', {
        method: 'POST',
        body: JSON.stringify({
          planId: checkoutPlan.id,
          billingCycle,
          provider,
          couponCode: couponCode.trim() || undefined,
          idempotencyKey: checkoutIdemKey || undefined,
        }),
      });
      if (res.freeActivated) {
        setCheckoutPlan(null);
        setFeedback(`Switched to ${checkoutPlan.name} plan.`);
        await loadBilling();
        await onRefreshAuth();
      } else if (res.transactionId && res.providerOrderId) {
        setPendingOrder({
          transactionId: res.transactionId,
          providerOrderId: res.providerOrderId,
          subtotalInr: res.subtotalInr ?? 0,
          discountInr: res.discountInr ?? 0,
          gstAmountInr: res.gstAmountInr ?? 0,
          totalInr: res.totalInr ?? 0,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initiate payment order.');
    } finally {
      setBusy(false);
    }
  }

  async function completeSandboxPayment(outcome: 'SUCCESS' | 'FAILED') {
    if (!pendingOrder) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/api/payments/sandbox-complete', {
        method: 'POST',
        body: JSON.stringify({
          transactionId: pendingOrder.transactionId,
          outcome,
          billingCycle,
        }),
      });
      setPendingOrder(null);
      setCheckoutPlan(null);
      setCouponCode('');
      setCouponPreview(null);
      setFeedback('Payment signature verified and subscription activated. GST invoice generated.');
      await loadBilling();
      await onRefreshAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment did not succeed.');
      await loadBilling();
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelSub() {
    setError('');
    const res = await apiRequest<{ note: string }>('/api/subscriptions/cancel', {
      method: 'POST',
      body: JSON.stringify({ immediate: false }),
    });
    setFeedback(res.note);
    await loadBilling();
    await onRefreshAuth();
  }

  async function handleRenewSub() {
    setError('');
    const res = await apiRequest<{ message: string }>('/api/subscriptions/renew', {
      method: 'POST',
    });
    setFeedback(res.message);
    await loadBilling();
    await onRefreshAuth();
  }

  function downloadInvoiceText(inv: SubscriptionInvoice) {
    const content = [
      'XAVRIONKMD — TAX INVOICE',
      `Invoice Number: ${inv.invoiceNumber}`,
      `Issued At: ${inv.issuedAt}`,
      `Company GSTIN: ${inv.gstinCompany}`,
      `Billed To: ${inv.billingName}`,
      `Plan: ${inv.planName}`,
      `Subtotal: INR ${inv.subtotalInr.toFixed(2)}`,
      `Discount: -INR ${inv.discountInr.toFixed(2)}`,
      `GST (${inv.gstRatePct}%): INR ${inv.gstAmountInr.toFixed(2)}`,
      `Total Paid: INR ${inv.totalInr.toFixed(2)}`,
      `Status: ${inv.status}`,
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inv.invoiceNumber}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const comparisonRows = plans[0]?.features ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Current Plan Summary */}
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-mono text-indigo-400">
            Payment Gateway Mode: {paymentMode} · Paid plans start at ₹99/month
          </p>
          <h1 className="font-display text-xl font-semibold text-white">Subscription & Billing</h1>
          <p className="text-xs text-slate-400">
            Current Plan: <strong className="text-white">{currentPlan?.name || 'Free'}</strong> · Status:{' '}
            <strong className="text-emerald-400 font-mono">{currentSub?.status || 'ACTIVE'}</strong>
            {currentSub?.cancelAtPeriodEnd && (
              <span className="text-amber-300 font-mono"> (Cancels at period end)</span>
            )}
            {currentSub && ` · Period ends ${currentSub.currentPeriodEnd.slice(0, 10)}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-[#070A10] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setBillingCycle('MONTHLY')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                billingCycle === 'MONTHLY' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('YEARLY')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                billingCycle === 'YEARLY' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Yearly
            </button>
          </div>
          {currentSub &&
            currentSub.status === 'ACTIVE' &&
            currentPlan &&
            currentPlan.monthlyPriceInr > 0 &&
            (!currentSub.cancelAtPeriodEnd ? (
              <button
                type="button"
                onClick={handleCancelSub}
                className="px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg"
              >
                Cancel at Period End
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRenewSub}
                className="px-3 py-2 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Re-enable Auto-Renewal
              </button>
            ))}
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/70 text-xs text-emerald-200">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200">{error}</div>
      )}

      {/* Usage Meters */}
      {usage && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Analyses Used Today</span>
            <div className="text-lg font-mono tabular-nums font-semibold text-white">
              {usage.aiAnalysesUsed}
            </div>
          </div>
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Market Scans Today</span>
            <div className="text-lg font-mono tabular-nums font-semibold text-white">
              {usage.marketScansUsed}
            </div>
          </div>
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Connected Accounts</span>
            <div className="text-lg font-mono tabular-nums font-semibold text-white">
              {usage.connectedAccountsCount}
            </div>
          </div>
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
            <span className="text-xs text-slate-400">Billing Cycle</span>
            <div className="text-lg font-mono font-semibold text-indigo-300">
              {currentSub?.billingCycle || 'MONTHLY'}
            </div>
          </div>
        </div>
      )}

      {/* Plan Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        {plans.map((p) => {
          const price = billingCycle === 'YEARLY' ? p.yearlyPriceInr : p.monthlyPriceInr;
          const isCurrent = currentPlan?.id === p.id && currentSub?.status === 'ACTIVE';
          return (
            <div
              key={p.id}
              data-testid={`plan-card-${p.slug}`}
              className={`bg-[#0D111A] rounded-xl p-5 flex flex-col justify-between space-y-5 border ${
                p.isHighlighted ? 'border-indigo-500/80' : 'border-slate-800/90'
              }`}
            >
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-white">{p.name}</h2>
                    {p.isHighlighted && (
                      <span className="text-[11px] font-mono text-indigo-300">Starting Paid Plan</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">{p.audienceLabel}</p>
                </div>

                <div className="font-mono tabular-nums">
                  <span className="text-3xl font-bold text-white">₹{price}</span>
                  <span className="text-xs text-slate-400">
                    /{billingCycle === 'YEARLY' ? 'year' : 'month'}
                  </span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{p.description}</p>

                <ul className="space-y-2 pt-2 border-t border-slate-800/70 text-xs">
                  {p.features.map((f) => (
                    <li
                      key={f.featureKey}
                      className={`flex items-center justify-between gap-2 ${
                        f.isEnabled ? 'text-slate-200' : 'text-slate-600'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Check
                          className={`w-3.5 h-3.5 shrink-0 ${
                            f.isEnabled ? 'text-emerald-400' : 'text-slate-700'
                          }`}
                        />
                        {f.featureLabel}
                      </span>
                      <span className="font-mono text-[11px]">
                        {!f.isEnabled
                          ? '—'
                          : f.limitValue !== null
                          ? f.limitValue
                          : f.unit === 'unlimited'
                          ? 'Unlimited'
                          : 'Included'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent}
                onClick={() => {
                  setCheckoutPlan(p);
                  setCheckoutIdemKey(`${p.id}_${billingCycle}_${Date.now()}`);
                  setPendingOrder(null);
                  setCouponPreview(null);
                  setError('');
                }}
                className={`w-full py-2.5 text-xs font-medium rounded-lg transition-colors ${
                  isCurrent
                    ? 'bg-slate-800 text-slate-400 cursor-default'
                    : p.isHighlighted
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-white'
                }`}
              >
                {isCurrent ? 'Active Plan' : price === 0 ? 'Switch to Free' : `Select ${p.name} (₹${price})`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Plan Comparison Matrix */}
      {plans.length > 0 && (
        <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80">
            <h2 className="font-display text-sm font-semibold text-white">Plan Comparison Matrix</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Entitlement</th>
                  {plans.map((p) => (
                    <th key={p.id} className="py-2.5 px-4 font-medium text-right font-mono">
                      {p.name} (₹{billingCycle === 'YEARLY' ? p.yearlyPriceInr : p.monthlyPriceInr})
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {comparisonRows.map((row) => (
                  <tr key={row.featureKey}>
                    <td className="py-2.5 px-4 text-slate-200">{row.featureLabel}</td>
                    {plans.map((p) => {
                      const match = p.features.find((f) => f.featureKey === row.featureKey);
                      return (
                        <td key={p.id} className="py-2.5 px-4 text-right font-mono text-slate-300">
                          {!match || !match.isEnabled
                            ? 'Not Included'
                            : match.limitValue !== null
                            ? `${match.limitValue} ${
                                match.limitValue === 1
                                  ? match.unit.endsWith('ies')
                                    ? `${match.unit.slice(0, -3)}y`
                                    : match.unit.endsWith('s')
                                    ? match.unit.slice(0, -1)
                                    : match.unit
                                  : match.unit
                              }`
                            : match.unit === 'unlimited'
                            ? 'Unlimited'
                            : 'Included'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Payment History & GST Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-indigo-400" />
            <h2 className="font-display text-sm font-semibold text-white">Payment History</h2>
          </div>
          {transactions.length === 0 ? (
            <p className="p-5 text-xs text-slate-500">No payment transactions yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800/70 text-slate-400">
                    <th className="py-2.5 px-4 font-medium">Plan / Provider</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total (incl. GST)</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {transactions.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 px-4">
                        <div className="text-white font-medium">{t.planName || t.planId}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {t.provider} ({t.mode}) · {t.providerOrderId}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-white">
                        ₹{t.totalInr.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 font-mono">
                        <span
                          className={
                            t.status === 'SUCCESS'
                              ? 'text-emerald-400'
                              : t.status === 'FAILED' || t.status === 'REFUNDED'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                          }
                        >
                          {t.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center gap-2">
            <FileText className="w-4 h-4 text-indigo-400" />
            <h2 className="font-display text-sm font-semibold text-white">GST Invoices</h2>
          </div>
          {invoices.length === 0 ? (
            <p className="p-5 text-xs text-slate-500">Invoices appear here after verified payments.</p>
          ) : (
            <div className="divide-y divide-slate-800/60">
              {invoices.map((inv) => (
                <div key={inv.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-mono font-semibold text-white">{inv.invoiceNumber}</div>
                    <div className="text-slate-400">
                      {inv.planName} · GST ₹{inv.gstAmountInr.toFixed(2)} · Total ₹{inv.totalInr.toFixed(2)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedInvoice(inv)}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded"
                    >
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadInvoiceText(inv)}
                      aria-label={`Download invoice ${inv.invoiceNumber}`}
                      className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Checkout Modal */}
      {checkoutPlan && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-modal-title"
        >
          <div className="w-full max-w-md bg-[#0D111A] border border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="checkout-modal-title" className="font-display text-base font-semibold text-white">
                Checkout · {checkoutPlan.name} ({billingCycle})
              </h2>
              <button
                type="button"
                onClick={() => setCheckoutPlan(null)}
                aria-label="Close checkout modal"
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!pendingOrder ? (
              <div className="space-y-4 text-xs">
                <div>
                  <span className="block text-slate-400 mb-1.5">Payment Gateway ({paymentMode})</span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['RAZORPAY', 'CASHFREE'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setProvider(g)}
                        className={`py-2 rounded-lg border font-mono ${
                          provider === g
                            ? 'border-indigo-500 bg-indigo-600/20 text-white'
                            : 'border-slate-800 bg-[#070A10] text-slate-400'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>

                {checkoutPlan.monthlyPriceInr > 0 && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={couponCode}
                      onChange={(e) => setCouponCode(e.target.value)}
                      placeholder="Coupon code (try START20)"
                      aria-label="Coupon code"
                      className="flex-1 px-3 py-2 bg-[#070A10] border border-slate-700 rounded-lg text-white font-mono uppercase"
                    />
                    <button
                      type="button"
                      onClick={applyCoupon}
                      className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg"
                    >
                      Apply
                    </button>
                  </div>
                )}

                <div className="p-3 bg-[#070A10] border border-slate-800 rounded-lg space-y-1.5 font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Plan Price</span>
                    <span className="text-white">
                      ₹{(billingCycle === 'YEARLY' ? checkoutPlan.yearlyPriceInr : checkoutPlan.monthlyPriceInr).toFixed(2)}
                    </span>
                  </div>
                  {couponPreview && (
                    <div className="flex justify-between text-emerald-400">
                      <span>Coupon Discount</span>
                      <span>-₹{couponPreview.discountInr.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-400">
                    <span>GST (18%)</span>
                    <span>
                      ₹
                      {(
                        couponPreview?.gstAmountInr ??
                        Math.round(
                          (billingCycle === 'YEARLY' ? checkoutPlan.yearlyPriceInr : checkoutPlan.monthlyPriceInr) * 18
                        ) / 100
                      ).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-slate-800 text-white font-semibold">
                    <span>Total Payable</span>
                    <span>
                      ₹
                      {(
                        couponPreview?.totalInr ??
                        Math.round(
                          (billingCycle === 'YEARLY' ? checkoutPlan.yearlyPriceInr : checkoutPlan.monthlyPriceInr) *
                            1.18 *
                            100
                        ) / 100
                      ).toFixed(2)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={createOrder}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg"
                >
                  {busy
                    ? 'Creating Payment Order...'
                    : paymentMode === 'LIVE'
                    ? `Proceed to ${provider} Checkout`
                    : 'Proceed to Sandbox Payment'}
                </button>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="p-3 rounded-lg bg-indigo-950/30 border border-indigo-800/60 space-y-1">
                  <div className="flex items-center gap-1.5 text-indigo-300 font-semibold">
                    <ShieldCheck className="w-4 h-4" /> Gateway Order ({provider} · {paymentMode})
                  </div>
                  <p className="text-slate-300 font-mono">
                    Order ID: {pendingOrder.providerOrderId} · Total: ₹{pendingOrder.totalInr.toFixed(2)}
                  </p>
                  <p className="text-slate-400">
                    {paymentMode === 'LIVE'
                      ? 'Complete payment in the live gateway session; webhook/signature verification activates your subscription.'
                      : 'Server verifies cryptographic HMAC-SHA256 payment signature before activating subscription.'}
                  </p>
                </div>

                {paymentMode === 'SANDBOX' && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => completeSandboxPayment('FAILED')}
                      className="flex-1 py-2.5 bg-rose-950/60 hover:bg-rose-900/60 border border-rose-800 text-rose-200 font-medium rounded-lg"
                    >
                      Simulate Failure
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => completeSandboxPayment('SUCCESS')}
                      className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-lg"
                    >
                      Verify & Complete Payment
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Invoice Modal */}
      {selectedInvoice && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-[#0D111A] border border-slate-800 rounded-xl p-6 space-y-4 text-xs font-mono">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Tax Invoice · {selectedInvoice.invoiceNumber}</h3>
              <button type="button" onClick={() => setSelectedInvoice(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 bg-[#070A10] border border-slate-800 rounded-lg p-4">
              <div className="flex justify-between"><span className="text-slate-400">GSTIN</span><span className="text-white">{selectedInvoice.gstinCompany}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Customer</span><span className="text-white">{selectedInvoice.billingName}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Plan</span><span className="text-white">{selectedInvoice.planName}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Subtotal</span><span className="text-white">₹{selectedInvoice.subtotalInr.toFixed(2)}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Discount</span><span className="text-emerald-400">-₹{selectedInvoice.discountInr.toFixed(2)}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">GST ({selectedInvoice.gstRatePct}%)</span><span className="text-white">₹{selectedInvoice.gstAmountInr.toFixed(2)}</span></div>
              <div className="flex justify-between pt-2 border-t border-slate-800 font-bold text-white"><span>Total</span><span>₹{selectedInvoice.totalInr.toFixed(2)}</span></div>
            </div>
            <button
              type="button"
              onClick={() => downloadInvoiceText(selectedInvoice)}
              className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-sans font-medium"
            >
              Download Invoice
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
