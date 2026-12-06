import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Filter,
  RefreshCw,
  Scale,
  Search,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { High52wCell, SparklineCell, TREND_PERIOD_OPTIONS } from './components/SparklineCell';
import { StockDetailModal } from './components/StockDetailModal';
import type {
  CalcMode,
  MarketFilter,
  NciMode,
  RankedStockItem,
  RankingResponse,
  StockTrendData,
  TrendPeriod,
} from './types';

function formatRatioBadge(pct: number): { cls: string; tag?: string } {
  if (pct >= 150) {
    return {
      cls: 'bg-emerald-600 text-white',
      tag: 'Net-Net',
    };
  }
  if (pct >= 100) {
    return {
      cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
      tag: '破清算價',
    };
  }
  if (pct >= 70) {
    return {
      cls: 'bg-blue-50 text-blue-700 border border-blue-200',
    };
  }
  return {
    cls: 'bg-slate-100 text-slate-700',
  };
}

export default function App() {
  const [mode, setMode] = useState<CalcMode>('ncav');
  const [currentRate, setCurrentRate] = useState(100); // %
  const [nonCurrentRate, setNonCurrentRate] = useState(0); // %
  const [nciMode, setNciMode] = useState<NciMode>('proportional');

  const [market, setMarket] = useState<MarketFilter>('all');
  const [minVolumeLots, setMinVolumeLots] = useState(0);
  const [minPrice, setMinPrice] = useState(0);
  const [minCurrentRatio, setMinCurrentRatio] = useState(0);
  const [minParentRatio, setMinParentRatio] = useState(0);
  const [onlyNetNet, setOnlyNetNet] = useState(false);
  const [search, setSearch] = useState('');

  const [data, setData] = useState<RankingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedStock, setSelectedStock] = useState<RankedStockItem | null>(null);
  const [mobileUrl, setMobileUrl] = useState<string | null>(null);
  const [showMobileTip, setShowMobileTip] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [trendPeriod, setTrendPeriod] = useState<TrendPeriod>('1y');
  const [onlyStrongMomentum, setOnlyStrongMomentum] = useState(false);
  const [trendsMap, setTrendsMap] = useState<Record<string, StockTrendData>>({});
  const [trendsLoading, setTrendsLoading] = useState(false);
  const trendsRef = useRef<Record<string, StockTrendData>>({});
  trendsRef.current = trendsMap;

  useEffect(() => {
    const isLocalHost =
      window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
    if (!isLocalHost) return;
    fetch('/api/network-info')
      .then((r) => r.json())
      .then((info) => {
        if (info?.mobile_url) setMobileUrl(info.mobile_url);
      })
      .catch(() => {});
  }, []);

  const queryParams = useMemo(() => {
    const p = new URLSearchParams();
    p.set('mode', mode);
    p.set('current_rate', String(currentRate / 100));
    p.set('non_current_rate', String(nonCurrentRate / 100));
    p.set('nci_mode', nciMode);
    p.set('market', market);
    p.set('min_volume_lots', String(minVolumeLots));
    p.set('min_price', String(minPrice));
    p.set('min_current_ratio', String(minCurrentRatio));
    p.set('min_parent_ratio', String(minParentRatio));
    p.set('only_net_net', String(onlyNetNet));
    if (search.trim()) p.set('search', search.trim());
    p.set('limit', '100');
    return p.toString();
  }, [
    mode,
    currentRate,
    nonCurrentRate,
    nciMode,
    market,
    minVolumeLots,
    minPrice,
    minCurrentRatio,
    minParentRatio,
    onlyNetNet,
    search,
  ]);

  const loadRanking = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/ranking?${queryParams}`, { signal });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail || '載入排行失敗');
      setData(json);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : '載入排行失敗');
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  useEffect(() => {
    const controller = new AbortController();
    const delay = search.trim() ? 350 : 120;
    const timer = setTimeout(() => {
      loadRanking(controller.signal);
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [loadRanking, search]);

  const handleForceRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch('/api/refresh', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail || '更新失敗');
      setTrendsMap({});
      await loadRanking();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新全市場資料失敗');
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportCsv = () => {
    window.open(`/api/export/csv?${queryParams}`, '_blank');
  };

  const meta = data?.meta;
  const items = data?.items ?? [];
  const displayedItems = useMemo(() => {
    if (!onlyStrongMomentum) return items;
    return items.filter((it) => {
      const pct = trendsMap[it.code]?.near_52w_high_pct;
      return pct !== null && pct !== undefined && pct >= 85;
    });
  }, [items, onlyStrongMomentum, trendsMap]);
  const maxBarRatio = Math.max(200, displayedItems[0]?.liquidation_to_price_pct ?? items[0]?.liquidation_to_price_pct ?? 200);

  // Progressively load 1Q/6M/1Y/3Y price trends in fast chunks of 25 without overlapping races
  useEffect(() => {
    if (!items.length) return;
    const missing = items.filter((it) => !trendsRef.current[it.code]?.available);
    if (!missing.length) return;

    const controller = new AbortController();
    let cancelled = false;

    const timer = setTimeout(async () => {
      if (cancelled) return;
      setTrendsLoading(true);
      try {
        for (let i = 0; i < missing.length; i += 25) {
          if (cancelled) break;
          const chunk = missing.slice(i, i + 25).map((it) => ({
            code: it.code,
            market: it.market,
          }));
          const res = await fetch('/api/trends/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: chunk }),
            signal: controller.signal,
          });
          if (!res.ok) continue;
          const json = await res.json();
          if (!cancelled && json?.trends) {
            setTrendsMap((prev) => {
              const next = { ...prev };
              for (const [code, val] of Object.entries(json.trends as Record<string, StockTrendData>)) {
                // Only permanently keep valid trends; keep fallback visible if truly unavailable
                if (val?.available || !next[code]?.available) {
                  next[code] = val;
                }
              }
              return next;
            });
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      } finally {
        if (!cancelled) setTrendsLoading(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [items]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm shadow-emerald-600/25">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900">
                  全台股清算價值 Top 100 排行榜
                </h1>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  每日 14:35 自動更新
                </span>
              </div>
              <p className="text-xs text-slate-500">
                全市場即時掃描證交所 (TWSE) ＋ 櫃買中心 (TPEx) 一般產業個股 · 依「清算價值 ÷ 股價」比例排序
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {meta?.updated_at && (
              <div className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600 xl:flex">
                <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                <span>
                  收盤 <strong className="font-mono text-slate-800">{meta.trade_date}</strong> · 財報{' '}
                  <strong className="font-mono text-slate-800">{meta.report_period}</strong> · 更新於{' '}
                  <span className="font-mono">{meta.updated_at.slice(5, 16)}</span>
                </span>
              </div>
            )}

            {mobileUrl && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowMobileTip((v) => !v)}
                  className="flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  手機連線
                </button>
                {showMobileTip && (
                  <div className="absolute right-0 z-30 mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-xl">
                    <div className="font-bold text-slate-900">iPhone 同 Wi-Fi 直連網址</div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      確認 iPhone 與這台 Mac 連在同一個 Wi-Fi，用 Safari 開啟下方網址：
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2">
                      <span className="truncate font-mono text-xs font-bold text-blue-700">
                        {mobileUrl}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(mobileUrl);
                          setCopiedUrl(true);
                          setTimeout(() => setCopiedUrl(false), 1800);
                        }}
                        className="shrink-0 rounded-lg bg-white p-1.5 text-slate-600 shadow-sm hover:text-blue-600"
                        title="複製網址"
                      >
                        {copiedUrl ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
                      小技巧：在 iPhone Safari 點底部「分享 ↑」→「加入主畫面」，就能像原生 App 一鍵開啟！
                    </p>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!items.length}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              匯出 Excel (CSV)
            </button>

            <button
              type="button"
              onClick={handleForceRefresh}
              disabled={refreshing}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-emerald-700 disabled:bg-slate-400"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? '正在掃描全台股...' : '立即更新全市場'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1480px] space-y-4 px-4 py-5 sm:px-6">
        {error && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div>
              <div className="font-semibold">資料載入錯誤</div>
              <p className="mt-0.5 text-rose-700">{error}</p>
            </div>
          </div>
        )}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-medium text-slate-500">已掃描台股家數（排除金融/ETF）</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {meta ? `${meta.total_market_stocks.toLocaleString()} 檔` : '—'}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {meta
                ? `上市 ${meta.twse_count} 檔 · 上櫃 ${meta.tpex_count} 檔 · 符合篩選 ${meta.eligible_count} 檔`
                : '證交所＋櫃買中心官方資料'}
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-4 shadow-sm">
            <div className="text-xs font-semibold text-emerald-800">清算價值高於股價（≥ 100%）</div>
            <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
              {meta ? `${meta.above_100_count} 檔` : '—'}
            </div>
            <div className="mt-1 text-[11px] text-slate-600">
              代表目前市值低於其靜態清算價值
            </div>
          </div>

          <div className="rounded-2xl border border-amber-200/90 bg-amber-50/40 p-4 shadow-sm">
            <div className="flex items-center gap-1 text-xs font-semibold text-amber-800">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              葛拉漢 Net-Net 買點（≥ 150%）
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
              {meta ? `${meta.net_net_count} 檔` : '—'}
            </div>
            <div className="mt-1 text-[11px] text-slate-600">
              股價 ≤ 2/3 清算價值（極深安全邊際）
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-medium text-slate-500">Top 100 平均清算佔股價比例</div>
            <div className="mt-1 font-mono text-2xl font-bold text-blue-700 tabular-nums">
              {meta ? `${meta.top100_avg_ratio.toFixed(1)}%` : '—'}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {meta ? `目前榜首最高達 ${meta.top1_ratio.toFixed(1)}%` : '即時動態重算排序'}
            </div>
          </div>
        </div>

        {/* Formula & Filter Control Panel */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3.5">
          {/* Row 1: Calculation Mode */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Scale className="h-4 w-4 text-emerald-600" />
                清算口徑：
              </span>
              {[
                { id: 'ncav' as const, label: '葛拉漢標準 NCAV（流動100% / 非流動0%）' },
                { id: 'graham_conservative' as const, label: '折價清算（流動80% / 非流動15%）' },
                { id: 'custom' as const, label: '自訂折價比例' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setMode(opt.id);
                    if (opt.id === 'ncav') {
                      setCurrentRate(100);
                      setNonCurrentRate(0);
                    } else if (opt.id === 'graham_conservative') {
                      setCurrentRate(80);
                      setNonCurrentRate(15);
                    }
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    mode === opt.id
                      ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-semibold text-slate-600">少數股權：</span>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-0.5">
                {[
                  { id: 'proportional' as const, label: '比例歸屬 (公允)' },
                  { id: 'full' as const, label: '全額扣除 (極保守)' },
                  { id: 'none' as const, label: '不扣除' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setNciMode(opt.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      nciMode === opt.id
                        ? 'bg-white text-emerald-700 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Optional Custom Sliders */}
          {mode === 'custom' && (
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-emerald-100 bg-emerald-50/50 p-3.5 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1 font-semibold text-emerald-900">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    流動資產認列比例
                  </span>
                  <span className="font-mono font-bold text-emerald-700">{currentRate}%</span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={100}
                  step={5}
                  value={currentRate}
                  onChange={(e) => setCurrentRate(Number(e.target.value))}
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-emerald-600"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-emerald-900">非流動資產認列比例（廠房/土地等）</span>
                  <span className="font-mono font-bold text-emerald-700">{nonCurrentRate}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={5}
                  value={nonCurrentRate}
                  onChange={(e) => setNonCurrentRate(Number(e.target.value))}
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-emerald-600"
                />
              </div>
            </div>
          )}

          {/* Row 2: Market & Quality Filters + Search */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 text-xs font-semibold text-slate-600">
                <Filter className="h-3.5 w-3.5" />
                篩選：
              </span>

              {/* Market */}
              <select
                value={market}
                onChange={(e) => setMarket(e.target.value as MarketFilter)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:bg-white focus:outline-none"
              >
                <option value="all">全部市場（上市＋上櫃）</option>
                <option value="TWSE">僅上市 (TWSE)</option>
                <option value="TPEx">僅上櫃 (TPEx)</option>
              </select>

              {/* Min Volume */}
              <select
                value={minVolumeLots}
                onChange={(e) => setMinVolumeLots(Number(e.target.value))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:bg-white focus:outline-none"
              >
                <option value={0}>成交量：不限</option>
                <option value={50}>成交量 ≥ 50 張</option>
                <option value={100}>成交量 ≥ 100 張</option>
                <option value={500}>成交量 ≥ 500 張</option>
              </select>

              {/* Min Price */}
              <select
                value={minPrice}
                onChange={(e) => setMinPrice(Number(e.target.value))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:bg-white focus:outline-none"
              >
                <option value={0}>股價：不限</option>
                <option value={5}>股價 ≥ 5 元</option>
                <option value={10}>股價 ≥ 10 元</option>
              </select>

              {/* Quick Safety Toggles */}
              <button
                type="button"
                onClick={() => setMinCurrentRatio((v) => (v >= 2 ? 0 : 2))}
                className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                  minCurrentRatio >= 2
                    ? 'border-blue-500 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                流動比率 ≥ 200%
              </button>

              <button
                type="button"
                onClick={() => setMinParentRatio((v) => (v >= 0.9 ? 0 : 0.9))}
                className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                  minParentRatio >= 0.9
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
                title="過濾掉非控制權益（少數股權）超過 10% 的複雜控股集團"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                純粹結構 (母公司佔比≥90%)
              </button>

              <button
                type="button"
                onClick={() => setOnlyNetNet((v) => !v)}
                className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                  onlyNetNet
                    ? 'border-amber-500 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                只看 Net-Net (≥150%)
              </button>
            </div>

            {/* Search across full market */}
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜尋代號、名稱或產業別（如 半導體）"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              />
            </div>
          </div>
        </div>

        {/* Main Top 100 Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
            <div className="text-xs text-slate-600">
              目前口徑：<span className="font-semibold text-slate-800">{meta?.formula_label || '載入中...'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                <TrendingUp className="h-3.5 w-3.5 text-rose-500" />
                股價走勢區間：
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
                {TREND_PERIOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTrendPeriod(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      trendPeriod === opt.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setOnlyStrongMomentum((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  onlyStrongMomentum
                    ? 'border-rose-500 bg-rose-50 text-rose-700'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
                title="只顯示目前收盤價在近 52 週最高價 85% 以上的強動能標的"
              >
                只看 52W 強動能 (≥85%)
              </button>
              <span className="hidden text-[11px] text-slate-400 xl:inline">
                點擊任一列查看財報拆解
              </span>
            </div>
          </div>

          {loading && !data ? (
            <div className="flex h-80 flex-col items-center justify-center text-center">
              <RefreshCw className="h-8 w-8 animate-spin text-emerald-600" />
              <p className="mt-3 text-sm font-semibold text-slate-800">
                正在掃描全台股上市＋上櫃最新收盤價與官方季報...
              </p>
              <p className="mt-1 text-xs text-slate-500">約需 2～4 秒即完成全市場 1,800+ 檔排行</p>
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">
              沒有符合目前篩選條件的台股標的，請放寬篩選條件再試。
            </div>
          ) : (
            <>
              {/* Mobile iPhone Card View (md:hidden) */}
              <div className={`divide-y divide-slate-100 md:hidden ${loading ? 'opacity-60' : 'opacity-100'}`}>
                {displayedItems.map((row) => {
                  const badge = formatRatioBadge(row.liquidation_to_price_pct);
                  const barWidth = Math.max(
                    0,
                    Math.min(100, (row.liquidation_to_price_pct / maxBarRatio) * 100),
                  );
                  return (
                    <div
                      key={`m-${row.code}`}
                      onClick={() => setSelectedStock(row)}
                      className="active:bg-emerald-50/70 p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex h-6 min-w-[26px] items-center justify-center rounded-lg px-1.5 font-mono text-xs font-bold ${
                              row.rank === 1
                                ? 'bg-amber-400 text-amber-950'
                                : row.rank === 2
                                  ? 'bg-slate-300 text-slate-800'
                                  : row.rank === 3
                                    ? 'bg-amber-700/80 text-white'
                                    : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {row.rank}
                          </span>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-sm font-bold text-slate-900">
                                {row.code}
                              </span>
                              <span className="text-sm font-bold text-slate-800">{row.name}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  row.market === 'TWSE'
                                    ? 'bg-blue-50 text-blue-700'
                                    : 'bg-violet-50 text-violet-700'
                                }`}
                              >
                                {row.market_label}
                              </span>
                            </div>
                            {row.industry && (
                              <div className="mt-0.5 flex items-center gap-1.5">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  {row.industry}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  {row.report_period}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          {badge.tag && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              {badge.tag}
                            </span>
                          )}
                          <span
                            className={`rounded-lg px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${badge.cls}`}
                          >
                            {row.liquidation_to_price_pct.toFixed(1)}%
                          </span>
                        </div>
                      </div>

                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          style={{ width: `${barWidth}%` }}
                          className={`h-full rounded-full ${
                            row.liquidation_to_price_pct >= 150
                              ? 'bg-emerald-600'
                              : row.liquidation_to_price_pct >= 100
                                ? 'bg-emerald-400'
                                : 'bg-blue-400'
                          }`}
                        />
                      </div>

                      <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[11px]">
                        <div>
                          <div className="text-slate-400">清算價值</div>
                          <div className="font-mono font-bold text-emerald-700 tabular-nums">
                            {row.liquidation_per_share.toFixed(2)} 元
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">最新收盤</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {row.close_price.toFixed(2)} 元
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-slate-400">淨值 / 成交量</div>
                          <div className="font-mono text-slate-700 tabular-nums">
                            {row.bvps.toFixed(1)} · {Math.round(row.volume_lots).toLocaleString()}張
                          </div>
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2 px-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-400">52W高點</span>
                          <High52wCell
                            trend={trendsMap[row.code]}
                            loading={trendsLoading}
                            compact
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-400">
                            {TREND_PERIOD_OPTIONS.find((o) => o.id === trendPeriod)?.short}
                          </span>
                          <SparklineCell
                            trend={trendsMap[row.code]}
                            period={trendPeriod}
                            loading={trendsLoading}
                            compact
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View (hidden md:block) */}
              <div className={`hidden overflow-x-auto transition-opacity md:block ${loading ? 'opacity-60' : 'opacity-100'}`}>
              <table className="w-full min-w-[1260px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/90 text-slate-600">
                    <th className="w-20 px-4 py-3 text-center font-semibold">排名</th>
                    <th className="px-4 py-3 font-semibold">代號 / 名稱</th>
                    <th className="w-48 px-4 py-3 text-right font-semibold text-emerald-800">
                      清算價值佔股價 (%)
                    </th>
                    <th className="px-3 py-3 text-right font-semibold">每股清算價值</th>
                    <th className="px-3 py-3 text-right font-semibold">最新收盤價</th>
                    <th className="w-32 px-3 py-3 text-right font-semibold text-rose-700" title="最新收盤價 ÷ 近 52 週最高價，越接近 100% 動能越強">
                      <div>52週高點動能</div>
                      <div className="text-[10px] font-normal text-slate-400">越近100%越強</div>
                    </th>
                    <th className="w-40 px-3 py-3 text-right font-semibold">
                      <div className="flex flex-col items-end gap-1">
                        <span>股價走勢</span>
                        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[10px]">
                          {TREND_PERIOD_OPTIONS.map((opt) => (
                            <button
                              key={`th-${opt.id}`}
                              type="button"
                              onClick={() => setTrendPeriod(opt.id)}
                              className={`rounded px-1.5 py-0.5 font-semibold transition ${
                                trendPeriod === opt.id
                                  ? 'bg-slate-900 text-white'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {opt.short}
                            </button>
                          ))}
                        </div>
                      </div>
                    </th>
                    <th className="px-3 py-3 text-right font-semibold">一般淨值 / P/B</th>
                    <th className="px-3 py-3 text-right font-semibold">流動比率 / 負債比</th>
                    <th className="px-3 py-3 text-right font-semibold">成交量 / 市值</th>
                    <th className="px-4 py-3 text-right font-semibold">細項</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayedItems.map((row) => {
                    const badge = formatRatioBadge(row.liquidation_to_price_pct);
                    const barWidth = Math.max(
                      0,
                      Math.min(100, (row.liquidation_to_price_pct / maxBarRatio) * 100),
                    );
                    return (
                      <tr
                        key={row.code}
                        onClick={() => setSelectedStock(row)}
                        className="cursor-pointer transition hover:bg-emerald-50/40"
                      >
                        <td className="px-4 py-3 text-center">
                          <div className="flex flex-col items-center">
                            <span
                              className={`inline-flex h-6 min-w-[28px] items-center justify-center rounded-lg px-1.5 font-mono text-xs font-bold ${
                                row.rank === 1
                                  ? 'bg-amber-400 text-amber-950'
                                  : row.rank === 2
                                    ? 'bg-slate-300 text-slate-800'
                                    : row.rank === 3
                                      ? 'bg-amber-700/80 text-white'
                                      : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {row.rank}
                            </span>
                            {row.rank_change != null && row.rank_change !== 0 && (
                              <span
                                className={`mt-0.5 flex items-center font-mono text-[10px] font-semibold ${
                                  row.rank_change > 0 ? 'text-rose-600' : 'text-emerald-600'
                                }`}
                              >
                                {row.rank_change > 0 ? (
                                  <ArrowUpRight className="h-3 w-3" />
                                ) : (
                                  <ArrowDownRight className="h-3 w-3" />
                                )}
                                {Math.abs(row.rank_change)}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900">
                              {row.code}
                            </span>
                            <span className="font-semibold text-slate-800">{row.name}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                row.market === 'TWSE'
                                  ? 'bg-blue-50 text-blue-700'
                                  : 'bg-violet-50 text-violet-700'
                              }`}
                            >
                              {row.market_label}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                            {row.industry && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                                {row.industry}
                              </span>
                            )}
                            <span>
                              財報 {row.report_period} · 2/3 買點 {row.net_net_buy_price.toFixed(1)} 元
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {badge.tag && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                {badge.tag}
                              </span>
                            )}
                            <span
                              className={`rounded-lg px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${badge.cls}`}
                            >
                              {row.liquidation_to_price_pct.toFixed(1)}%
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              style={{ width: `${barWidth}%` }}
                              className={`h-full rounded-full ${
                                row.liquidation_to_price_pct >= 150
                                  ? 'bg-emerald-600'
                                  : row.liquidation_to_price_pct >= 100
                                    ? 'bg-emerald-400'
                                    : 'bg-blue-400'
                              }`}
                            />
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div className="font-bold text-emerald-700">
                            {row.liquidation_per_share.toFixed(2)} 元
                          </div>
                          <div className="text-[10px] text-slate-400">
                            NCAV {row.ncav_per_share.toFixed(2)}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div className="font-semibold text-slate-900">
                            {row.close_price.toFixed(2)} 元
                          </div>
                          <div
                            className={`text-[10px] font-semibold ${
                              row.change_pct > 0
                                ? 'text-rose-600'
                                : row.change_pct < 0
                                  ? 'text-emerald-600'
                                  : 'text-slate-400'
                            }`}
                          >
                            {row.change_pct > 0 ? '+' : ''}
                            {row.change_pct.toFixed(2)}%
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right">
                          <High52wCell
                            trend={trendsMap[row.code]}
                            loading={trendsLoading}
                          />
                        </td>

                        <td className="px-3 py-3 text-right">
                          <SparklineCell
                            trend={trendsMap[row.code]}
                            period={trendPeriod}
                            loading={trendsLoading}
                          />
                        </td>

                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div className="text-slate-800">{row.bvps.toFixed(2)} 元</div>
                          <div className="text-[10px] text-slate-400">
                            P/B {row.pb_ratio != null ? `${row.pb_ratio.toFixed(2)}x` : '—'}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div
                            className={`font-semibold ${
                              (row.current_ratio ?? 0) >= 2 ? 'text-blue-700' : 'text-slate-700'
                            }`}
                          >
                            {row.current_ratio != null
                              ? `${(row.current_ratio * 100).toFixed(0)}%`
                              : '—'}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            負債 {row.debt_ratio != null ? `${(row.debt_ratio * 100).toFixed(1)}%` : '—'}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div className="text-slate-700">
                            {Math.round(row.volume_lots).toLocaleString()} 張
                          </div>
                          <div className="text-[10px] text-slate-400">
                            市值 {row.market_cap_yi.toFixed(1)} 億
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedStock(row);
                            }}
                            className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
                          >
                            拆解
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      </main>

      <StockDetailModal
        stock={selectedStock}
        trend={selectedStock ? trendsMap[selectedStock.code] : undefined}
        onClose={() => setSelectedStock(null)}
      />
    </div>
  );
}
