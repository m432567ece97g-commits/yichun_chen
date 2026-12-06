import asyncio
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx

TAIPEI_TZ = timezone(timedelta(hours=8))

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
HISTORY_DIR = DATA_DIR / "history"
LATEST_FILE = DATA_DIR / "latest_snapshot.json"
DATA_DIR.mkdir(parents=True, exist_ok=True)
HISTORY_DIR.mkdir(parents=True, exist_ok=True)

TWSE_DAY_URL = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL"
TWSE_BS_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap07_L_ci"
TWSE_INFO_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
TPEX_DAY_URL = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes"
TPEX_BS_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap07_O_ci"
TPEX_INFO_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"

TW_INDUSTRY_MAP: Dict[str, str] = {
    "01": "水泥工業",
    "02": "食品工業",
    "03": "塑膠工業",
    "04": "紡織纖維",
    "05": "電機機械",
    "06": "電器電纜",
    "08": "玻璃陶瓷",
    "09": "造紙工業",
    "10": "鋼鐵工業",
    "11": "橡膠工業",
    "12": "汽車工業",
    "14": "建材營造",
    "15": "航運業",
    "16": "觀光餐旅",
    "17": "金融保險",
    "18": "貿易百貨",
    "19": "綜合",
    "20": "其他",
    "21": "化學工業",
    "22": "生技醫療",
    "23": "油電燃氣",
    "24": "半導體業",
    "25": "電腦及週邊",
    "26": "光電業",
    "27": "通信網路",
    "28": "電子零組件",
    "29": "電子通路",
    "30": "資訊服務",
    "31": "其他電子",
    "32": "文化創意",
    "33": "農業科技",
    "34": "電子商務",
    "35": "綠能環保",
    "36": "數位雲端",
    "37": "運動休閒",
    "38": "居家生活",
    "91": "存託憑證",
}

HTTP_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}

_SNAPSHOT_LOCK = asyncio.Lock()
_CACHED_SNAPSHOT: Optional[Dict[str, Any]] = None


