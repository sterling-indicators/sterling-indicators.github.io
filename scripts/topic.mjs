// ランキング用：掲示板の書き込み数と「みんなの予想」の票を Firestore から読み、cache/all/_topic.json に書く（build.py がサイトの data/topic.json に置く）
// 書き込み数は boards/{code} の n（通し番号）を毎日記録しておき、7日前との差を「最近の書き込み数」にする
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）。読み取りは銘柄の数だけ（無料枠の範囲）
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT } from "./engine.mjs";
const SA = process.env.FIREBASE_SA;
if (!SA) { console.log("FIREBASE_SA がないのでスキップ"); process.exit(0); }
const sa = JSON.parse(SA), dir = path.join(ROOT, "cache", "all");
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
const num = v => v == null ? 0 : "integerValue" in v ? +v.integerValue : "doubleValue" in v ? +v.doubleValue : 0;
async function list(coll, mask) {
  const out = {}; let pageToken = "";
  do {
    const r = await fetch(`${base}/${coll}?pageSize=300${mask.map(m => "&mask.fieldPaths=" + m).join("")}${pageToken ? "&pageToken=" + pageToken : ""}`, { headers: { authorization: "Bearer " + tk } });
    const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error));
    for (const d of j.documents || []) out[d.name.split("/").pop()] = Object.fromEntries(mask.map(m => [m, num((d.fields || {})[m])]));
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}
const boards = await list("boards", ["n"]), sent = await list("sent", ["up", "down"]);
delete boards.free; delete boards["HONOR."]; delete sent.free;
// 毎日の書き込み番号を記録（14日分）して、7日前（なければいちばん古い日）との差を出す
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), hf = path.join(dir, "_boards.json");
let hist = {}; try { hist = JSON.parse(fs.readFileSync(hf, "utf8")); } catch (e) {}
hist[today] = Object.fromEntries(Object.entries(boards).map(([c, o]) => [c, o.n]));
const days = Object.keys(hist).sort().slice(-14); hist = Object.fromEntries(days.map(d => [d, hist[d]]));
const wk = new Date(Date.now() + 9 * 3600e3 - 7 * 864e5).toISOString().slice(0, 10);
const since = days.filter(d => d <= wk).pop() || days[0], old = since === today ? {} : hist[since];
// まとめて消したbotの書き込み（site/bno.json）は数えない。gone(c, 番号)：その番号までに消えた数
let bno = {}; try { bno = JSON.parse(fs.readFileSync(path.join(ROOT, "site", "bno.json"), "utf8")); } catch (e) {}
const gone = (c, no) => { const g = bno[c], a = typeof g === "number" ? [1, g] : g || []; let k = 0; for (let i = 0; i < a.length && a[i] <= no; i += 2) k += Math.min(no, a[i + 1]) - a[i] + 1; return k; };
const left = (c, no) => no - gone(c, no);
const posts = Object.entries(boards).map(([c, o]) => [c, left(c, o.n) - left(c, old[c] || 0), left(c, o.n)]).filter(r => r[1] > 0).sort((a, b) => b[1] - a[1] || b[2] - a[2]).slice(0, 50);
const votes = Object.entries(sent).map(([c, o]) => [c, o.up, o.down]).filter(r => r[1] + r[2] > 0).sort((a, b) => (b[1] + b[2]) - (a[1] + a[2])).slice(0, 300);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(hf, JSON.stringify(hist));
fs.writeFileSync(path.join(dir, "_topic.json"), JSON.stringify({ u: new Date().toISOString(), since: since === today ? "" : since, posts, votes }));
console.log("topic: boards", Object.keys(boards).length, "sent", Object.keys(sent).length, "since", since);
