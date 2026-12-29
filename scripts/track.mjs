// 判定の的中率：全銘柄で過去1年の「総合判定」と組み合わせシグナルを再現し、点灯したあとの値動きを集計して cache/all/_track.json に書く
// （build.py がサイトの data/track.json に置く。全銘柄データを取り直した日だけ計算し直す）
// あわせて、日本株の19指標と組み合わせ5つについて、直近60営業日の「同じ日に全銘柄を買った場合」との勝率の差を出して並べ、
// 上位のサインが最新の営業日に点灯した銘柄も書く（sig。画面の「強いサイン」）
// 日本株と米国株の「きょう総合判定が変わった銘柄」と「5営業日前に変わった銘柄のその後」は _xsrc.json に書く（scripts/xpost.mjs がXの投稿文にする）
// 入り＝点灯した翌日の始値、5日後・20日後の終値で比べる（売りシグナルは下がったら的中）。基準値はサイトの初期値
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { loadT16, dec, toBars, ROOT } from "./engine.mjs";
const dir = path.join(ROOT, "cache", "all"), out = path.join(dir, "_track.json");
const DAYS = 260, HS = [5, 20], KEYS = ["ov", "c0", "c1", "c2", "c3", "c4"], RECENT = 10;
// sig：SIG_WIN＝直近の集計に使う営業日数、SIG_MIN＝順位に入れる最低の点灯回数、SIG_TOP＝今日の銘柄を載せる順位まで
const SIG_WIN = 60, SIG_MIN = 200, SIG_TOP = 5, SIG_H = 20;
const JP_MK = new Set(["P", "S", "G", "N", "H", "F"]);  // ETF・REIT・TOKYO PRO・米国株は入れない
const cell = (o, k, d) => { const m = (o[k] = o[k] || {}); return (m[d] = m[d] || [0, 0, 0]); };  // [回数, 勝ち, リターンの合計]
const z = () => Object.fromEntries(HS.map(h => [h, { n: 0, win: 0, sum: 0 }]));
const add = (s, r) => { s.n++; s.sum += r; if (r > 0) s.win++; };

