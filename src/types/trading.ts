export type DataSourceStatus = 'LIVE' | 'DELAYED' | 'SIMULATED' | 'UNAVAILABLE';

export type AssetCategory =
  | 'INDIAN_STOCK'
  | 'INDIAN_FO'
  | 'GLOBAL_STOCK'
  | 'ETF'
  | 'CRYPTO'
  | 'FOREX'
  | 'COMMODITY'
  | 'INDEX';

export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';

export interface Instrument {
  symbol: string;
  providerSymbol: string;
  name: string;
  exchange: string;
  category: AssetCategory;
  currency: 'INR' | 'USD';
  price: number;
  changePct24h: number;
  volume24h: number;
  tickSize: number;
  minQty: number;
  maxExchangeLeverage: number;
  dataSourceStatus: DataSourceStatus;
}

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface IndicatorSeries {
  ema20: Array<{ time: number; value: number }>;
  ema50: Array<{ time: number; value: number }>;
  ema200: Array<{ time: number; value: number }>;
  sma20: Array<{ time: number; value: number }>;
  rsi14: Array<{ time: number; value: number }>;
  macd: Array<{ time: number; macd: number; signal: number; histogram: number }>;
  bollinger: Array<{ time: number; upper: number; middle: number; lower: number }>;
  atr14: Array<{ time: number; value: number }>;
  supertrend: Array<{ time: number; value: number; trend: 'UP' | 'DOWN' }>;
  vwap: Array<{ time: number; value: number }>;
}

export type SignalDecision = 'LONG' | 'SHORT' | 'WAIT';

export interface ChartAnalysisResult {
  symbol: string;
  timeframe: Timeframe;
  decision: SignalDecision;
  signalStrength: number; // 0-100 rule-based technical alignment score
  confidenceMethod: string;
  currentPrice: number;
  entryRange: [number, number];
  stopLoss: number;
  stopLossReason: string;
  targets: number[];
  targetReasons: string[];
  riskRewardRatio: number;
  suggestedLeverage: number;
  reasonsFor: string[];
  reasonsAgainst: string[];
  marketConditions: string;
  invalidatingConditions: string;
  candlestickPattern: string;
  trendDirection: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
  breakoutState: 'BREAKOUT_UP' | 'BREAKOUT_DOWN' | 'FALSE_BREAKOUT' | 'CONSOLIDATION';
  volatilityState: 'LOW' | 'MODERATE' | 'HIGH';
  supportLevels: number[];
  resistanceLevels: number[];
  summarySimpleEn: string;
  summarySimpleHi: string;
  dataSourceStatus: DataSourceStatus;
  analyzedAt: string;
  aiNarrative?: string;
}

export type BrokerStatus = 'CONNECTED' | 'DISCONNECTED' | 'UNCONFIGURED' | 'ERROR';

export interface BrokerProviderMeta {
  id: string;
  name: string;
  region: 'INDIA' | 'GLOBAL';
  type: 'BROKER' | 'CRYPTO_EXCHANGE' | 'DEMO';
  authMethod: 'OAUTH' | 'API_KEY_SECRET' | 'SANDBOX';
  supportedMarkets: AssetCategory[];
  maxLeverage: number;
  supportsNativeStopLoss: boolean;
  integrationStatus: 'AVAILABLE' | 'UNCONFIGURED';
  setupHint: string;
}

export interface ConnectedAccount {
  id: string;
  providerId: string;
  providerName: string;
  category: 'BROKER' | 'CRYPTO_EXCHANGE' | 'DEMO';
  accountLabel: string;
  status: BrokerStatus;
  isDemo: boolean;
  currency: 'INR' | 'USD';
  availableBalance: number;
  marginUsed: number;
  marginAvailable: number;
  realizedPnl: number;
  unrealizedPnl: number;
  maxLeverage: number;
  supportedMarkets: AssetCategory[];
  supportsNativeStopLoss: boolean;
  adapterMode?: string;
  lastSyncError?: string | null;
  lastSyncedAt: string;
}

export type LeveragePolicy = 'MAX_AVAILABLE' | 'AI_SELECTED' | 'USER_MAX';

export interface RiskSettings {
  maxRiskPerTradePct: number;
  maxDailyLossPct: number;
  maxOpenPositions: number;
  maxExposurePct: number;
  maxMarginUtilizationPct: number;
  maxConsecutiveLosses: number;
  maxSlippagePct: number;
  duplicateCooldownSec: number;
  killSwitchActive: boolean;
}

export interface RiskCheckItem {
  rule: string;
  passed: boolean;
  detail: string;
}

export interface OrderValidationInput {
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit?: number;
  requestedLeverage: number;
  accountBalance: number;
  accountMarginUsed: number;
  accountMaxLeverage: number;
  instrumentMaxLeverage: number;
  leveragePolicy: LeveragePolicy;
  userMaxLeverage: number;
  tickSize: number;
  openPositionsCount: number;
  todayRealizedPnl: number;
  consecutiveLosses: number;
  totalOpenNotional: number;
  recentSameOrdersCount: number;
  riskSettings: RiskSettings;
  marketMarkPrice?: number;
  supportsNativeStopLoss?: boolean;
  isDemoAccount?: boolean;
}

export interface OrderValidationResult {
  approved: boolean;
  checks: RiskCheckItem[];
  rejections: string[];
  effectiveLeverage: number;
  estimatedNotional: number;
  estimatedMargin: number;
  estimatedFee: number;
  estimatedMaxLoss: number;
  riskPctOfBalance: number;
  liquidationPrice: number;
}

export interface OrderRecord {
  id: string;
  accountId: string;
  accountLabel: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  quantity: number;
  leverage: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  status: 'FILLED' | 'REJECTED' | 'PENDING' | 'CANCELLED';
  fee: number;
  marginUsed: number;
  source: 'MANUAL' | 'AUTO';
  stopLossProtectionStatus: 'EXCHANGE_CONFIRMED' | 'SIMULATED_PROTECTED' | 'UNSUPPORTED_MANUAL';
  rejectionReason?: string;
  createdAt: string;
}

export interface PositionRecord {
  id: string;
  accountId: string;
  accountLabel: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  markPrice: number;
  leverage: number;
  stopLoss: number;
  takeProfit: number;
  liquidationPrice: number;
  unrealizedPnl: number;
  realizedPnl: number;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  closedAt?: string;
}

export interface AutoModeConfig {
  enabled: boolean;
  accountId: string;
  targetTradesPerDay: number;
  maxTradesPerDay: number;
  minSetupQuality: number;
  maxDailyLossPct: number;
  maxRiskPerTradePct: number;
  maxExposurePct: number;
  leveragePolicy: LeveragePolicy;
  userMaxLeverage: number;
  allowedMarkets: AssetCategory[];
  tradingHours: string;
  killSwitchActive: boolean;
}

export interface AutoModeLog {
  id: string;
  symbol: string;
  signal: SignalDecision;
  signalStrength: number;
  action: 'EXECUTED' | 'SKIPPED' | 'REJECTED' | 'STOPPED';
  reason: string;
  createdAt: string;
}

export interface DailyReport {
  date: string;
  accountLabel: string;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  openPositions: number;
  grossPnl: number;
  fees: number;
  fundingCosts: number;
  netRealizedPnl: number;
  unrealizedPnl: number;
  winRatePct: number;
  averageProfit: number;
  averageLoss: number;
  largestLoss: number;
  stopLossEvents: number;
  skippedSignalsCount: number;
  skippedReasons: Array<{ symbol: string; reason: string; time: string }>;
}

export interface NotificationItem {
  id: string;
  category: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}
