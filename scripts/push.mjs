// 取引時間中の株価の通知と、朝のレポートの知らせを送る（引け後の通知は notify.mjs）
//   node scripts/push.mjs watch    live.py が起動する。標準入力で1行ずつ {"q":{コード:[時刻,始値,高値,安値,株価,出来高]},"pc":{コード:前日の終値}} を受け取り、
//                                  自分で決めた条件（以上・以下・上昇・下落）に届いた人へすぐ送る
//   node scripts/push.mjs morning  relay.py が営業日の朝7時ごろに起動する。「朝のレポート」を選んだ人へ知らせる
// 取引時間中に送るのは、無料の人は1銘柄（条件の一覧で一番上の銘柄）、広告オフを買った人（adfree）と管理人は全銘柄。残りは引け後に notify.mjs が送る
// 送った記録は pushlog/{uid} に残す（サービスアカウントだけが読み書きする）。同じ条件を同じ日に2回送らないため
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）、npm の web-push
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { loadT16, ROOT } from "./engine.mjs";
import { vapidFrom } from "./vapid.mjs";

export const PRICE = ["ge", "le", "up", "dn"];
const REFRESH = 5 * 60e3;  // 登録の読み直しの間隔
const nf = v => (+v).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const jst = ms => new Date(ms + 9 * 3600e3).toISOString();
export const logKey = (a, day) => `${a.join("|")}@${day}`;

// 条件に届いていれば通知の文、届いていなければ ""。q は [時刻(秒), 始値, 高値, 安値, 株価, 出来高]、pc は前日の終値
// 「以上／以下になった」は、前日の終値か今日の途中で届いていなかったときだけ（前からずっと超えている銘柄は送らない）
export function priceHit([, k, vs], q, pc) {
  const [, , hi, lo, px] = q, v = +vs, at = jst(q[0] * 1000).slice(11, 16);
  if (!(v > 0) || !(px > 0)) return "";
  if (k === "ge" && px >= v && (pc < v || lo < v)) return `株価が${nf(v)}円以上に（${at} ${nf(px)}円）`;
  if (k === "le" && px <= v && (pc > v || hi > v)) return `株価が${nf(v)}円以下に（${at} ${nf(px)}円）`;
  if (!(pc > 0)) return "";
  const chg = (px / pc - 1) * 100;
  if (k === "up" && chg >= v) return `前日より${chg.toFixed(1)}%上昇（${at} ${nf(px)}円）`;
  if (k === "dn" && chg <= -v) return `前日より${(-chg).toFixed(1)}%下落（${at} ${nf(px)}円）`;
  return "";
}
// 取引時間中に見る条件。無料の人は、株価の条件がある一番上の銘柄だけ
export function liveAlerts(alerts, paid) {
  const p = alerts.filter(a => PRICE.includes(a[1]));
  return paid ? p : p.filter(a => a[0] === p[0][0]);
}

// Firestore と Web Push につなぐ。saText はサービスアカウントのJSON
export async function connect(saText) {
  const { default: webpush } = await import("web-push");
  const V = vapidFrom(saText), sa = V.sa;
  webpush.setVapidDetails("mailto:noreply@example.com", V.publicKey, V.privateKey);
  const b64u = b => Buffer.from(b).toString("base64url");
  let tk = "", exp = 0;
  async function token() {
    if (tk && Date.now() < exp) return tk;
    const now = Math.floor(Date.now() / 1000);
    const body = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
    const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(body), sa.private_key));
    const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${body}.${sig}`, signal: AbortSignal.timeout(20e3) });
    const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j));
    tk = j.access_token; exp = Date.now() + 50 * 60e3; return tk;
  }
  const docs = `projects/${sa.project_id}/databases/(default)/documents`, base = "https://firestore.googleapis.com/v1/";
  async function call(p, method = "GET", body) {
    const r = await fetch(base + p, { method, headers: { authorization: "Bearer " + await token(), "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20e3) });
    if (r.status === 404 && method === "GET") return null;
    const j = await r.json(); if (!r.ok) throw new Error(`${method} ${p.split("/documents")[1]}: ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
  }
  const val = v => v == null ? null : "stringValue" in v ? v.stringValue : "integerValue" in v ? +v.integerValue : "doubleValue" in v ? v.doubleValue : "booleanValue" in v ? v.booleanValue : "arrayValue" in v ? (v.arrayValue.values || []).map(val) : null;
  const plain = d => Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, val(v)]));
  const strs = a => ({ arrayValue: { values: a.map(x => ({ stringValue: x })) } });
  return {
    // push のうち、where に合うもの
    async users(where) {
      const r = await call(docs + ":runQuery", "POST", { structuredQuery: { from: [{ collectionId: "push" }], where } });
      return r.filter(x => x.document).map(x => { const f = plain(x.document); return { uid: x.document.name.split("/").pop(), subs: f.subs || [], alerts: (f.alerts || []).map(a => String(a).split("|")).filter(a => a.length === 3 && a[0]) }; });
    },
    async paid(uid) {
      const p = await call(`${docs}/adfree/${uid}`);
      if (p) { const f = plain(p); if (f.life === true || !(typeof f.until === "number" && f.until < Date.now())) return true; }
      return !!await call(`${docs}/admins/${uid}`);
    },
    async sentLog(uid) { const d = await call(`${docs}/pushlog/${uid}`); return (d && plain(d).f) || []; },
    async saveLog(uid, f) { await call(`${docs}/pushlog/${uid}`, "PATCH", { fields: { f: strs(f.slice(-300)) } }); },
    // u のすべての端末へ送る。無効になった端末は登録から外す。1つでも届けば true
    async send(u, msg, ttl) {
      const gone = []; let ok = 0;
      for (const s of u.subs) {
        try { await webpush.sendNotification(JSON.parse(s), JSON.stringify(msg), { TTL: ttl, urgency: "high", timeout: 20e3 }); ok++; }
        catch (e) { if (e.statusCode === 404 || e.statusCode === 410) gone.push(s); else console.log("送信エラー", e.statusCode || e.message); }
      }
      if (gone.length) {
        u.subs = u.subs.filter(s => !gone.includes(s));
        // 読んだあとに本人が端末を足しているかもしれないので、無効な端末だけを取り除く
        await call(docs + ":commit", "POST", { writes: [{ transform: { document: `${docs}/push/${u.uid}`, fieldTransforms: [{ fieldPath: "subs", removeAllFromArray: strs(gone).arrayValue }] } }] }).catch(e => console.log("端末を外せなかった", e.message));
      }
      return ok > 0;
    }
  };
}