function work(files) {
  // 判定の説明文の桁区切りは集計に使わないのに、計算時間のほとんどを占めるので省く
  Number.prototype.toLocaleString = function () { return String(this); };
  const T16 = loadT16();
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, "site", "stocks.json"), "utf8")), jp = new Set(list.filter(x => JP_MK.has(x[2])).map(x => x[0]));
  const mk = new Map(list.filter(x => JP_MK.has(x[2]) || (x[2] === "U" && x[3] && x[3] !== "ETF")).map(x => [x[0], x[2] === "U" ? "us" : "jp"]));
  const day = {}, lit = [];  // day[サイン][日付]、lit＝その銘柄の最後の営業日に点灯したサイン
  const st = Object.fromEntries(KEYS.map(k => [k, { 買: z(), 売: z() }])), base = z(), mon = {}, ev = [], xs = [];
  let last = "", cnt = 0, ng = 0;
  for (const f of files) {
    try {
      const code = f.slice(0, -5);
      let bars = toBars(dec(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))["1d"])).filter(b => b.c > 0);
      if (bars.length < 300) continue;
      bars = bars.slice(-(DAYS + 270));
      const bt = T16.backtest(bars, DAYS, HS); if (!bt) continue;
      const n = bars.length, C = bars.map(b => b.c), d = bars.map(b => b.d), s0 = bt.start;
      // 株価データの乱れ（始値が前日終値の半分以下・2倍以上、その後20日で 1/5 以下・5倍以上）は数えない
      const ok = T => { const e = bars[T + 1].o; if (!(e > C[T] * 0.5 && e < C[T] * 2)) return 0; for (let i = T + 1; i <= Math.min(n - 1, T + 20); i++) if (C[i] < e * 0.2 || C[i] > e * 5) return 0; return e; };
      if (d[n - 1] > last) last = d[n - 1];
      cnt++;
      // シグナルに関係なく、毎日買っていたらどうだったか（比べる基準）
      for (let T = s0 + 1; T < n - 1; T++) { const e = ok(T); if (e) for (const h of HS) if (T + h < n) add(base[h], C[T + h] / e - 1); }
      if (mk.has(code)) {
        // Xの投稿用：[コード, 最後の日, 5営業日前, 最後の日に変わった向き, 5営業日前に変わった向き, 5営業日前の翌日の始値からの値動き%, 市場]
        const N5 = n - 6, e5 = ok(N5), turn = T => { const a = bt.hist.ov, v = a[T]; return v === a[T - 1] ? 0 : v === "買" ? 1 : v === "売" ? -1 : 0; };
        if (e5 && C[n - 1] > C[n - 2] * 0.5 && C[n - 1] < C[n - 2] * 2) xs.push([code, d[n - 1], d[N5], turn(n - 1), turn(N5), +((C[n - 1] / e5 - 1) * 100).toFixed(2), mk.get(code)]);
      }
      if (jp.has(code)) {
        for (let T = s0 + 1; T + SIG_H < n; T++) {
          const e = ok(T); if (!e) continue;
          const g = C[T + SIG_H] / e - 1;
          const put = (k, x) => { const c = cell(day, k, d[T]); c[0]++; if (x > 0) c[1]++; c[2] += x; };
          put("up", g); put("dn", -g);
          for (const k in bt.hist) { if (k === "ov") continue; const a = bt.hist[k]; if (a[T] !== a[T - 1]) { if (a[T] === "買") put(k + "b", g); else if (a[T] === "売") put(k + "s", -g); } }
        }
        // 前の日の半分以下・2倍以上になっている銘柄は、株価データの乱れとみなして今日の銘柄に入れない
        if (C[n - 1] > C[n - 2] * 0.5 && C[n - 1] < C[n - 2] * 2) for (const k in bt.hist) { if (k === "ov") continue; const a = bt.hist[k], v = a[n - 1]; if (v !== a[n - 2] && (v === "買" || v === "売")) lit.push([k + (v === "買" ? "b" : "s"), code, d[n - 1]]); }
      }
      for (const k of KEYS) {
        const a = bt.hist[k]; if (!a) continue;
        for (let T = s0 + 1; T < n - 1; T++) {
          const dr = a[T]; if (dr !== "買" && dr !== "売" || a[T - 1] === dr) continue;
          const e = ok(T); if (!e) continue;
          const sg = dr === "売" ? -1 : 1;
          for (const h of HS) if (T + h < n) add(st[k][dr][h], sg * (C[T + h] / e - 1));
          if (k !== "ov") continue;
          if (T + 20 < n) { const m = d[T].slice(0, 7), o = (mon[m] = mon[m] || { 買: { n: 0, win: 0, sum: 0 }, 売: { n: 0, win: 0, sum: 0 } }); add(o[dr], sg * (C[T + 20] / e - 1)); }
          ev.push([code, d[T], dr === "買" ? 1 : -1, +((C[n - 1] / e - 1) * 100).toFixed(2)]);
        }
      }
    } catch (e) { ng++; }
  }
  return { st, base, mon, ev, last, cnt, ng, day, lit, xs };
}

// サインごとに、同じ日・同じ銘柄数で全銘柄を買った（売りは、下がった）場合の勝率と比べる
function signals(day, lit) {
  const ds = Object.keys(day.up || {}).sort(); if (!ds.length) return null;
  const rec = ds.slice(-SIG_WIN);
  const sum = (k, list) => {
    const all = day[k.endsWith("b") ? "up" : "dn"]; let n = 0, w = 0, s = 0, bw = 0, bs = 0;
    for (const d of list) { const c = day[k][d], b = all[d]; if (!c || !b) continue; n += c[0]; w += c[1]; s += c[2]; bw += c[0] * b[1] / b[0]; bs += c[0] * b[2] / b[0]; }
    return n ? { n, win: +(w / n * 100).toFixed(1), bwin: +(bw / n * 100).toFixed(1), avg: +(s / n * 100).toFixed(2), bavg: +(bs / n * 100).toFixed(2) } : null;
  };
  const asof = lit.reduce((a, x) => x[2] > a ? x[2] : a, ""), out = { asof, h: SIG_H, days: rec.length, from: rec[0], to: rec[rec.length - 1], from1y: ds[0] };
  for (const dir of ["b", "s"]) {
    const list = Object.keys(day).filter(k => /^[ic]\d+[bs]$/.test(k) && k.endsWith(dir)).map(k => ({ k: k.slice(0, -1), r: sum(k, rec), y: sum(k, ds) })).filter(x => x.r && x.r.n >= SIG_MIN);
    list.sort((p, q) => (q.r.win - q.r.bwin) - (p.r.win - p.r.bwin) || q.r.n - p.r.n);
    list.slice(0, SIG_TOP).forEach(x => { x.now = lit.filter(l => l[0] === x.k + dir && l[2] === asof).map(l => l[1]); });
    out[dir] = list;
  }
  return out;
}

