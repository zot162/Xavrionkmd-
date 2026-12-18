import type { Candle, DataSourceStatus, Instrument, Timeframe } from '../src/types/trading';

interface InstrumentSeed {
  symbol: string;
  providerSymbol: string;
  name: string;
  exchange: string;
  category: Instrument['category'];
  currency: 'INR' | 'USD';
  basePrice: number;
  tickSize: number;
  minQty: number;
  maxExchangeLeverage: number;
  volatility: number;
  binanceSymbol?: string;
}

const INSTRUMENT_CATALOG: InstrumentSeed[] = [
  { symbol: 'BTCUSDT', providerSymbol: 'BINANCE:BTCUSDT', binanceSymbol: 'BTCUSDT', name: 'Bitcoin / TetherUS', exchange: 'Binance', category: 'CRYPTO', currency: 'USD', basePrice: 94250, tickSize: 0.1, minQty: 0.001, maxExchangeLeverage: 125, volatility: 0.012 },
  { symbol: 'ETHUSDT', providerSymbol: 'BINANCE:ETHUSDT', binanceSymbol: 'ETHUSDT', name: 'Ethereum / TetherUS', exchange: 'Binance', category: 'CRYPTO', currency: 'USD', basePrice: 3420, tickSize: 0.01, minQty: 0.01, maxExchangeLeverage: 100, volatility: 0.015 },
  { symbol: 'SOLUSDT', providerSymbol: 'BYBIT:SOLUSDT', binanceSymbol: 'SOLUSDT', name: 'Solana / TetherUS', exchange: 'Bybit', category: 'CRYPTO', currency: 'USD', basePrice: 214.5, tickSize: 0.01, minQty: 0.1, maxExchangeLeverage: 50, volatility: 0.022 },
  { symbol: 'RELIANCE.NS', providerSymbol: 'NSE:RELIANCE', name: 'Reliance Industries Ltd', exchange: 'NSE', category: 'INDIAN_STOCK', currency: 'INR', basePrice: 1284.4, tickSize: 0.05, minQty: 1, maxExchangeLeverage: 5, volatility: 0.009 },
  { symbol: 'TCS.NS', providerSymbol: 'NSE:TCS', name: 'Tata Consultancy Services', exchange: 'NSE', category: 'INDIAN_STOCK', currency: 'INR', basePrice: 4162.8, tickSize: 0.05, minQty: 1, maxExchangeLeverage: 5, volatility: 0.008 },
  { symbol: 'HDFCBANK.NS', providerSymbol: 'NSE:HDFCBANK', name: 'HDFC Bank Ltd', exchange: 'NSE', category: 'INDIAN_STOCK', currency: 'INR', basePrice: 1742.5, tickSize: 0.05, minQty: 1, maxExchangeLeverage: 5, volatility: 0.008 },
  { symbol: 'INFY.NS', providerSymbol: 'NSE:INFY', name: 'Infosys Ltd', exchange: 'NSE', category: 'INDIAN_STOCK', currency: 'INR', basePrice: 1894.2, tickSize: 0.05, minQty: 1, maxExchangeLeverage: 5, volatility: 0.009 },
  { symbol: 'NIFTY24DEC', providerSymbol: 'NFO:NIFTYFUT', name: 'Nifty 50 Index Futures', exchange: 'NSE NFO', category: 'INDIAN_FO', currency: 'INR', basePrice: 24480.0, tickSize: 0.05, minQty: 25, maxExchangeLeverage: 10, volatility: 0.007 },
  { symbol: 'BANKNIFTY24DEC', providerSymbol: 'NFO:BANKNIFTYFUT', name: 'Bank Nifty Index Futures', exchange: 'NSE NFO', category: 'INDIAN_FO', currency: 'INR', basePrice: 52340.0, tickSize: 0.05, minQty: 15, maxExchangeLeverage: 10, volatility: 0.01 },
  { symbol: 'AAPL', providerSymbol: 'NASDAQ:AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', category: 'GLOBAL_STOCK', currency: 'USD', basePrice: 238.6, tickSize: 0.01, minQty: 1, maxExchangeLeverage: 4, volatility: 0.007 },
  { symbol: 'NVDA', providerSymbol: 'NASDAQ:NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', category: 'GLOBAL_STOCK', currency: 'USD', basePrice: 142.3, tickSize: 0.01, minQty: 1, maxExchangeLeverage: 4, volatility: 0.016 },
  { symbol: 'TSLA', providerSymbol: 'NASDAQ:TSLA', name: 'Tesla Inc.', exchange: 'NASDAQ', category: 'GLOBAL_STOCK', currency: 'USD', basePrice: 364.8, tickSize: 0.01, minQty: 1, maxExchangeLeverage: 4, volatility: 0.018 },
  { symbol: 'SPY', providerSymbol: 'AMEX:SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'NYSE Arca', category: 'ETF', currency: 'USD', basePrice: 602.4, tickSize: 0.01, minQty: 1, maxExchangeLeverage: 5, volatility: 0.005 },
  { symbol: 'NIFTYBEES.NS', providerSymbol: 'NSE:NIFTYBEES', name: 'Nippon India ETF Nifty BeES', exchange: 'NSE', category: 'ETF', currency: 'INR', basePrice: 274.2, tickSize: 0.01, minQty: 1, maxExchangeLeverage: 3, volatility: 0.005 },
  { symbol: 'EURUSD', providerSymbol: 'FX:EURUSD', name: 'Euro / US Dollar', exchange: 'FX Global', category: 'FOREX', currency: 'USD', basePrice: 1.0542, tickSize: 0.0001, minQty: 100, maxExchangeLeverage: 50, volatility: 0.003 },
  { symbol: 'USDINR', providerSymbol: 'FX:USDINR', name: 'US Dollar / Indian Rupee', exchange: 'NSE CDS', category: 'FOREX', currency: 'INR', basePrice: 84.85, tickSize: 0.0025, minQty: 1000, maxExchangeLeverage: 20, volatility: 0.002 },
  { symbol: 'XAUUSD', providerSymbol: 'OANDA:XAUUSD', name: 'Gold Spot / US Dollar', exchange: 'COMEX', category: 'COMMODITY', currency: 'USD', basePrice: 2668.5, tickSize: 0.1, minQty: 0.1, maxExchangeLeverage: 50, volatility: 0.006 },
  { symbol: 'XAGUSD', providerSymbol: 'OANDA:XAGUSD', name: 'Silver Spot / US Dollar', exchange: 'COMEX', category: 'COMMODITY', currency: 'USD', basePrice: 31.42, tickSize: 0.01, minQty: 1, maxExchangeLeverage: 25, volatility: 0.01 },
  { symbol: 'USOIL', providerSymbol: 'NYMEX:CL1!', name: 'WTI Crude Oil Futures', exchange: 'NYMEX', category: 'COMMODITY', currency: 'USD', basePrice: 70.85, tickSize: 0.01, minQty: 1, maxExchangeLeverage: 20, volatility: 0.011 },
  { symbol: 'NIFTY50', providerSymbol: 'NSE:NIFTY50', name: 'NIFTY 50 Index', exchange: 'NSE', category: 'INDEX', currency: 'INR', basePrice: 24412.5, tickSize: 0.05, minQty: 1, maxExchangeLeverage: 1, volatility: 0.006 },
  { symbol: 'SENSEX', providerSymbol: 'BSE:SENSEX', name: 'BSE SENSEX Index', exchange: 'BSE', category: 'INDEX', currency: 'INR', basePrice: 80642.1, tickSize: 0.05, minQty: 1, maxExchangeLeverage: 1, volatility: 0.006 },
  { symbol: 'SPX', providerSymbol: 'SP:SPX', name: 'S&P 500 Index', exchange: 'CBOE', category: 'INDEX', currency: 'USD', basePrice: 6048.2, tickSize: 0.1, minQty: 1, maxExchangeLeverage: 1, volatility: 0.005 },
];

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

const liveCandleCache = new Map<string, { expiresAt: number; candles: Candle[]; status: DataSourceStatus; provider: string }>();

export function getMarketDataMode(): 'SIMULATED' | 'AUTO' | 'LIVE' {
  const mode = (process.env.MARKET_DATA_MODE || 'SIMULATED').toUpperCase();
  if (mode === 'LIVE') return 'LIVE';
  if (mode === 'AUTO') return 'AUTO';
  return 'SIMULATED';
}

function seededPseudoRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function symbolHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getTimeframeSeconds(tf: Timeframe): number {
  return TIMEFRAME_SECONDS[tf] ?? 3600;
}

export function generateSimulatedCandles(symbol: string, timeframe: Timeframe, count = 140): Candle[] {
  const meta = INSTRUMENT_CATALOG.find((i) => i.symbol === symbol) ?? INSTRUMENT_CATALOG[0];
  const stepSec = getTimeframeSeconds(timeframe);
  const nowBucket = Math.floor(Date.now() / 1000 / stepSec) * stepSec;
  const startTime = nowBucket - (count - 1) * stepSec;
  const rand = seededPseudoRandom(symbolHash(`${symbol}:${timeframe}`));

  const candles: Candle[] = [];
  let price = meta.basePrice * 0.96;
  const tfScale = Math.sqrt(stepSec / 3600);
  const vol = meta.volatility * Math.max(0.25, Math.min(2.2, tfScale));

  for (let i = 0; i < count; i++) {
    const t = startTime + i * stepSec;
    const wave = Math.sin(i * 0.14 + (symbolHash(symbol) % 7)) * vol * 0.55;
    const drift = (i > count * 0.65 ? 0.0008 : 0.0002) * (symbolHash(symbol) % 2 === 0 ? 1 : -0.4);
    const noise = (rand() - 0.48) * vol;
    const open = price;
    const close = Math.max(meta.tickSize * 10, open * (1 + wave + drift + noise));
    const wickUp = rand() * vol * 0.7 * open;
    const wickDown = rand() * vol * 0.7 * open;
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(meta.tickSize, Math.min(open, close) - wickDown);
    const volume = Math.round((800 + rand() * 3500) * (meta.category === 'CRYPTO' ? 12 : 40));

    candles.push({
      time: t,
      open: Number(open.toFixed(meta.tickSize < 0.01 ? 4 : 2)),
      high: Number(high.toFixed(meta.tickSize < 0.01 ? 4 : 2)),
      low: Number(low.toFixed(meta.tickSize < 0.01 ? 4 : 2)),
      close: Number(close.toFixed(meta.tickSize < 0.01 ? 4 : 2)),
      volume,
    });
    price = close;
  }
  return candles;
}

export async function fetchCandlesWithProvenance(
  symbol: string,
  timeframe: Timeframe,
  count = 150
): Promise<{ candles: Candle[]; dataSourceStatus: DataSourceStatus; providerName: string }> {
  const meta = INSTRUMENT_CATALOG.find((i) => i.symbol === symbol);
  const mode = getMarketDataMode();
  const cacheKey = `${symbol}:${timeframe}:${count}`;
  const cached = liveCandleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { candles: cached.candles, dataSourceStatus: cached.status, providerName: cached.provider };
  }

  // Authorized live crypto public feed adapter (Binance Spot public klines) when MARKET_DATA_MODE=LIVE or AUTO
  if ((mode === 'LIVE' || mode === 'AUTO') && meta?.binanceSymbol) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(meta.binanceSymbol)}&interval=${encodeURIComponent(timeframe)}&limit=${count}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const rows = (await resp.json()) as Array<[number, string, string, string, string, string]>;
        if (Array.isArray(rows) && rows.length > 20) {
          const candles: Candle[] = rows.map((r) => ({
            time: Math.floor(r[0] / 1000),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Math.round(Number(r[5])),
          }));
          liveCandleCache.set(cacheKey, {
            expiresAt: Date.now() + 15_000,
            candles,
            status: 'LIVE',
            provider: 'Binance Public REST',
          });
          return { candles, dataSourceStatus: 'LIVE', providerName: 'Binance Public REST' };
        }
      }
    } catch {
      // Fall through cleanly without pretending live data succeeded
    }
  }

  // Authorized delayed equity adapter (Alpha Vantage) when key is configured
  if ((mode === 'LIVE' || mode === 'AUTO') && process.env.ALPHA_VANTAGE_API_KEY?.trim() && meta?.category === 'GLOBAL_STOCK') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(meta.symbol)}&apikey=${encodeURIComponent(process.env.ALPHA_VANTAGE_API_KEY.trim())}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as { 'Time Series (Daily)'?: Record<string, Record<string, string>> };
        const series = json['Time Series (Daily)'];
        if (series) {
          const candles: Candle[] = Object.entries(series)
            .slice(0, count)
            .reverse()
            .map(([dt, bar]) => ({
              time: Math.floor(new Date(dt).getTime() / 1000),
              open: Number(bar['1. open']),
              high: Number(bar['2. high']),
              low: Number(bar['3. low']),
              close: Number(bar['4. close']),
              volume: Math.round(Number(bar['5. volume'])),
            }));
          if (candles.length > 20) {
            liveCandleCache.set(cacheKey, {
              expiresAt: Date.now() + 60_000,
              candles,
              status: 'DELAYED',
              provider: 'Alpha Vantage Daily',
            });
            return { candles, dataSourceStatus: 'DELAYED', providerName: 'Alpha Vantage Daily' };
          }
        }
      }
    } catch {
      // Fall back honestly
    }
  }

  if (mode === 'LIVE') {
    return {
      candles: [],
      dataSourceStatus: 'UNAVAILABLE',
      providerName: 'No live feed configured for this instrument',
    };
  }

  return {
    candles: generateSimulatedCandles(symbol, timeframe, count),
    dataSourceStatus: 'SIMULATED',
    providerName: 'Deterministic Simulator',
  };
}

