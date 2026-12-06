import asyncio
import json
import math
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd
import yfinance as yf

TREND_CACHE_DIR = Path(__file__).resolve().parent.parent / "data" / "trend_cache"
TREND_CACHE_DIR.mkdir(parents=True, exist_ok=True)
TREND_TTL_SECONDS = 18 * 3600

# In-memory cache: code -> (fetched_ts, payload)
_MEM_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
# yfinance.download uses global shared._DFS internally and is NOT thread-safe under concurrent calls!
_YF_LOCK = asyncio.Lock()


def _downsample(values: List[float], max_points: int = 20) -> List[float]:
    n = len(values)
    if n <= max_points:
        return [round(v, 2) for v in values]
    step = (n - 1) / (max_points - 1)
    out = [values[int(round(i * step))] for i in range(max_points - 1)]
    out.append(values[-1])
    return [round(v, 2) for v in out]


def _slice_period(points: List[Tuple[int, float, float]], days: int) -> Dict[str, Any]:
    """Extract return % and sparkline points for the past `days` from weekly (ts, high, close) tuples."""
    if len(points) < 2:
        return {"pct": None, "spark": []}

    latest_ts, _, latest_price = points[-1]
    cutoff_ts = latest_ts - days * 86400

    start_idx = 0
    for i, (ts, _, _) in enumerate(points):
        if ts >= cutoff_ts:
            start_idx = max(0, i - 1) if i > 0 and (ts - cutoff_ts) > 4 * 86400 else i
            break

    sub = points[start_idx:]
    if len(sub) < 2:
        return {"pct": None, "spark": []}

    span_days = (sub[-1][0] - sub[0][0]) / 86400.0
    if span_days < days * 0.55:
        return {"pct": None, "spark": []}

    base_price = sub[0][2]
    if base_price <= 0:
        return {"pct": None, "spark": []}

    pct = ((latest_price - base_price) / base_price) * 100.0
    spark = _downsample([p[2] for p in sub], max_points=20)
    return {
        "pct": round(pct, 2),
        "spark": spark,
    }


def _compute_52w_high_proximity(points: List[Tuple[int, float, float]]) -> Tuple[Optional[float], Optional[float]]:
    """
    Compute (high_52w, near_52w_high_pct) over the trailing 52 weeks (365 days).
    Closer to 100% means stronger momentum (latest close / 52-week high * 100).
    """
    if not points:
        return None, None
    latest_ts, _, latest_close = points[-1]
    cutoff_ts = latest_ts - 365 * 86400
    recent = [p for p in points if p[0] >= cutoff_ts]
    if not recent:
        recent = points[-52:]
    high_52w = max(max(p[1], p[2]) for p in recent)
    if high_52w <= 0:
        return None, None
    # Ensure latest close doesn't push ratio above 100.0%
    effective_high = max(high_52w, latest_close)
    pct = min(100.0, (latest_close / effective_high) * 100.0)
    return round(effective_high, 2), round(pct, 1)


def _disk_cache_path(code: str) -> Path:
    return TREND_CACHE_DIR / f"v2_{code}.json"


def _df_to_points(high_s: Optional[pd.Series], close_s: Optional[pd.Series]) -> List[Tuple[int, float, float]]:
    pts: List[Tuple[int, float, float]] = []
    if close_s is None or close_s.empty:
        return pts
    clean_close = close_s.dropna()
    for idx, c_val in clean_close.items():
        try:
            c = float(c_val)
            if math.isnan(c) or math.isinf(c) or c <= 0:
                continue
            h = c
            if high_s is not None and idx in high_s.index:
                hv = high_s.loc[idx]
                if not pd.isna(hv):
                    hf = float(hv)
                    if not math.isnan(hf) and not math.isinf(hf) and hf > 0:
                        h = max(hf, c)
            ts = int(pd.Timestamp(idx).timestamp())
            pts.append((ts, h, c))
        except Exception:
            continue
    return pts


def _extract_ohlc_map(df: pd.DataFrame, tickers: List[str]) -> Dict[str, List[Tuple[int, float, float]]]:
    """Safely extract per-ticker (ts, high, close) points from yf.download output."""
    out: Dict[str, List[Tuple[int, float, float]]] = {}
    if df is None or df.empty:
        return out

    if isinstance(df.columns, pd.MultiIndex):
        lvl0 = df.columns.get_level_values(0)
        lvl1 = df.columns.get_level_values(1)
        if "Close" in lvl0:
            close_df = df["Close"]
            high_df = df["High"] if "High" in lvl0 else None
            if isinstance(close_df, pd.Series):
                if len(tickers) == 1:
                    h_s = high_df if isinstance(high_df, pd.Series) else None
                    out[tickers[0]] = _df_to_points(h_s, close_df)
            else:
                for t in tickers:
                    if t in close_df.columns:
                        h_s = high_df[t] if (high_df is not None and t in high_df.columns) else None
                        out[t] = _df_to_points(h_s, close_df[t])
        elif "Close" in lvl1:
            for t in tickers:
                if (t, "Close") in df.columns:
                    h_s = df[(t, "High")] if (t, "High") in df.columns else None
                    out[t] = _df_to_points(h_s, df[(t, "Close")])
    else:
        if "Close" in df.columns and len(tickers) == 1:
            h_s = df["High"] if "High" in df.columns else None
            out[tickers[0]] = _df_to_points(h_s, df["Close"])
    return out


