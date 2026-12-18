import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react';
import { TradingChart } from '../components/TradingChart';
import { apiRequest } from '../services/api';
import type {
  Candle,
  ChartAnalysisResult,
  ConnectedAccount,
  DataSourceStatus,
  IndicatorSeries,
  Instrument,
  LeveragePolicy,
  OrderValidationResult,
  PositionRecord,
  Timeframe,
} from '../types/trading';
import { t, type Lang } from '../i18n/translations';

interface TradingWorkspacePageProps {
  lang: Lang;
  mode: 'TRADING' | 'MANUAL';
  selectedSymbol: string;
  onSelectSymbol: (sym: string) => void;
  accounts: ConnectedAccount[];
  positions: PositionRecord[];
  watchlist: Instrument[];
  onRefreshWorkspace: () => Promise<void>;
  onAnalysisChange: (summary: string, tf: Timeframe) => void;
}

export function TradingWorkspacePage({
  lang,
  mode,
  selectedSymbol,
  onSelectSymbol,
  accounts,
  positions,
  watchlist,
  onRefreshWorkspace,
  onAnalysisChange,
}: TradingWorkspacePageProps) {
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [indicators, setIndicators] = useState<IndicatorSeries | null>(null);
  const [dataStatus, setDataStatus] = useState<DataSourceStatus>('SIMULATED');
  const [feedProvider, setFeedProvider] = useState('');
  const [analysis, setAnalysis] = useState<ChartAnalysisResult | null>(null);
  const [analysisError, setAnalysisError] = useState('');

  // Manual Order State
  const connectedAccounts = accounts.filter((a) => a.status === 'CONNECTED');
  const [accountId, setAccountId] = useState<string>(connectedAccounts[0]?.id || '');
  const [side, setSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [quantity, setQuantity] = useState<string>('0.05');
  const [leveragePolicy, setLeveragePolicy] = useState<LeveragePolicy>('AI_SELECTED');
  const [leverage, setLeverage] = useState<number>(10);
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [preview, setPreview] = useState<OrderValidationResult | null>(null);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!accountId && connectedAccounts.length > 0) {
      setAccountId(connectedAccounts[0].id);
    }
  }, [connectedAccounts, accountId]);

  useEffect(() => {
    let active = true;
    async function loadChartAndAnalysis() {
      setAnalysisError('');
      try {
        const chartRes = await apiRequest<{
          instrument: Instrument;
          candles: Candle[];
          indicators: IndicatorSeries | null;
          dataSourceStatus: DataSourceStatus;
          providerName?: string;
        }>(`/api/markets/candles?symbol=${encodeURIComponent(selectedSymbol)}&timeframe=${timeframe}`);

        if (!active) return;
        setInstrument(chartRes.instrument);
        setCandles(chartRes.candles);
        setIndicators(chartRes.indicators);
        setDataStatus(chartRes.dataSourceStatus);
        setFeedProvider(chartRes.providerName || '');

        if (chartRes.dataSourceStatus === 'UNAVAILABLE' || chartRes.candles.length < 30) {
          setAnalysis(null);
          setAnalysisError(`Market feed for ${selectedSymbol} is unavailable (${chartRes.providerName || 'adapter'}).`);
          return;
        }

        const analRes = await apiRequest<{ analysis: ChartAnalysisResult }>('/api/analysis/chart', {
          method: 'POST',
          body: JSON.stringify({
            symbol: selectedSymbol,
            timeframe,
            accountId: accountId || undefined,
          }),
        });
        if (!active) return;
        const a = analRes.analysis;
        setAnalysis(a);
        onAnalysisChange(lang === 'hi' ? a.summarySimpleHi : a.summarySimpleEn, timeframe);
        setSide(a.decision === 'SHORT' ? 'SHORT' : 'LONG');
        setStopLoss(String(a.stopLoss));
        setTakeProfit(String(a.targets[1] ?? a.targets[0]));
        setLeverage(a.suggestedLeverage);
        const activeAcc = connectedAccounts.find((ac) => ac.id === accountId) ?? connectedAccounts[0];
        const bal = activeAcc ? activeAcc.availableBalance : 10000;
        const dist = Math.max(Math.abs(a.currentPrice - a.stopLoss), chartRes.instrument.tickSize * 5);
        const suggestedQty = Math.max(
          chartRes.instrument.minQty,
          Number(((bal * 0.0085) / dist).toFixed(chartRes.instrument.minQty < 1 ? 3 : 0))
        );
        setQuantity(String(suggestedQty));
      } catch (err) {
        if (!active) return;
        setAnalysisError(err instanceof Error ? err.message : 'Unable to analyze chart.');
      }
    }
    loadChartAndAnalysis();
    return () => {
      active = false;
    };
  }, [selectedSymbol, timeframe, accountId]);

  const selectedAccount = connectedAccounts.find((a) => a.id === accountId) ?? connectedAccounts[0];
  const maxPermittedLev = Math.min(
    selectedAccount?.maxLeverage ?? 20,
    instrument?.maxExchangeLeverage ?? 20
  );

  // Run live deterministic Risk Preview whenever order inputs change
  useEffect(() => {
    if (!instrument || !selectedAccount || !stopLoss || !quantity) return;
    const qtyNum = Number(quantity);
    const slNum = Number(stopLoss);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0 || !Number.isFinite(slNum) || slNum <= 0) return;

    const timer = setTimeout(() => {
      apiRequest<{ validation: OrderValidationResult }>('/api/orders/preview', {
        method: 'POST',
        body: JSON.stringify({
          accountId: selectedAccount.id,
          symbol: instrument.symbol,
          side,
          quantity: qtyNum,
          entryPrice: instrument.price,
          stopLoss: slNum,
          takeProfit: Number(takeProfit) || instrument.price,
          requestedLeverage: leverage,
          leveragePolicy,
          userMaxLeverage: maxPermittedLev,
        }),
      })
        .then((res) => setPreview(res.validation))
        .catch(() => {});
    }, 180);

    return () => clearTimeout(timer);
  }, [instrument, selectedAccount, side, quantity, stopLoss, takeProfit, leverage, leveragePolicy, maxPermittedLev]);

  async function handleConfirmExecution() {
    if (!instrument || !selectedAccount) return;
    setSubmitting(true);
    setOrderFeedback(null);
    try {
      await apiRequest('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          accountId: selectedAccount.id,
          symbol: instrument.symbol,
          side,
          orderType,
          quantity: Number(quantity),
          entryPrice: instrument.price,
          stopLoss: Number(stopLoss),
          takeProfit: Number(takeProfit),
          requestedLeverage: leverage,
          leveragePolicy,
          userMaxLeverage: maxPermittedLev,
          explicitConfirmed: true,
        }),
      });
      setConfirmModalOpen(false);
      setOrderFeedback({
        type: 'ok',
        text: `${side} ${quantity} ${instrument.symbol} executed via ${selectedAccount.accountLabel} with Stop-Loss at ${stopLoss}.`,
      });
      await onRefreshWorkspace();
    } catch (err) {
      setConfirmModalOpen(false);
      setOrderFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Order execution rejected.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleClosePosition(posId: string) {
    try {
      await apiRequest(`/api/positions/${posId}/close`, { method: 'POST' });
      await onRefreshWorkspace();
    } catch (err) {
      setOrderFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to close position.' });
    }
  }

  const openPositions = positions.filter((p) => p.status === 'OPEN');

  return (
    <div className="space-y-5">
      {/* Instrument Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0D111A] border border-slate-800/90 rounded-xl px-4 py-3">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-mono font-bold text-white">{selectedSymbol}</h1>
              <span className="text-xs text-slate-400">
                {instrument?.name} · {instrument?.exchange}
                {feedProvider ? ` · ${feedProvider}` : ''}
              </span>
            </div>
          </div>
          {instrument && (
            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span className="text-lg font-semibold text-white">
                {instrument.currency === 'INR' ? '₹' : '$'}
                {instrument.price.toLocaleString('en-US')}
              </span>
              <span
                className={`text-xs font-medium ${
                  instrument.changePct24h >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {instrument.changePct24h >= 0 ? '+' : ''}
                {instrument.changePct24h}%
              </span>
            </div>
          )}
        </div>

        {/* Watchlist Quick Switcher */}
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-1 sm:pb-0">
          {watchlist.map((w) => (
            <button
              key={w.symbol}
              type="button"
              onClick={() => onSelectSymbol(w.symbol)}
              className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                selectedSymbol === w.symbol
                  ? 'border-indigo-500 bg-indigo-600/20 text-white'
                  : 'border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {w.symbol}
            </button>
          ))}
        </div>
      </div>

      {/* Chart + Right Sidebar (Quantitative Analysis & Manual Order Panel) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 space-y-5">
          <TradingChart
            symbol={selectedSymbol}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            candles={candles}
            indicators={indicators}
            dataSourceStatus={dataStatus}
          />

          {/* Quantitative Chart Analysis Card */}
          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-indigo-400" />
                <h2 className="font-display text-sm font-semibold text-white">
                  Quantitative Chart Analysis ({timeframe})
                </h2>
              </div>
              {analysis && (
                <div className="flex items-center gap-3 font-mono text-xs">
                  <span
                    data-testid="ai-signal-decision"
                    className={`font-bold px-2.5 py-1 rounded ${
                      analysis.decision === 'LONG'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : analysis.decision === 'SHORT'
                        ? 'bg-rose-500/15 text-rose-400'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {analysis.decision}
                  </span>
                  <span className="text-slate-300 tabular-nums">
                    Alignment Score: {analysis.signalStrength}/100
                  </span>
                  <span className="text-slate-400">R:R 1:{analysis.riskRewardRatio}</span>
                </div>
              )}
            </div>

            {analysisError && (
              <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200">
                {analysisError}
              </div>
            )}

            {analysis && (
              <>
                <p className="text-sm text-slate-200 leading-relaxed">
                  {lang === 'hi' ? analysis.summarySimpleHi : analysis.summarySimpleEn}
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums pt-2 border-t border-slate-800/70">
                  <div>
                    <span className="text-slate-500 block">Entry Range</span>
                    <span className="text-white">
                      {analysis.entryRange[0]} – {analysis.entryRange[1]}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Suggested Stop-Loss</span>
                    <span className="text-rose-400">{analysis.stopLoss}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Targets (T1 / T2 / T3)</span>
                    <span className="text-emerald-400">
                      {analysis.targets[0]} / {analysis.targets[1]}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Support / Resistance</span>
                    <span className="text-slate-200">
                      {analysis.supportLevels[0]} / {analysis.resistanceLevels[0]}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2 border-t border-slate-800/70">
                  <div className="space-y-1.5">
                    <h3 className="font-semibold text-emerald-400 flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5" /> Reasons Supporting Setup
                    </h3>
                    <ul className="space-y-1 text-slate-300 list-disc list-inside">
                      {analysis.reasonsFor.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="font-semibold text-amber-300 flex items-center gap-1.5">
                      <TrendingDown className="w-3.5 h-3.5" /> Risks & Invalidating Conditions
                    </h3>
                    <ul className="space-y-1 text-slate-300 list-disc list-inside">
                      {analysis.reasonsAgainst.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                      <li className="text-rose-300">{analysis.invalidatingConditions}</li>
                    </ul>
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 border-t border-slate-800/60 pt-2">
                  {analysis.marketConditions} · Method: {analysis.confidenceMethod}
                </p>
              </>
            )}
          </section>
        </div>

        {/* Right 4 Columns: Manual Order Execution & Risk Engine */}
        <div className="xl:col-span-4 space-y-5">
          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">
                {mode === 'MANUAL' ? 'Manual Mode Execution' : 'Order Ticket'}
              </h2>
              <span className="text-xs font-mono text-slate-400">
                Max Lev: {maxPermittedLev}x
              </span>
            </div>

            {orderFeedback && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  orderFeedback.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-800/70 text-emerald-200'
                    : 'bg-rose-950/50 border-rose-800/70 text-rose-200'
                }`}
              >
                {orderFeedback.text}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label htmlFor="order-account" className="block text-xs text-slate-400 mb-1">
                  Trading Account
                </label>
                <select
                  id="order-account"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#070A10] border border-slate-700 rounded-lg text-white"
                >
                  {connectedAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountLabel} ({a.currency} {a.availableBalance.toFixed(2)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSide('LONG')}
                  className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                    side === 'LONG'
                      ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                      : 'bg-[#070A10] border-slate-800 text-slate-400'
                  }`}
                >
                  LONG / BUY
                </button>
                <button
                  type="button"
                  onClick={() => setSide('SHORT')}
                  className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                    side === 'SHORT'
                      ? 'bg-rose-600/20 border-rose-500 text-rose-300'
                      : 'bg-[#070A10] border-slate-800 text-slate-400'
                  }`}
                >
                  SHORT / SELL
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="order-qty" className="block text-xs text-slate-400 mb-1">
                    Quantity
                  </label>
                  <input
                    id="order-qty"
                    type="number"
                    step="any"
                    min="0.0001"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white"
                  />
                </div>
                <div>
                  <label htmlFor="order-type" className="block text-xs text-slate-400 mb-1">
                    Order Type
                  </label>
                  <select
                    id="order-type"
                    value={orderType}
                    onChange={(e) => setOrderType(e.target.value as 'MARKET' | 'LIMIT')}
                    className="w-full px-3 py-2 text-xs bg-[#070A10] border border-slate-700 rounded-lg text-white"
                  >
                    <option value="MARKET">Market</option>
                    <option value="LIMIT">Limit</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="order-sl" className="block text-xs text-slate-400 mb-1">
                    Stop-Loss (Required)
                  </label>
                  <input
                    id="order-sl"
                    type="number"
                    step="any"
                    value={stopLoss}
                    onChange={(e) => setStopLoss(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#070A10] border border-slate-700 rounded-lg text-rose-300"
                  />
                </div>
                <div>
                  <label htmlFor="order-tp" className="block text-xs text-slate-400 mb-1">
                    Take-Profit Target
                  </label>
                  <input
                    id="order-tp"
                    type="number"
                    step="any"
                    value={takeProfit}
                    onChange={(e) => setTakeProfit(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#070A10] border border-slate-700 rounded-lg text-emerald-300"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="order-lev" className="text-slate-400">
                    Leverage ({leverage}x)
                  </label>
                  <select
                    aria-label="Leverage Policy"
                    value={leveragePolicy}
                    onChange={(e) => setLeveragePolicy(e.target.value as LeveragePolicy)}
                    className="bg-[#070A10] border border-slate-800 rounded px-2 py-0.5 text-[11px] text-slate-300"
                  >
                    <option value="AI_SELECTED">Quant Risk-Adjusted</option>
                    <option value="USER_MAX">User Max Cap</option>
                    <option value="MAX_AVAILABLE">Platform Max ({maxPermittedLev}x)</option>
                  </select>
                </div>
                <input
                  id="order-lev"
                  type="range"
                  min={1}
                  max={Math.max(1, maxPermittedLev)}
                  value={Math.min(leverage, maxPermittedLev)}
                  onChange={(e) => setLeverage(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Risk Engine Preview */}
              {preview && (
                <div className="p-3 rounded-lg bg-[#070A10] border border-slate-800 space-y-2 text-xs font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Est. Margin</span>
                    <span className="text-white">${preview.estimatedMargin.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Est. Fee</span>
                    <span className="text-slate-300">${preview.estimatedFee.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Est. Max Loss</span>
                    <span className="text-rose-400">
                      ${preview.estimatedMaxLoss.toFixed(2)} ({preview.riskPctOfBalance}%)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Est. Liquidation</span>
                    <span className="text-amber-300">{preview.liquidationPrice}</span>
                  </div>

                  <div className="pt-2 border-t border-slate-800/80 flex items-center gap-1.5">
                    {preview.approved ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="text-emerald-400">Risk Engine Approved</span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        <span className="text-rose-400">{preview.rejections[0]}</span>
                      </>
                    )}
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={!selectedAccount || (preview ? !preview.approved : false)}
                onClick={() => setConfirmModalOpen(true)}
                className="w-full py-2.5 px-4 text-sm font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-lg transition-colors"
              >
                {t(lang, 'placeOrder')}
              </button>
            </div>
          </section>

          {/* Open Positions */}
          <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4 space-y-3">
            <h2 className="font-display text-sm font-semibold text-white">
              Open Positions ({openPositions.length})
            </h2>
            {openPositions.length === 0 ? (
              <p className="text-xs text-slate-500">No open positions.</p>
            ) : (
              <div className="space-y-2.5">
                {openPositions.map((pos) => (
                  <div key={pos.id} className="p-3 bg-[#070A10] border border-slate-800 rounded-lg space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-white">
                        {pos.symbol} ·{' '}
                        <span className={pos.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}>
                          {pos.side} {pos.leverage}x
                        </span>
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          pos.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pos.unrealizedPnl >= 0 ? '+' : ''}${pos.unrealizedPnl.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-400 font-mono text-[11px]">
                      <span>
                        Qty {pos.quantity} @ {pos.entryPrice}
                      </span>
                      <span>SL {pos.stopLoss}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleClosePosition(pos.id)}
                      className="w-full py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded transition-colors"
                    >
                      Close Position at Market
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Explicit Order Confirmation Dialog */}
      {confirmModalOpen && instrument && selectedAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-order-title"
        >
          <div className="w-full max-w-md bg-[#0D111A] border border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-amber-300">
              <AlertTriangle className="w-5 h-5" />
              <h3 id="confirm-order-title" className="font-display text-base font-semibold text-white">
                {t(lang, 'confirmOrder')}
              </h3>
            </div>
            <div className="space-y-2 text-xs font-mono bg-[#070A10] border border-slate-800 rounded-lg p-4">
              <div className="flex justify-between">
                <span className="text-slate-400">Account</span>
                <span className="text-white">{selectedAccount.accountLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Order</span>
                <span className={side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}>
                  {side} {quantity} {instrument.symbol} ({leverage}x)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Entry / SL / TP</span>
                <span className="text-white">
                  {instrument.price} / {stopLoss} / {takeProfit}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Max Risk</span>
                <span className="text-rose-400">${preview?.estimatedMaxLoss.toFixed(2) ?? '—'}</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                className="flex-1 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmExecution}
                className="flex-1 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
              >
                {submitting ? 'Executing...' : 'Confirm & Execute'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
