import { useEffect, useState } from 'react';
import { ArrowUpRight, Search, Star } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { AssetCategory, Instrument } from '../types/trading';
import { t, type Lang } from '../i18n/translations';

interface MarketsPageProps {
  lang: Lang;
  watchlist: Instrument[];
  onOpenChart: (symbol: string) => void;
  onRefreshWatchlist: () => Promise<void>;
}

const CATEGORIES: Array<{ id: string; label: string }> = [
  { id: 'ALL', label: 'All Markets' },
  { id: 'INDIAN_STOCK', label: 'Indian Stocks' },
  { id: 'INDIAN_FO', label: 'Indian F&O' },
  { id: 'GLOBAL_STOCK', label: 'Global Stocks' },
  { id: 'ETF', label: 'ETFs' },
  { id: 'CRYPTO', label: 'Crypto' },
  { id: 'FOREX', label: 'Forex' },
  { id: 'COMMODITY', label: 'Commodities' },
  { id: 'INDEX', label: 'Indices' },
];

export function MarketsPage({ lang, watchlist, onOpenChart, onRefreshWatchlist }: MarketsPageProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('ALL');
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<{ instruments: Instrument[] }>(
      `/api/markets/search?q=${encodeURIComponent(query)}&category=${encodeURIComponent(category)}`
    )
      .then((res) => {
        if (active) setInstruments(res.instruments);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, category]);

  const watchSet = new Set(watchlist.map((w) => w.symbol));

  async function toggleWatch(symbol: string) {
    if (watchSet.has(symbol)) {
      await apiRequest(`/api/markets/watchlist/${encodeURIComponent(symbol)}`, { method: 'DELETE' });
    } else {
      await apiRequest('/api/markets/watchlist', {
        method: 'POST',
        body: JSON.stringify({ symbol }),
      });
    }
    await onRefreshWatchlist();
  }

  return (
    <div className="space-y-5">
      <div className="bg-[#0D111A] border border-slate-800/90 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-white">Universal Market Search</h1>
            <p className="text-xs text-slate-400">
              Every instrument is linked to its exchange identifier and labeled with real data feed status.
            </p>
          </div>
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(lang, 'searchPlaceholder')}
              aria-label="Search markets"
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 text-xs rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                category === c.id
                  ? 'bg-indigo-600 border-indigo-500 text-white'
                  : 'bg-[#070A10] border-slate-800 text-slate-400 hover:text-slate-100'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <section className="bg-[#0D111A] border border-slate-800/90 rounded-xl overflow-hidden">
        {loading ? (
          <p className="p-6 text-xs text-slate-400">Loading instruments...</p>
        ) : instruments.length === 0 ? (
          <p className="p-6 text-xs text-slate-400">No matching instruments found for "{query}".</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/80 text-slate-400">
                  <th className="py-3 px-4 font-medium">Instrument</th>
                  <th className="py-3 px-4 font-medium">Exchange</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Feed Status</th>
                  <th className="py-3 px-4 font-medium text-right">Price</th>
                  <th className="py-3 px-4 font-medium text-right">24h Move</th>
                  <th className="py-3 px-4 font-medium text-right">Max Lev</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {instruments.map((inst) => (
                  <tr key={inst.symbol} className="hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-white">{inst.symbol}</div>
                      <div className="text-slate-400">{inst.name}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-300">{inst.providerSymbol}</td>
                    <td className="py-3 px-4 text-slate-400">{inst.category.replace('_', ' ')}</td>
                    <td className="py-3 px-4 font-mono text-indigo-300">{inst.dataSourceStatus}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                      {inst.currency === 'INR' ? '₹' : '$'}
                      {inst.price.toLocaleString('en-US')}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums ${
                        inst.changePct24h >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {inst.changePct24h >= 0 ? '+' : ''}
                      {inst.changePct24h}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {inst.maxExchangeLeverage}x
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleWatch(inst.symbol)}
                          aria-label={`Toggle watchlist for ${inst.symbol}`}
                          className={`p-1.5 rounded border transition-colors ${
                            watchSet.has(inst.symbol)
                              ? 'border-amber-500/60 text-amber-300 bg-amber-500/10'
                              : 'border-slate-800 text-slate-500 hover:text-slate-200'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenChart(inst.symbol)}
                          className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          Chart <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
