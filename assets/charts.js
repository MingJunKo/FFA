/* Tiny dependency-free SVG chart kit (no CDN needed — works on locked-down PCs).
   Charts.line(el, opts) · Charts.bars(el, opts) · Charts.spark(el, pts, color) */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function svg(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  let tipEl;
  function tip() {
    if (!tipEl) { tipEl = document.createElement("div"); tipEl.className = "tip"; document.body.appendChild(tipEl); }
    return tipEl;
  }
  function showTip(evt, html) {
    const t = tip();
    t.innerHTML = html; t.style.display = "block";
    const r = t.getBoundingClientRect();
    let x = evt.clientX + 14, y = evt.clientY + 14;
    if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = evt.clientY - r.height - 14;
    t.style.left = x + "px"; t.style.top = y + "px";
  }
  function hideTip() { if (tipEl) tipEl.style.display = "none"; }

  function niceTicks(min, max, count) {
    if (!isFinite(min) || !isFinite(max)) return [0, 1];
    if (min === max) { const p = Math.abs(min) * 0.1 || 1; min -= p; max += p; }
    const span = max - min, raw = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag, step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
    for (let v = lo; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }

  function timeTicks(min, max, width) {
    const days = (max - min) / 864e5, maxN = Math.max(2, Math.floor(width / 80));
    const steps = [1, 2, 3, 6, 12, 24, 36, 60];
    let stepM = steps.find(s => days / 30.4 / s <= maxN) || 60;
    const out = [];
    if (days < 70) { // weekly-ish ticks
      const step = Math.ceil(days / maxN) * 864e5;
      for (let t = min; t <= max; t += step) out.push({ t, l: fmtDay(t) });
      return out;
    }
    const d = new Date(min); let y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    while (m % stepM !== 0 && stepM <= 12) m++;
    if (stepM > 12) { y = Math.ceil(y / (stepM / 12)) * (stepM / 12); m = 0; }
    for (;;) {
      const t = Date.UTC(y + Math.floor(m / 12), m % 12, 1);
      if (t > max) break;
      if (t >= min) out.push({ t, l: (m % 12 === 0 ? String(y + Math.floor(m / 12)) : MON[m % 12] + " " + String(y + Math.floor(m / 12)).slice(2)) });
      m += stepM;
    }
    return out;
  }
  const fmtDay = t => { const d = new Date(t); return d.getUTCDate() + " " + MON[d.getUTCMonth()]; };
  const fmtDate = t => { const d = new Date(t); return d.getUTCDate() + " " + MON[d.getUTCMonth()] + " " + d.getUTCFullYear(); };
  const defFmt = v => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : (+v.toFixed(2)).toString());

  function bisect(pts, x) {
    let lo = 0, hi = pts.length - 1;
    if (hi < 0) return -1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] < x) lo = mid; else hi = mid; }
    return Math.abs(pts[lo][0] - x) <= Math.abs(pts[hi][0] - x) ? lo : hi;
  }

  /* ------------------------------------------------------------------ line */
  function line(el, o) {
    el.innerHTML = "";
    el.classList.add("chart");
    const series = (o.series || []).filter(s => s.pts && s.pts.length);
    const W = Math.max(240, el.clientWidth || 600), H = o.height || 260;
    const yFmt = o.yFmt || defFmt;
    const isCat = o.x === "cat";
    const xFmt = o.xFmt || (isCat ? (i => (o.cats || [])[i] ?? i) : fmtDate);
    if (!series.length) { el.innerHTML = `<div class="note" style="padding:30px 0;text-align:center">No data in range</div>`; return; }

    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (const s of series) for (const [x, y] of s.pts) {
      if (x < xmin) xmin = x; if (x > xmax) xmax = x;
      if (y != null && isFinite(y)) { if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
    }
    if (o.zero) { ymin = Math.min(ymin, 0); ymax = Math.max(ymax, 0); }
    if (isCat) { xmin = Math.min(xmin, 0); xmax = Math.max(xmax, (o.cats || []).length - 1); }
    const yt = niceTicks(ymin, ymax, Math.max(3, Math.round(H / 55)));
    const y0 = yt[0], y1 = yt[yt.length - 1];
    const labW = Math.max(...yt.map(v => yFmt(v).length)) * 6.6 + 10;
    const endLab = o.endLabels ? Math.min(110, 12 + Math.max(...series.map(s => (s.label || s.name || "").length)) * 6.4) : 0;
    const m = { l: labW, r: Math.max(12, endLab), t: 8, b: 24 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const pad = isCat ? 0.5 : 0;
    const sx = x => m.l + ((x - xmin + pad) / ((xmax - xmin + 2 * pad) || 1)) * iw;
    const sy = y => m.t + (1 - (y - y0) / ((y1 - y0) || 1)) * ih;

    const root = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}` }, el);
    const g = svg("g", { class: "grid" }, root);
    for (const v of yt) {
      svg("line", { x1: m.l, x2: W - m.r, y1: sy(v), y2: sy(v) }, g);
      const t = svg("text", { x: m.l - 6, y: sy(v) + 4, "text-anchor": "end" }, root); t.textContent = yFmt(v);
    }
    if (o.zero && y0 < 0 && y1 > 0) svg("line", { x1: m.l, x2: W - m.r, y1: sy(0), y2: sy(0), stroke: "var(--axis)", "stroke-width": 1 }, root);
    svg("line", { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, stroke: "var(--axis)" }, root);
    // x ticks
    if (isCat) {
      const n = (o.cats || []).length, every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 52))));
      (o.cats || []).forEach((c, i) => { if (i % every) return; const t = svg("text", { x: sx(i), y: H - 6, "text-anchor": "middle" }, root); t.textContent = c; });
    } else if (o.xTicks) {
      for (const tk of o.xTicks) { if (tk.v < xmin || tk.v > xmax) continue; const t = svg("text", { x: sx(tk.v), y: H - 6, "text-anchor": "middle" }, root); t.textContent = tk.l; }
    } else if (o.x === "num") {
      for (const v of niceTicks(xmin, xmax, Math.floor(iw / 70))) { if (v < xmin || v > xmax) continue; const t = svg("text", { x: sx(v), y: H - 6, "text-anchor": "middle" }, root); t.textContent = (o.xTick || defFmt)(v); }
    } else {
      for (const tk of timeTicks(xmin, xmax, iw)) { const t = svg("text", { x: sx(tk.t), y: H - 6, "text-anchor": "middle" }, root); t.textContent = tk.l; }
    }

    // bands (e.g. min-max range)
    for (const b of o.bands || []) {
      if (!b.pts.length) continue;
      const top = b.pts.map(p => `${sx(p[0])},${sy(p[2])}`).join(" ");
      const bot = b.pts.slice().reverse().map(p => `${sx(p[0])},${sy(p[1])}`).join(" ");
      svg("polygon", { points: top + " " + bot, fill: b.color, opacity: b.opacity ?? 0.12, stroke: "none" }, root);
    }
    // lines
    const ordered = series.slice().sort((a, b) => (a.muted ? 0 : 1) - (b.muted ? 0 : 1));
    for (const s of ordered) {
      let d = "", pen = false;
      for (const [x, y] of s.pts) {
        if (y == null || !isFinite(y)) { pen = false; continue; }
        d += (pen ? "L" : "M") + sx(x).toFixed(1) + "," + sy(y).toFixed(1); pen = true;
      }
      svg("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width || 2, "stroke-dasharray": s.dash || null, "stroke-linejoin": "round", "stroke-linecap": "round", opacity: s.opacity ?? 1 }, root);
      if (s.markers) for (const [x, y] of s.pts) if (y != null) svg("circle", { cx: sx(x), cy: sy(y), r: 4, fill: s.color, stroke: "var(--panel)", "stroke-width": 2 }, root);
    }
    // end labels with simple collision avoidance
    if (o.endLabels) {
      const labs = series.filter(s => !s.noLabel).map(s => { const p = [...s.pts].reverse().find(q => q[1] != null); return p ? { s, y: sy(p[1]), x: sx(p[0]) } : null; }).filter(Boolean).sort((a, b) => a.y - b.y);
      for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 13) labs[i].y = labs[i - 1].y + 13;
      for (const L of labs) {
        const t = svg("text", { x: W - m.r + 6, y: L.y + 4, class: "lbl", style: `fill:var(--text)` }, root);
        t.textContent = L.s.label || L.s.name;
        svg("circle", { cx: L.x, cy: sy([...L.s.pts].reverse().find(q => q[1] != null)[1]), r: 3, fill: L.s.color }, root);
      }
    }
    // hover layer
    const cross = svg("line", { y1: m.t, y2: m.t + ih, stroke: "var(--text-3)", "stroke-dasharray": "3 3", visibility: "hidden" }, root);
    const dots = series.map(s => svg("circle", { r: 4, fill: s.color, stroke: "var(--panel)", "stroke-width": 2, visibility: "hidden" }, root));
    const hit = svg("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent" }, root);
    const ref = series.reduce((a, b) => (b.pts.length > a.pts.length ? b : a));
    hit.addEventListener("mousemove", e => {
      const r = root.getBoundingClientRect();
      const px = e.clientX - r.left;
      const xv = xmin - pad + ((px - m.l) / iw) * ((xmax - xmin + 2 * pad) || 1);
      const i = bisect(ref.pts, xv); if (i < 0) return;
      const X = ref.pts[i][0];
      cross.setAttribute("x1", sx(X)); cross.setAttribute("x2", sx(X)); cross.setAttribute("visibility", "visible");
      let rows = "";
      series.forEach((s, k) => {
        const j = bisect(s.pts, X), p = s.pts[j];
        const tol = isCat ? 0.01 : 4 * 864e5;
        if (p && Math.abs(p[0] - X) <= (o.x === "num" ? 1e9 : tol) && p[1] != null) {
          dots[k].setAttribute("cx", sx(p[0])); dots[k].setAttribute("cy", sy(p[1])); dots[k].setAttribute("visibility", s.muted ? "hidden" : "visible");
          if (!s.noTip) rows += `<div class="tr"><span><i style="background:${s.color}"></i>${s.name}</span><b>${(s.fmt || yFmt)(p[1])}</b></div>`;
        } else dots[k].setAttribute("visibility", "hidden");
      });
      showTip(e, `<div class="th">${o.tipTitle ? o.tipTitle(X) : xFmt(X)}</div>${rows}`);
    });
    hit.addEventListener("mouseleave", () => { cross.setAttribute("visibility", "hidden"); dots.forEach(d => d.setAttribute("visibility", "hidden")); hideTip(); });
    if (o.legend) legend(el, series.filter(s => !s.noLegend));
  }

  function legend(el, series) {
    const L = document.createElement("div"); L.className = "legend";
    L.innerHTML = series.map(s => `<span><i class="${s.dash ? "dash" : ""}" style="background:${s.color};--lc:${s.color}"></i>${s.name}</span>`).join("");
    el.prepend(L);
  }

  /* ------------------------------------------------------------------ bars */
  function bars(el, o) {
    el.innerHTML = ""; el.classList.add("chart");
    const series = o.series.filter(s => s.pts.length);
    const W = Math.max(240, el.clientWidth || 600), H = o.height || 200;
    const yFmt = o.yFmt || defFmt;
    if (!series.length) { el.innerHTML = `<div class="note" style="padding:30px 0;text-align:center">No data in range</div>`; return; }
    const keys = [...new Set(series.flatMap(s => s.pts.map(p => p[0])))].sort((a, b) => (a > b ? 1 : -1));
    const val = (s, k) => { const p = s.pts.find(q => q[0] === k); return p ? p[1] : 0; };
    const tot = keys.map(k => series.reduce((a, s) => a + Math.max(0, val(s, k)), 0));
    const yt = niceTicks(0, Math.max(...tot, 1), 4);
    const labW = Math.max(...yt.map(v => yFmt(v).length)) * 6.6 + 10;
    const m = { l: labW, r: 10, t: 8, b: 24 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const bw = iw / keys.length, y1 = yt[yt.length - 1];
    const sy = v => m.t + (1 - v / y1) * ih;
    const root = svg("svg", { width: W, height: H }, el);
    const g = svg("g", { class: "grid" }, root);
    for (const v of yt) { svg("line", { x1: m.l, x2: W - m.r, y1: sy(v), y2: sy(v) }, g); const t = svg("text", { x: m.l - 6, y: sy(v) + 4, "text-anchor": "end" }, root); t.textContent = yFmt(v); }
    const gap = bw > 6 ? 2 : 0.5;
    keys.forEach((k, i) => {
      let acc = 0;
      const x = m.l + i * bw + gap / 2, w = Math.max(1, bw - gap);
      series.forEach((s, si) => {
        const v = Math.max(0, val(s, k)); if (!v) return;
        const yTop = sy(acc + v), yBot = sy(acc);
        const top = si === series.length - 1 || series.slice(si + 1).every(s2 => !val(s2, k));
        const h = Math.max(0.5, yBot - yTop - (acc > 0 ? 1 : 0));
        const r = top ? Math.min(3, w / 2, h) : 0;
        const path = r ? `M${x},${yTop + h}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${yTop + h}Z` : `M${x},${yTop + h}V${yTop}H${x + w}V${yTop + h}Z`;
        svg("path", { d: path, fill: s.color }, root);
        acc += v;
      });
      const hit = svg("rect", { x: m.l + i * bw, y: m.t, width: bw, height: ih, fill: "transparent" }, root);
      hit.addEventListener("mousemove", e => {
        const rows = series.map(s => `<div class="tr"><span><i style="background:${s.color}"></i>${s.name}</span><b>${yFmt(val(s, k))}</b></div>`).join("");
        const totRow = series.length > 1 ? `<div class="tr"><span>Total</span><b>${yFmt(tot[i])}</b></div>` : "";
        showTip(e, `<div class="th">${(o.xFmt || (x => (o.x === "time" ? fmtDate(x) : x)))(k)}</div>${rows}${totRow}`);
      });
      hit.addEventListener("mouseleave", hideTip);
    });
    svg("line", { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, stroke: "var(--axis)" }, root);
    if (o.x === "time" && keys.length) {
      for (const tk of timeTicks(keys[0], keys[keys.length - 1], iw)) {
        const i = keys.findIndex(k => k >= tk.t); if (i < 0) continue;
        const t = svg("text", { x: m.l + (i + 0.5) * bw, y: H - 6, "text-anchor": "middle" }, root); t.textContent = tk.l;
      }
    } else {
      const every = Math.max(1, Math.ceil(keys.length / Math.floor(iw / 50)));
      keys.forEach((k, i) => { if (i % every) return; const t = svg("text", { x: m.l + (i + 0.5) * bw, y: H - 6, "text-anchor": "middle" }, root); t.textContent = (o.xFmt || String)(k); });
    }
    if (o.legend && series.length > 1) legend(el, series);
  }

  /* ------------------------------------------------------------------ sparkline */
  function spark(el, pts, color, w = 180, h = 34) {
    el.innerHTML = "";
    if (!pts.length) return;
    const ys = pts.map(p => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
    const x0 = pts[0][0], x1 = pts[pts.length - 1][0];
    const sx = x => ((x - x0) / ((x1 - x0) || 1)) * (w - 4) + 2, sy = y => h - 3 - ((y - lo) / ((hi - lo) || 1)) * (h - 6);
    const root = svg("svg", { width: "100%", height: h, viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: "none" }, el);
    const d = pts.map((p, i) => (i ? "L" : "M") + sx(p[0]).toFixed(1) + "," + sy(p[1]).toFixed(1)).join("");
    svg("path", { d: d + `L${sx(x1)},${h}L${sx(x0)},${h}Z`, fill: color, opacity: 0.1 }, root);
    svg("path", { d, fill: "none", stroke: color, "stroke-width": 1.6, "vector-effect": "non-scaling-stroke" }, root);
  }

  window.Charts = { line, bars, spark, fmtDate, MON, hideTip };
})();
