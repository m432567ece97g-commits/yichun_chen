import asyncio
import json
import math
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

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


def _slice_period(points: List[Tuple[int, float]], days: int) -> Dict[str, Any]:
    """Extract return % and sparkline points for the past `days` from weekly (ts, close) pairs."""
    if len(points) < 2:
        return {"pct": None, "spark": []}

    latest_ts, latest_price = points[-1]
    cutoff_ts = latest_ts - days * 86400

    start_idx = 0
    for i, (ts, _) in enumerate(points):
        if ts >= cutoff_ts:
            start_idx = max(0, i - 1) if i > 0 and (ts - cutoff_ts) > 4 * 86400 else i
            break

    sub = points[start_idx:]
    if len(sub) < 2:
        return {"pct": None, "spark": []}

    span_days = (sub[-1][0] - sub[0][0]) / 86400.0
    if span_days < days * 0.55:
        return {"pct": None, "spark": []}

    base_price = sub[0][1]
    if base_price <= 0:
        return {"pct": None, "spark": []}

    pct = ((latest_price - base_price) / base_price) * 100.0
    spark = _downsample([p[1] for p in sub], max_points=20)
    return {
        "pct": round(pct, 2),
        "spark": spark,
    }


def _disk_cache_path(code: str) -> Path:
    return TREND_CACHE_DIR / f"{code}.json"


def _series_to_points(series: pd.Series) -> List[Tuple[int, float]]:
    pts: List[Tuple[int, float]] = []
    if series is None or series.empty:
        return pts
    clean_s = series.dropna()
    for idx, val in clean_s.items():
        try:
            f = float(val)
            if math.isnan(f) or math.isinf(f) or f <= 0:
                continue
            ts = int(pd.Timestamp(idx).timestamp())
            pts.append((ts, f))
        except Exception:
            continue
    return pts


def _extract_close_map(df: pd.DataFrame, tickers: List[str]) -> Dict[str, List[Tuple[int, float]]]:
    """Safely extract per-ticker (ts, close) points from yf.download output (1 or many tickers)."""
    out: Dict[str, List[Tuple[int, float]]] = {}
    if df is None or df.empty:
        return out

    if isinstance(df.columns, pd.MultiIndex):
        if "Close" in df.columns.get_level_values(0):
            close_df = df["Close"]
            if isinstance(close_df, pd.Series):
                if len(tickers) == 1:
                    out[tickers[0]] = _series_to_points(close_df)
            else:
                for t in tickers:
                    if t in close_df.columns:
                        out[t] = _series_to_points(close_df[t])
        elif "Close" in df.columns.get_level_values(1):
            for t in tickers:
                if (t, "Close") in df.columns:
                    out[t] = _series_to_points(df[(t, "Close")])
    else:
        if "Close" in df.columns and len(tickers) == 1:
            out[tickers[0]] = _series_to_points(df["Close"])
    return out


def _fetch_single_ticker_isolated(code: str, market: str) -> List[Tuple[int, float]]:
    """Isolated single-ticker fetch via yf.Ticker.history (does not touch shared._DFS)."""
    candidates = [f"{code}.TW", f"{code}.TWO"] if market == "TWSE" else [f"{code}.TWO", f"{code}.TW"]
    for t in candidates:
        try:
            hist = yf.Ticker(t).history(period="3y", interval="1wk", auto_adjust=True)
            if hist is not None and not hist.empty and "Close" in hist.columns:
                pts = _series_to_points(hist["Close"])
                if len(pts) >= 2:
                    return pts
        except Exception:
            continue
    return []


def _download_sync(missing: List[Dict[str, str]]) -> Dict[str, Dict[str, Any]]:
    now = time.time()
    points_by_code: Dict[str, List[Tuple[int, float]]] = {}

    if len(missing) <= 4:
        # For small search queries (e.g. searching '2330' or '1558'), use isolated Ticker.history directly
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
                for t, pts in _extract_close_map(df, tickers).items():
                    if len(pts) >= 2:
                        points_by_code[ticker_to_code[t]] = pts
            except Exception:
                pass

        # Fallback individually via isolated Ticker.history for any missed tickers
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
            }
            continue

        res = {
            "available": True,
            "1q": _slice_period(pts, 91),
            "6m": _slice_period(pts, 182),
            "1y": _slice_period(pts, 365),
            "3y": _slice_period(pts, 1095),
        }
        _MEM_CACHE[code] = (now, res)
        try:
            _disk_cache_path(code).write_text(json.dumps(res), encoding="utf-8")
        except Exception:
            pass
        results[code] = res

    return results


async def fetch_trends_batch(items: List[Dict[str, str]]) -> Dict[str, Dict[str, Any]]:
    """Fetch 1Q / 6M / 1Y / 3Y price trends safely serialized via lock + disk/memory cache."""
    if not items:
        return {}

    now = time.time()
    out: Dict[str, Dict[str, Any]] = {}
    missing: List[Dict[str, str]] = []

    for it in items[:120]:
        code = it["code"].strip().upper()
        mem = _MEM_CACHE.get(code)
        if mem and (now - mem[0]) < TREND_TTL_SECONDS and mem[1].get("available"):
            out[code] = mem[1]
            continue

        cpath = _disk_cache_path(code)
        if cpath.exists() and (now - cpath.stat().st_mtime) < TREND_TTL_SECONDS:
            try:
                data = json.loads(cpath.read_text(encoding="utf-8"))
                if data.get("available"):
                    _MEM_CACHE[code] = (now, data)
                    out[code] = data
                    continue
            except Exception:
                pass

        missing.append({"code": code, "market": it.get("market", "TWSE")})

    if missing:
        async with _YF_LOCK:
            # Re-check cache after acquiring lock in case another queued request just fetched them
            still_missing = []
            for it in missing:
                c = it["code"]
                mem = _MEM_CACHE.get(c)
                if mem and (now - mem[0]) < TREND_TTL_SECONDS and mem[1].get("available"):
                    out[c] = mem[1]
                else:
                    still_missing.append(it)
            if still_missing:
                loop = asyncio.get_running_loop()
                fetched = await loop.run_in_executor(None, _download_sync, still_missing)
                out.update(fetched)

    return out