def _parse_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    s = str(val).strip().replace(",", "").replace("+", "")
    if not s or s in {"--", "---", "N/A", "null", "None", "X"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _roc_to_iso(roc_str: str) -> str:
    """Convert ROC date string like '1151204' to '2026-12-04'."""
    s = str(roc_str or "").strip().replace("/", "").replace("-", "")
    if len(s) == 7 and s.isdigit():
        year = int(s[:3]) + 1911
        return f"{year:04d}-{s[3:5]}-{s[5:7]}"
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return s


def _roc_quarter_label(year_str: str, quarter_str: str) -> str:
    y = str(year_str or "").strip()
    q = str(quarter_str or "").strip()
    if y.isdigit():
        ad_year = int(y) + 1911 if int(y) < 1900 else int(y)
        return f"{ad_year} Q{q}" if q else str(ad_year)
    return f"{y} Q{q}".strip()


async def _fetch_json(client: httpx.AsyncClient, url: str) -> List[Dict[str, Any]]:
    resp = await client.get(url, timeout=25.0)
    resp.raise_for_status()
    data = resp.json()
    if not isinstance(data, list):
        raise ValueError(f"Unexpected payload from {url}")
    return data


def _build_stock_record(
    code: str,
    name: str,
    market: str,
    industry: str,
    bs_row: Dict[str, Any],
    price: float,
    change: Optional[float],
    volume_shares: float,
    trade_value: float,
    trade_date: str,
) -> Optional[Dict[str, Any]]:
    current_assets = _parse_float(bs_row.get("流動資產"))
    non_current_assets = _parse_float(bs_row.get("非流動資產")) or 0.0
    total_assets = _parse_float(bs_row.get("資產總計"))
    current_liab = _parse_float(bs_row.get("流動負債")) or 0.0
    non_current_liab = _parse_float(bs_row.get("非流動負債")) or 0.0
    total_liab = _parse_float(bs_row.get("負債總計"))
    capital = _parse_float(bs_row.get("股本")) or 0.0
    parent_equity = _parse_float(bs_row.get("歸屬於母公司業主之權益合計"))
    nci = _parse_float(bs_row.get("非控制權益")) or 0.0
    total_equity = _parse_float(bs_row.get("權益總計"))
    bvps = _parse_float(bs_row.get("每股參考淨值"))
    treasury_shares = _parse_float(
        bs_row.get("母公司暨子公司所持有之母公司庫藏股股數（單位：股）")
    ) or 0.0

    if current_assets is None or total_liab is None or price <= 0:
        return None

    if total_assets is None:
        total_assets = current_assets + non_current_assets
    if parent_equity is None:
        parent_equity = (total_equity - nci) if total_equity is not None else (total_assets - total_liab - nci)

    # Derive exact effective outstanding share count (in thousands of shares, 千股).
    # Using parent_equity (千元) / official bvps (元) matches MOPS exact denominator,
    # accurately handling non-NT$10 par value stocks and treasury shares.
    shares_k: Optional[float] = None
    if parent_equity is not None and parent_equity > 0 and bvps is not None and bvps > 0:
        shares_k = parent_equity / bvps
    elif capital > 0:
        shares_k = (capital / 10.0) - (treasury_shares / 1000.0)

    if not shares_k or shares_k <= 0:
        return None

    if bvps is None:
        bvps = parent_equity / shares_k

    # Guard against extreme malformed share counts
    if shares_k < 100:  # < 100,000 shares
        return None

    prev_close = (price - change) if (change is not None and (price - change) > 0) else None
    change_pct = ((change / prev_close) * 100.0) if (change is not None and prev_close) else 0.0

    current_ratio = (current_assets / current_liab) if current_liab > 0 else None
    debt_ratio = (total_liab / total_assets) if (total_assets and total_assets > 0) else None
    pb_ratio = (price / bvps) if (bvps and bvps > 0) else None
    market_cap_yi = (price * shares_k) / 1e5  # price (元) * shares_k (千股) / 10^5 = 億元

    report_period = _roc_quarter_label(
        str(bs_row.get("年度") or ""),
        str(bs_row.get("季別") or ""),
    )

    return {
        "code": code,
        "name": name,
        "market": market,  # "TWSE" (上市) or "TPEx" (上櫃)
        "market_label": "上市" if market == "TWSE" else "上櫃",
        "industry": industry or "其他",
        "trade_date": trade_date,
        "report_period": report_period,
        "close_price": round(price, 2),
        "change": round(change, 2) if change is not None else 0.0,
        "change_pct": round(change_pct, 2),
        "volume_lots": round(volume_shares / 1000.0, 1),
        "trade_value": round(trade_value, 0),
        "market_cap_yi": round(market_cap_yi, 2),
        # Balance sheet in TWD thousands (千元)
        "current_assets_k": round(current_assets, 2),
        "non_current_assets_k": round(non_current_assets, 2),
        "total_assets_k": round(total_assets, 2),
        "current_liabilities_k": round(current_liab, 2),
        "total_liabilities_k": round(total_liab, 2),
        "nci_k": round(nci, 2),
        "parent_equity_k": round(parent_equity, 2),
        "shares_k": round(shares_k, 3),
        # Pre-computed metrics
        "bvps": round(bvps, 2),
        "pb_ratio": round(pb_ratio, 2) if pb_ratio is not None else None,
        "current_ratio": round(current_ratio, 2) if current_ratio is not None else None,
        "debt_ratio": round(debt_ratio, 4) if debt_ratio is not None else None,
    }


def _load_previous_ranks(current_trade_date: str) -> Dict[str, int]:
    """Load rank map from the most recent historical snapshot before current_trade_date."""
    files = sorted(HISTORY_DIR.glob("*.json"), reverse=True)
    for f in files:
        if f.stem < current_trade_date:
            try:
                old = json.loads(f.read_text(encoding="utf-8"))
                return old.get("default_ranks") or {}
            except Exception:
                continue
    return {}


def compute_liquidation_for_stock(
    stock: Dict[str, Any],
    current_rate: float,
    non_current_rate: float,
    nci_mode: str = "proportional",
) -> Tuple[float, float, float]:
    """
    Compute (liquidation_per_share, liquidation_to_price_pct, parent_equity_ratio).
    nci_mode:
      - "proportional" (default, fair): multiply consolidated net liquidation by parent equity share
        alpha = parent_equity / (parent_equity + nci), eliminating double-penalizing subsidiary PPE.
      - "full" (ultra-conservative): deduct 100% of book NCI from consolidated net liquidation.
      - "none": raw consolidated net liquidation without NCI adjustment.
    """
    est_assets_k = (
        stock["current_assets_k"] * current_rate
        + stock["non_current_assets_k"] * non_current_rate
    )
    total_liab_k = stock["total_liabilities_k"]
    nci_k = max(0.0, stock.get("nci_k") or 0.0)
    parent_eq_k = stock.get("parent_equity_k") or 0.0
    total_eq_k = parent_eq_k + nci_k

    if parent_eq_k > 0 and total_eq_k > 0:
        parent_ratio = max(0.0, min(1.0, parent_eq_k / total_eq_k))
    else:
        parent_ratio = 1.0 if nci_k <= 0 else 0.0

    consolidated_net_k = est_assets_k - total_liab_k

    if nci_mode == "proportional":
        if parent_eq_k > 0 and total_eq_k > 0:
            liq_total_k = consolidated_net_k * parent_ratio
        else:
            # Insolvent / negative equity fallback: deduct full NCI conservatively
            liq_total_k = consolidated_net_k - nci_k
    elif nci_mode == "full":
        liq_total_k = consolidated_net_k - nci_k
    else:
        liq_total_k = consolidated_net_k

    liq_per_share = liq_total_k / stock["shares_k"]
    ratio_pct = (liq_per_share / stock["close_price"]) * 100.0 if stock["close_price"] > 0 else 0.0
    return liq_per_share, ratio_pct, parent_ratio


async def refresh_full_market_snapshot() -> Dict[str, Any]:
    """Fetch ALL TWSE + TPEx closing prices and general-industry balance sheets in parallel."""
    global _CACHED_SNAPSHOT
    async with _SNAPSHOT_LOCK:
        # TWSE/TPEx government certs occasionally trigger strict chain issues on older macOS OpenSSL
        async with httpx.AsyncClient(headers=HTTP_HEADERS, verify=False, follow_redirects=True) as client:
            twse_day, twse_bs, twse_info, tpex_day, tpex_bs, tpex_info = await asyncio.gather(
                _fetch_json(client, TWSE_DAY_URL),
                _fetch_json(client, TWSE_BS_URL),
                _fetch_json(client, TWSE_INFO_URL),
                _fetch_json(client, TPEX_DAY_URL),
                _fetch_json(client, TPEX_BS_URL),
                _fetch_json(client, TPEX_INFO_URL),
            )

        # Build code -> official industry name lookup
        industry_map: Dict[str, str] = {}
        for row in twse_info:
            c = str(row.get("公司代號") or "").strip()
            ind_code = str(row.get("產業別") or "").strip().zfill(2)
            if c and ind_code:
                industry_map[c] = TW_INDUSTRY_MAP.get(ind_code, "其他")
        for row in tpex_info:
            c = str(row.get("SecuritiesCompanyCode") or "").strip()
            ind_code = str(row.get("SecuritiesIndustryCode") or "").strip().zfill(2)
            if c and ind_code and c not in industry_map:
                industry_map[c] = TW_INDUSTRY_MAP.get(ind_code, "其他")

        # Index daily quotes by stock code
        twse_quotes: Dict[str, Dict[str, Any]] = {}
        latest_trade_date = ""
        for row in twse_day:
            code = str(row.get("Code") or "").strip()
            if not code:
                continue
            d = _roc_to_iso(row.get("Date") or "")
            if d > latest_trade_date:
                latest_trade_date = d
            twse_quotes[code] = row

        tpex_quotes: Dict[str, Dict[str, Any]] = {}
        for row in tpex_day:
            code = str(row.get("SecuritiesCompanyCode") or "").strip()
            if not code:
                continue
            d = _roc_to_iso(row.get("Date") or "")
            if d > latest_trade_date:
                latest_trade_date = d
            tpex_quotes[code] = row

        stocks: List[Dict[str, Any]] = []
        seen_codes = set()
        report_periods: Dict[str, int] = {}

        # 1. Process Listed (TWSE) general-industry stocks
        for bs_row in twse_bs:
            code = str(bs_row.get("公司代號") or "").strip()
            if not code or code in seen_codes:
                continue
            q = twse_quotes.get(code)
            if not q:
                continue
            price = _parse_float(q.get("ClosingPrice"))
            if not price or price <= 0:
                continue
            rec = _build_stock_record(
                code=code,
                name=str(bs_row.get("公司名稱") or q.get("Name") or code).strip(),
                market="TWSE",
                industry=industry_map.get(code, "其他"),
                bs_row=bs_row,
                price=price,
                change=_parse_float(q.get("Change")),
                volume_shares=_parse_float(q.get("TradeVolume")) or 0.0,
                trade_value=_parse_float(q.get("TradeValue")) or 0.0,
                trade_date=_roc_to_iso(q.get("Date") or latest_trade_date),
            )
            if rec:
                seen_codes.add(code)
                stocks.append(rec)
                rp = rec["report_period"]
                report_periods[rp] = report_periods.get(rp, 0) + 1

        # 2. Process OTC (TPEx) general-industry stocks
        for bs_row in tpex_bs:
            code = str(bs_row.get("SecuritiesCompanyCode") or "").strip()
            if not code or code in seen_codes:
                continue
            q = tpex_quotes.get(code)
            if not q:
                continue
            price = _parse_float(q.get("Close"))
            if not price or price <= 0:
                continue
            rec = _build_stock_record(
                code=code,
                name=str(bs_row.get("CompanyName") or q.get("CompanyName") or code).strip(),
                market="TPEx",
                industry=industry_map.get(code, "其他"),
                bs_row=bs_row,
                price=price,
                change=_parse_float(q.get("Change")),
                volume_shares=_parse_float(q.get("TradingShares")) or 0.0,
                trade_value=_parse_float(q.get("TransactionAmount")) or 0.0,
                trade_date=_roc_to_iso(q.get("Date") or latest_trade_date),
            )
            if rec:
                seen_codes.add(code)
                stocks.append(rec)
                rp = rec["report_period"]
                report_periods[rp] = report_periods.get(rp, 0) + 1

        # Compute default NCAV ranking map (proportional fair attribution) for daily rank-change tracking
        scored = []
        for s in stocks:
            _, ratio, _ = compute_liquidation_for_stock(s, 1.0, 0.0, "proportional")
            scored.append((s["code"], ratio))
        scored.sort(key=lambda x: x[1], reverse=True)
        default_ranks = {code: idx + 1 for idx, (code, _) in enumerate(scored)}

        prev_ranks = _load_previous_ranks(latest_trade_date or datetime.now(TAIPEI_TZ).strftime("%Y-%m-%d"))

        dominant_period = (
            max(report_periods.items(), key=lambda kv: kv[1])[0]
            if report_periods
            else ""
        )

        now_taipei = datetime.now(TAIPEI_TZ)
        snapshot = {
            "updated_at": now_taipei.strftime("%Y-%m-%d %H:%M:%S"),
            "updated_date": now_taipei.strftime("%Y-%m-%d"),
            "trade_date": latest_trade_date,
            "report_period": dominant_period,
            "total_stocks": len(stocks),
            "twse_count": sum(1 for s in stocks if s["market"] == "TWSE"),
            "tpex_count": sum(1 for s in stocks if s["market"] == "TPEx"),
            "default_ranks": default_ranks,
            "prev_ranks": prev_ranks,
            "stocks": stocks,
        }

        _CACHED_SNAPSHOT = snapshot
        LATEST_FILE.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")

        if latest_trade_date:
            hist_path = HISTORY_DIR / f"{latest_trade_date}.json"
            hist_payload = {
                "trade_date": latest_trade_date,
                "updated_at": snapshot["updated_at"],
                "total_stocks": len(stocks),
                "default_ranks": default_ranks,
            }
            hist_path.write_text(json.dumps(hist_payload, ensure_ascii=False), encoding="utf-8")

        return snapshot


def load_cached_snapshot() -> Optional[Dict[str, Any]]:
    global _CACHED_SNAPSHOT
    if _CACHED_SNAPSHOT is not None:
        return _CACHED_SNAPSHOT
    if LATEST_FILE.exists():
        try:
            _CACHED_SNAPSHOT = json.loads(LATEST_FILE.read_text(encoding="utf-8"))
            return _CACHED_SNAPSHOT
        except Exception:
            return None
    return None


def needs_daily_refresh(snapshot: Optional[Dict[str, Any]]) -> bool:
    """Return True if no snapshot exists, schema upgraded, or today's post-close update has not run yet."""
    if snapshot is None:
        return True
    stocks = snapshot.get("stocks") or []
    if not stocks or "industry" not in stocks[0]:
        return True
    now = datetime.now(TAIPEI_TZ)
    updated_at_str = snapshot.get("updated_at")
    if not updated_at_str:
        return True
    try:
        updated_dt = datetime.strptime(updated_at_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=TAIPEI_TZ)
    except ValueError:
        return True

    # If updated more than 24h ago, refresh
    if (now - updated_dt) > timedelta(hours=24):
        return True

    # On weekdays after 14:35 Taipei time, refresh if last update was before today 14:35
    if now.weekday() < 5:
        today_cutoff = now.replace(hour=14, minute=35, second=0, microsecond=0)
        if now >= today_cutoff and updated_dt < today_cutoff:
            return True

    return False


def query_top_ranking(
    snapshot: Dict[str, Any],
    mode: str = "ncav",
    current_rate: float = 1.0,
    non_current_rate: float = 0.0,
    nci_mode: str = "proportional",
    market: str = "all",
    min_volume_lots: float = 0.0,
    min_price: float = 0.0,
    min_current_ratio: float = 0.0,
    min_parent_ratio: float = 0.0,
    only_net_net: bool = False,
    search: str = "",
    limit: int = 100,
) -> Dict[str, Any]:
    """Rank all Taiwan stocks by Liquidation Value / Stock Price ratio (%) and return Top N."""
    if mode == "ncav":
        c_rate, nc_rate = 1.0, 0.0
        formula_label = "葛拉漢標準 NCAV（流動資產 100% − 總負債）"
    elif mode == "graham_conservative":
        c_rate, nc_rate = 0.80, 0.15
        formula_label = "葛拉漢折價清算（流動資產 80% + 非流動資產 15% − 總負債）"
    else:
        c_rate = max(0.0, min(1.0, current_rate))
        nc_rate = max(0.0, min(1.0, non_current_rate))
        formula_label = f"自訂折價（流動資產 {c_rate * 100:.0f}% + 非流動資產 {nc_rate * 100:.0f}% − 總負債）"

    if nci_mode == "proportional":
        formula_label += " × 母公司權益佔比（公允還原）"
    elif nci_mode == "full":
        formula_label += " − 全額少數股權（極保守）"
    else:
        formula_label += "（未調整少數股權）"

    prev_ranks: Dict[str, int] = snapshot.get("prev_ranks") or {}
    all_rows: List[Dict[str, Any]] = []

    for s in snapshot.get("stocks", []):
        if market != "all" and s["market"] != market:
            continue
        if s["volume_lots"] < min_volume_lots:
            continue
        if s["close_price"] < min_price:
            continue
        if min_current_ratio > 0:
            if s["current_ratio"] is None or s["current_ratio"] < min_current_ratio:
                continue

        liq_per_share, liq_to_price_pct, parent_ratio = compute_liquidation_for_stock(
            s, c_rate, nc_rate, nci_mode
        )
        if min_parent_ratio > 0 and parent_ratio < min_parent_ratio:
            continue

        # Also compute pure NCAV under the same nci_mode for side-by-side reference
        ncav_per_share, ncav_to_price_pct, _ = compute_liquidation_for_stock(
            s, 1.0, 0.0, nci_mode
        )

        if only_net_net and liq_to_price_pct < 150.0:
            continue

        all_rows.append(
            {
                **s,
                "parent_equity_ratio": round(parent_ratio, 4),
                "liquidation_per_share": round(liq_per_share, 2),
                "liquidation_to_price_pct": round(liq_to_price_pct, 2),
                "ncav_per_share": round(ncav_per_share, 2),
                "ncav_to_price_pct": round(ncav_to_price_pct, 2),
                "net_net_buy_price": round(liq_per_share * (2.0 / 3.0), 2),
                "is_net_net": liq_to_price_pct >= 150.0,
                "above_price": liq_to_price_pct >= 100.0,
            }
        )

    # Sort descending by Liquidation Value / Stock Price (%)
    all_rows.sort(key=lambda r: r["liquidation_to_price_pct"], reverse=True)

    # Assign exact market rank (before search filtering so search still displays true rank!)
    for idx, row in enumerate(all_rows):
        rank = idx + 1
        row["rank"] = rank
        prev = (
            prev_ranks.get(row["code"])
            if (
                mode == "ncav"
                and nci_mode == "proportional"
                and market == "all"
                and min_volume_lots == 0
                and min_price == 0
                and min_current_ratio == 0
                and min_parent_ratio == 0
                and not only_net_net
            )
            else None
        )
        row["rank_change"] = (prev - rank) if prev is not None else None

    # Market-wide stats on eligible pool
    above_100_count = sum(1 for r in all_rows if r["liquidation_to_price_pct"] >= 100.0)
    net_net_count = sum(1 for r in all_rows if r["liquidation_to_price_pct"] >= 150.0)
    top100_slice = all_rows[:100]
    top100_avg_ratio = (
        round(sum(r["liquidation_to_price_pct"] for r in top100_slice) / len(top100_slice), 1)
        if top100_slice
        else 0.0
    )
    top1_ratio = round(top100_slice[0]["liquidation_to_price_pct"], 1) if top100_slice else 0.0

    # Apply search filter if provided (matches code, name, or industry)
    q = search.strip().upper()
    if q:
        filtered = [
            r
            for r in all_rows
            if q in r["code"].upper()
            or q in r["name"].upper()
            or q in (r.get("industry") or "").upper()
        ][:limit]
    else:
        filtered = all_rows[:limit]

    return {
        "meta": {
            "trade_date": snapshot.get("trade_date"),
            "report_period": snapshot.get("report_period"),
            "updated_at": snapshot.get("updated_at"),
            "total_market_stocks": snapshot.get("total_stocks", 0),
            "twse_count": snapshot.get("twse_count", 0),
            "tpex_count": snapshot.get("tpex_count", 0),
            "eligible_count": len(all_rows),
            "above_100_count": above_100_count,
            "net_net_count": net_net_count,
            "top100_avg_ratio": top100_avg_ratio,
            "top1_ratio": top1_ratio,
            "formula_label": formula_label,
            "mode": mode,
            "current_rate": c_rate,
            "non_current_rate": nc_rate,
            "nci_mode": nci_mode,
        },
        "items": filtered,
    }
