import json
import math
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import pandas as pd
import yfinance as yf

DETAIL_CACHE_DIR = Path(__file__).resolve().parent.parent / "data" / "detail_cache"
DETAIL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
DETAIL_TTL = 24 * 3600


def _safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else f
    except Exception:
        return None


def _pick(col: pd.Series, keys: List[str], default: float = 0.0) -> float:
    for k in keys:
        if k in col.index:
            v = _safe_float(col[k])
            if v is not None:
                return v
    return default


def _pick_opt(col: pd.Series, keys: List[str]) -> Optional[float]:
    for k in keys:
        if k in col.index:
            v = _safe_float(col[k])
            if v is not None:
                return v
    return None


def _get_year_end_prices(ticker_obj: yf.Ticker, years: List[int]) -> Dict[int, Dict[str, Any]]:
    """Fetch last trading day unadjusted Close price for each requested calendar year."""
    if not years:
        return {}
    min_year = min(years)
    max_year = max(years)
    out: Dict[int, Dict[str, Any]] = {}
    try:
        hist = ticker_obj.history(
            start=f"{min_year}-01-01",
            end=f"{max_year + 1}-01-10",
            auto_adjust=False,
        )
        if hist is None or hist.empty or "Close" not in hist.columns:
            return out
        closes = hist["Close"].dropna()
        for idx, val in closes.items():
            ts = pd.Timestamp(idx)
            y = ts.year
            if y in years:
                f = _safe_float(val)
                if f is not None and f > 0:
                    # Keep updating chronologically so final value per year is the exact last trading day
                    out[y] = {"date": ts.strftime("%Y-%m-%d"), "price": round(f, 2)}
    except Exception:
        pass
    return out


def _build_annual_history(
    ticker_obj: yf.Ticker, annual_bs: Optional[pd.DataFrame], fallback_shares: float
) -> List[Dict[str, Any]]:
    """
    Build up to 4 most recent annual (Q4 / year-end) balance sheet liquidation records
    using the same proportional parent-equity attribution alpha = E_parent / (E_parent + NCI),
    paired with each year's last trading day closing price.
    """
    if annual_bs is None or annual_bs.empty:
        return []

    valid_cols = []
    for c in sorted(annual_bs.columns, reverse=True):
        col = annual_bs[c]
        ca = _pick_opt(col, ["Current Assets"])
        tl = _pick_opt(col, ["Total Liabilities Net Minority Interest"])
        if ca is None or tl is None:
            continue
        valid_cols.append(c)
        if len(valid_cols) >= 4:
            break

    if not valid_cols:
        return []

    # Sort chronologically oldest -> newest (e.g. 2022, 2023, 2024, 2025)
    valid_cols = sorted(valid_cols)
    years = [pd.Timestamp(c).year for c in valid_cols]
    year_end_prices = _get_year_end_prices(ticker_obj, years)

    history: List[Dict[str, Any]] = []
    prev_ncav: Optional[float] = None

    for c in valid_cols:
        col = annual_bs[c]
        ts = pd.Timestamp(c)
        year = ts.year
        report_date = ts.strftime("%Y-%m-%d")

        ca = _pick(col, ["Current Assets"], 0.0)
        tl = _pick(col, ["Total Liabilities Net Minority Interest"], 0.0)
        pref = _pick(col, ["Preferred Stock", "Preferred Stock Equity"], 0.0)
        nci = max(0.0, _pick(col, ["Minority Interest"], 0.0))
        parent_eq = _pick(col, ["Common Stock Equity", "Stockholders Equity"], 0.0)
        total_eq = parent_eq + nci

        shares = _pick(col, ["Ordinary Shares Number", "Share Issued"], 0.0)
        if shares <= 0:
            shares = fallback_shares
        if shares <= 0:
            continue

        parent_ratio = (
            max(0.0, min(1.0, parent_eq / total_eq))
            if (parent_eq > 0 and total_eq > 0)
            else (1.0 if nci <= 0 else 0.0)
        )

        # 1. Proportional NCAV
        consolidated_ncav = ca - tl - pref
        ncav_total = (
            consolidated_ncav * parent_ratio
            if (parent_eq > 0 and total_eq > 0)
            else (consolidated_ncav - nci)
        )
        ncav_per_share = ncav_total / shares

        # 2. Proportional Granular Graham Liquidation (Cash 100% + AR 80% + Inv 50% + Net PPE 15% - Liab)
        cash_st = _pick(
            col,
            ["Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents"],
            0.0,
        )
        receivables = _pick(col, ["Receivables", "Accounts Receivable", "Gross Accounts Receivable"], 0.0)
        inventory = _pick(col, ["Inventory"], 0.0)
        net_ppe = _pick(col, ["Net PPE"], 0.0)

        graham_assets = cash_st * 1.0 + receivables * 0.80 + inventory * 0.50 + net_ppe * 0.15
        consolidated_graham = graham_assets - tl - pref
        graham_total = (
            consolidated_graham * parent_ratio
            if (parent_eq > 0 and total_eq > 0)
            else (consolidated_graham - nci)
        )
        graham_per_share = graham_total / shares

        bvps = parent_eq / shares
        px_info = year_end_prices.get(year)
        ye_price = px_info["price"] if px_info else None
        ye_date = px_info["date"] if px_info else None

        ncav_to_price = ((ncav_per_share / ye_price) * 100.0) if (ye_price and ye_price > 0) else None
        graham_to_price = ((graham_per_share / ye_price) * 100.0) if (ye_price and ye_price > 0) else None

        ncav_yoy = None
        if prev_ncav is not None and abs(prev_ncav) > 0.01:
            ncav_yoy = ((ncav_per_share - prev_ncav) / abs(prev_ncav)) * 100.0
        prev_ncav = ncav_per_share

        history.append(
            {
                "year": str(year),
                "report_date": report_date,
                "year_end_price_date": ye_date,
                "year_end_price": ye_price,
                "bvps": round(bvps, 2),
                "parent_equity_ratio": round(parent_ratio, 4),
                "ncav_per_share": round(ncav_per_share, 2),
                "ncav_to_price_pct": round(ncav_to_price, 1) if ncav_to_price is not None else None,
                "graham_per_share": round(graham_per_share, 2),
                "graham_to_price_pct": round(graham_to_price, 1) if graham_to_price is not None else None,
                "ncav_yoy_pct": round(ncav_yoy, 1) if ncav_yoy is not None else None,
            }
        )

    return history


