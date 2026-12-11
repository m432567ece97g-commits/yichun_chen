export type CalcMode = 'ncav' | 'graham_conservative' | 'custom';
export type NciMode = 'proportional' | 'full' | 'none';
export type MarketFilter = 'all' | 'TWSE' | 'TPEx';
export type TrendPeriod = '1q' | '6m' | '1y' | '3y';

export interface PeriodTrendData {
  pct: number | null;
  spark: number[];
}

export interface StockTrendData {
  available: boolean;
  '1q': PeriodTrendData;
  '6m': PeriodTrendData;
  '1y': PeriodTrendData;
  '3y': PeriodTrendData;
  high_52w?: number | null;
  near_52w_high_pct?: number | null;
}

export interface RankedStockItem {
  rank: number;
  rank_change: number | null;
  code: string;
  name: string;
  market: 'TWSE' | 'TPEx';
  market_label: string;
  industry?: string;
  trade_date: string;
  report_period: string;
  close_price: number;
  change: number;
  change_pct: number;
  volume_lots: number;
  trade_value: number;
  market_cap_yi: number;
  current_assets_k: number;
  non_current_assets_k: number;
  total_assets_k: number;
  current_liabilities_k: number;
  total_liabilities_k: number;
  nci_k: number;
  parent_equity_k: number;
  parent_equity_ratio: number;
  shares_k: number;
  bvps: number;
  pb_ratio: number | null;
  current_ratio: number | null;
  debt_ratio: number | null;
  liquidation_per_share: number;
  liquidation_to_price_pct: number;
  ncav_per_share: number;
  ncav_to_price_pct: number;
  net_net_buy_price: number;
  is_net_net: boolean;
  above_price: boolean;
}

export interface RankingMeta {
  trade_date: string | null;
  report_period: string | null;
  updated_at: string | null;
  total_market_stocks: number;
  twse_count: number;
  tpex_count: number;
  eligible_count: number;
  above_100_count: number;
  net_net_count: number;
  top100_avg_ratio: number;
  top1_ratio: number;
  formula_label: string;
  mode: CalcMode;
  current_rate: number;
  non_current_rate: number;
  nci_mode: NciMode;
}

export interface RankingResponse {
  meta: RankingMeta;
  items: RankedStockItem[];
}

export interface AnnualLiquidationRecord {
  year: string;
  report_date: string;
  year_end_price_date: string | null;
  year_end_price: number | null;
  bvps: number;
  parent_equity_ratio: number;
  ncav_per_share: number;
  ncav_to_price_pct: number | null;
  graham_per_share: number;
  graham_to_price_pct: number | null;
  ncav_yoy_pct: number | null;
}

export interface StockDetailBreakdown {
  available: boolean;
  code: string;
  yahoo_ticker?: string;
  report_date?: string;
  shares?: number;
  cash_and_st_inv?: number;
  receivables?: number;
  inventory?: number;
  other_current_assets?: number;
  net_ppe?: number;
  goodwill_and_intangibles?: number;
  total_liabilities?: number;
  minority_interest?: number;
  parent_equity_ratio?: number;
  graham_granular_per_share?: number | null;
  graham_granular_full_deduct_per_share?: number | null;
  annual_history?: AnnualLiquidationRecord[];
  message?: string;
}
