#!/usr/bin/env python3
"""
fetch_baltic.py - pull your Baltic Exchange API feed into data/baltic.json (+ data/baltic.js)

Standard library only (no pip installs needed), so it runs on a locked-down work PC.

Setup
-----
1. Copy .env.example to .env and fill in:
       BALTIC_API_KEY=...      (portal -> key icon; NEVER commit this)
       BALTIC_FEED_ID=...      (the feed's API identifier shown under the feed name, e.g. FDSA...)
2. python fetch_baltic.py            # incremental update (fast, run daily after ~13:00 London)
   python fetch_baltic.py --full     # rebuild full history

Output
------
data/baltic.json  - consumed by the dashboard when served over http
data/baltic.js    - same data as `window.BALTIC_DATA = {...}` so index.html also works
                    when opened straight from disk (file://)

Both files are git-ignored: Baltic data is licensed to you/BHP and must not be published.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BASE = os.environ.get("BALTIC_API_BASE", "https://api.balticexchange.com/api")
VERSION = "v1.3"
ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
OUT_JSON = DATA_DIR / "baltic.json"
OUT_JS = DATA_DIR / "baltic.js"


# --------------------------------------------------------------------------- config
def load_env() -> None:
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def iso(d: dt.date) -> str:
    return d.strftime("%Y-%m-%dT00:00:00")


# --------------------------------------------------------------------------- http
class Api:
    def __init__(self, key: str, feed: str, pause: float = 0.4):
        self.key, self.feed, self.pause = key, feed, pause
        self._range_cache: dict = {}

    def item_range(self, path: str, item: dict, need: str, a: dt.date, b: dt.date):
        """Try the per-item endpoint; if it errors or lacks `need`, fall back to the whole
        feed for that date range (cached, so several items share one download)."""
        params = {"from": iso(a), "to": iso(b + dt.timedelta(days=1))}
        try:
            obj = pick(self.get(path, **params), item)
            if isinstance(obj, dict) and need in obj:
                return obj
        except urllib.error.HTTPError as e:
            if e.code == 401:
                raise
        key = (a, b)
        if key not in self._range_cache:
            self._range_cache[key] = self.get("/data", **params) or []
        return pick(self._range_cache[key], item)

    def get(self, path: str, **params):
        q = {k: v for k, v in params.items() if v is not None}
        url = f"{BASE}/{VERSION}/feed/{self.feed}{path}"
        if q:
            url += "?" + urllib.parse.urlencode(q)
        req = urllib.request.Request(url, headers={"x-apikey": self.key, "Accept": "application/json"})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    body = r.read().decode("utf-8")
                time.sleep(self.pause)
                return json.loads(body) if body.strip() else None
            except urllib.error.HTTPError as e:
                if e.code in (429, 500, 502, 503, 504) and attempt < 3:
                    time.sleep(2 ** attempt * 2)
                    continue
                raise
            except urllib.error.URLError:
                if attempt < 3:
                    time.sleep(2 ** attempt * 2)
                    continue
                raise


def pick(resp, item: dict):
    """Per-item endpoints may return the object, a list, or a wrapper; find our item."""
    if resp is None:
        return None
    if isinstance(resp, list):
        for r in resp:
            if isinstance(r, dict) and (r.get("id") == item.get("id") or r.get("apiIdentifier") == item.get("apiIdentifier")):
                return r
        return resp[0] if len(resp) == 1 and isinstance(resp[0], dict) else None
    if isinstance(resp, dict):
        return resp
    return None


def kind_of(item: dict) -> str:
    if "fixtures" in item:
        return "fixtures"
    if "groupedTrades" in item or "intradayTrades" in item:
        return "options" if ("OPT" in str(item.get("id", "")).upper() or "option" in str(item.get("category", "")).lower()) else "futures"
    return "index"


def chunks(start: dt.date, end: dt.date, days: int):
    cur = start
    while cur <= end:
        nxt = min(cur + dt.timedelta(days=days - 1), end)
        yield cur, nxt
        cur = nxt + dt.timedelta(days=1)


# --------------------------------------------------------------------------- compaction
def ms_to_date(v):
    try:
        return dt.datetime.fromtimestamp(int(v) / 1000, dt.timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OSError):
        return v


def compact_trade(t: dict) -> list:
    # [clearedDay, tradedAt, year, month, qty, price, premium, optType, provider]
    return [
        str(t.get("clearedOnDate") or "")[:10],
        str(t.get("tradedDate") or "")[:16],
        t.get("year"), t.get("month"), t.get("quantity"),
        t.get("strikePrice"), t.get("premium"), t.get("optionsType"), t.get("provider"),
    ]


FIX_FIELDS = ["date", "shipName", "dwt", "buildYear", "voyageType", "deliveryArea", "deliveryPort",
              "loadArea", "loadPort", "dischargePort", "rangeStart", "rangeEnd", "cargoSize",
              "rateAndTerms", "charterer", "tripDescriptionPeriodInfo", "viaPortReletRateBallastBonus",
              "period", "relet", "fixtureString", "comment"]


def compact_fixture(f: dict) -> dict:
    out = {k: f.get(k) for k in FIX_FIELDS if f.get(k) not in (None, "")}
    for k in ("rangeStart", "rangeEnd"):
        if k in out:
            out[k] = ms_to_date(out[k])
    return out


# --------------------------------------------------------------------------- main fetch
def fetch(api: Api, args, prev: dict | None) -> dict:
    today = dt.date.today()
    latest = api.get("/data") or []
    print(f"Feed has {len(latest)} items: {', '.join(str(i.get('id')) for i in latest)}")

    out = {
        "meta": {"generatedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "feed": api.feed,
                 "source": "Baltic Exchange Market Data API", "lastDatumChangeOn": None},
        "indices": {}, "ffa": {}, "fixtures": {},
    }
    try:
        out["meta"]["lastDatumChangeOn"] = api.get("/latestDatumChangeOn")
    except Exception:  # noqa: BLE001
        pass

    prev = prev or {}
    idx_start = dt.date.fromisoformat(args.index_start)
    trade_start = today - dt.timedelta(days=args.trade_days)
    fix_start = today - dt.timedelta(days=args.fixture_days)

    for item in latest:
        code = str(item.get("id"))
        kind = kind_of(item)
        ident = item.get("apiIdentifier")

        if kind == "index":
            old = (prev.get("indices") or {}).get(code)
            series = {d: v for d, v in (old or {}).get("series", [])} if old and not args.full else {}
            start = idx_start
            if series:
                start = dt.date.fromisoformat(max(series)) - dt.timedelta(days=7)
            first = item.get("datumStartOn")
            if first:
                start = max(start, dt.date.fromisoformat(first[:10]))
            got = 0
            for a, b in chunks(start, today, 366):
                obj = api.item_range(f"/source/{ident}/data", item, "data", a, b)
                for p in (obj or {}).get("data", []) or []:
                    if p.get("value") is not None:
                        series[str(p["date"])[:10]] = p["value"]
                        got += 1
            out["indices"][code] = {
                "name": item.get("shortDescription"), "group": item.get("displayGroup"),
                "unit": item.get("datumUnit"), "precision": item.get("datumPrecision"),
                "series": sorted(series.items()),
            }
            print(f"  {code:<12} index    {len(series):>5} pts (+{got})")

        elif kind in ("futures", "options"):
            old = (prev.get("ffa") or {}).get(code)
            trades = list((old or {}).get("trades", [])) if old and not args.full else []
            start = trade_start
            if trades:
                start = dt.date.fromisoformat(max(t[0] for t in trades if t[0])) - dt.timedelta(days=3)
                trades = [t for t in trades if t[0] and t[0] < start.isoformat()]  # replace overlap window
            intraday = []
            for a, b in chunks(start, today, 31):
                obj = api.item_range(f"/balticCode/{ident}/data", item, "groupedTrades", a, b)
                for g in (obj or {}).get("groupedTrades", []) or []:
                    for t in g.get("trades", []) or []:
                        row = compact_trade(t)
                        if not row[0]:
                            row[0] = str(g.get("clearedOnDate") or "")[:10]
                        if row[0] >= start.isoformat():
                            trades.append(row)
                intraday.extend((obj or {}).get("intradayTrades", []) or [])
            # keep only the last few intraday snapshots
            seen, intr = set(), []
            for g in sorted(intraday, key=lambda g: g.get("tradedOn", ""), reverse=True):
                if g.get("tradedOn") not in seen:
                    seen.add(g.get("tradedOn"))
                    intr.append(g)
            if not intr and old:
                intr = old.get("intraday", [])
            trades.sort(key=lambda t: (t[0], t[1]))
            out["ffa"][code] = {
                "name": item.get("name") or item.get("shortDescription"), "kind": kind,
                "sector": item.get("sector"), "vessel": item.get("vessel"),
                "category": item.get("category"), "description": item.get("shortDescription"),
                "trades": trades, "intraday": intr[:5],
            }
            print(f"  {code:<12} {kind:<8} {len(trades):>5} trades")

        elif kind == "fixtures":
            old = (prev.get("fixtures") or {}).get(code)
            rows = []
            for a, b in chunks(fix_start, today, 15):
                obj = api.item_range(f"/dryFixtureType/{ident}/data", item, "fixtures", a, b)
                rows.extend(compact_fixture(f) for f in (obj or {}).get("fixtures", []) or [])
            if not rows and old:
                rows = old.get("rows", [])
            dedup = {json.dumps(r, sort_keys=True): r for r in rows}
            rows = sorted(dedup.values(), key=lambda r: r.get("date", ""), reverse=True)
            out["fixtures"][code] = {"name": item.get("name"), "rows": rows}
            print(f"  {code:<12} fixtures {len(rows):>5} rows")

    return out


def main() -> int:
    load_env()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--full", action="store_true", help="ignore existing data and rebuild")
    ap.add_argument("--index-start", default="2016-01-01", help="earliest index date (default 2016-01-01)")
    ap.add_argument("--trade-days", type=int, default=400, help="days of FFA/option trades to keep on a full pull")
    ap.add_argument("--fixture-days", type=int, default=21, help="days of fixtures to pull")
    args = ap.parse_args()

    key, feed = os.environ.get("BALTIC_API_KEY"), os.environ.get("BALTIC_FEED_ID")
    if not key or not feed:
        print("Set BALTIC_API_KEY and BALTIC_FEED_ID in .env (see .env.example)", file=sys.stderr)
        return 2

    prev = None
    if OUT_JSON.exists() and not args.full:
        try:
            prev = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            prev = None

    data = fetch(Api(key, feed), args, prev)
    DATA_DIR.mkdir(exist_ok=True)
    txt = json.dumps(data, separators=(",", ":"))
    OUT_JSON.write_text(txt, encoding="utf-8")
    OUT_JS.write_text("window.BALTIC_DATA=" + txt + ";\n", encoding="utf-8")
    print(f"\nWrote {OUT_JSON.relative_to(ROOT)} ({len(txt)/1e6:.2f} MB) and {OUT_JS.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
