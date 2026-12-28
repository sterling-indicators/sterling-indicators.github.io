// 広告オフ（買い切り）の支払いを確かめる。Stripe で支払いが済んだチェックアウトを見て、
// 支払いリンクに付けた client_reference_id（ログイン中の人の uid）ごとに Firestore の adfree/{uid} を作る
// 必要なもの：環境変数 STRIPE_KEY（Stripe の制限付きキー。Checkout Sessions の読み取りだけでよい）、FIREBASE_SA（サービスアカウントのJSON）
// 任意：STRIPE_LINK（支払いリンクの ID、plink_...）。入れるとそのリンクの支払いだけを数える。ADFREE_MIN（最低額、初期1500円）
import crypto from "node:crypto";
const KEY = process.env.STRIPE_KEY, SA = process.env.FIREBASE_SA;
if (!KEY || !SA) { console.log("STRIPE_KEY か FIREBASE_SA がないのでスキップ"); process.exit(0); }
const LINK = process.env.STRIPE_LINK || "", MIN = +(process.env.ADFREE_MIN || 1500), DAYS = +(process.env.ADFREE_DAYS || 3);
const sa = JSON.parse(SA);
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })), body = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(head + "." + body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j)); return j.access_token;
}
// この数日の、支払いが済んだチェックアウト
const since = Math.floor(Date.now() / 1000) - DAYS * 86400, paid = [];
let after = "";
for (let page = 0; page < 50; page++) {
  const q = new URLSearchParams({ limit: "100", status: "complete", "created[gte]": String(since) });
  if (LINK) q.set("payment_link", LINK);
  if (after) q.set("starting_after", after);
  const r = await fetch("https://api.stripe.com/v1/checkout/sessions?" + q, { headers: { authorization: "Bearer " + KEY } });
  const j = await r.json(); if (j.error) throw new Error("stripe: " + JSON.stringify(j.error));
  for (const x of j.data || []) {
    const uid = x.client_reference_id || "";
    if (x.payment_status !== "paid" || !/^[A-Za-z0-9]{10,128}$/.test(uid)) continue;
    if (String(x.currency).toLowerCase() !== "jpy" || !(x.amount_total >= MIN)) continue;
    paid.push({ uid, sid: x.id, amount: x.amount_total, ts: x.created * 1000 });
  }
  if (!j.has_more || !(j.data || []).length) break;
  after = j.data[j.data.length - 1].id;
}
console.log("支払い済み:", paid.length);
if (!paid.length) process.exit(0);
const tk = await token();
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
let made = 0;
for (const p of paid) {
  // すでにある人はそのまま（409）。返金した人の adfree を消すときは、支払いから DAYS 日たってから消す（それまでは作り直される）
  const r = await fetch(`${base}/adfree?documentId=${p.uid}`, { method: "POST", headers: { authorization: "Bearer " + tk, "content-type": "application/json" }, body: JSON.stringify({ fields: { sid: { stringValue: p.sid }, amount: { integerValue: String(p.amount) }, ts: { integerValue: String(p.ts) } } }) });
  if (r.ok) made++;
  else if (r.status !== 409) throw new Error("firestore: " + r.status + " " + await r.text());
}
console.log("新しく広告オフにした人:", made);
