import asyncio
import base64
import csv
import io
import os
import secrets
import socket
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from detail_fetcher import fetch_stock_detail_breakdown
from scanner import (
    TAIPEI_TZ,
    load_cached_snapshot,
    needs_daily_refresh,
    query_top_ranking,
    refresh_full_market_snapshot,
)
from trend_fetcher import fetch_trends_batch


async def _daily_scheduler_loop():
    """Automatically refresh full-market Taiwan data every weekday at 14:35 Taipei time."""
    while True:
        try:
            now = datetime.now(TAIPEI_TZ)
            target = now.replace(hour=14, minute=35, second=0, microsecond=0)
            if now >= target:
                target = target + timedelta(days=1)
            # Skip weekends (Sat=5, Sun=6)
            while target.weekday() >= 5:
                target = target + timedelta(days=1)

            wait_seconds = max(30.0, (target - now).total_seconds())
            await asyncio.sleep(wait_seconds)
            await refresh_full_market_snapshot()
        except asyncio.CancelledError:
            break
        except Exception:
            await asyncio.sleep(300)


@asynccontextmanager
async def lifespan(app: FastAPI):
    snap = load_cached_snapshot()
    if needs_daily_refresh(snap):
        try:
            await refresh_full_market_snapshot()
        except Exception:
            pass
    task = asyncio.create_task(_daily_scheduler_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(
    title="全台股清算價值佔股價比例 Top 100 排行 API",
    description="Full-market TWSE + TPEx Graham Liquidation Value Screener with daily updates",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Optional HTTP Basic Auth when APP_PASSWORD env var is set in cloud deployment
@app.middleware("http")
async def optional_password_guard(request: Request, call_next):
    required_password = os.getenv("APP_PASSWORD", "").strip()
    if not required_password or request.url.path == "/api/health":
        return await call_next(request)

    auth = request.headers.get("Authorization", "")
    if auth.startswith("Basic "):
        try:
            decoded = base64.b64decode(auth[6:]).decode("utf-8")
            _, _, pwd = decoded.partition(":")
            if secrets.compare_digest(pwd, required_password):
                return await call_next(request)
        except Exception:
            pass

    return Response(
        content="需要密碼才能檢視此台股清算價值排行榜",
        status_code=401,
        headers={"WWW-Authenticate": 'Basic realm="TW Liquidation Top 100"'},
    )


def _get_lan_ip() -> Optional[str]:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


@app.get("/api/health")
def health():
    snap = load_cached_snapshot()
    return {
        "status": "ok",
        "service": "tw-liquidation-top100",
        "has_snapshot": snap is not None,
        "trade_date": snap.get("trade_date") if snap else None,
        "updated_at": snap.get("updated_at") if snap else None,
    }


@app.get("/api/network-info")
def network_info():
    lan_ip = _get_lan_ip()
    return {
        "lan_ip": lan_ip,
        "mobile_url": f"http://{lan_ip}:5174" if lan_ip else None,
    }


@app.get("/api/ranking")
async def get_ranking(
    mode: str = Query("ncav", description="ncav | graham_conservative | custom"),
    current_rate: float = Query(1.0, ge=0.0, le=1.0),
    non_current_rate: float = Query(0.0, ge=0.0, le=1.0),
    nci_mode: str = Query("proportional", description="proportional | full | none"),
    market: str = Query("all", description="all | TWSE | TPEx"),
    min_volume_lots: float = Query(0.0, ge=0.0),
    min_price: float = Query(0.0, ge=0.0),
    min_current_ratio: float = Query(0.0, ge=0.0),
    min_parent_ratio: float = Query(0.0, ge=0.0, le=1.0),
    only_net_net: bool = Query(False),
    search: str = Query(""),
    limit: int = Query(100, ge=1, le=500),
):
    snap = load_cached_snapshot()
    if needs_daily_refresh(snap):
        try:
            snap = await refresh_full_market_snapshot()
        except Exception as e:
            if snap is None:
                raise HTTPException(status_code=502, detail=f"無法從證交所／櫃買中心更新資料：{e}")
    if snap is None:
        raise HTTPException(status_code=503, detail="尚無全市場資料，請點擊重新整理。")

    return query_top_ranking(
        snapshot=snap,
        mode=mode,
        current_rate=current_rate,
        non_current_rate=non_current_rate,
        nci_mode=nci_mode,
        market=market,
        min_volume_lots=min_volume_lots,
        min_price=min_price,
        min_current_ratio=min_current_ratio,
        min_parent_ratio=min_parent_ratio,
        only_net_net=only_net_net,
        search=search,
        limit=limit,
    )


@app.post("/api/refresh")
async def force_refresh():
    """Manually trigger immediate full-market refresh from TWSE & TPEx OpenAPI."""
    try:
        snap = await refresh_full_market_snapshot()
        return {
            "status": "updated",
            "trade_date": snap.get("trade_date"),
            "report_period": snap.get("report_period"),
            "updated_at": snap.get("updated_at"),
            "total_stocks": snap.get("total_stocks"),
            "twse_count": snap.get("twse_count"),
            "tpex_count": snap.get("tpex_count"),
        }
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"更新全市場資料失敗：{e}")


@app.get("/api/stock/{code}/detail")
def get_stock_detail(code: str, market: str = Query("TWSE")):
    return fetch_stock_detail_breakdown(code, market=market)


class TrendBatchItem(BaseModel):
    code: str
    market: str = "TWSE"


class TrendBatchRequest(BaseModel):
    items: List[TrendBatchItem]


@app.post("/api/trends/batch")
async def get_trends_batch(req: TrendBatchRequest):
    """Fetch 1Q / 6M / 1Y / 3Y price trends and sparklines for a list of Taiwan stocks."""
    trends = await fetch_trends_batch([{"code": it.code, "market": it.market} for it in req.items])
    return {"trends": trends}


@app.get("/api/export/csv")
async def export_csv(
    mode: str = Query("ncav"),
    current_rate: float = Query(1.0, ge=0.0, le=1.0),
    non_current_rate: float = Query(0.0, ge=0.0, le=1.0),
    nci_mode: str = Query("proportional"),
    market: str = Query("all"),
    min_volume_lots: float = Query(0.0, ge=0.0),
    min_price: float = Query(0.0, ge=0.0),
    min_current_ratio: float = Query(0.0, ge=0.0),
    min_parent_ratio: float = Query(0.0, ge=0.0, le=1.0),
    only_net_net: bool = Query(False),
    search: str = Query(""),
    limit: int = Query(100, ge=1, le=500),
):
    snap = load_cached_snapshot()
    if snap is None:
        snap = await refresh_full_market_snapshot()

    res = query_top_ranking(
        snapshot=snap,
        mode=mode,
        current_rate=current_rate,
        non_current_rate=non_current_rate,
        nci_mode=nci_mode,
        market=market,
        min_volume_lots=min_volume_lots,
        min_price=min_price,
        min_current_ratio=min_current_ratio,
        min_parent_ratio=min_parent_ratio,
        only_net_net=only_net_net,
        search=search,
        limit=limit,
    )

    buf = io.StringIO()
    # UTF-8 BOM for clean Excel Traditional Chinese rendering
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "排名",
            "代號",
            "名稱",
            "產業別",
            "市場別",
            "收盤價(元)",
            "漲跌幅(%)",
            "清算價值(元/股)",
            "清算價值佔股價(%)",
            "葛拉漢2/3買點(元)",
            "一般每股淨值(元)",
            "股價淨值比(P/B)",
            "流動比率(%)",
            "負債比(%)",
            "成交量(張)",
            "市值(億)",
            "財報季度",
            "收盤日期",
        ]
    )
    for row in res["items"]:
        writer.writerow(
            [
                row["rank"],
                row["code"],
                row["name"],
                row.get("industry", ""),
                row["market_label"],
                row["close_price"],
                row["change_pct"],
                row["liquidation_per_share"],
                row["liquidation_to_price_pct"],
                row["net_net_buy_price"],
                row["bvps"],
                row["pb_ratio"] if row["pb_ratio"] is not None else "",
                round(row["current_ratio"] * 100, 1) if row["current_ratio"] is not None else "",
                round(row["debt_ratio"] * 100, 1) if row["debt_ratio"] is not None else "",
                row["volume_lots"],
                row["market_cap_yi"],
                row["report_period"],
                row["trade_date"],
            ]
        )

    trade_date = res["meta"].get("trade_date") or "latest"
    filename = f"tw_liquidation_top100_{trade_date}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# Serve built React frontend in unified cloud deployment (single-service mode)
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")


@app.get("/{full_path:path}")
async def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    index_file = FRONTEND_DIST / "index.html"
    if not index_file.is_file():
        return {"service": "tw-liquidation-top100", "message": "Backend running; frontend dist not built yet."}
    candidate = (FRONTEND_DIST / full_path).resolve()
    if full_path and str(candidate).startswith(str(FRONTEND_DIST.resolve())) and candidate.is_file():
        return FileResponse(str(candidate))
    return FileResponse(str(index_file))
