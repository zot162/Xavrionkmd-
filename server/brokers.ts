import crypto from 'node:crypto';
import type { BrokerProviderMeta } from '../src/types/trading';

export function isLiveTradingEnabled(): boolean {
  return process.env.LIVE_TRADING_ENABLED === 'true';
}

export const BROKER_PROVIDERS: BrokerProviderMeta[] = [
  {
    id: 'demo_sandbox',
    name: 'XAVRIONKMD Demo Sandbox',
    region: 'GLOBAL',
    type: 'DEMO',
    authMethod: 'SANDBOX',
    supportedMarkets: ['INDIAN_STOCK', 'INDIAN_FO', 'GLOBAL_STOCK', 'ETF', 'CRYPTO', 'FOREX', 'COMMODITY'],
    maxLeverage: 100,
    supportsNativeStopLoss: true,
    integrationStatus: 'AVAILABLE',
    setupHint: 'Instant virtual trading environment with $10,000 simulated margin. No real funds or broker keys needed.',
  },
  {
    id: 'zerodha',
    name: 'Zerodha Kite Connect',
    region: 'INDIA',
    type: 'BROKER',
    authMethod: 'OAUTH',
    supportedMarkets: ['INDIAN_STOCK', 'INDIAN_FO', 'ETF', 'COMMODITY'],
    maxLeverage: 5,
    supportsNativeStopLoss: true,
    integrationStatus: process.env.ZERODHA_API_KEY ? 'AVAILABLE' : 'UNCONFIGURED',
    setupHint: 'Requires Kite Connect App API Key & Secret (OAuth redirect flow, zero password collection, no withdrawal scope).',
  },
  {
    id: 'angel_one',
    name: 'Angel One SmartAPI',
    region: 'INDIA',
    type: 'BROKER',
    authMethod: 'API_KEY_SECRET',
    supportedMarkets: ['INDIAN_STOCK', 'INDIAN_FO', 'COMMODITY'],
    maxLeverage: 5,
    supportsNativeStopLoss: true,
    integrationStatus: process.env.ANGELONE_API_KEY ? 'AVAILABLE' : 'UNCONFIGURED',
    setupHint: 'Requires SmartAPI Key & Client Token. Never requests withdrawal permissions.',
  },
  {
    id: 'upstox',
    name: 'Upstox API v2',
    region: 'INDIA',
    type: 'BROKER',
    authMethod: 'OAUTH',
    supportedMarkets: ['INDIAN_STOCK', 'INDIAN_FO', 'ETF'],
    maxLeverage: 5,
    supportsNativeStopLoss: true,
    integrationStatus: process.env.UPSTOX_API_KEY ? 'AVAILABLE' : 'UNCONFIGURED',
    setupHint: 'Requires Upstox OAuth2 App credentials.',
  },
  {
    id: 'dhan',
    name: 'DhanHQ API',
    region: 'INDIA',
    type: 'BROKER',
    authMethod: 'API_KEY_SECRET',
    supportedMarkets: ['INDIAN_STOCK', 'INDIAN_FO', 'ETF', 'COMMODITY'],
    maxLeverage: 5,
    supportsNativeStopLoss: true,
    integrationStatus: process.env.DHAN_CLIENT_ID ? 'AVAILABLE' : 'UNCONFIGURED',
    setupHint: 'Requires DhanHQ Client ID and Access Token.',
  },
  {
    id: 'fyers',
    name: 'Fyers API v3',
    region: 'INDIA',
    type: 'BROKER',
    authMethod: 'OAUTH',
    supportedMarkets: ['INDIAN_STOCK', 'INDIAN_FO', 'ETF'],
    maxLeverage: 5,
    supportsNativeStopLoss: true,
    integrationStatus: process.env.FYERS_APP_ID ? 'AVAILABLE' : 'UNCONFIGURED',
    setupHint: 'Requires Fyers App ID & Secret via OAuth2.',
  },
  {
    id: 'alice_blue',
    name: 'Alice Blue ANT API',
    region: 'INDIA',
    type: 'BROKER',
    authMethod: 'API_KEY_SECRET',
    supportedMarkets: ['INDIAN_STOCK', 'INDIAN_FO', 'COMMODITY'],
    maxLeverage: 5,
    supportsNativeStopLoss: true,
    integrationStatus: process.env.ALICEBLUE_API_KEY ? 'AVAILABLE' : 'UNCONFIGURED',
    setupHint: 'Requires Alice Blue User ID and API Key.',
  },
  {
    id: 'binance',
    name: 'Binance Futures & Spot',
    region: 'GLOBAL',
    type: 'CRYPTO_EXCHANGE',
    authMethod: 'API_KEY_SECRET',
    supportedMarkets: ['CRYPTO'],
    maxLeverage: 125,
    supportsNativeStopLoss: true,
    integrationStatus: 'UNCONFIGURED',
    setupHint: 'Balance sync adapter exists, but a complete and verified live order + native protection workflow is not certified. Keep disabled until provider-specific execution and protection tests pass.',
  },
  {
    id: 'delta_exchange',
    name: 'Delta Exchange',
    region: 'GLOBAL',
    type: 'CRYPTO_EXCHANGE',
    authMethod: 'API_KEY_SECRET',
    supportedMarkets: ['CRYPTO'],
    maxLeverage: 100,
    supportsNativeStopLoss: true,
    integrationStatus: process.env.DELTA_EXCHANGE_ENABLED === 'true' ? 'AVAILABLE' : 'UNCONFIGURED',
    setupHint: 'Requires Delta Exchange API credentials and explicit DELTA_EXCHANGE_ENABLED=true.',
  },
  {
    id: 'bybit',
    name: 'Bybit Unified API v5',
    region: 'GLOBAL',
    type: 'CRYPTO_EXCHANGE',
    authMethod: 'API_KEY_SECRET',
    supportedMarkets: ['CRYPTO'],
    maxLeverage: 100,
    supportsNativeStopLoss: true,
    integrationStatus: 'UNCONFIGURED',
    setupHint: 'Balance sync adapter exists, but live order execution and native stop-loss workflow are not implemented/verified. Keep disabled until completed.',
  },
  {
    id: 'okx',
    name: 'OKX V5 API',
    region: 'GLOBAL',
    type: 'CRYPTO_EXCHANGE',
    authMethod: 'API_KEY_SECRET',
    supportedMarkets: ['CRYPTO'],
    maxLeverage: 100,
    supportsNativeStopLoss: true,
    integrationStatus: 'UNCONFIGURED',
    setupHint: 'Provider-specific balance and order execution adapters are not fully implemented. Do not connect for live trading yet.',
  },
];

