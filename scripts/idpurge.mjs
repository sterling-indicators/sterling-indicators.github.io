// クリエイターの勲章の申請に付いた身分証の画像を、送ってから30日で消す（プライバシーポリシーで約束している期間）
// capplyid の古い文書を消して、申請（capply）の idk を空にする。画像の中身は読まない（文書の名前と時刻だけを取る）
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）
import crypto from "node:crypto";

const SA = process.env.FIREBASE_SA;
if (!SA) { console.error("FIREBASE_SA がないので、身分証の画像を消せない"); process.exit(1); }
const sa = JSON.parse(SA), DAYS = 30, HOST = process.env.FIRESTORE_EMULATOR_HOST;
const ROOT = `projects/${sa.project_id}/databases/(default)/documents`, API = HOST ? `http://${HOST}/v1/` : "https://firestore.googleapis.com/v1/";

const b64u = b => Buffer.from(b).toString("base64url");
async function token() {
  if (HOST) return "owner";
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j)); return j.access_token;
}
const TK = await token();
async function call(path, body) {
  const r = await fetch(API + path, { method: "POST", headers: { authorization: "Bearer " + TK, "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(path + ": " + JSON.stringify(j)); return j;
}

const before = new Date(Date.now() - DAYS * 864e5).toISOString();
const old = (await call(`${ROOT}:runQuery`, { structuredQuery: { select: { fields: [{ fieldPath: "ts" }] }, from: [{ collectionId: "capplyid" }], where: { fieldFilter: { field: { fieldPath: "ts" }, op: "LESS_THAN", value: { timestampValue: before } } } } })).filter(x => x.document).map(x => x.document);
let n = 0, bad = 0;
for (const d of old) {
  const del = { delete: d.name, currentDocument: { updateTime: d.updateTime } };  // 今ちょうど送り直された画像は消さない
  const app = { update: { name: d.name.replace("/capplyid/", "/capply/"), fields: { idk: { stringValue: "" } } }, updateMask: { fieldPaths: ["idk"] }, currentDocument: { exists: true } };
  try { await call(`${ROOT}:commit`, { writes: [del, app] }).catch(() => call(`${ROOT}:commit`, { writes: [del] })); n++; }  // 申請が無くなっていても、画像は消す
  catch (e) { bad++; console.error("消せなかった:", e.message.slice(0, 200)); }
}
console.log(`${DAYS}日を過ぎた身分証の画像：${n}件を消した${bad ? `、${bad}件は失敗` : ""}`);
if (bad) process.exit(1);
