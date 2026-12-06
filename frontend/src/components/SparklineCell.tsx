import React from 'react';
import type { StockTrendData, TrendPeriod } from '../types';

interface Props {
  trend?: StockTrendData;
  period: TrendPeriod;
  loading?: boolean;
  compact?: boolean;
}

export const TREND_PERIOD_OPTIONS: { id: TrendPeriod; label: string; short: string }[] = [
  { id: '1q', label: '近 1 季', short: '1季' },
  { id: '6m', label: '近半年', short: '半年' },
  { id: '1y', label: '近 1 年', short: '1年' },
  { id: '3y', label: '近 3 年', short: '3年' },
];

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

export const SparklineCell: React.FC<Props> = ({ trend, period, loading, compact = false }) => {
  if (!trend) {
    if (loading) {
      return (
        <div className="flex items-center justify-end gap-2">
          <div className="h-5 w-16 animate-pulse rounded bg-slate-100" />
          <div className="h-4 w-11 animate-pulse rounded bg-slate-100" />
        </div>
      );
    }
    return <span className="font-mono text-xs text-slate-300">—</span>;
  }

  const slot = trend[period];
  const pct = slot?.pct;
  const spark = slot?.spark || [];

  const tooltipText = [
    `近1季：${fmtPct(trend['1q']?.pct)}`,
    `近半年：${fmtPct(trend['6m']?.pct)}`,
    `近1年：${fmtPct(trend['1y']?.pct)}`,
    `近3年：${fmtPct(trend['3y']?.pct)}`,
  ].join(' ｜ ');

  if (pct === null || pct === undefined || spark.length < 2) {
    return (
      <span className="font-mono text-[11px] text-slate-400" title={tooltipText}>
        資料不足
      </span>
    );
  }

  // 台股習慣：紅漲綠跌
  const isUp = pct > 0.05;
  const isDown = pct < -0.05;
  const stroke = isUp ? '#e11d48' : isDown ? '#059669' : '#64748b';
  const fill = isUp ? 'rgba(225, 29, 72, 0.12)' : isDown ? 'rgba(5, 150, 105, 0.12)' : 'rgba(100, 116, 139, 0.1)';
  const textCls = isUp ? 'text-rose-600' : isDown ? 'text-emerald-600' : 'text-slate-600';

  const w = compact ? 60 : 74;
  const h = compact ? 22 : 26;
  const pad = 2;

  const min = Math.min(...spark);
  const max = Math.max(...spark);
  const span = max - min || 1;

  const coords = spark.map((v, i) => {
    const x = pad + (i / (spark.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return [x, y] as const;
  });

  const linePath = coords
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1][0].toFixed(1)},${h} L${coords[0][0].toFixed(1)},${h} Z`;

  return (
    <div className="flex items-center justify-end gap-2" title={tooltipText}>
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        className="shrink-0 overflow-visible"
        aria-hidden="true"
      >
        <path d={areaPath} fill={fill} />
        <path
          d={linePath}
          fill="none"
          stroke={stroke}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className={`min-w-[50px] text-right font-mono text-xs font-bold tabular-nums ${textCls}`}>
        {fmtPct(pct)}
      </span>
    </div>
  );
};

interface High52wProps {
  trend?: StockTrendData;
  loading?: boolean;
  compact?: boolean;
}

export const High52wCell: React.FC<High52wProps> = ({ trend, loading, compact = false }) => {
  if (!trend) {
    if (loading) {
      return (
        <div className="flex flex-col items-end gap-1">
          <div className="h-4 w-12 animate-pulse rounded bg-slate-100" />
          <div className="h-1.5 w-16 animate-pulse rounded bg-slate-100" />
        </div>
      );
    }
    return <span className="font-mono text-xs text-slate-300">—</span>;
  }

  const pct = trend.near_52w_high_pct;
  const high52w = trend.high_52w;

  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return <span className="font-mono text-[11px] text-slate-400">—</span>;
  }

  // 越接近 100% 動能越強（台股強勢採暖紅／橘色系）
  const badgeCls =
    pct >= 90
      ? 'bg-rose-600 text-white'
      : pct >= 80
        ? 'bg-amber-100 text-amber-800 border border-amber-200'
        : 'bg-slate-100 text-slate-600';

  const barCls =
    pct >= 90
      ? 'bg-rose-500'
      : pct >= 80
        ? 'bg-amber-400'
        : 'bg-slate-400';

  const tip =
    high52w != null
      ? `最新收盤價為近 52 週最高價 (${high52w.toFixed(2)} 元) 的 ${pct.toFixed(1)}%（越接近 100% 動能越強）`
      : `距離近 52 週高點 ${pct.toFixed(1)}%`;

  if (compact) {
    return (
      <div className="flex items-center gap-1.5" title={tip}>
        <span className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${badgeCls}`}>
          {pct.toFixed(1)}%
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end" title={tip}>
      <div className="flex items-center gap-1">
        {pct >= 95 && (
          <span className="rounded bg-rose-50 px-1 py-0.5 text-[9px] font-bold text-rose-600">
            創高區
          </span>
        )}
        <span className={`rounded-md px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums ${badgeCls}`}>
          {pct.toFixed(1)}%
        </span>
      </div>
      <div className="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
        <div
          style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
          className={`h-full rounded-full ${barCls}`}
        />
      </div>
      {high52w != null && (
        <div className="mt-0.5 font-mono text-[10px] text-slate-400">
          52W高 {high52w.toFixed(1)}
        </div>
      )}
    </div>
  );
};