def _fetch_single_ticker_isolated(code: str, market: str) -> List[Tuple[int, float, float]]:
    """Isolated single-ticker fetch via yf.Ticker.history (does not touch shared._DFS)."""
    candidates = [f"{code}.TW", f"{code}.TWO"] if market == "TWSE" else [f"{code}.TWO", f"{code}.TW"]
    for t in candidates:
        try:
            hist = yf.Ticker(t).history(period="3y", interval="1wk", auto_adjust=True)
            if hist is not None and not hist.empty and "Close" in hist.columns:
                h_s = hist["High"] if "High" in hist.columns else None
                pts = _df_to_points(h_s, hist["Close"])
                if len(pts) >= 2:
                    return pts
        except Exception:
            continue
    return []


def _download_sync(missing: List[Dict[str, str]]) -> Dict[str, Dict[str, Any]]:
    now = time.time()
    points_by_code: Dict[str, List[Tuple[int, float, float]]] = {}

    if len(missing) <= 4:
        for it in missing:
            code = it["code"].strip().upper()
            pts = _fetch_single_ticker_isolated(code, it.get("market", "TWSE"))
            if len(pts) >= 2:
                points_by_code[code] = pts
    else:
        ticker_to_code: Dict[str, str] = {}
        tickers: List[str] = []
        for it in missing:
            code = it["code"].strip().upper()
            market = it.get("market", "TWSE")
            suffix = ".TW" if market == "TWSE" else ".TWO"
            ticker = f"{code}{suffix}"
            if ticker not in ticker_to_code:
                ticker_to_code[ticker] = code
                tickers.append(ticker)

        if tickers:
            try:
                df = yf.download(
                    tickers=tickers,
                    period="3y",
                    interval="1wk",
                    auto_adjust=True,
                    progress=False,
                    threads=4,
                )
                for t, pts in _extract_ohlc_map(df, tickers).items():
                    if len(pts) >= 2:
                        points_by_code[ticker_to_code[t]] = pts
            except Exception:
                pass

        for it in missing:
            code = it["code"].strip().upper()
            if code not in points_by_code:
                pts = _fetch_single_ticker_isolated(code, it.get("market", "TWSE"))
                if len(pts) >= 2:
                    points_by_code[code] = pts

    results: Dict[str, Dict[str, Any]] = {}
    for it in missing:
        code = it["code"].strip().upper()
        pts = points_by_code.get(code)
        if not pts or len(pts) < 2:
            results[code] = {
                "available": False,
                "1q": {"pct": None, "spark": []},
                "6m": {"pct": None, "spark": []},
                "1y": {"pct": None, "spark": []},
                "3y": {"pct": None, "spark": []},
                "high_52w": None,
                "near_52w_high_pct": None,
            }
            continue

        high_52w, near_52w_pct = _compute_52w_high_proximity(pts)
        res = {
            "available": True,
            "1q": _slice_period(pts, 91),
            "6m": _slice_period(pts, 182),
            "1y": _slice_period(pts, 365),
            "3y": _slice_period(pts, 1095),
            "high_52w": high_52w,
            "near_52w_high_pct": near_52w_pct,
        }
        _MEM_CACHE[code] = (now, res)
        try:
            _disk_cache_path(code).write_text(json.dumps(res), encoding="utf-8")
        except Exception:
            pass
        results[code] = res

    return results


async def fetch_trends_batch(items: List[Dict[str, str]]) -> Dict[str, Dict[str, Any]]:
    """Fetch 1Q / 6M / 1Y / 3Y price trends and 52W high proximity safely via lock + disk/memory cache."""
    if not items:
        return {}

    now = time.time()
    out: Dict[str, Dict[str, Any]] = {}
    missing: List[Dict[str, str]] = []

    for it in items[:120]:
        code = it["code"].strip().upper()
        mem = _MEM_CACHE.get(code)
        if mem and (now - mem[0]) < TREND_TTL_SECONDS and mem[1].get("available") and "near_52w_high_pct" in mem[1]:
            out[code] = mem[1]
            continue

        cpath = _disk_cache_path(code)
        if cpath.exists() and (now - cpath.stat().st_mtime) < TREND_TTL_SECONDS:
            try:
                data = json.loads(cpath.read_text(encoding="utf-8"))
                if data.get("available") and "near_52w_high_pct" in data:
                    _MEM_CACHE[code] = (now, data)
                    out[code] = data
                    continue
            except Exception:
                pass

        missing.append({"code": code, "market": it.get("market", "TWSE")})

    if missing:
        async with _YF_LOCK:
            still_missing = []
            for it in missing:
                c = it["code"]
                mem = _MEM_CACHE.get(c)
                if mem and (now - mem[0]) < TREND_TTL_SECONDS and mem[1].get("available") and "near_52w_high_pct" in mem[1]:
                    out[c] = mem[1]
                else:
                    still_missing.append(it)
            if still_missing:
                loop = asyncio.get_running_loop()
                fetched = await loop.run_in_executor(None, _download_sync, still_missing)
                out.update(fetched)

    return out
