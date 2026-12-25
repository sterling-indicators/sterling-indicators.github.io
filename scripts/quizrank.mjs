// ローソク足クイズの週間ランキングで、10位以内・3位以内・1位になった回数を数える（称号「猛者」「三傑」「天下人」「無双」「神話」に使う）
// quiz/{週の月曜日}/u の得点から順位を決めて、quiz/rank/u/{uid} の rk10・rk3・rk1 に1ずつ足す。どの週まで数えたかは quiz/rank の last に持つ
// 数えるのは、締め切りが過ぎた週だけ（遅れて届く答えは、週が終わってから2時間まで入る。firestore.rules の qzBoard と同じ）。何度動かしても、同じ週を二重には数えない
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）
import crypto from "node:crypto";

const SA = process.env.FIREBASE_SA;
if (!SA) { console.log("FIREBASE_SA がないので何もしない"); process.exit(0); }
const sa = JSON.parse(SA), NOW = process.env.NOW ? Date.parse(process.env.NOW) : Date.now();
const FIRST = 20261221;  // ランキングが始まった週
const ROOT = `projects/${sa.project_id}/databases/(default)/documents`, API = "https://firestore.googleapis.com/v1/";

const b64u = b => Buffer.from(b).toString("base64url");
async function token() {
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j)); return j.access_token;
}
const TK = await token();
async function call(path, body) {
  const r = await fetch(API + path, { method: body ? "POST" : "GET", headers: { authorization: "Bearer " + TK, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const j = await r.json(); if (j.error) { const e = new Error(path + ": " + JSON.stringify(j.error)); e.status = j.error.code; throw e; } return j;
}
const int = v => ({ integerValue: String(v) }), dayMs = w => Date.UTC(+String(w).slice(0, 4), +String(w).slice(4, 6) - 1, +String(w).slice(6)) - 9 * 36e5;
const next = w => +new Date(dayMs(w) + 9 * 36e5 + 7 * 864e5).toISOString().slice(0, 10).replace(/-/g, "");
// 得点で絞って、高い順に読む
async function top(week, op, p, limit) {
  const r = await call(`${ROOT}/quiz/${week}:runQuery`, { structuredQuery: { from: [{ collectionId: "u" }], where: { fieldFilter: { field: { fieldPath: "p" }, op, value: int(p) } }, orderBy: [{ field: { fieldPath: "p" }, direction: "DESCENDING" }], ...(limit ? { limit } : {}) } });
  return r.filter(x => x.document).map(x => ({ uid: x.document.name.split("/").pop(), p: +x.document.fields.p.integerValue }));
}

const metaName = `${ROOT}/quiz/rank`;
const meta = await call(metaName).catch(e => { if (e.status === 404) return null; throw e; });
let last = meta ? +meta.fields.last.integerValue : 0, pre = meta ? { updateTime: meta.updateTime } : { exists: false };
for (let w = last ? next(last) : FIRST; NOW > dayMs(w) + 170 * 36e5; w = next(w)) {
  let a = await top(w, "GREATER_THAN", 0, 10);  // 0点以下は順位に数えない
  if (a.length === 10) { const p = a[9].p; a = [...a.filter(x => x.p > p), ...await top(w, "EQUAL", p)]; }  // 10位と同じ得点の人も入れる
  const writes = a.map(x => {
    const no = a.filter(y => y.p > x.p).length + 1;
    const add = ["rk10", ...(no <= 3 ? ["rk3"] : []), ...(no === 1 ? ["rk1"] : [])];
    return { transform: { document: `${metaName}/u/${x.uid}`, fieldTransforms: add.map(fieldPath => ({ fieldPath, increment: int(1) })) } };
  });
  // 回数と「どこまで数えたか」を同時に書く。ほかの実行が先に数えていたら、全部やめる
  const r = await call(ROOT + ":commit", { writes: [{ update: { name: metaName, fields: { last: int(w) } }, currentDocument: pre }, ...writes] });
  pre = { updateTime: r.writeResults[0].updateTime }; last = w;
  console.log(`${w} の週：${a.length}人に順位を付けた`);
}
console.log("数え終わった週:", last || "まだない");