def fetch_stock_detail_breakdown(code: str, market: str = "TWSE") -> Dict[str, Any]:
    """
    Fetch granular latest balance sheet sub-items (Cash, AR, Inventory, Net PPE, Goodwill)
    AND 4-year annual (Q4) liquidation value history with year-end closing prices from Yahoo Finance.
    """
    clean = code.strip().upper()
    cpath = DETAIL_CACHE_DIR / f"v3_{clean}.json"
    now = time.time()

    if cpath.exists() and (now - cpath.stat().st_mtime) < DETAIL_TTL:
        try:
            return json.loads(cpath.read_text(encoding="utf-8"))
        except Exception:
            pass

    candidates = [f"{clean}.TW", f"{clean}.TWO"] if market == "TWSE" else [f"{clean}.TWO", f"{clean}.TW"]

    bs = None
    annual_bs = None
    ticker_obj = None
    resolved = None
    for ticker_sym in candidates:
        try:
            t = yf.Ticker(ticker_sym)
            qbs = t.quarterly_balance_sheet
            abs_df = t.balance_sheet
            if qbs is not None and not qbs.empty:
                bs = qbs
                annual_bs = abs_df
                ticker_obj = t
                resolved = ticker_sym
                break
            if abs_df is not None and not abs_df.empty:
                bs = abs_df
                annual_bs = abs_df
                ticker_obj = t
                resolved = ticker_sym
                break
        except Exception:
            continue

    if bs is None or bs.empty or resolved is None or ticker_obj is None:
        return {
            "available": False,
            "code": clean,
            "message": "Yahoo Finance 暫無此檔更細部的財報子科目，僅顯示證交所官方合併資產負債表。",
            "annual_history": [],
        }

    cols = sorted(bs.columns, reverse=True)
    col = bs[cols[0]]
    report_date = cols[0].strftime("%Y-%m-%d") if hasattr(cols[0], "strftime") else str(cols[0])[:10]

    cash_st = _pick(col, ["Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents"], 0.0)
    receivables = _pick(col, ["Receivables", "Accounts Receivable", "Gross Accounts Receivable"], 0.0)
    inventory = _pick(col, ["Inventory"], 0.0)
    current_assets = _pick(col, ["Current Assets"], 0.0)
    other_current = max(0.0, current_assets - cash_st - receivables - inventory)
    net_ppe = _pick(col, ["Net PPE"], 0.0)
    goodwill_intang = _pick(col, ["Goodwill And Other Intangible Assets"], 0.0)
    if goodwill_intang == 0.0:
        goodwill_intang = _pick(col, ["Goodwill"], 0.0) + _pick(col, ["Other Intangible Assets"], 0.0)
    total_liab = _pick(col, ["Total Liabilities Net Minority Interest"], 0.0)
    nci = max(0.0, _pick(col, ["Minority Interest"], 0.0))
    parent_equity = _pick(col, ["Common Stock Equity", "Stockholders Equity"], 0.0)
    total_equity = parent_equity + nci
    parent_ratio = (
        max(0.0, min(1.0, parent_equity / total_equity))
        if (parent_equity > 0 and total_equity > 0)
        else (1.0 if nci <= 0 else 0.0)
    )
    shares = _pick(col, ["Ordinary Shares Number", "Share Issued"], 0.0)

    # Granular Graham formula (Cash 100% + AR 80% + Inv 50% + Net PPE 15% - Total Liab)
    graham_assets = cash_st * 1.0 + receivables * 0.80 + inventory * 0.50 + net_ppe * 0.15
    consolidated_graham_net = graham_assets - total_liab
    graham_prop_net = (
        consolidated_graham_net * parent_ratio
        if (parent_equity > 0 and total_equity > 0)
        else (consolidated_graham_net - nci)
    )
    graham_prop_per_share = (graham_prop_net / shares) if shares > 0 else None
    graham_full_per_share = ((consolidated_graham_net - nci) / shares) if shares > 0 else None

    annual_history = _build_annual_history(ticker_obj, annual_bs, shares)

    result = {
        "available": True,
        "code": clean,
        "yahoo_ticker": resolved,
        "report_date": report_date,
        "shares": round(shares, 0),
        "cash_and_st_inv": round(cash_st, 2),
        "receivables": round(receivables, 2),
        "inventory": round(inventory, 2),
        "other_current_assets": round(other_current, 2),
        "net_ppe": round(net_ppe, 2),
        "goodwill_and_intangibles": round(goodwill_intang, 2),
        "total_liabilities": round(total_liab, 2),
        "minority_interest": round(nci, 2),
        "parent_equity_ratio": round(parent_ratio, 4),
        "graham_granular_per_share": round(graham_prop_per_share, 2) if graham_prop_per_share is not None else None,
        "graham_granular_full_deduct_per_share": round(graham_full_per_share, 2) if graham_full_per_share is not None else None,
        "annual_history": annual_history,
    }

    try:
        cpath.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return result