if (!isMainThread) parentPort.postMessage(work(workerData));
else {
  if (!fs.existsSync(dir)) { console.log("cache/all がないのでスキップ"); process.exit(0); }
  const t0 = Date.now(), files = fs.readdirSync(dir).filter(f => /^[0-9A-Z][0-9A-Z.-]*\.json$/.test(f));
  const W = +process.env.TRACK_W || Math.max(1, Math.min(8, os.availableParallelism ? os.availableParallelism() : os.cpus().length)), parts = Array.from({ length: W }, (_, i) => files.filter((f, j) => j % W === i));
  const rs = await Promise.all(parts.map(p => new Promise((ok, ng) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: p }); w.once("message", ok); w.once("error", ng); })));
  // 各ワーカーの集計を合わせる
  const st = Object.fromEntries(KEYS.map(k => [k, { 買: z(), 売: z() }])), base = z(), mon = {}, ev = [], day = {}, lit = [], xs = [];
  const mg = (a, b) => { a.n += b.n; a.win += b.win; a.sum += b.sum; };
  let last = "", cnt = 0, ng = 0;
  for (const r of rs) {
    for (const k of KEYS) for (const dr of ["買", "売"]) for (const h of HS) mg(st[k][dr][h], r.st[k][dr][h]);
    for (const h of HS) mg(base[h], r.base[h]);
    for (const m in r.mon) { const o = (mon[m] = mon[m] || { 買: { n: 0, win: 0, sum: 0 }, 売: { n: 0, win: 0, sum: 0 } }); mg(o["買"], r.mon[m]["買"]); mg(o["売"], r.mon[m]["売"]); }
    for (const k in r.day) for (const d in r.day[k]) { const c = cell(day, k, d); r.day[k][d].forEach((v, i) => { c[i] += v; }); }
    lit.push(...r.lit); xs.push(...r.xs);
    for (const e of r.ev) ev.push(e); if (r.last > last) last = r.last; cnt += r.cnt; ng += r.ng;
  }
  const fin = s => ({ n: s.n, win: s.n ? +(s.win / s.n * 100).toFixed(1) : null, avg: s.n ? +(s.sum / s.n * 100).toFixed(2) : null });
  const finH = o => Object.fromEntries(HS.map(h => [h, fin(o[h])]));
  // 直近10営業日に点灯したものは、点灯後いまどうなっているかを銘柄ごとに出す
  const days = [...new Set(ev.map(e => e[1]))].sort().slice(-RECENT), keep = new Set(days);
  const res = {
    u: new Date().toISOString(), asof: last, stocks: cnt, hs: HS,
    from: ev.length ? ev.reduce((a, e) => e[1] < a ? e[1] : a, "9") : "",
    base: finH(base),
    st: Object.fromEntries(KEYS.map(k => [k, { b: finH(st[k]["買"]), s: finH(st[k]["売"]) }])),
    mon: Object.keys(mon).sort().map(m => [m, fin(mon[m]["買"]), fin(mon[m]["売"])]),
    recent: ev.filter(e => keep.has(e[1])),
    sig: signals(day, lit),
  };
  fs.writeFileSync(out, JSON.stringify(res));
  // 売買のない日があって日付がずれている銘柄は入れない（いちばん多い「5営業日前」にそろえる）
  const xsrc = {};
  for (const m of ["jp", "us"]) {
    const xm = xs.filter(x => x[6] === m), xa = xm.reduce((a, x) => x[1] > a ? x[1] : a, ""), xt = xm.filter(x => x[1] === xa), nd = {};
    for (const x of xt) nd[x[2]] = (nd[x[2]] || 0) + 1;
    const from = Object.keys(nd).sort((a, b) => nd[b] - nd[a])[0] || "";
    xsrc[m] = { asof: xa, from, d: xt.filter(x => x[2] === from).map(x => [x[0], x[3], x[4], x[5]]) };
  }
  fs.writeFileSync(path.join(dir, "_xsrc.json"), JSON.stringify(xsrc));
  console.log("track:", cnt, "stocks,", ng, "errors,", ev.length, "signals,", res.recent.length, "recent,", W, "workers,", Date.now() - t0, "ms");
}
