/* Synthetic demo data — NOT Baltic data. Lets the public page show the layout
   without publishing licensed numbers. Same shape as fetch_baltic.py output. */
window.makeDemoData = function () {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const DAY = 864e5, end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const t0 = Date.UTC(2019, 0, 2), days = [];
  for (let t = t0; t <= end.getTime() - DAY; t += DAY) { const w = new Date(t).getUTCDay(); if (w && w !== 6) days.push(t); }
  const ds = t => new Date(t).toISOString().slice(0, 10);
  const season = t => { const doy = (t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / DAY; return 1 + 0.28 * Math.sin((doy / 365) * 2 * Math.PI - 1.9); };

  // common Cape factor with mean reversion
  let lx = Math.log(18000); const cape = [];
  for (const t of days) { lx += 0.05 * (Math.log(19000) - lx) + 0.045 * gauss(); cape.push(Math.exp(lx) * season(t)); }
  let lp = Math.log(13000); const pmx = [];
  for (let i = 0; i < days.length; i++) { lp += 0.04 * (Math.log(13500) - lp) + 0.025 * gauss() + 0.25 * (Math.log(cape[i]) - Math.log(cape[Math.max(0, i - 1)])); pmx.push(Math.exp(lp)); }

  const mk = (name, group, unit, prec, fn, startIdx = 0) => ({ name, group, unit, precision: prec, series: days.slice(startIdx).map((t, j) => [ds(t), +fn(j + startIdx).toFixed(prec)]) });
  const i182 = days.findIndex(t => t >= Date.UTC(2024, 10, 26));
  const indices = {
    "C5TC": mk("Capesize Timecharter Average (BCI180)", "Capesize", "$/day", 0, i => cape[i]),
    "C5TC (182)": mk("Capesize Timecharter Average (BCI182) for C5TC (182)", "Capesize", "$/day", 0, i => cape[i] * 1.07 + 600 * Math.sin(i / 40), i182),
    "C5": mk("West Australia to Qingdao", "Capesize", "$/mt", 2, i => 4.2 + cape[i] / 3300 + 0.15 * Math.sin(i / 11)),
    "C3": mk("Tubarao to Qingdao", "Capesize", "$/mt", 2, i => 10.5 + cape[i] / 1500 + 0.3 * Math.sin(i / 17)),
    "C10_182": mk("China-Japan transpacific round voyage", "Capesize", "$/day", 0, i => cape[i] * (1 + 0.12 * Math.sin(i / 23)), i182),
    "C14_182": mk("China - Brazil or West Africa round voyage", "Capesize", "$/day", 0, i => cape[i] * (0.95 + 0.1 * Math.cos(i / 29)), i182),
    "P5TC": mk("Panamax Timecharter Average", "Panamax", "$/day", 0, i => pmx[i]),
    "FFADV_T": mk("Total Dry FFA Volumes", "Volumes", "lots", 0, () => Math.round(Math.max(2000, 9000 + 3500 * gauss()))),
  };

  // FFA trades over the last ~120 trading days
  const ffa = {};
  const recent = days.slice(-120);
  const product = (code, spotFn, unit, venueMix, lotsBase, opt) => {
    const trades = [];
    recent.forEach((t, j) => {
      const i = days.length - 120 + j, spot = spotFn(i), d = new Date(t);
      const nTr = 20 + Math.floor(rnd() * 25);
      for (let k = 0; k < nTr; k++) {
        const ahead = 1 + Math.floor(Math.pow(rnd(), 1.6) * 18);
        const mm = d.getUTCMonth() + ahead, y = d.getUTCFullYear() + Math.floor(mm / 12), m = (mm % 12) + 1;
        const fwdSeason = season(Date.UTC(y, m - 1, 15)) / season(t);
        let px = spot * (0.82 + 0.18 * fwdSeason) * (1 + 0.012 * gauss());
        px = unit === "$/day" ? Math.round(px / 25) * 25 : Math.round(px * 20) / 20;
        const hh = 8 + Math.floor(rnd() * 9), mi = Math.floor(rnd() * 60);
        const at = `${ds(t)}T${String(hh).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
        const prov = venueMix[Math.floor(rnd() * venueMix.length)];
        const qty = lotsBase[Math.floor(rnd() * lotsBase.length)];
        if (opt) {
          const strike = Math.round((spot * (0.8 + 0.5 * rnd())) / 1000) * 1000, type = rnd() < 0.5 ? "C" : "P";
          trades.push([ds(t), at, y, m, qty, strike, Math.round(spot * (0.04 + 0.08 * rnd()) / 50) * 50, type, prov]);
        } else if (rnd() < 0.18) { // quarter strip: 3 legs at the strip price
          const qStart = Math.floor((m - 1) / 3) * 3 + 1;
          for (let l = 0; l < 3; l++) trades.push([ds(t), at, y, qStart + l, qty, px, null, null, prov]);
        } else trades.push([ds(t), at, y, m, qty, px, null, null, prov]);
      }
    });
    const lastT = recent[recent.length - 1], spot = spotFn(days.length - 1);
    const intraday = opt ? [] : [{ tradedOn: ds(lastT), timePeriods: ["10:00", "14:00", "20:00"].map((key, kk) => ({ key, trades: ["Dec", "Jan", "Feb", "Q1", "Q2", "Cal"].map((p, pi) => ({ period: p + " " + String(new Date(lastT).getUTCFullYear() + (pi ? 1 : 0)).slice(2), averagePrice: Math.round(spot * (1 - 0.05 * pi) * (1 + 0.01 * kk)), aggregateLots: 30 + Math.floor(rnd() * 400) })) })) }];
    ffa[code] = { name: code.replace("TR", ""), kind: opt ? "options" : "futures", sector: /^P/.test(code) ? "Panamax" : "Capesize", trades, intraday };
  };
  product("C5TC-FFATR", i => cape[i], "$/day", ["EEX", "SGX", "CME"], [5, 10, 15, 20, 30, 45]);
  product("C5-FFATR", i => 4.2 + cape[i] / 3300, "$/mt", ["SGX", "EEX"], [50, 100, 150]);
  product("C3-FFATR", i => 10.5 + cape[i] / 1500, "$/mt", ["SGX"], [50, 100]);
  product("P5TC-FFATR", i => pmx[i], "$/day", ["EEX", "SGX"], [5, 10, 15, 30]);
  product("C5TC-OPTTR", i => cape[i], "$/day", ["SGX", "EEX"], [5, 10, 15], true);

  const fixtures = {
    "VOYAGE: ORE": { name: "Dry Fixtures", rows: Array.from({ length: 25 }, (_, k) => ({ date: ds(days[days.length - 1 - Math.floor(k / 4)]), shipName: "DEMO VESSEL " + (k + 1), dwt: 176000 + Math.floor(rnd() * 34000), buildYear: String(2010 + Math.floor(rnd() * 14)), loadPort: ["Port Hedland", "Dampier", "Tubarao", "Saldanha Bay"][k % 4], dischargePort: "Qingdao", rangeStart: ds(days[days.length - 1] + (10 + k) * DAY), rangeEnd: ds(days[days.length - 1] + (14 + k) * DAY), cargoSize: "170000/10", rateAndTerms: "$" + (8 + rnd() * 4).toFixed(2), charterer: "Demo Charterer" })) },
    "TIMECHARTER": { name: "Dry Fixtures", rows: Array.from({ length: 12 }, (_, k) => ({ date: ds(days[days.length - 1 - k]), shipName: "DEMO TC " + (k + 1), dwt: 180000, buildYear: "2015", deliveryPort: "Qingdao", rangeStart: ds(days[days.length - 1] + 7 * DAY), rateAndTerms: "$" + Math.round(cape[cape.length - 1] / 100) * 100, charterer: "Demo Charterer", tripDescriptionPeriodInfo: "trip via W Australia redel China" })) },
  };

  return { meta: { demo: true, generatedAt: new Date().toISOString().slice(0, 19) + "Z", source: "SYNTHETIC DEMO DATA" }, indices, ffa, fixtures };
};