export function getInstrumentSnapshot(symbol: string): Instrument | null {
  const seed = INSTRUMENT_CATALOG.find((i) => i.symbol === symbol);
  if (!seed) return null;
  const cached = liveCandleCache.get(`${seed.symbol}:1h:150`);
  const candles = cached && cached.expiresAt > Date.now() ? cached.candles : generateSimulatedCandles(seed.symbol, '1h', 150);
  const status: DataSourceStatus = cached && cached.expiresAt > Date.now() ? cached.status : 'SIMULATED';
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 25] ?? candles[0];
  const changePct24h = Number((((last.close - prev.close) / prev.close) * 100).toFixed(2));
  const volume24h = candles.slice(-24).reduce((acc, c) => acc + c.volume, 0);

  return {
    symbol: seed.symbol,
    providerSymbol: seed.providerSymbol,
    name: seed.name,
    exchange: seed.exchange,
    category: seed.category,
    currency: seed.currency,
    price: last.close,
    changePct24h,
    volume24h,
    tickSize: seed.tickSize,
    minQty: seed.minQty,
    maxExchangeLeverage: seed.maxExchangeLeverage,
    dataSourceStatus: status,
  };
}

export function searchInstruments(query = '', category?: string): Instrument[] {
  const q = query.trim().toLowerCase();
  return INSTRUMENT_CATALOG.filter((item) => {
    if (category && category !== 'ALL' && item.category !== category) return false;
    if (!q) return true;
    return (
      item.symbol.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.exchange.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q)
    );
  })
    .map((item) => getInstrumentSnapshot(item.symbol)!)
    .filter(Boolean);
}
