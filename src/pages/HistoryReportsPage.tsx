import type { DailyReport, OrderRecord, PositionRecord } from '../types/trading';

interface HistoryReportsPageProps {
  mode: 'HISTORY' | 'REPORTS';
  orders: OrderRecord[];
  positions: PositionRecord[];
  report: DailyReport | null;
}

export function HistoryReportsPage({ mode, orders, positions, report }: HistoryReportsPageProps) {
  return (
    <div className="space-y-6">
      {mode === 'REPORTS' && report && (
        <>
          <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-semibold text-white">Daily Performance Report · {report.date}</h1>
              <p className="text-xs text-slate-400">
                Realized P&L and Unrealized P&L are calculated strictly from recorded executions and mark prices.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-300">{report.accountLabel}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
              <span className="text-xs text-slate-400">Net Realized P&L</span>
              <div
                className={`text-xl font-mono tabular-nums font-semibold ${
                  report.netRealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {report.netRealizedPnl >= 0 ? '+' : ''}${report.netRealizedPnl.toFixed(2)}
              </div>
              <p className="text-xs text-slate-500 font-mono">
                Gross: ${report.grossPnl.toFixed(2)} · Fees: ${report.fees.toFixed(2)}
              </p>
            </div>

            <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
              <span className="text-xs text-slate-400">Unrealized P&L (Open)</span>
              <div
                className={`text-xl font-mono tabular-nums font-semibold ${
                  report.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {report.unrealizedPnl >= 0 ? '+' : ''}${report.unrealizedPnl.toFixed(2)}
              </div>
              <p className="text-xs text-slate-500 font-mono">Open positions: {report.openPositions}</p>
            </div>

            <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
              <span className="text-xs text-slate-400">Win Rate / Closed Trades</span>
              <div className="text-xl font-mono tabular-nums font-semibold text-white">
                {report.winRatePct}% ({report.winningTrades}W / {report.losingTrades}L)
              </div>
              <p className="text-xs text-slate-500 font-mono">Total closed: {report.totalTrades}</p>
            </div>

            <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-4">
              <span className="text-xs text-slate-400">Avg Win / Largest Loss</span>
              <div className="text-xl font-mono tabular-nums font-semibold text-white">
                +${report.averageProfit.toFixed(2)} / ${report.largestLoss.toFixed(2)}
              </div>
              <p className="text-xs text-slate-500 font-mono">Skipped signals: {report.skippedSignalsCount}</p>
            </div>
          </div>

          {report.skippedReasons.length > 0 && (
            <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800/80">
                <h2 className="text-sm font-semibold text-white">Skipped & Risk-Rejected Signals Today</h2>
              </div>
              <div className="divide-y divide-slate-800/60 text-xs">
                {report.skippedReasons.map((s, idx) => (
                  <div key={idx} className="px-5 py-3 flex items-center justify-between gap-4">
                    <span className="font-mono font-semibold text-amber-300">{s.symbol}</span>
                    <span className="text-slate-300 flex-1">{s.reason}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* Trade History Table */}
      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Order & Execution History ({orders.length})</h2>
          <span className="text-xs text-slate-400">Includes Stop-Loss protection confirmation</span>
        </div>
        {orders.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">No orders recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Instrument</th>
                  <th className="py-2.5 px-4 font-medium">Account</th>
                  <th className="py-2.5 px-4 font-medium">Side</th>
                  <th className="py-2.5 px-4 font-medium text-right">Qty</th>
                  <th className="py-2.5 px-4 font-medium text-right">Entry</th>
                  <th className="py-2.5 px-4 font-medium text-right">Stop-Loss</th>
                  <th className="py-2.5 px-4 font-medium">Protection</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2.5 px-4 font-mono text-white">
                      {o.symbol} · <span className="text-slate-500">{o.source}</span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{o.accountLabel}</td>
                    <td
                      className={`py-2.5 px-4 font-mono ${
                        o.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {o.side} {o.leverage}x
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">{o.quantity}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">{o.entryPrice}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-300">{o.stopLoss}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400">
                      {o.stopLossProtectionStatus}
                    </td>
                    <td className="py-2.5 px-4 font-mono">
                      <span className={o.status === 'FILLED' ? 'text-emerald-400' : 'text-rose-400'}>
                        {o.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Closed Positions Ledger */}
      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80">
          <h2 className="text-sm font-semibold text-white">Positions Ledger ({positions.length})</h2>
        </div>
        {positions.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">No positions logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Instrument</th>
                  <th className="py-2.5 px-4 font-medium">Side</th>
                  <th className="py-2.5 px-4 font-medium text-right">Entry</th>
                  <th className="py-2.5 px-4 font-medium text-right">Mark / Exit</th>
                  <th className="py-2.5 px-4 font-medium text-right">P&L</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {positions.map((p) => {
                  const pnl = p.status === 'OPEN' ? p.unrealizedPnl : p.realizedPnl;
                  return (
                    <tr key={p.id}>
                      <td className="py-2.5 px-4 font-mono text-white">{p.symbol}</td>
                      <td className={`py-2.5 px-4 font-mono ${p.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {p.side} {p.leverage}x
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">{p.entryPrice}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">{p.markPrice}</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                          pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-300">{p.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
