// Xの公式アカウントの投稿文を作る：「きょう総合判定が変わった銘柄」と「5営業日前に変わった銘柄の答え合わせ」を、日本株と米国株で1つずつ
//   node scripts/xpost.mjs       … track.mjs が書いた cache/all/_xsrc.json から cache/all/_xpost.json を作る（サイトでは data/xpost.json）
//   node scripts/xpost.mjs send  … きょうの分をXに投稿する（X_API_KEY・X_API_SECRET・X_ACCESS_TOKEN・X_ACCESS_SECRET があるときだけ）
// 決まりごと
//   ・社名は時価総額の大きい順に機械的に選ぶ。出した社名は _xlog.json に残し、5営業日後に当たり外れを問わず必ず出す
//   ・「買い」「売り」「おすすめ」とは書かない（投資助言に見えないように）。株価そのものも出さない
//   ・リンクは入れない（Xの料金は、リンクなし1件0.015ドル、リンクあり0.20ドル）。アプリのリンクはプロフィールに置く
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), dir = path.join(ROOT, "cache", "all");
const read = (f, z) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return z; } };
const OUT = path.join(dir, "_xpost.json"), LOG = path.join(dir, "_xlog.json");
const PICK = 3, MAX = 256;  // 上限は280。x.html からはアプリのリンク（23＋改行1）を足すので、その分をあけておく