export function validateBrokerCredentials(
  providerId: string,
  apiKey?: string,
  apiSecret?: string
): { valid: boolean; reason?: string; permissions: string[] } {
  const provider = BROKER_PROVIDERS.find((p) => p.id === providerId);
  if (!provider) return { valid: false, reason: 'Unsupported broker or exchange provider.', permissions: [] };

  if (provider.type === 'DEMO') {
    return { valid: true, permissions: ['SIMULATED_READ', 'SIMULATED_TRADE'] };
  }

  if (provider.integrationStatus === 'UNCONFIGURED') {
    return {
      valid: false,
      reason: `${provider.name} server integration is UNCONFIGURED. Configure provider app credentials or use Demo Sandbox.`,
      permissions: [],
    };
  }

  if (!apiKey || apiKey.trim().length < 16 || !apiSecret || apiSecret.trim().length < 16) {
    return {
      valid: false,
      reason: 'Authorized API Key and API Secret (min 16 chars) are required. Never enter broker passwords or withdrawal keys.',
      permissions: [],
    };
  }

  return {
    valid: true,
    permissions: ['MARKET_DATA_READ', 'ACCOUNT_BALANCE_READ', 'ORDER_EXECUTE'],
  };
}

export interface BrokerSyncResult {
  synced: boolean;
  mode: 'SIMULATED' | 'LIVE_EXCHANGE' | 'UNVERIFIED';
  availableBalance?: number;
  currency?: string;
  message: string;
}

