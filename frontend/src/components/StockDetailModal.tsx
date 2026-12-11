import React, { useEffect, useState } from 'react';
import { CheckCircle2, Info, RefreshCw, Scale, ShieldAlert, TrendingUp, X } from 'lucide-react';
import type { RankedStockItem, StockDetailBreakdown, StockTrendData } from '../types';
import { AnnualHistorySection } from './AnnualHistorySection';
import { TREND_PERIOD_OPTIONS } from './SparklineCell';

interface Props {
  stock: RankedStockItem | null;
  trend?: StockTrendData;
  onClose: () => void;
}

function fmtYiFromK(kVal: number): string {
  const yi = kVal / 1e5; // 千元 -> 億元 (10^3 / 10^8 = 10^-5)
  return `${yi.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 億`;
}

function fmtYiFromTwd(twdVal?: number): string {
  if (twdVal === undefined || twdVal === null || !Number.isFinite(twdVal)) return '—';
  const yi = twdVal / 1e8;
  return `${yi.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 億`;
}

export const StockDetailModal: React.FC<Props> = ({ stock, trend, onClose }) => {
  const [detail, setDetail] = useState<StockDetailBreakdown | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!stock) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    fetch(`/api/stock/${encodeURIComponent(stock.code)}/detail?market=${stock.market}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch(() => {
        if (!cancelled) {
          setDetail({ available: false, code: stock.code, message: '無法載入細部科目資料。' });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [stock]);

  if (!stock) return null;

  const granularRatioPct =
    detail?.available && detail.graham_granular_per_share != null && stock.close_price > 0
      ? (detail.graham_granular_per_share / stock.close_price) * 100
      : null;

  const cashToCurrentPct =
    detail?.available &&
    detail.cash_and_st_inv != null &&
    stock.current_assets_k > 0
      ? (detail.cash_and_st_inv / (stock.current_assets_k * 1000)) * 100
      : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white/95 px-6 py-4 backdrop-blur">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 font-mono text-sm font-bold text-white">
              #{stock.rank}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-base font-bold text-slate-900">{stock.code}</span>
                <span className="text-base font-bold text-slate-800">{stock.name}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    stock.market === 'TWSE'
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-violet-50 text-violet-700'
                  }`}
                >
                  {stock.market_label}
                </span>
                {stock.industry && (
                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                    {stock.industry}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                收盤日 {stock.trade_date} · 財報 {stock.report_period} · 市值 {stock.market_cap_yi} 億
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          {/* Core Price vs Liquidation Comparison */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">最新收盤價</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {stock.close_price.toFixed(2)} 元
              </div>
              <div
                className={`mt-0.5 font-mono text-[11px] font-semibold ${
                  stock.change_pct > 0
                    ? 'text-rose-600'
                    : stock.change_pct < 0
                      ? 'text-emerald-600'
                      : 'text-slate-500'
                }`}
              >
                {stock.change_pct > 0 ? '+' : ''}
                {stock.change_pct.toFixed(2)}% · 量 {stock.volume_lots.toLocaleString()} 張
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="text-[11px] font-semibold text-emerald-800">目前口徑清算價值</div>
              <div className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
                {stock.liquidation_per_share.toFixed(2)} 元
              </div>
              <div className="mt-0.5 font-mono text-[11px] font-bold text-emerald-700">
                佔股價 {stock.liquidation_to_price_pct.toFixed(1)}%
              </div>
            </div>

            <div className="col-span-2 rounded-xl border border-blue-200 bg-blue-50/50 p-3 sm:col-span-1">
              <div className="text-[11px] font-semibold text-blue-800">一般每股淨值</div>
              <div className="mt-1 font-mono text-lg font-bold text-blue-700 tabular-nums">
                {stock.bvps.toFixed(2)} 元
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-blue-700">
                P/B {stock.pb_ratio != null ? `${stock.pb_ratio.toFixed(2)}x` : '—'}
              </div>
            </div>
          </div>

          {/* 4-Period Stock Price Trend Strip */}
          {trend?.available && (
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <TrendingUp className="h-3.5 w-3.5 text-blue-600" />
                歷史股價走勢漲跌幅（含息還原）
              </div>
              <div className="grid grid-cols-4 gap-2">
                {TREND_PERIOD_OPTIONS.map((opt) => {
                  const pct = trend[opt.id]?.pct;
                  const cls =
                    pct == null
                      ? 'text-slate-400'
                      : pct > 0
                        ? 'text-rose-600'
                        : pct < 0
                          ? 'text-emerald-600'
                          : 'text-slate-600';
                  return (
                    <div
                      key={opt.id}
                      className="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2 text-center"
                    >
                      <div className="text-[10px] text-slate-500">{opt.label}</div>
                      <div className={`mt-0.5 font-mono text-xs font-bold tabular-nums ${cls}`}>
                        {pct == null ? '—' : `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`}
                      </div>
                    </div>
                  );
                })}
              </div>
              {trend.near_52w_high_pct != null && (
                <div className="mt-2.5 flex items-center justify-between rounded-xl border border-rose-100 bg-rose-50/50 px-3 py-2 text-xs">
                  <div>
                    <span className="font-semibold text-slate-700">距離 52 週高點動能</span>
                    {trend.high_52w != null && (
                      <span className="ml-2 font-mono text-[11px] text-slate-500">
                        （52週最高 {trend.high_52w.toFixed(2)} 元）
                      </span>
                    )}
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                      trend.near_52w_high_pct >= 90
                        ? 'bg-rose-600 text-white'
                        : trend.near_52w_high_pct >= 80
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {trend.near_52w_high_pct.toFixed(1)}%
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 4-Year Annual Q4 Liquidation History & Year-End Price Chart */}
          {!loading && detail?.annual_history && detail.annual_history.length > 0 && (
            <AnnualHistorySection
              annualHistory={detail.annual_history}
              latestPoint={{
                label: `最新 ${stock.report_period}`,
                price: stock.close_price,
                ncav: stock.ncav_per_share,
                graham: detail.graham_granular_per_share ?? null,
                parentRatio: stock.parent_equity_ratio ?? 1,
              }}
            />
          )}

          {/* Official TWSE/TPEx Balance Sheet Summary */}
          <div className="rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
              <Scale className="h-4 w-4 text-blue-600" />
              <h4 className="text-xs font-bold text-slate-800">
                證交所／櫃買中心官方資產負債表（{stock.report_period}）
              </h4>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {[
                { label: '流動資產', val: fmtYiFromK(stock.current_assets_k), sub: `${(stock.current_assets_k / stock.shares_k).toFixed(2)} 元/股` },
                { label: '非流動資產', val: fmtYiFromK(stock.non_current_assets_k), sub: `${(stock.non_current_assets_k / stock.shares_k).toFixed(2)} 元/股` },
                { label: '減：總負債', val: `−${fmtYiFromK(stock.total_liabilities_k)}`, sub: `負債比 ${stock.debt_ratio != null ? `${(stock.debt_ratio * 100).toFixed(1)}%` : '—'}`, danger: true },
                { label: '母公司業主權益 / 非控制權益', val: `${fmtYiFromK(stock.parent_equity_k)} / ${fmtYiFromK(stock.nci_k)}`, sub: `母公司權益佔比 α = ${((stock.parent_equity_ratio ?? 1) * 100).toFixed(1)}%`, bold: true },
                { label: '歸屬母公司純 NCAV（比例還原後）', val: `${stock.ncav_per_share.toFixed(2)} 元/股`, sub: `佔股價 ${stock.ncav_to_price_pct.toFixed(1)}% · 一般淨值 ${stock.bvps.toFixed(2)} 元`, highlight: true },
              ].map((row) => (
                <div
                  key={row.label}
                  className={`flex items-center justify-between px-4 py-2.5 ${
                    row.highlight ? 'bg-emerald-50/70' : row.bold ? 'bg-slate-50/70' : ''
                  }`}
                >
                  <span className={`font-medium ${row.danger ? 'text-rose-700' : 'text-slate-700'}`}>
                    {row.label}
                  </span>
                  <div className="text-right font-mono tabular-nums">
                    <div
                      className={`font-semibold ${
                        row.highlight
                          ? 'text-emerald-700'
                          : row.danger
                            ? 'text-rose-600'
                            : 'text-slate-900'
                      }`}
                    >
                      {row.val}
                    </div>
                    <div className="text-[10px] text-slate-400">{row.sub}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Granular Yahoo Finance Quality Check (Cash vs Inventory vs AR!) */}
          <div className="rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <h4 className="text-xs font-bold text-slate-800">
                  資產含金量細項拆解（現金 vs 應收 vs 存貨）
                </h4>
              </div>
              {detail?.report_date && (
                <span className="font-mono text-[10px] text-slate-400">
                  Yahoo {detail.report_date}
                </span>
              )}
            </div>

            {loading && (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
                <RefreshCw className="h-4 w-4 animate-spin text-blue-600" />
                正在載入現金／應收／存貨細項財報...
              </div>
            )}

            {!loading && detail && !detail.available && (
              <div className="flex items-start gap-2 p-4 text-xs text-slate-500">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <span>{detail.message}</span>
              </div>
            )}

            {!loading && detail && detail.available && (
              <div className="p-4 space-y-3">
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 text-xs">
                  {[
                    { label: '現金與短期投資 (100%)', val: fmtYiFromTwd(detail.cash_and_st_inv) },
                    { label: '應收帳款 (80% 折算)', val: fmtYiFromTwd(detail.receivables) },
                    { label: '存貨 (50% 折算)', val: fmtYiFromTwd(detail.inventory) },
                    { label: '其他流動資產 (0%)', val: fmtYiFromTwd(detail.other_current_assets) },
                    { label: '不動產廠房設備 Net PPE (15%)', val: fmtYiFromTwd(detail.net_ppe) },
                    { label: '商譽與無形資產 (0%)', val: fmtYiFromTwd(detail.goodwill_and_intangibles) },
                  ].map((r) => (
                    <div key={r.label} className="flex items-center justify-between px-3 py-2">
                      <span className="text-slate-600">{r.label}</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {r.val}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Granular Graham Estimated Result */}
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-amber-900">
                      精算版葛拉漢清算價值（比例歸屬公允值 · α={((detail.parent_equity_ratio ?? stock.parent_equity_ratio ?? 1) * 100).toFixed(1)}%）
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span
                      className={`font-mono text-lg font-bold ${
                        (detail.graham_granular_per_share ?? 0) >= 0
                          ? 'text-emerald-700'
                          : 'text-rose-600'
                      }`}
                    >
                      {detail.graham_granular_per_share != null
                        ? `${detail.graham_granular_per_share.toFixed(2)} 元 / 股`
                        : '—'}
                    </span>
                    {granularRatioPct != null && (
                      <span className="rounded-lg bg-white px-2 py-0.5 font-mono text-xs font-bold text-amber-800 shadow-sm">
                        精算清算佔股價 {granularRatioPct.toFixed(1)}%
                      </span>
                    )}
                  </div>
                  {detail.graham_granular_full_deduct_per_share != null &&
                    (detail.parent_equity_ratio ?? 1) < 0.99 && (
                      <div className="mt-1.5 font-mono text-[11px] text-amber-800/80">
                        對照（極保守全額扣除少數股權）：{detail.graham_granular_full_deduct_per_share.toFixed(2)} 元 / 股
                      </div>
                    )}
                  {cashToCurrentPct != null && (
                    <p className="mt-2 text-[11px] text-amber-800/90">
                      現金與短期投資約佔流動資產{' '}
                      <span className="font-mono font-bold">{Math.min(100, cashToCurrentPct).toFixed(1)}%</span>
                      {cashToCurrentPct >= 50
                        ? '（現金含金量高，流動資產品質較佳）'
                        : '（請留意應收帳款或存貨佔比偏高，營建股常有大量在建房地存貨）'}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-500">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span>
              選股防雷提醒：部分高清算價值比例個股可能為營建股（待售房地列於存貨）、景氣循環股、或連年虧損燒錢公司，建議搭配上方「現金佔比」、成交量與獲利趨勢綜合判讀。
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
