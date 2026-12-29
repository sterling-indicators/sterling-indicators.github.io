// 引け後の通知：登録した銘柄（と保有株）で、総合判定の変化・組み合わせシグナル点灯・52週高値／安値更新・出来高急増・翌営業日の決算発表があった人と、
// 自分で決めた条件（alerts："コード|種類|値"）に届いた人にプッシュ通知を送る
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）、npm の web-push
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { loadT16, dec, toBars, ROOT } from "./engine.mjs";
import { vapidFrom } from "./vapid.mjs";
import { PRICE, logKey } from "./push.mjs";
const SA = process.env.FIREBASE_SA;
if (!SA) { console.log("FIREBASE_SA がないので通知はスキップ"); process.exit(0); }
const [GH_OWNER, GH_REPO] = (process.env.GITHUB_REPOSITORY || "sterling-indicators/sterling-indicators.github.io").split("/");
const SITE = process.env.SITE_URL || (GH_REPO.toLowerCase() === `${GH_OWNER}.github.io`.toLowerCase() ? `https://${GH_REPO.toLowerCase()}/` : `https://${GH_OWNER}.github.io/${GH_REPO}/`);
const { default: webpush } = await import("web-push");
const V = vapidFrom(SA), sa = V.sa;
webpush.setVapidDetails("mailto:noreply@example.com", V.publicKey, V.privateKey);
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })), body = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(head + "." + body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j)); return j.access_token;
}
const tk = await token();
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
const val = v => v == null ? null : "stringValue" in v ? v.stringValue : "integerValue" in v ? +v.integerValue : "arrayValue" in v ? (v.arrayValue.values || []).map(val) : null;
const docs = []; let pageToken = "";
do {
  const r = await fetch(`${base}/push?pageSize=300${pageToken ? "&pageToken=" + pageToken : ""}`, { headers: { authorization: "Bearer " + tk } });
  const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error));
  for (const d of j.documents || []) docs.push({ name: d.name, subs: val(d.fields.subs) || [], codes: val(d.fields.codes) || [], conds: val(d.fields.conds) || [], alerts: (val(d.fields.alerts) || []).map(a => String(a).split("|")).filter(a => a.length === 3 && a[0]) });
  pageToken = j.nextPageToken || "";
} while (pageToken);
console.log("登録:", docs.length);
if (!docs.length) process.exit(0);
// 銘柄ごとのその日の出来事
const T16 = loadT16(), names = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(ROOT, "site", "stocks.json"), "utf8")).map(x => [x[0], x[1]]));
const dir = path.join(ROOT, "cache", "all"), ev = {};
// 判定の的中率（track.mjs の集計）があれば、通知に20日後の的中率を添える
let TRK = null; try { const t = JSON.parse(fs.readFileSync(path.join(dir, "_track.json"), "utf8")); TRK = { b: t.st.ov.b[20], s: t.st.ov.s[20] }; } catch (e) {}
const run = (bars, end) => { const b = bars.slice(0, end), p = b.slice(-251, -1); return T16.analyze(b.slice(-160), { h52: Math.max(...p.map(x => x.h)), l52: Math.min(...p.map(x => x.l)), w52: p.length }); };
let asof = "";
const now = {};  // 銘柄ごとの今日と前の日の値（自分で決めた条件の判定用）
for (const code of new Set(docs.flatMap(d => [...d.codes, ...d.alerts.map(a => a[0])]))) {
  const f = path.join(dir, code + ".json"); if (!fs.existsSync(f)) continue;
  try {
    const bars = toBars(dec(JSON.parse(fs.readFileSync(f, "utf8"))["1d"])).filter(b => b.c > 0); if (bars.length < 260) continue;
    const a = run(bars, bars.length), y = run(bars, bars.length - 1), th = T16.getTH(), out = [];
    if (bars[bars.length - 1].d > asof) asof = bars[bars.length - 1].d;
    const ovs = r => r.ov.sc >= th.ov ? "買" : r.ov.sc <= -th.ov ? "売" : "";
    const n = bars.length, rsi = r => r.x.rsi[r.x.T];
    now[code] = { c: bars[n - 1].c, cp: bars[n - 2].c, rsi: rsi(a), rsip: rsi(y), ov: ovs(a), ovp: ovs(y), d: bars[n - 1].d };
    // 総合判定の変化：買い／売り優勢に入ったら "ov"、それ以外の段階の変化（やや買い→中立など）は "step"
    if (a.ov.label !== y.ov.label) {
      const strong = ovs(a) && ovs(a) !== ovs(y), hr = strong && TRK ? TRK[ovs(a) === "買" ? "b" : "s"] : null;
      out.push([strong ? "ov" : "step", `総合判定が「${y.ov.label}」→「${a.ov.label}」に（買い${a.ov.b}・売り${a.ov.s}）${hr && hr.n ? `　過去1年の的中率${Math.round(hr.win)}%` : ""}`]);
    }
    a.combo.forEach((r, i) => { if (r[1] !== "中" && r[1] !== y.combo[i][1]) out.push(["combo", `${r[0]}が${r[1] === "買" ? "買い" : "売り"}点灯`]); });
    const i52 = a.rows.length - 1, i17 = a.rows.length - 2;
    if (a.rows[i52][1] !== "中" && a.rows[i52][1] !== y.rows[i52][1]) out.push(["h52", a.rows[i52][1] === "買" ? "52週高値を更新" : "52週安値を更新"]);
    if (a.rows[i17][1] !== "中") out.push(["vol", `出来高急増で${a.rows[i17][1] === "買" ? "上昇" : "下落"}`]);
    if (out.length) ev[code] = out;
  } catch (e) { console.log(code, e.message); }
}
console.log("出来事のあった銘柄:", Object.keys(ev).length, asof);
// 翌営業日に決算発表がある銘柄（site/fund/_earn.json、毎朝更新）
const earnNext = new Set();
try {
  const E = JSON.parse(fs.readFileSync(path.join(ROOT, "site", "fund", "_earn.json"), "utf8")).d || {}, nx = asof && T16.nextTradingDays(asof, 1)[0];
  for (const [c, e] of Object.entries(E)) if (nx && Array.isArray(e) && e[0] === nx) earnNext.add(c);
  console.log("翌営業日の決算:", nx, earnNext.size);
} catch (e) { console.log("決算日のデータなし"); }
const nfp = v => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
// 自分で決めた条件：その日の終値で届いた日だけ（「以上／以下になった」「RSI」「総合判定」は前の日に届いていなかったときだけ）
function alertHit([code, k, vs]) {
  const x = now[code]; if (!x || x.d !== asof) return "";
  const v = +vs, chg = (x.c / x.cp - 1) * 100;
  if (k === "ge" && x.c >= v && x.cp < v) return `株価が${nfp(v)}円以上に（終値${nfp(x.c)}円）`;
  if (k === "le" && x.c <= v && x.cp > v) return `株価が${nfp(v)}円以下に（終値${nfp(x.c)}円）`;
  if (k === "up" && chg >= v) return `1日で${chg.toFixed(1)}%上昇（終値${nfp(x.c)}円）`;
  if (k === "dn" && chg <= -v) return `1日で${(-chg).toFixed(1)}%下落（終値${nfp(x.c)}円）`;
  if (k === "rsiL" && x.rsi <= v && x.rsip > v) return `RSIが${v}以下に（${x.rsi.toFixed(1)}）`;
  if (k === "rsiH" && x.rsi >= v && x.rsip < v) return `RSIが${v}以上に（${x.rsi.toFixed(1)}）`;
  if (k === "ovb" && x.ov === "買" && x.ovp !== "買") return "総合判定が「買いシグナル優勢」に";
  if (k === "ovs" && x.ov === "売" && x.ovp !== "売") return "総合判定が「売りシグナル優勢」に";
  return "";
}
let sent = 0, gone = 0;
// 取引時間中にもう送った株価の条件（push.mjs の記録）は、引け後には送らない
async function sentToday(d) {
  try { const r = await fetch(`${base}/pushlog/${d.name.split("/").pop()}`, { headers: { authorization: "Bearer " + tk } }); if (!r.ok) return []; const j = await r.json(); return val(j.fields && j.fields.f) || []; } catch (e) { return []; }
}
for (const d of docs) {
  const lines = [], hit = [];
  let log = null;
  for (const a of d.alerts) { const t = alertHit(a); if (t && PRICE.includes(a[1])) { log = log || await sentToday(d); if (log.includes(logKey(a, asof))) continue; } if (t) { lines.push(`${names[a[0]] || a[0]}：${t}`); hit.push(a[0]); } }
  for (const c of d.codes) for (const [k, t] of ev[c] || []) if (d.conds.includes(k) || (k === "ov" && d.conds.includes("step"))) { lines.push(`${names[c] || c}：${t}`); hit.push(c); }
  if (d.conds.includes("earn")) for (const c of d.codes) if (earnNext.has(c)) { lines.push(`${names[c] || c}：次の営業日に決算発表の予定`); hit.push(c); }
  if (!lines.length) continue;
  const one = new Set(hit).size === 1;
  const payload = JSON.stringify({ title: `Sterling Indicators（${asof.slice(5).replace("-", "/")} 終値）`, body: lines.slice(0, 4).join("\n") + (lines.length > 4 ? `\nほか${lines.length - 4}件` : ""), url: SITE + (one ? "#s" + hit[0] : ""), tag: "daily" });
  const keep = [];
  for (const s of d.subs) {
    try { await webpush.sendNotification(JSON.parse(s), payload, { TTL: 43200 }); sent++; keep.push(s); }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) gone++; else { keep.push(s); console.log("send error", e.statusCode || e.message); } }
  }
  if (keep.length !== d.subs.length) {
    await fetch(`https://firestore.googleapis.com/v1/${d.name}?updateMask.fieldPaths=subs`, { method: "PATCH", headers: { authorization: "Bearer " + tk, "content-type": "application/json" }, body: JSON.stringify({ fields: { subs: { arrayValue: { values: keep.map(x => ({ stringValue: x })) } } } }) });
  }
}
console.log("送信:", sent, "無効になった端末:", gone);