export async function syncExchangeAccountBalance(
  providerId: string,
  apiKey: string,
  apiSecret: string
): Promise<BrokerSyncResult> {
  if (providerId === 'binance') {
    const baseUrl =
      process.env.BINANCE_TESTNET === 'true'
        ? 'https://testnet.binance.vision'
        : 'https://api.binance.com';
    const ts = Date.now();
    const qs = `timestamp=${ts}&recvWindow=5000`;
    const sig = crypto.createHmac('sha256', apiSecret).update(qs).digest('hex');
    const resp = await fetch(`${baseUrl}/api/v3/account?${qs}&signature=${sig}`, {
      headers: { 'X-MBX-APIKEY': apiKey },
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      return {
        synced: false,
        mode: 'UNVERIFIED',
        message: `Binance API rejected key verification (${resp.status}): ${text.slice(0, 120)}`,
      };
    }
    const data = (await resp.json()) as {
      canWithdraw?: boolean;
      balances?: Array<{ asset: string; free: string }>;
    };
    const usdt = Number(data.balances?.find((b) => b.asset === 'USDT')?.free ?? 0);
    return {
      synced: true,
      mode: 'LIVE_EXCHANGE',
      availableBalance: Number(usdt.toFixed(2)),
      currency: 'USD',
      message: data.canWithdraw
        ? 'Binance balance synced. Warning: exchange reports withdrawal enabled — please disable withdrawals on your API key.'
        : 'Binance Spot balance synced via signed REST API.',
    };
  }

  if (providerId === 'bybit') {
    const baseUrl =
      process.env.BYBIT_TESTNET === 'true'
        ? 'https://api-testnet.bybit.com'
        : 'https://api.bybit.com';
    const ts = String(Date.now());
    const recvWindow = '5000';
    const query = 'accountType=UNIFIED';
    const sig = crypto
      .createHmac('sha256', apiSecret)
      .update(`${ts}${apiKey}${recvWindow}${query}`)
      .digest('hex');
    const resp = await fetch(`${baseUrl}/v5/account/wallet-balance?${query}`, {
      headers: {
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': recvWindow,
        'X-BAPI-SIGN': sig,
      },
    });
    if (!resp.ok) {
      return {
        synced: false,
        mode: 'UNVERIFIED',
        message: `Bybit API rejected verification (${resp.status}).`,
      };
    }
    const data = (await resp.json()) as {
      retCode?: number;
      retMsg?: string;
      result?: { list?: Array<{ totalAvailableBalance?: string }> };
    };
    if (data.retCode !== 0) {
      return {
        synced: false,
        mode: 'UNVERIFIED',
        message: `Bybit API error: ${data.retMsg || 'Invalid credentials'}`,
      };
    }
    const bal = Number(data.result?.list?.[0]?.totalAvailableBalance ?? 0);
    return {
      synced: true,
      mode: 'LIVE_EXCHANGE',
      availableBalance: Number(bal.toFixed(2)),
      currency: 'USD',
      message: 'Bybit Unified wallet balance synced via signed v5 API.',
    };
  }

  return {
    synced: false,
    mode: 'UNVERIFIED',
    message: `${providerId} live REST balance sync requires provider-specific OAuth/passphrase configuration.`,
  };
}

export async function dispatchLiveBrokerOrder(params: {
  providerId: string;
  apiKey: string;
  apiSecret: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  stopLoss: number;
}): Promise<{ executed: boolean; exchangeOrderId?: string; nativeStopOrderId?: string; reason?: string }> {
  if (!isLiveTradingEnabled()) {
    return {
      executed: false,
      reason: 'Live trading safety lock is active (LIVE_TRADING_ENABLED=false). Use Demo Sandbox or enable live trading after verification.',
    };
  }

  if (params.providerId === 'binance') {
    const baseUrl =
      process.env.BINANCE_TESTNET === 'true'
        ? 'https://testnet.binance.vision'
        : 'https://api.binance.com';
    const ts = Date.now();
    const binanceSide = params.side === 'LONG' ? 'BUY' : 'SELL';
    const qs = `symbol=${encodeURIComponent(params.symbol)}&side=${binanceSide}&type=MARKET&quantity=${params.quantity}&timestamp=${ts}`;
    const sig = crypto.createHmac('sha256', params.apiSecret).update(qs).digest('hex');
    const resp = await fetch(`${baseUrl}/api/v3/order?${qs}&signature=${sig}`, {
      method: 'POST',
      headers: { 'X-MBX-APIKEY': params.apiKey },
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { executed: false, reason: `Binance order rejected (${resp.status}): ${errText.slice(0, 140)}` };
    }
    const orderData = (await resp.json()) as { orderId?: number | string };

    // Immediately place exchange-native Stop-Loss protection order
    const slSide = params.side === 'LONG' ? 'SELL' : 'BUY';
    const slTs = Date.now();
    const slQs = `symbol=${encodeURIComponent(params.symbol)}&side=${slSide}&type=STOP_LOSS_LIMIT&timeInForce=GTC&quantity=${params.quantity}&price=${params.stopLoss}&stopPrice=${params.stopLoss}&timestamp=${slTs}`;
    const slSig = crypto.createHmac('sha256', params.apiSecret).update(slQs).digest('hex');
    const slResp = await fetch(`${baseUrl}/api/v3/order?${slQs}&signature=${slSig}`, {
      method: 'POST',
      headers: { 'X-MBX-APIKEY': params.apiKey },
    });
    const slData = slResp.ok ? ((await slResp.json()) as { orderId?: number | string }) : null;
    return {
      executed: true,
      exchangeOrderId: String(orderData.orderId ?? ''),
      nativeStopOrderId: slData?.orderId ? String(slData.orderId) : undefined,
      reason: slData?.orderId ? undefined : 'Order filled on exchange, but native Stop-Loss order could not be confirmed.',
    };
  }

  return {
    executed: false,
    reason: `Live execution adapter for ${params.providerId} is unconfigured or read-only. No fake live order executed.`,
  };
}