// Xの字数の数え方：英数字などは1、日本語や記号は2
export const xlen = s => [...s.normalize("NFC")].reduce((n, c) => { const p = c.codePointAt(0); return n + (p <= 4351 || (p >= 8192 && p <= 8205) || (p >= 8208 && p <= 8223) || (p >= 8242 && p <= 8247) ? 1 : 2); }, 0);
const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
// 社名の「.」や「@」「#」「$」は、リンクや相手への通知になってしまうので全角にする
export const safe = s => String(s).normalize("NFKC").replace(/[.@#$]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).replace(/\s+/g, " ").trim();
const pct = (w, n) => n ? `${Math.round(w / n * 100)}%` : "−";
const sgn = v => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;

// 字数に収まるまで、社名を後ろから減らす
function fit(make, a, b) {
  a = [...a]; b = [...b];
  while (xlen(make(a, b)) > MAX && a.length + b.length) (a.length > b.length ? a : b).pop();
  return { text: make(a, b), a, b };
}

const MK = { jp: "日本株", us: "米国株" };
export function makePosts(m, src, names, mcap, log) {
  const nm = c => safe(names[c] || c);
  // 時価総額の大きい順。クラスA・クラスCのような同じ会社は1つにする
  const big = l => {
    const out = new Map();
    for (const c of [...l].sort((p, q) => (mcap[q] || 0) - (mcap[p] || 0) || (p < q ? -1 : 1))) { const k = nm(c).split("(")[0]; if (!out.has(k)) out.set(k, c); if (out.size === PICK) break; }
    return [...out.values()];
  };
  const col = (i, v) => src.d.filter(x => x[i] === v).map(x => x[0]), posts = [];
  const up = col(1, 1), dn = col(1, -1), old = log[`${m}:${src.asof}`];
  if (up.length + dn.length) {
    const t = fit((a, b) => `【${MK[m]} ${md(src.asof)}のサイン】\n指標の集計結果です\n\n▲上向きに変わった ${up.length}銘柄\n${a.map(c => nm(c) + "\n").join("")}\n▼下向きに変わった ${dn.length}銘柄\n${b.map(c => nm(c) + "\n").join("")}\n社名は時価総額の大きい順。売買のすすめではありません`, old ? old.up : big(up), old ? old.dn : big(dn));
    posts.push({ k: `${m}-today`, text: t.text });
    log[`${m}:${src.asof}`] = { up: t.a, dn: t.b };
  }
  const pu = src.d.filter(x => x[2] === 1), pd = src.d.filter(x => x[2] === -1);
  if (pu.length + pd.length) {
    const ret = Object.fromEntries(src.d.map(x => [x[0], x[3]])), rec = log[`${m}:${src.from}`] || { up: big(pu.map(x => x[0])), dn: big(pd.map(x => x[0])) };
    const wu = pu.filter(x => x[3] > 0).length, wd = pd.filter(x => x[3] < 0).length, n = src.d.length;
    const line = (c, s, len) => { const t = [...nm(c)], v = ret[c], ar = s > 0 ? "▲" : "▼"; const m = t.length > len ? t.slice(0, len - 1).join("") + "…" : t.join(""); return v == null ? `－${ar}${m} 集計外\n` : `${v * s > 0 ? "○" : "×"}${ar}${m} ${sgn(v)}\n`; };
    const make = (len, tail) => `【${MK[m]}の答え合わせ】${md(src.from)}のサインの5営業日後\n\n▲上向き ${pu.length}銘柄${pu.length ? `→上昇${pct(wu, pu.length)}` : ""}\n▼下向き ${pd.length}銘柄${pd.length ? `→下落${pct(wd, pd.length)}` : ""}\n(全体は上昇${pct(src.d.filter(x => x[3] > 0).length, n)}・下落${pct(src.d.filter(x => x[3] < 0).length, n)})\n\n${rec.up.map(c => line(c, 1, len)).join("")}${rec.dn.map(c => line(c, -1, len)).join("")}${tail}`;
    // 出した社名は、外れも含めて必ず全部のせる。入らないときは、終わりの説明と社名を短くする（社名の数は減らさない）
    const text = [99, 14, 12, 10, 8].flatMap(l => ["\n将来の結果を約束するものではありません", "\n過去の結果です"].map(t => [l, t])).concat([[8, ""], [7, ""], [6, ""], [5, ""], [4, ""]]).map(x => make(...x)).find(t => xlen(t) <= 280);
    if (!text) throw new Error("答え合わせが280字に入らない");
    posts.push({ k: `${m}-result`, text });
  }
  return posts;
}

// OAuth 1.0a の署名（本文がJSONのときは、本文は署名に入れない）
export function oauth(method, url, k, nonce = crypto.randomBytes(16).toString("hex"), ts = Math.floor(Date.now() / 1000)) {
  const e = s => encodeURIComponent(s).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  const p = { oauth_consumer_key: k.key, oauth_nonce: nonce, oauth_signature_method: "HMAC-SHA1", oauth_timestamp: String(ts), oauth_token: k.token, oauth_version: "1.0" };
  const base = [method, e(url), e(Object.keys(p).sort().map(x => `${e(x)}=${e(p[x])}`).join("&"))].join("&");
  p.oauth_signature = crypto.createHmac("sha1", `${e(k.secret)}&${e(k.tokenSecret)}`).update(base).digest("base64");
  return "OAuth " + Object.keys(p).sort().map(x => `${e(x)}="${e(p[x])}"`).join(", ");
}

async function send() {
  const { X_API_KEY: key, X_API_SECRET: secret, X_ACCESS_TOKEN: token, X_ACCESS_SECRET: tokenSecret } = process.env;
  if (!key || !secret || !token || !tokenSecret) { console.log("Xの鍵がないので投稿はスキップ"); return; }
  const o = read(OUT, null), today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (!o || o.run !== today) { console.log("きょう作った分がないので投稿しない（休場日など）:", o && o.run); return; }
  const url = "https://api.x.com/2/tweets"; let bad = 0;
  for (const p of o.posts) {
    if (/https?:|[a-z0-9]\.[a-z]{2}/i.test(p.text)) { console.log("リンクに見える文字があるので出さない:", p.k); bad++; continue; }
    try {
      const r = await fetch(url, { method: "POST", headers: { authorization: oauth("POST", url, { key, secret, token, tokenSecret }), "content-type": "application/json", "idempotency-key": `${o.run}-${p.k}` }, body: JSON.stringify({ text: p.text }) });
      const b = await r.text(); console.log(p.k, r.status, r.ok ? "" : b.slice(0, 300)); if (!r.ok) bad++;
    } catch (e) { console.log(p.k, e.message); bad++; }
  }
  if (bad) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "send") await send();
  else {
    const all = read(path.join(dir, "_xsrc.json"), null); if (!all) { console.log("集計がないのでスキップ"); process.exit(0); }
    const names = Object.fromEntries(read(path.join(ROOT, "site", "stocks.json"), []).map(x => [x[0], x[1]])), mcap = read(path.join(dir, "_meta.json"), {}).mcap || {}, log = read(LOG, {}), posts = [];
    const at = tz => new Date().toLocaleString("sv-SE", { timeZone: tz }), run = at("Asia/Tokyo").slice(0, 10);
    for (const [m, tz, close] of [["jp", "Asia/Tokyo", "15:30"], ["us", "America/New_York", "16:00"]]) {
      const src = all[m], now = at(tz); if (!src || !src.d.length) continue;
      // 取引時間中に取り直した分は、終値ではないので使わない
      if (src.asof === now.slice(0, 10) && now.slice(11, 16) < close) { console.log(m, "取引時間中なのでスキップ"); continue; }
      // 休場で株価が進んでいない日は、前と同じ投稿になるので作らない
      const key = `${m}:${src.asof}`, old = log[key]; if (old && old.run !== run) { console.log(m, "もう出した日の分なのでスキップ", src.asof); continue; }
      posts.push(...makePosts(m, src, names, mcap, log)); log[key] = { ...(log[key] || { up: [], dn: [] }), run };
    }
    if (!posts.length) { console.log("新しい投稿文はなし"); process.exit(0); }
    fs.writeFileSync(OUT, JSON.stringify({ run, posts }));
    const keep = Object.keys(log).sort((a, b) => a.slice(3) < b.slice(3) ? -1 : 1).slice(-60);
    fs.writeFileSync(LOG, JSON.stringify(Object.fromEntries(keep.map(k => [k, log[k]]))));
    for (const p of posts) console.log(`--- ${p.k}（${xlen(p.text)}/280）\n${p.text}`);
  }
}
