/* Cape Freight Intelligence — dashboard logic */
(function () {
  "use strict";
  const DAY = 864e5;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const C = window.Charts;

  // Fixed entity → colour slot (colour follows the entity, never its rank)
  const ORDER = ["C5TC", "C5", "C3", "P5TC", "C5TC (182)", "C10_182", "C14_182", "FFADV_T"];
  const slot = code => { const i = ORDER.indexOf(code); return `var(--s${i >= 0 ? i + 1 : 8})`; };
  const FFA_SPOT = code => code.replace(/-(FFA|OPT)TR$/, "");

  const S = {
    range: "1Y", mode: "abs", selected: new Set(["C5TC", "C5TC (182)", "P5TC"]),
    ffa: null, seasonIdx: "C5TC", fixType: null, fixQuery: "", view: "overview",
    rsSort: { k: "rs", dir: -1 },
  };
  let D = null; // processed data

  // ------------------------------------------------------------------ utils
  const ms = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const dstr = t => new Date(t).toISOString().slice(0, 10);
  const mkey = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
  const mlabel = k => C.MON[+k.slice(5, 7) - 1] + " " + k.slice(2, 4);
  const addM = (k, n) => { const y = +k.slice(0, 4), m = +k.slice(5, 7) - 1 + n; return mkey(y + Math.floor(m / 12), (((m % 12) + 12) % 12) + 1); };
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };

  function fmtV(v, unit, prec) {
    if (v == null || !isFinite(v)) return "–";
    const p = prec != null ? prec : (/day/i.test(unit || "") || Math.abs(v) >= 1000 ? 0 : 2);
    return v.toLocaleString("en-US", { minimumFractionDigits: p, maximumFractionDigits: p });
  }
  const pct = v => (v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : "") + (v * 100).toFixed(1) + "%");
  const cls = v => (v == null || !isFinite(v) || Math.abs(v) < 1e-9 ? "" : v > 0 ? "up" : "dn");
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function at(pts, t) { // value at or before t
    let lo = 0, hi = pts.length - 1, ans = null;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= t) { ans = pts[m]; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  function rangeStart(lastT) {
    const d = new Date(lastT), y = d.getUTCFullYear();
    switch (S.range) {
      case "1M": return lastT - 31 * DAY; case "3M": return lastT - 92 * DAY; case "6M": return lastT - 183 * DAY;
      case "YTD": return Date.UTC(y, 0, 1); case "1Y": return lastT - 366 * DAY; case "3Y": return lastT - 3 * 366 * DAY;
      case "5Y": return lastT - 5 * 366 * DAY; default: return -Infinity;
    }
  }
  const inRange = (pts, lastT) => { const s = rangeStart(lastT); return pts.filter(p => p[0] >= s); };
  const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

  // ------------------------------------------------------------------ processing
  function process(raw) {
    const idx = {};
    for (const [code, o] of Object.entries(raw.indices || {})) {
      const pts = (o.series || []).map(([d, v]) => [ms(d), +v]).filter(p => isFinite(p[1])).sort((a, b) => a[0] - b[0]);
      if (pts.length) idx[code] = { code, name: o.name || code, group: o.group || "", unit: o.unit || "", prec: o.precision, pts };
    }
    const ffa = {};
    for (const [code, o] of Object.entries(raw.ffa || {})) {
      const trades = (o.trades || []).map(r => ({
        dayS: r[0], day: ms(r[0]), at: r[1] || r[0], y: r[2], m: r[3], key: mkey(r[2], r[3]),
        qty: +r[4] || 0, px: r[5] != null ? +r[5] : null, prem: r[6] != null ? +r[6] : null, type: r[7], prov: r[8], strip: null,
      })).filter(t => t.y && t.m);
      detectStrips(trades);
      trades.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      ffa[code] = { code, spot: FFA_SPOT(code), kind: o.kind || (/OPT/.test(code) ? "options" : "futures"), name: o.name || code, desc: o.description || "", sector: o.sector, trades, intraday: o.intraday || [] };
    }
    const fixtures = raw.fixtures || {};
    const allLast = Math.max(...Object.values(idx).map(i => i.pts[i.pts.length - 1][0]), -Infinity);
    return { meta: raw.meta || {}, idx, ffa, fixtures, last: allLast, demo: !!(raw.meta && raw.meta.demo) };
  }

  // Strip legs (Q / H / Cal) are reported as monthly legs at the strip price: group them.
  function detectStrips(trades) {
    const groups = new Map();
    for (const t of trades) {
      const g = [t.at, t.px, t.qty, t.prov, t.type, t.prem].join("|");
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(t);
    }
    for (const legs of groups.values()) {
      if (legs.length < 2) continue;
      const nums = [...new Set(legs.map(t => t.y * 12 + (t.m - 1)))].sort((a, b) => a - b);
      const consecutive = nums.every((n, i) => !i || n === nums[i - 1] + 1);
      if (!consecutive || nums.length < 2) continue; // repeated identical outrights
      const y = Math.floor(nums[0] / 12), m0 = (nums[0] % 12) + 1, n = nums.length, yy = String(y).slice(2);
      let label = `${C.MON[m0 - 1]}${yy}+${n}m`;
      if (n === 3 && (m0 - 1) % 3 === 0) label = `Q${(m0 + 2) / 3} ${yy}`;
      else if (n === 6 && (m0 === 1 || m0 === 7)) label = `${m0 === 1 ? "H1" : "H2"} ${yy}`;
      else if (n === 12 && m0 === 1) label = `Cal ${yy}`;
      else if (n === 2) label = `${C.MON[m0 - 1]}/${C.MON[m0 % 12]} ${yy}`;
      const per = legs.length / n; // legs per month (should be 1)
      for (const t of legs) { t.strip = label; t.stripN = n; t.stripPer = per; }
    }
  }

  // ------------------------------------------------------------------ analytics
  function stats(ix) {
    const p = ix.pts, last = p[p.length - 1], prev = p[p.length - 2];
    const r = days => { const b = at(p, last[0] - days * DAY); return b && b[1] ? last[1] / b[1] - 1 : null; };
    const y0 = at(p, Date.UTC(new Date(last[0]).getUTCFullYear(), 0, 1) - 1);
    const yr = p.filter(q => q[0] > last[0] - 366 * DAY).map(q => q[1]);
    const m3 = p.filter(q => q[0] > last[0] - 92 * DAY).map(q => q[1]);
    const ma = n => mean(p.slice(-n).map(q => q[1]));
    const lo = Math.min(...yr), hi = Math.max(...yr);
    return {
      last: last[1], lastT: last[0], d1: prev ? last[1] - prev[1] : null, d1p: prev && prev[1] ? last[1] / prev[1] - 1 : null,
      w1: r(7), m1: r(30), m3: r(91), m6: r(182), y1: r(365), ytd: y0 && y0[1] ? last[1] / y0[1] - 1 : null,
      lo, hi, pctl: yr.filter(v => v <= last[1]).length / (yr.length || 1),
      z: m3.length > 5 ? (last[1] - mean(m3)) / (sd(m3) || 1) : null,
      ma20: ma(20), ma50: ma(50),
    };
  }

  function rsTable() {
    const rows = Object.values(D.idx).filter(i => i.code !== "FFADV_T").map(i => ({ ix: i, st: stats(i) }));
    const rank = key => { const vals = rows.map(r => r.st[key]).filter(v => v != null).sort((a, b) => a - b); rows.forEach(r => { r["r_" + key] = r.st[key] == null ? 0.5 : (vals.filter(v => v <= r.st[key]).length - 1) / Math.max(1, vals.length - 1); }); };
    ["m1", "m3", "m6"].forEach(rank);
    rows.forEach(r => {
      r.rs = Math.max(1, Math.round((0.4 * r.r_m1 + 0.3 * r.r_m3 + 0.3 * r.r_m6) * 98 + 1));
      const s = r.st;
      r.trend = s.last > s.ma20 && s.ma20 > s.ma50 ? "Uptrend" : s.last < s.ma20 && s.ma20 < s.ma50 ? "Downtrend" : "Mixed";
    });
    return rows;
  }

  // FFA helpers
  const futures = () => Object.values(D.ffa).filter(f => f.kind === "futures");
  const options = () => Object.values(D.ffa).filter(f => f.kind === "options");
  const tradeDays = f => [...new Set(f.trades.map(t => t.day))].sort((a, b) => a - b);

  function curveOn(f, t, lookback = 14) {
    const out = {}, lo = t - lookback * DAY;
    for (const tr of f.trades) {
      if (tr.day > t || tr.day < lo || tr.px == null) continue;
      const cur = out[tr.key];
      const better = !cur || (cur.src === "strip" && !tr.strip) || ((!!cur.strip === !!tr.strip) && tr.at >= cur.at);
      if (better) out[tr.key] = { px: tr.px, at: tr.at, src: tr.strip ? "strip" : "outright", strip: tr.strip };
    }
    return out;
  }
  function dayStats(f, t) {
    const out = {};
    for (const tr of f.trades) {
      if (tr.day !== t || tr.px == null) continue;
      const o = out[tr.key] || (out[tr.key] = { v: 0, q: 0, n: 0, hi: -Infinity, lo: Infinity });
      o.v += tr.px * tr.qty; o.q += tr.qty; o.n++; o.hi = Math.max(o.hi, tr.px); o.lo = Math.min(o.lo, tr.px);
    }
    for (const k in out) out[k].vwap = out[k].q ? out[k].v / out[k].q : null;
    return out;
  }
  const dayOnOrBefore = (days, t) => { let a = null; for (const d of days) if (d <= t) a = d; return a; };

  // ------------------------------------------------------------------ render: shell
  function setTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    store.set("cfi-theme", t);
    $("#themeBtn").textContent = t === "dark" ? "☀ Light" : "☾ Dark";
    if (D) renderAll();
  }

  function renderAll() {
    if (!D) return;
    $("#asof").innerHTML = `Data to <b>${C.fmtDate(D.last)}</b>` + (D.meta.generatedAt ? ` · pulled ${esc(D.meta.generatedAt.replace("T", " ").slice(0, 16))} UTC` : "");
    $("#demoBanner").classList.toggle("hidden", !D.demo);
    renderShelf();
    if (S.view === "overview") renderOverview();
    if (S.view === "ffa") renderFfa();
    if (S.view === "season") renderSeason();
    if (S.view === "fixtures") renderFixtures();
  }

  function renderShelf() {
    $$(".seg[data-k=range] button").forEach(b => b.classList.toggle("on", b.dataset.v === S.range));
  }

  // ------------------------------------------------------------------ overview
  function renderOverview() {
    // tiles
    const tiles = $("#tiles"); tiles.innerHTML = "";
    const codes = Object.keys(D.idx).sort((a, b) => (ORDER.indexOf(a) + 99 * (ORDER.indexOf(a) < 0)) - (ORDER.indexOf(b) + 99 * (ORDER.indexOf(b) < 0)));
    for (const code of codes) {
      const ix = D.idx[code], st = stats(ix), u = ix.unit;
      const el = document.createElement("div"); el.className = "tile"; el.style.setProperty("--tile-c", slot(code));
      const pos = ((st.last - st.lo) / ((st.hi - st.lo) || 1)) * 100;
      el.innerHTML = `<div class="t-top"><span class="code">${esc(code)}</span><span class="grp" title="${esc(ix.name)}">${esc(ix.name)}</span></div>
        <div class="val">${fmtV(st.last, u, ix.prec)}<span class="unit">${esc(u)}</span></div>
        <div class="chg"><span class="${cls(st.d1)}">${st.d1 > 0 ? "▲" : st.d1 < 0 ? "▼" : "■"} ${fmtV(Math.abs(st.d1 ?? 0), u, ix.prec)} (${pct(st.d1p)})</span><span>1W <b class="${cls(st.w1)}">${pct(st.w1)}</b></span><span>1M <b class="${cls(st.m1)}">${pct(st.m1)}</b></span></div>
        <div class="sp"></div>
        <div class="range" title="Position in 52-week range"><i style="left:calc(${pos.toFixed(1)}% - 1px)"></i></div>
        <div class="range-l"><span>52w L ${fmtV(st.lo, u, ix.prec)}</span><span>H ${fmtV(st.hi, u, ix.prec)}</span></div>`;
      tiles.appendChild(el);
      C.spark($(".sp", el), ix.pts.filter(p => p[0] > st.lastT - 92 * DAY), slot(code));
      el.addEventListener("click", () => { if (S.selected.has(code)) S.selected.delete(code); else S.selected.add(code); renderOverview(); });
    }
    // chips + trend chart
    const chips = $("#idxChips"); chips.innerHTML = "";
    for (const code of codes) {
      const c = document.createElement("span"); c.className = "chip" + (S.selected.has(code) ? "" : " off");
      c.innerHTML = `<span class="sw" style="background:${slot(code)}"></span>${esc(code)}`;
      c.onclick = () => { S.selected.has(code) ? S.selected.delete(code) : S.selected.add(code); renderOverview(); };
      chips.appendChild(c);
    }
    $$(".seg[data-k=mode] button").forEach(b => b.classList.toggle("on", b.dataset.v === S.mode));
    const sel = codes.filter(c => S.selected.has(c));
    const units = new Set(sel.map(c => D.idx[c].unit));
    let mode = S.mode;
    $("#modeNote").textContent = "";
    if (mode === "abs" && units.size > 1) { mode = "reb"; $("#modeNote").textContent = `Mixed units (${[...units].join(", ")}) — showing rebased to 100 so everything shares one axis.`; }
    const series = sel.map(c => {
      const ix = D.idx[c]; let pts = inRange(ix.pts, D.last);
      if (mode === "reb" && pts.length) { const b = pts[0][1]; pts = pts.map(p => [p[0], (p[1] / b) * 100]); }
      return { name: c, color: slot(c), pts, fmt: mode === "reb" ? v => v.toFixed(1) : v => fmtV(v, ix.unit, ix.prec) };
    });
    C.line($("#trendChart"), { series, height: 300, endLabels: true, yFmt: mode === "reb" ? v => v.toFixed(0) : v => fmtV(v, [...units][0]) });
    $("#trendSub").textContent = mode === "reb" ? "Rebased: first day in range = 100" : [...units][0] || "";

    // RS table
    renderRS();
    // spreads
    renderSpreads();
    // ffa snapshot
    const f = D.ffa["C5TC-FFATR"] || futures()[0];
    if (f) { $("#ovCurveTitle").textContent = `${f.spot} forward curve`; curveChart($("#ovCurve"), f, 240, true); }
    else $("#ovCurve").innerHTML = `<div class="note">No FFA trades in data.</div>`;
  }

  function renderRS() {
    const rows = rsTable();
    const k = S.rsSort.k, dir = S.rsSort.dir;
    const val = r => (k === "code" ? r.ix.code : k === "rs" ? r.rs : k === "trend" ? r.trend : r.st[k]);
    rows.sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
    const heat = v => { if (v == null) return ""; const a = Math.min(1, Math.abs(v) / 0.25); return `background:${v >= 0 ? `rgba(37,125,224,${(a * 0.32).toFixed(2)})` : `rgba(236,70,71,${(a * 0.32).toFixed(2)})`}`; };
    const cols = [["code", "Index", "l"], ["last", "Last"], ["d1p", "1D"], ["w1", "1W"], ["m1", "1M"], ["m3", "3M"], ["m6", "6M"], ["ytd", "YTD"], ["y1", "1Y"], ["pctl", "1Y pctl"], ["z", "z (3M)"], ["trend", "Trend", "l"], ["rs", "RS rank", "l"]];
    const head = cols.map(([c, l, a]) => `<th class="sort ${a || ""}" data-k="${c}">${l}${S.rsSort.k === c ? (dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("");
    const body = rows.map(r => {
      const s = r.st, u = r.ix.unit;
      const pc = ["d1p", "w1", "m1", "m3", "m6", "ytd", "y1"].map(c => `<td class="heat" style="${heat(s[c])}">${pct(s[c])}</td>`).join("");
      const tr = r.trend === "Uptrend" ? "up" : r.trend === "Downtrend" ? "dn" : "flat";
      return `<tr><td class="l code-cell"><span class="sw" style="background:${slot(r.ix.code)}"></span>${esc(r.ix.code)} <span class="dim">${esc(u)}</span></td>
        <td>${fmtV(s.last, u, r.ix.prec)}</td>${pc}
        <td>${(s.pctl * 100).toFixed(0)}%</td><td class="${cls(s.z)}">${s.z == null ? "–" : s.z.toFixed(2)}</td>
        <td class="l"><span class="pill ${tr}">${r.trend === "Uptrend" ? "▲ " : r.trend === "Downtrend" ? "▼ " : ""}${r.trend}</span></td>
        <td class="l"><span class="rsbar" style="width:${(r.rs * 0.6).toFixed(0)}px"></span><b>${r.rs}</b></td></tr>`;
    }).join("");
    $("#rsTable").innerHTML = `<table class="tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    $$("#rsTable th.sort").forEach(th => th.onclick = () => { const kk = th.dataset.k; S.rsSort = { k: kk, dir: S.rsSort.k === kk ? -S.rsSort.dir : (kk === "code" || kk === "trend" ? 1 : -1) }; renderRS(); });
  }

  function pair(a, b, fn) {
    const A = D.idx[a], B = D.idx[b]; if (!A || !B) return null;
    const bm = new Map(B.pts.map(p => [p[0], p[1]]));
    return A.pts.filter(p => bm.has(p[0])).map(p => [p[0], fn(p[1], bm.get(p[0]))]);
  }

  function renderSpreads() {
    const defs = [
      { t: "C5TC (182) premium over C5TC", a: "C5TC (182)", b: "C5TC", fn: (x, y) => x - y, f: v => fmtV(v, "$/day"), u: "$/day", zero: true },
      { t: "Cape / Panamax ratio", a: "C5TC", b: "P5TC", fn: (x, y) => x / y, f: v => v.toFixed(2) + "×", u: "C5TC ÷ P5TC" },
      { t: "C3 – C5 freight spread", a: "C3", b: "C5", fn: (x, y) => x - y, f: v => "$" + v.toFixed(2), u: "$/mt" },
      { t: "C3 / C5 ratio", a: "C3", b: "C5", fn: (x, y) => x / y, f: v => v.toFixed(2) + "×", u: "tonne-mile proxy" },
      { t: "C5 voyage rate per $10k/day of C5TC", a: "C5", b: "C5TC", fn: (x, y) => (x / y) * 1e4, f: v => "$" + v.toFixed(2), u: "$/mt · rises when bunkers/costs bite" },
      { t: "C14 – C10 (182) spread", a: "C14_182", b: "C10_182", fn: (x, y) => x - y, f: v => fmtV(v, "$/day"), u: "$/day · Atlantic vs Pacific RV", zero: true },
    ];
    const wrap = $("#spreads"); wrap.innerHTML = "";
    const todo = [];
    for (const d of defs) {
      const pts = pair(d.a, d.b, d.fn); if (!pts || !pts.length) continue;
      const r = inRange(pts, D.last), last = pts[pts.length - 1][1];
      const vals = r.map(p => p[1]), avg = mean(vals);
      const box = document.createElement("div"); box.className = "small";
      box.innerHTML = `<h4>${esc(d.t)}</h4><div class="now">Now <b>${d.f(last)}</b> · range avg ${d.f(avg)} · ${esc(d.u)}</div><div class="c"></div>`;
      wrap.appendChild(box);
      todo.push(() => C.line($(".c", box), { series: [{ name: d.t, color: "var(--s1)", pts: r, width: 1.6 }, { name: "Range avg", color: "var(--text-3)", dash: "4 3", width: 1, pts: r.length ? [[r[0][0], avg], [r[r.length - 1][0], avg]] : [], noTip: true }], height: 150, yFmt: d.f, zero: d.zero }));
    }
    todo.forEach(fn => fn()); // render after all boxes exist so widths are final
    if (!wrap.children.length) wrap.innerHTML = `<div class="note">Spreads need pairs of indices (e.g. C3 & C5) in your feed.</div>`;
  }

  // ------------------------------------------------------------------ FFA
  function curveChart(el, f, height, compact) {
    const days = tradeDays(f); if (!days.length) { el.innerHTML = `<div class="note">No trades.</div>`; return; }
    const last = days[days.length - 1];
    const d1w = dayOnOrBefore(days, last - 7 * DAY), d1m = dayOnOrBefore(days, last - 30 * DAY);
    const first = mkey(new Date(last).getUTCFullYear(), new Date(last).getUTCMonth() + 1);
    const n = compact ? 13 : 25, keys = Array.from({ length: n }, (_, i) => addM(first, i));
    const spot = D.idx[f.spot];
    const cats = (spot ? ["Spot"] : []).concat(keys.map(mlabel)), off = spot ? 1 : 0;
    const mk = (t, name, color, dash, width) => {
      if (t == null) return null;
      const cv = curveOn(f, t), pts = [];
      if (spot) { const sp = at(spot.pts, t); if (sp) pts.push([0, sp[1]]); }
      keys.forEach((k, i) => pts.push([i + off, cv[k] ? cv[k].px : null]));
      return { name: `${name} (${C.fmtDate(t)})`, label: name, color, dash, width, pts, markers: !compact && name === "Latest" };
    };
    const series = [mk(last, "Latest", "var(--s1)", null, 2.4), mk(d1w, "1W ago", "var(--s2)", "5 4", 1.8), mk(d1m, "1M ago", "var(--s3)", "2 3", 1.8)].filter(Boolean);
    const unit = spot ? spot.unit : "";
    C.line(el, { series, x: "cat", cats, height, legend: true, endLabels: !compact, yFmt: v => fmtV(v, unit, spot && spot.prec), tipTitle: i => cats[i] });
  }

  function renderFfa() {
    const fs = futures();
    if (!fs.length) { $("#ffaView").innerHTML = `<div class="empty"><h2>No FFA trades in this data file</h2></div>`; return; }
    if (!S.ffa || !D.ffa[S.ffa]) S.ffa = (D.ffa["C5TC-FFATR"] ? "C5TC-FFATR" : fs[0].code);
    const seg = $("#ffaSeg");
    seg.innerHTML = fs.map(f => `<button data-v="${f.code}" class="${f.code === S.ffa ? "on" : ""}">${esc(f.spot)}</button>`).join("");
    $$("button", seg).forEach(b => b.onclick = () => { S.ffa = b.dataset.v; renderFfa(); });

    const f = D.ffa[S.ffa], spot = D.idx[f.spot], unit = spot ? spot.unit : "", prec = spot && spot.prec;
    const fv = v => fmtV(v, unit, prec);
    const days = tradeDays(f), last = days[days.length - 1], prevDay = days[days.length - 2];
    $("#ffaTitle").textContent = `${f.spot} forward curve`;
    $("#ffaSub").textContent = `Last cleared trade per contract, ≤14 days old · outright preferred over strip legs`;
    curveChart($("#ffaCurve"), f, 320, false);

    // contracts table
    const cv = curveOn(f, last), cvPrev = prevDay ? curveOn(f, prevDay) : {};
    const ds = dayStats(f, last);
    const spotV = spot ? spot.pts[spot.pts.length - 1][1] : null;
    const first = mkey(new Date(last).getUTCFullYear(), new Date(last).getUTCMonth() + 1);
    const keys = Array.from({ length: 24 }, (_, i) => addM(first, i)).filter(k => cv[k] || ds[k]);
    $("#ffaTblTitle").textContent = `Contracts — ${C.fmtDate(last)}`;
    $("#ffaContracts").innerHTML = `<table class="tbl"><thead><tr><th class="l">Month</th><th>Last</th><th>Chg</th><th>Day VWAP</th><th>Lots</th><th>Trades</th><th>vs spot</th></tr></thead><tbody>${keys.map(k => {
      const c = cv[k], p = cvPrev[k], s = ds[k];
      const chg = c && p ? c.px - p.px : null;
      return `<tr><td class="l code-cell">${mlabel(k)}</td><td class="${c && c.src === "strip" ? "it" : ""}" title="${c ? (c.src === "strip" ? "From strip leg: " + c.strip : "Outright") + " · " + c.at.replace("T", " ") : ""}">${c ? fv(c.px) : "–"}</td>
        <td class="${cls(chg)}">${chg == null ? "–" : (chg > 0 ? "+" : "") + fv(chg)}</td><td>${s && s.vwap != null ? fv(s.vwap) : "–"}</td><td>${s ? s.q.toLocaleString() : "–"}</td><td class="dim">${s ? s.n : ""}</td>
        <td class="${cls(c && spotV ? c.px - spotV : null)}">${c && spotV ? pct(c.px / spotV - 1) : "–"}</td></tr>`;
    }).join("")}</tbody></table><div class="note">Italic = last print came from a strip leg. Chg is vs the previous cleared day's curve.</div>`;

    // strips (Q/H/Cal)
    const lo = last - 14 * DAY, stripMap = {};
    for (const t of f.trades) if (t.strip && t.day >= lo && t.day <= last) { const s = stripMap[t.strip] || (stripMap[t.strip] = { px: t.px, at: t.at, lots: 0, n: t.stripN, first: t.y * 12 + t.m }); if (t.at >= s.at) { s.px = t.px; s.at = t.at; } if (t.day === last) s.lots += t.qty / t.stripN; }
    const sRows = Object.entries(stripMap).filter(([l]) => /^(Q\d|H\d|Cal)/.test(l)).sort((a, b) => a[1].first - b[1].first || a[1].n - b[1].n);
    // implied from months where no strip printed
    const yNow = new Date(last).getUTCFullYear(), implied = [];
    for (let y = yNow; y <= yNow + 2; y++) {
      for (let q = 1; q <= 4; q++) { const lab = `Q${q} ${String(y).slice(2)}`; if (stripMap[lab]) continue; const ks = [0, 1, 2].map(i => mkey(y, (q - 1) * 3 + 1 + i)); if (ks.every(k => cv[k])) implied.push([lab, mean(ks.map(k => cv[k].px)), y * 12 + (q - 1) * 3 + 1]); }
      const lab = `Cal ${String(y).slice(2)}`; const ks = Array.from({ length: 12 }, (_, i) => mkey(y, i + 1));
      if (!stripMap[lab] && ks.every(k => cv[k])) implied.push([lab, mean(ks.map(k => cv[k].px)), y * 12 + 13]);
    }
    $("#ffaStrips").innerHTML = (sRows.length || implied.length) ? `<table class="tbl"><thead><tr><th class="l">Strip</th><th>Last</th><th>Last print</th><th>Lots/mo today</th><th>vs spot</th></tr></thead><tbody>${sRows.map(([l, s]) => `<tr><td class="l code-cell">${l}</td><td>${fv(s.px)}</td><td class="dim">${s.at.replace("T", " ")}</td><td>${s.lots ? Math.round(s.lots).toLocaleString() : "–"}</td><td class="${cls(spotV ? s.px - spotV : null)}">${spotV ? pct(s.px / spotV - 1) : "–"}</td></tr>`).join("")}${implied.sort((a, b) => a[2] - b[2]).map(([l, v]) => `<tr><td class="l it">${l} (implied)</td><td class="it">${fv(v)}</td><td class="dim">avg of months</td><td>–</td><td class="${cls(spotV ? v - spotV : null)}">${spotV ? pct(v / spotV - 1) : "–"}</td></tr>`).join("")}</tbody></table>` : `<div class="note">No strip trades in the last 14 days.</div>`;

    // intraday snapshot
    const g = (f.intraday || [])[0];
    if (g && g.timePeriods && g.timePeriods.length) {
      const tps = g.timePeriods.slice().sort((a, b) => (a.key > b.key ? 1 : -1));
      const periods = [...new Set(tps.flatMap(t => t.trades.map(x => x.period)))];
      $("#ffaIntraTitle").textContent = `Intraday averages — ${g.tradedOn}`;
      $("#ffaIntraday").innerHTML = `<table class="tbl"><thead><tr><th class="l">Period</th>${tps.map(t => `<th>${esc(t.key)} avg</th><th class="dim">lots</th>`).join("")}</tr></thead><tbody>${periods.map(p => `<tr><td class="l code-cell">${esc(p)}</td>${tps.map(t => { const x = t.trades.find(q => q.period === p); return x ? `<td>${fv(x.averagePrice)}</td><td class="dim">${x.aggregateLots}</td>` : `<td>–</td><td></td>`; }).join("")}</tr>`).join("")}</tbody></table><div class="note">Baltic intraday windows (London time), average price and aggregate lots.</div>`;
    } else $("#ffaIntraday").innerHTML = `<div class="note">No intraday snapshot for this product.</div>`;

    // front month vs spot
    const s0 = rangeStart(last);
    const fm = [], basis = [];
    const daysIn = days.filter(d => d >= s0);
    for (const d of daysIn) {
      const dt = new Date(d), k = addM(mkey(dt.getUTCFullYear(), dt.getUTCMonth() + 1), 1);
      const st = dayStats(f, d)[k]; let v = st && st.vwap;
      if (v == null) { const c = curveOn(f, d, 5)[k]; v = c ? c.px : null; }
      if (v != null) { fm.push([d, v]); const sp = spot && at(spot.pts, d); if (sp) basis.push([d, v - sp[1]]); }
    }
    const spotPts = spot ? inRange(spot.pts, last).filter(p => p[0] >= (daysIn[0] ?? s0)) : [];
    C.line($("#ffaFront"), { series: [{ name: `${f.spot} spot`, color: "var(--s1)", pts: spotPts, fmt: fv }, { name: "Front month (M+1)", color: "var(--s2)", pts: fm, fmt: fv }], height: 240, legend: true, yFmt: fv });
    C.line($("#ffaBasis"), { series: [{ name: "M+1 – spot", color: "var(--s7)", pts: basis, fmt: fv }], height: 240, zero: true, yFmt: fv });

    // volumes: daily cleared lots for this product, split by venue (lot units differ across products, so no cross-product stacking)
    const VENUES = ["EEX", "SGX", "CME", "ICE", "Nasdaq"];
    const venues = [...new Set(f.trades.map(t => t.prov || "Other"))].sort((a, b) => (VENUES.indexOf(a) + 99 * (VENUES.indexOf(a) < 0)) - (VENUES.indexOf(b) + 99 * (VENUES.indexOf(b) < 0)));
    const vs = venues.map(v => {
      const m = new Map();
      for (const t of f.trades) if (t.day >= s0 && (t.prov || "Other") === v) m.set(t.day, (m.get(t.day) || 0) + t.qty);
      const vi = VENUES.indexOf(v);
      return { name: v, color: `var(--s${vi >= 0 ? [1, 2, 3, 7, 5][vi] : 8})`, pts: [...m.entries()].sort((a, b) => a[0] - b[0]) };
    });
    $("#ffaVolTitle").textContent = `${f.spot} cleared lots per day`;
    C.bars($("#ffaVol"), { series: vs, x: "time", height: 220, legend: true, yFmt: v => Math.round(v).toLocaleString() });
    const adv = D.idx["FFADV_T"];
    if (adv) C.line($("#ffaAdv"), { series: [{ name: "Total dry FFA volume", color: slot("FFADV_T"), pts: inRange(adv.pts, D.last), fmt: v => fmtV(v, adv.unit, 0) }], height: 220, yFmt: v => fmtV(v, adv.unit, 0) });
    else $("#ffaAdv").innerHTML = `<div class="note">FFADV_T not in feed.</div>`;
    $("#ffaAdvSub").textContent = adv ? adv.unit : "";

    // options
    const opt = D.ffa[f.spot + "-OPTTR"] || null;
    $("#optTitle").textContent = opt ? `${f.spot} options` : "Options";
    if (opt && opt.trades.length) {
      const callM = new Map(), putM = new Map();
      for (const t of opt.trades) if (t.day >= s0) { const M = t.type === "C" ? callM : putM; M.set(t.day, (M.get(t.day) || 0) + t.qty); }
      C.bars($("#optVol"), { series: [{ name: "Calls", color: "var(--s1)", pts: [...callM].sort((a, b) => a[0] - b[0]) }, { name: "Puts", color: "var(--s2)", pts: [...putM].sort((a, b) => a[0] - b[0]) }], x: "time", height: 200, legend: true, yFmt: v => Math.round(v).toLocaleString() });
      const recent = opt.trades.filter(t => t.day >= last - 10 * DAY).slice(-60).reverse();
      const cq = [...callM.values()].reduce((a, b) => a + b, 0), pq = [...putM.values()].reduce((a, b) => a + b, 0);
      $("#optSub").textContent = `Put/Call lots in range: ${cq ? (pq / cq).toFixed(2) : "–"}`;
      $("#optTable").innerHTML = `<table class="tbl"><thead><tr><th class="l">Traded</th><th class="l">Period</th><th class="l">Type</th><th>Strike</th><th>Premium</th><th>Lots</th><th class="l">Venue</th></tr></thead><tbody>${recent.map(t => `<tr><td class="l dim">${esc(t.at.replace("T", " "))}</td><td class="l">${t.strip || mlabel(t.key)}</td><td class="l"><span class="pill ${t.type === "C" ? "up" : "dn"}">${t.type === "C" ? "Call" : "Put"}</span></td><td>${fv(t.px)}</td><td>${fv(t.prem)}</td><td>${t.qty}</td><td class="l dim">${esc(t.prov)}</td></tr>`).join("")}</tbody></table>`;
    } else { $("#optVol").innerHTML = `<div class="note">No option trades for ${esc(f.spot)}.</div>`; $("#optTable").innerHTML = ""; $("#optSub").textContent = ""; }

    // blotter
    const bl = f.trades.filter(t => t.day >= last - 3 * DAY).slice(-250).reverse();
    $("#ffaBlotter").innerHTML = `<table class="tbl"><thead><tr><th class="l">Traded</th><th class="l">Contract</th><th class="l">Strip</th><th>Price</th><th>Lots</th><th class="l">Venue</th></tr></thead><tbody>${bl.map(t => `<tr><td class="l dim">${esc(t.at.replace("T", " "))}</td><td class="l">${mlabel(t.key)}</td><td class="l dim">${esc(t.strip || "")}</td><td>${fv(t.px)}</td><td>${t.qty}</td><td class="l dim">${esc(t.prov)}</td></tr>`).join("")}</tbody></table>`;
  }

  // ------------------------------------------------------------------ seasonality
  function renderSeason() {
    const codes = Object.keys(D.idx).filter(c => c !== "FFADV_T");
    if (!D.idx[S.seasonIdx]) S.seasonIdx = codes[0];
    $("#seasonSel").innerHTML = codes.map(c => `<option ${c === S.seasonIdx ? "selected" : ""}>${esc(c)}</option>`).join("");
    const ix = D.idx[S.seasonIdx]; if (!ix) return;
    const byYear = {};
    for (const [t, v] of ix.pts) { const d = new Date(t), y = d.getUTCFullYear(); const doy = Math.floor((t - Date.UTC(y, 0, 1)) / DAY); (byYear[y] = byYear[y] || []).push([doy, v]); }
    const years = Object.keys(byYear).map(Number).sort((a, b) => a - b);
    const cur = years[years.length - 1], prior = years.slice(-6, -1);
    // 5y avg + min/max by week
    const wk = {};
    for (const y of prior) for (const [d, v] of byYear[y]) { const w = Math.floor(d / 7); (wk[w] = wk[w] || []).push(v); }
    const wkeys = Object.keys(wk).map(Number).sort((a, b) => a - b);
    const avg = wkeys.map(w => [w * 7 + 3, mean(wk[w])]);
    const band = wkeys.map(w => [w * 7 + 3, Math.min(...wk[w]), Math.max(...wk[w])]);
    const fv = v => fmtV(v, ix.unit, ix.prec);
    const series = prior.slice(0, -1).map(y => ({ name: String(y), color: "var(--muted-line)", pts: byYear[y], width: 1.2, muted: true, noLabel: true, noLegend: true, fmt: fv }));
    if (prior.length) series.push({ name: String(prior[prior.length - 1]), color: "var(--s2)", pts: byYear[prior[prior.length - 1]], width: 1.8, fmt: fv });
    series.push({ name: `${prior.length}Y avg`, color: "var(--text-2)", pts: avg, dash: "5 4", width: 1.6, fmt: fv });
    series.push({ name: String(cur), color: "var(--s1)", pts: byYear[cur], width: 2.6, fmt: fv });
    const doyLabel = d => { const t = Date.UTC(2021, 0, 1) + d * DAY; const x = new Date(t); return x.getUTCDate() + " " + C.MON[x.getUTCMonth()]; };
    C.line($("#seasonChart"), { series, x: "num", height: 380, endLabels: true, legend: true, bands: [{ pts: band, color: "var(--text-3)", opacity: 0.12 }], yFmt: fv, xTicks: C.MON.map((l, i) => ({ v: Math.round((Date.UTC(2021, i, 1) - Date.UTC(2021, 0, 1)) / DAY), l })), tipTitle: doyLabel });
    $("#seasonSub").textContent = `${ix.unit} · grey band = ${prior.length}Y min–max · grey lines = earlier years`;

    // monthly average table (seasonal heat)
    const rows = years.slice(-8).map(y => { const mm = Array.from({ length: 12 }, (_, m) => { const v = ix.pts.filter(p => { const d = new Date(p[0]); return d.getUTCFullYear() === y && d.getUTCMonth() === m; }).map(p => p[1]); return v.length ? mean(v) : null; }); return [y, mm]; });
    const all = rows.flatMap(r => r[1]).filter(v => v != null), lo = Math.min(...all), hi = Math.max(...all);
    const shade = v => v == null ? "" : `background:rgba(37,125,224,${(0.06 + 0.5 * (v - lo) / ((hi - lo) || 1)).toFixed(2)})`;
    $("#seasonTable").innerHTML = `<table class="tbl"><thead><tr><th class="l">Year</th>${C.MON.map(m => `<th>${m}</th>`).join("")}<th>Avg</th></tr></thead><tbody>${rows.reverse().map(([y, mm]) => `<tr><td class="l code-cell">${y}</td>${mm.map(v => `<td style="${shade(v)}">${v == null ? "" : fv(v)}</td>`).join("")}<td><b>${fv(mean(mm.filter(v => v != null)))}</b></td></tr>`).join("")}</tbody></table>`;
  }

  // ------------------------------------------------------------------ fixtures
  function renderFixtures() {
    const types = Object.keys(D.fixtures || {});
    if (!types.length) { $("#fixTable").innerHTML = `<div class="note">No fixtures in data.</div>`; return; }
    if (!S.fixType || !D.fixtures[S.fixType]) S.fixType = types.find(t => /ORE/i.test(t)) || types[0];
    const seg = $("#fixSeg");
    seg.innerHTML = types.map(t => `<button data-v="${esc(t)}" class="${t === S.fixType ? "on" : ""}">${esc(t)}</button>`).join("");
    $$("button", seg).forEach(b => b.onclick = () => { S.fixType = b.dataset.v; renderFixtures(); });
    const q = S.fixQuery.toLowerCase();
    const rows = (D.fixtures[S.fixType].rows || []).filter(r => !q || JSON.stringify(r).toLowerCase().includes(q));
    $("#fixCount").textContent = `${rows.length} fixtures`;
    $("#fixTable").innerHTML = `<table class="tbl"><thead><tr><th class="l">Date</th><th class="l">Vessel</th><th>DWT</th><th>Built</th><th class="l">Delivery / Load</th><th class="l">Discharge / Redelivery</th><th class="l">Laycan</th><th class="l">Rate & terms</th><th class="l">Charterer</th><th class="l">Info</th></tr></thead><tbody>${rows.slice(0, 600).map(r => `<tr><td class="l dim">${esc(r.date)}</td><td class="l code-cell">${esc(r.shipName)}</td><td>${r.dwt ? r.dwt.toLocaleString() : ""}</td><td>${esc(r.buildYear)}</td><td class="l">${esc(r.loadPort || r.deliveryPort || r.loadArea || r.deliveryArea || "")}</td><td class="l">${esc(r.dischargePort || "")}</td><td class="l dim">${esc(r.rangeStart ? r.rangeStart.slice(5) + (r.rangeEnd ? " / " + r.rangeEnd.slice(5) : "") : "")}</td><td class="l">${esc(r.rateAndTerms || "")}</td><td class="l">${esc(r.charterer || "")}</td><td class="l dim" title="${esc(r.fixtureString || "")}">${esc((r.tripDescriptionPeriodInfo || r.viaPortReletRateBallastBonus || r.cargoSize || r.fixtureString || "").slice(0, 60))}</td></tr>`).join("")}</tbody></table>`;
  }

  // ------------------------------------------------------------------ loading
  function load(raw) {
    try { D = process(raw); }
    catch (e) { console.error(e); alert("Could not read that data file: " + e.message); return; }
    if (!Object.keys(D.idx).length && !Object.keys(D.ffa).length) { alert("That file has no Baltic indices or FFA trades."); return; }
    for (const c of [...S.selected]) if (!D.idx[c]) S.selected.delete(c);
    if (!S.selected.size) Object.keys(D.idx).slice(0, 3).forEach(c => S.selected.add(c));
    $("#empty").classList.add("hidden"); $("#app").classList.remove("hidden");
    renderAll();
  }
  function readFile(file) {
    const r = new FileReader();
    r.onload = () => { let t = String(r.result).trim(); if (t.startsWith("window.BALTIC_DATA")) t = t.replace(/^window\.BALTIC_DATA\s*=\s*/, "").replace(/;\s*$/, ""); try { load(JSON.parse(t)); } catch (e) { alert("Not a valid baltic.json / baltic.js file."); } };
    r.readAsText(file);
  }

  function wire() {
    setTheme(store.get("cfi-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    $("#themeBtn").onclick = () => setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
    $$(".tab").forEach(t => t.onclick = () => { S.view = t.dataset.v; $$(".tab").forEach(x => x.classList.toggle("active", x === t)); $$(".view").forEach(v => v.classList.toggle("active", v.id === "v-" + S.view)); renderAll(); });
    $$(".seg[data-k=range] button").forEach(b => b.onclick = () => { S.range = b.dataset.v; renderAll(); });
    $$(".seg[data-k=mode] button").forEach(b => b.onclick = () => { S.mode = b.dataset.v; renderOverview(); });
    $("#seasonSel").onchange = e => { S.seasonIdx = e.target.value; renderSeason(); };
    $("#fixSearch").oninput = e => { S.fixQuery = e.target.value; renderFixtures(); };
    const pick = $("#filePick");
    $$("[data-act=open]").forEach(b => b.onclick = () => pick.click());
    pick.onchange = () => pick.files[0] && readFile(pick.files[0]);
    $$("[data-act=demo]").forEach(b => b.onclick = () => load(window.makeDemoData()));
    const drop = $("#drop");
    ["dragenter", "dragover"].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
    document.addEventListener("drop", e => { const f = e.dataTransfer.files[0]; if (f) readFile(f); });
    let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(renderAll, 150); });
    addEventListener("scroll", C.hideTip, { passive: true });
  }

  async function boot() {
    wire();
    if (window.BALTIC_DATA) return load(window.BALTIC_DATA);
    try { const r = await fetch("data/baltic.json", { cache: "no-store" }); if (r.ok) return load(await r.json()); } catch (e) { /* file:// or not present */ }
    if (/[?&]demo\b/.test(location.search)) return load(window.makeDemoData());
    $("#empty").classList.remove("hidden");
  }
  document.addEventListener("DOMContentLoaded", boot);
})();
