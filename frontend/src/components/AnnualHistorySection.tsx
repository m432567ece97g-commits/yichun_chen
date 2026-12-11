import React from 'react';
import { History, TrendingDown, TrendingUp } from 'lucide-react';
import type { AnnualLiquidationRecord } from '../types';

interface Props {
  annualHistory: AnnualLiquidationRecord[];
  latestPoint?: {
    label: string;
    price: number;
    ncav: number;
    graham: number | null;
    parentRatio: number;
  };
}

export const AnnualHistorySection: React.FC<Props> = ({ annualHistory, latestPoint }) => {
  if (!annualHistory || annualHistory.length === 0) {
    return null;
  }

  // Combine 4 annual Q4 points + optional latest quarter for the trend chart
  const chartPoints: {
    label: string;
    price: number | null;
    ncav: number;
    graham: number | null;
    isLatest: boolean;
  }[] = annualHistory.map((r) => ({
    label: `${r.year}年報`,
    price: r.year_end_price,
    ncav: r.ncav_per_share,
    graham: r.graham_per_share,
    isLatest: false,
  }));

  if (latestPoint) {
    chartPoints.push({
      label: latestPoint.label,
      price: latestPoint.price,
      ncav: latestPoint.ncav,
      graham: latestPoint.graham,
      isLatest: true,
    });
  }

  // Compute SVG chart bounds
  const allVals: number[] = [];
  chartPoints.forEach((p) => {
    if (p.price != null) allVals.push(p.price);
    allVals.push(p.ncav);
    if (p.graham != null) allVals.push(p.graham);
  });
  const rawMin = Math.min(...allVals, 0);
  const rawMax = Math.max(...allVals, 1);
  const padVal = (rawMax - rawMin) * 0.14 || 5;
  const minVal = rawMin - padVal * 0.4;
  const maxVal = rawMax + padVal;
  const span = maxVal - minVal || 1;

  const W = 460;
  const H = 165;
  const padL = 42;
  const padR = 24;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xAt = (i: number) =>
    chartPoints.length <= 1 ? padL + plotW / 2 : padL + (i / (chartPoints.length - 1)) * plotW;
  const yAt = (v: number) => padT + ((maxVal - v) / span) * plotH;

  const buildPath = (getter: (p: (typeof chartPoints)[number]) => number | null) => {
    const segs: string[] = [];
    chartPoints.forEach((p, i) => {
      const v = getter(p);
      if (v === null || v === undefined) return;
      segs.push(`${segs.length === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`);
    });
    return segs.join(' ');
  };

  const pricePath = buildPath((p) => p.price);
  const ncavPath = buildPath((p) => p.ncav);
  const grahamPath = buildPath((p) => p.graham);

  // 4-year NCAV change badge (first annual report -> last annual report)
  const firstAnn = annualHistory[0];
  const lastAnn = annualHistory[annualHistory.length - 1];
  const deltaNcav = lastAnn.ncav_per_share - firstAnn.ncav_per_share;
  const deltaNcavPct =
    Math.abs(firstAnn.ncav_per_share) > 0.01
      ? (deltaNcav / Math.abs(firstAnn.ncav_per_share)) * 100
      : null;

  const zeroY = yAt(0);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-blue-600" />
          <div>
            <h4 className="text-xs font-bold text-slate-800">
              近 {annualHistory.length} 年年報（Q4）清算價值與年底股價變化
            </h4>
            <p className="text-[10px] text-slate-400">
              年報依母公司權益比例 α 公允歸屬 · 股價採每年最後交易日收盤價
            </p>
          </div>
        </div>
        {annualHistory.length >= 2 && (
          <span
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold ${
              deltaNcav >= 0
                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            {deltaNcav >= 0 ? (
              <TrendingUp className="h-3 w-3" />
            ) : (
              <TrendingDown className="h-3 w-3" />
            )}
            {firstAnn.year}→{lastAnn.year} NCAV {deltaNcav >= 0 ? '+' : ''}
            {deltaNcav.toFixed(1)}元
            {deltaNcavPct != null ? ` (${deltaNcavPct >= 0 ? '+' : ''}${deltaNcavPct.toFixed(0)}%)` : ''}
          </span>
        )}
      </div>

      {/* Visual SVG Multi-Line Chart */}
      <div className="px-4 pt-3">
        <div className="mb-1.5 flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-slate-800" />
            年底收盤價
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-600" />
            標準 NCAV
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full bg-amber-500" />
            精算清算價值
          </span>
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible">
          {/* Grid lines */}
          {[0, 0.5, 1].map((t) => {
            const v = minVal + t * span;
            const y = yAt(v);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#f1f5f9" strokeWidth={1} />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#94a3b8" fontFamily="monospace">
                  {v.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* Zero baseline if within range */}
          {minVal < 0 && maxVal > 0 && (
            <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} stroke="#cbd5e1" strokeDasharray="3 3" strokeWidth={1} />
          )}

          {/* Series paths */}
          {pricePath && (
            <path d={pricePath} fill="none" stroke="#1e293b" strokeWidth={1.8} strokeDasharray="4 3" />
          )}
          {grahamPath && (
            <path d={grahamPath} fill="none" stroke="#f59e0b" strokeWidth={1.8} />
          )}
          {ncavPath && (
            <path d={ncavPath} fill="none" stroke="#059669" strokeWidth={2.2} />
          )}

          {/* Points & X-axis labels */}
          {chartPoints.map((p, i) => {
            const x = xAt(i);
            return (
              <g key={p.label}>
                {p.price != null && (
                  <circle cx={x} cy={yAt(p.price)} r={3} fill="#1e293b" />
                )}
                {p.graham != null && (
                  <circle cx={x} cy={yAt(p.graham)} r={3} fill="#f59e0b" />
                )}
                <circle cx={x} cy={yAt(p.ncav)} r={3.5} fill="#059669" stroke="#fff" strokeWidth={1} />
                <text
                  x={x}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight={p.isLatest ? 700 : 500}
                  fill={p.isLatest ? '#2563eb' : '#64748b'}
                >
                  {p.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Year-by-Year Compact Table */}
      <div className="overflow-x-auto border-t border-slate-100">
        <table className="w-full min-w-[460px] text-left text-[11px]">
          <thead>
            <tr className="bg-slate-50/90 text-slate-500">
              <th className="px-3 py-2 font-semibold">年度</th>
              <th className="px-2 py-2 text-right font-semibold">年底股價</th>
              <th className="px-2 py-2 text-right font-semibold text-emerald-700">NCAV</th>
              <th className="px-2 py-2 text-right font-semibold text-emerald-700">NCAV佔股價</th>
              <th className="px-2 py-2 text-right font-semibold text-amber-700">精算清算</th>
              <th className="px-2 py-2 text-right font-semibold">精算佔股價</th>
              <th className="px-3 py-2 text-right font-semibold">母公司α</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
            {annualHistory.map((row) => (
              <tr key={row.year} className="hover:bg-slate-50/70">
                <td className="px-3 py-2 font-sans font-semibold text-slate-800">
                  {row.year} 年報
                  {row.year_end_price_date && (
                    <div className="font-mono text-[9px] font-normal text-slate-400">
                      {row.year_end_price_date}
                    </div>
                  )}
                </td>
                <td className="px-2 py-2 text-right text-slate-900">
                  {row.year_end_price != null ? `${row.year_end_price.toFixed(2)}` : '—'}
                </td>
                <td className={`px-2 py-2 text-right font-bold ${row.ncav_per_share >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {row.ncav_per_share.toFixed(2)}
                </td>
                <td className="px-2 py-2 text-right">
                  {row.ncav_to_price_pct != null ? (
                    <span
                      className={`rounded px-1.5 py-0.5 font-bold ${
                        row.ncav_to_price_pct >= 150
                          ? 'bg-emerald-600 text-white'
                          : row.ncav_to_price_pct >= 100
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'text-slate-600'
                      }`}
                    >
                      {row.ncav_to_price_pct.toFixed(1)}%
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className={`px-2 py-2 text-right font-semibold ${row.graham_per_share >= 0 ? 'text-amber-700' : 'text-rose-600'}`}>
                  {row.graham_per_share.toFixed(2)}
                </td>
                <td className="px-2 py-2 text-right text-slate-600">
                  {row.graham_to_price_pct != null ? `${row.graham_to_price_pct.toFixed(1)}%` : '—'}
                </td>
                <td className="px-3 py-2 text-right text-slate-500">
                  {(row.parent_equity_ratio * 100).toFixed(1)}%
                </td>
              </tr>
            ))}
            {latestPoint && (
              <tr className="bg-blue-50/50">
                <td className="px-3 py-2 font-sans font-bold text-blue-800">{latestPoint.label}</td>
                <td className="px-2 py-2 text-right font-semibold text-slate-900">
                  {latestPoint.price.toFixed(2)}
                </td>
                <td className={`px-2 py-2 text-right font-bold ${latestPoint.ncav >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {latestPoint.ncav.toFixed(2)}
                </td>
                <td className="px-2 py-2 text-right font-bold text-blue-700">
                  {latestPoint.price > 0 ? `${((latestPoint.ncav / latestPoint.price) * 100).toFixed(1)}%` : '—'}
                </td>
                <td className={`px-2 py-2 text-right font-semibold ${(latestPoint.graham ?? 0) >= 0 ? 'text-amber-700' : 'text-rose-600'}`}>
                  {latestPoint.graham != null ? latestPoint.graham.toFixed(2) : '—'}
                </td>
                <td className="px-2 py-2 text-right text-slate-600">
                  {latestPoint.graham != null && latestPoint.price > 0
                    ? `${((latestPoint.graham / latestPoint.price) * 100).toFixed(1)}%`
                    : '—'}
                </td>
                <td className="px-3 py-2 text-right text-slate-500">
                  {(latestPoint.parentRatio * 100).toFixed(1)}%
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
