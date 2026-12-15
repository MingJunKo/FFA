# Cape Freight Intelligence — Baltic indices & FFA dashboard

A Tableau-style freight dashboard (light and dark mode) built on the **Baltic Exchange Market Data API**.
It's plain HTML/JS with **no CDN or library dependencies**, so it runs on locked-down work PCs. The fetcher is Python with the standard library only.

| Tab | What's on it |
|---|---|
| **Overview** | One KPI tile per index (last, d/d, 1W, 1M, 3M sparkline, 52-week range) · index trend (absolute or rebased) · C5TC forward-curve snapshot · **momentum & relative-strength table** (1D…1Y returns, 1Y percentile, 3M z-score, MA trend, RS rank) · spreads & ratios (182 premium, Cape/Panamax, C3–C5, C3/C5, C5 per $10k of C5TC, C14–C10) |
| **FFA** | Forward curve (latest vs 1W vs 1M ago, with spot) · contracts table (last, change, day VWAP, lots, vs spot) · Q/H/Cal strips (printed, or implied from months) · Baltic intraday averages · front month vs spot, and basis · cleared lots by venue · FFADV_T · options (put/call volumes, recent prints) · trade blotter |
| **Seasonality** | Current year vs last year vs 5-year average, with a min–max band · monthly-average heat table |
| **Fixtures** | Baltic dry fixtures (Voyage: Ore, Timecharter, Period) with a search filter |

The date-range shelf (1M…All) applies across the whole workbook. The theme choice is remembered per browser.

## Setup (once)

```bash
git clone https://github.com/MingJunKo/FFA.git
cd FFA
copy .env.example .env        # (cp on Mac/Linux) then edit .env:
#   BALTIC_API_KEY  = key from the portal (key icon, top right)
#   BALTIC_FEED_ID  = the feed's API identifier shown under the feed name
```

## Daily use

```bash
python fetch_baltic.py         # incremental, takes seconds. Run after the London index publication
python fetch_baltic.py --full  # rebuild all history (indices from 2016, ~400 days of trades)
```

Then **double-click `index.html`**. It loads `data/baltic.js` automatically, with no server needed.
On Windows, `update.bat` does both steps. On Mac/Linux, `./update.sh` fetches and then serves the page at http://localhost:8765.

Options: `--index-start 2010-01-01`, `--trade-days 730`, `--fixture-days 30`.

### How the FFA curve is built

The API provides cleared trades (`groupedTrades`), not an assessed forward curve. For each contract month the dashboard:

1. takes the **last cleared outright print** from the past 14 days;
2. falls back to a **strip leg** if no outright printed in that window. Strip legs are shown in *italics*. Baltic reports Q/Cal strips as monthly legs at the strip price, and the dashboard detects these by grouping legs that share a timestamp, price and size across consecutive months;
3. puts Spot (the Baltic index) at the front for context.

## Hosted version (GitHub Pages, auto-updating)

Live at **https://mingjunko.github.io/FFA/**. The `Update Baltic data & deploy` workflow (`.github/workflows/update.yml`):

- runs on weekdays at 13:20 UTC (after the London index publication) and 17:40 UTC (after FFA clearing), on every push, and on demand from **Actions → Run workflow**. Tick *full* to rebuild history;
- reads `BALTIC_API_KEY` and `BALTIC_FEED_ID` from **repo secrets**;
- restores the previous data from the live site, fetches only what's new, and deploys dashboard + data **straight to Pages**.

**Data is never committed to the repo.** It exists only in the deployed Pages site. The site is marked `noindex` with a `robots.txt` disallow, but anyone with the URL can still open it. Baltic data is licensed, so keep the link to yourself.

Pages source must be set to **GitHub Actions** (Settings → Pages → Source).

Locally, `.env` and `data/` are git-ignored. Don't force-add them.

## Files

```
index.html            workbook layout
assets/style.css      Tableau-style theme, light + dark
assets/charts.js      tiny SVG chart kit (line, bars, sparkline, hover tooltips)
assets/app.js         analytics + rendering
assets/demo.js        synthetic demo data generator (not Baltic data)
fetch_baltic.py       API → data/baltic.json + data/baltic.js
```

## Roadmap — quant layer (next)

The data file already holds daily index history plus every cleared FFA trade, which is what these need:

- Basis / roll-yield signals (M+1 and Q+1 vs spot), plus mean-reversion of basis z-scores
- Index momentum and seasonality backtests on C5TC / C5 (trend filters, seasonal long/short windows)
- Term-structure regimes (contango vs backwardation) and their forward returns
- Volume / open-interest proxies from cleared lots and FFADV_T
- Event studies on extreme σ moves in spot and what the curve did next
