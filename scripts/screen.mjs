// スクリーニング用：全銘柄の最新の判定をまとめて _site/data/screen.json に書く（基準値は初期値）
// 形式 d[code] = [19指標の判定(b/s/n), 組み合わせ5つの判定, 終値, 前日比%, 出来高倍率]
import fs from "node:fs";
import path from "node:path";
import { loadT16, dec, toBars, ROOT } from "./engine.mjs";
import { botVotes } from "./botvote.mjs";
const T16 = loadT16();
const dir = path.join(ROOT, "cache", "all"), out = path.join(ROOT, "_site", "data", "screen.json");
if (!fs.existsSync(dir)) { console.log("cache/all がないのでスキップ"); process.exit(0); }
const ch = s => s === "買" ? "b" : s === "売" ? "s" : "n";
const d = {}; let last = "", ng = 0; const t0 = Date.now();
for (const f of fs.readdirSync(dir)) {
  if (!/^[0-9A-Z][0-9A-Z.-]*\.json$/.test(f)) continue;
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    let bars = toBars(dec(o["1d"])).filter(b => b.c > 0);
    if (bars.length < 130) continue;
    const p = bars.slice(-251, -1), ext = { h52: Math.max(...p.map(b => b.h)), l52: Math.min(...p.map(b => b.l)), w52: p.length };
    const a = T16.analyze(bars.slice(-160), ext), x = a.x, T = x.T;
    const vr = x.vavg[T] ? x.V[T] / x.vavg[T] : 0;
    d[f.slice(0, -5)] = [T16.NAMES.map((n, i) => ch(a.rows[i][1])).join(""), a.combo.map(r => ch(r[1])).join(""), x.C[T], +((x.C[T] / x.C[T - 1] - 1) * 100).toFixed(2), +vr.toFixed(2)];
    if (bars[bars.length - 1].d > last) last = bars[bars.length - 1].d;
  } catch (e) { ng++; }
}
fs.writeFileSync(out, JSON.stringify({ u: new Date().toISOString(), asof: last, d }));
// 「みんなの予想」に入れる botの票：形式 d[code] = [強気, 弱気]。Firestoreの人の票とは別に置き、画面で「※botの票を含みます」と出す
const v = {}; for (const c in d) { const r = botVotes(c, d[c]); if (r[0] + r[1]) v[c] = r; }
fs.writeFileSync(path.join(path.dirname(out), "botvote.json"), JSON.stringify({ asof: last, d: v }));
console.log("screen:", Object.keys(d).length, "stocks,", ng, "errors,", Date.now() - t0, "ms");
