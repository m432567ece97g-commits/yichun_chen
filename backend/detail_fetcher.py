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


def fetch_stock_detail_breakdown(code: str, market: str = "TWSE") -> Dict[str, Any]:
    """Fetch granular balance sheet sub-items (Cash, AR, Inventory, Net PPE, Goodwill) from Yahoo Finance."""
    clean = code.strip().upper()
    cpath = DETAIL_CACHE_DIR / f"{clean}.json"
    now = time.time()

    if cpath.exists() and (now - cpath.stat().st_mtime) < DETAIL_TTL:
        try:
            return json.loads(cpath.read_text(encoding="utf-8"))
        except Exception:
            pass

    candidates = [f"{clean}.TW", f"{clean}.TWO"] if market == "TWSE" else [f"{clean}.TWO", f"{clean}.TW"]

    bs = None
    resolved = None
    for ticker_sym in candidates:
        try:
            t = yf.Ticker(ticker_sym)
            qbs = t.quarterly_balance_sheet
            if qbs is not None and not qbs.empty:
                bs = qbs
                resolved = ticker_sym
                break
            abs_df = t.balance_sheet
            if abs_df is not None and not abs_df.empty:
                bs = abs_df
                resolved = ticker_sym
                break
        except Exception:
            continue

    if bs is None or bs.empty or resolved is None:
        return {"available": False, "code": clean, "message": "Yahoo Finance 暫無此檔更細部的財報子科目，僅顯示證交所官方合併資產負債表。"}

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
    nci = _pick(col, ["Minority Interest"], 0.0)
    shares = _pick(col, ["Ordinary Shares Number", "Share Issued"], 0.0)

    # Granular Graham formula: Cash 100% + AR 80% + Inv 50% + Net PPE 15% - Total Liab - NCI
    graham_assets = cash_st * 1.0 + receivables * 0.80 + inventory * 0.50 + net_ppe * 0.15
    graham_net = graham_assets - total_liab - nci
    graham_per_share = (graham_net / shares) if shares > 0 else None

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
        "graham_granular_per_share": round(graham_per_share, 2) if graham_per_share is not None else None,
    }

    try:
        cpath.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return result