export function siteUrl() {
  const [o, r] = (process.env.GITHUB_REPOSITORY || "sterling-indicators/sterling-indicators.github.io").split("/");
  return process.env.SITE_URL || (r.toLowerCase() === `${o}.github.io`.toLowerCase() ? `https://${r.toLowerCase()}/` : `https://${o}.github.io/${r}/`);
}

// 1分ごとの株価を受け取って、届いた条件を送る。db は connect() の返り値
export function watcher(db, names, site, clock = Date.now) {
  let users = [], at = -Infinity;
  const done = new Set();  // この実行で送り終えたもの（uid + 条件 + 日付）
  async function refresh() {
    const l = (await db.users({ unaryFilter: { field: { fieldPath: "alerts" }, op: "IS_NOT_NULL" } })).filter(u => u.subs.length && u.alerts.some(a => PRICE.includes(a[1])));
    for (const u of l) {
      const many = new Set(liveAlerts(u.alerts, true).map(a => a[0])).size > 1;
      u.live = liveAlerts(u.alerts, many && await db.paid(u.uid));
    }
    users = l; at = clock();
  }
  return async function tick({ q, pc = {} }) {
    if (clock() - at >= REFRESH) await refresh();
    const day = jst(clock()).slice(0, 10); let n = 0;
    for (const u of users) {
      try {
        let hits = [];
        for (const a of u.live) {
          const x = q[a[0]]; if (!x || jst(x[0] * 1000).slice(0, 10) !== day) continue;  // 今日の株価だけ
          const key = logKey(a, day); if (done.has(u.uid + key)) continue;
          const t = priceHit(a, x, pc[a[0]]); if (t) hits.push([a[0], t, key]);
        }
        if (!hits.length) continue;
        const log = await db.sentLog(u.uid);  // 前の回の実行で送ったものは送らない
        hits = hits.filter(h => { if (!log.includes(h[2])) return true; done.add(u.uid + h[2]); return false; });
        if (!hits.length) continue;
        const lines = hits.map(h => `${names[h[0]] || h[0]}：${h[1]}`), one = new Set(hits.map(h => h[0])).size === 1;
        const ok = await db.send(u, { title: one ? `${names[hits[0][0]] || hits[0][0]}の株価` : "株価の通知", body: (one ? hits.map(h => h[1]) : lines).slice(0, 4).join("\n") + (lines.length > 4 ? `\nほか${lines.length - 4}件` : ""), url: site + (one ? "#s" + hits[0][0] : "#alert"), tag: "price-" + hits[0][2] }, 6 * 3600);
        if (!ok) continue;  // どの端末にも届かなければ、次の回にもう一度
        hits.forEach(h => done.add(u.uid + h[2])); n++;
        await db.saveLog(u.uid, [...log, ...hits.map(h => h[2])]);
      } catch (e) { console.log("通知エラー", e.message); }
    }
    return n;
  };
}

// 朝のレポートの知らせ。アプリに #report のページがあるときだけ送る
export async function morning(db, T16, html, site, clock = Date.now) {
  const day = jst(clock()).slice(0, 10), prev = new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
  if (!hasReport(html)) return "レポートのページがまだない";
  if (T16.nextTradingDays(prev, 1)[0] !== day) return "今日は休場";
  let n = 0; const key = "rep@" + day;
  for (const u of await db.users({ fieldFilter: { field: { fieldPath: "conds" }, op: "ARRAY_CONTAINS", value: { stringValue: "rep" } } })) {
    try {
      if (!u.subs.length) continue;
      const log = await db.sentLog(u.uid); if (log.includes(key)) continue;
      if (!await db.send(u, { title: "今朝のレポートができました", body: "保有資産の動きと、これからの予定をまとめました。", url: site + "#report", tag: "report" }, 6 * 3600)) continue;
      n++; await db.saveLog(u.uid, [...log, key]);
    } catch (e) { console.log("通知エラー", e.message); }
  }
  return `送信 ${n}人`;
}
export const hasReport = html => /const XPAGES = \[[^\]]*"report"/.test(html);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.FIREBASE_SA) { console.log("FIREBASE_SA がないので通知はスキップ"); process.exit(0); }
  const db = await connect(process.env.FIREBASE_SA), site = siteUrl();
  if (process.argv[2] === "morning") console.log("朝のレポート:", await morning(db, loadT16(), fs.readFileSync(path.join(ROOT, "site", "index.html"), "utf8"), site));
  else {
    const names = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(ROOT, "site", "stocks.json"), "utf8")).map(x => [x[0], x[1]]));
    const tick = watcher(db, names, site);
    for await (const line of readline.createInterface({ input: process.stdin })) {
      try { const n = await tick(JSON.parse(line)); if (n) console.log("株価の通知:", n, "人"); } catch (e) { console.log("通知エラー", e.message); }
    }
  }
}
