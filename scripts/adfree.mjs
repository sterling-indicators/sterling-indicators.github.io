// 広告オフの支払いを確かめて、Firestore の adfree/{uid} を作る・直す
// ・買い切り：支払いが済んだら life:true（ずっと広告オフ）。販売は終わり。前のリンクで払った人のために残す
// ・月額・年間（無料お試しも）：until（ミリ秒）まで広告オフ。期限が近づいたらサブスクリプションを見て、続いていれば次の更新日まで延ばす。
//   解約・支払い失敗で続かなくなったら、until が過ぎたところで広告が戻る（アプリは until を過ぎた人には広告を出す）
// ・応援の勲章：支払いリンクのメタデータ cheer（s1〜s4）を見て、cheer/{uid} にその勲章を true で入れる。プレミアムにはしない（勲章の販売は終わり、今はコイン。前のリンクで払った人のために残す）
// ・応援のコイン：支払いリンクのメタデータ coin（c1〜c4）を見て、coin/{uid} に買ったコインを入れる。支払いから180日で期限が切れる
// 支払いリンクに付けた client_reference_id（ログイン中の人の uid）で人を見分ける
// 必要なもの：STRIPE_KEY（制限付きキー。Checkout Sessions と Subscriptions の読み取りだけでよい）、FIREBASE_SA（サービスアカウントのJSON）
// 任意：ADFREE_MIN（買い切りの最低額、初期1500円）、ADFREE_DAYS（さかのぼって見る日数、初期3日）
import crypto from "node:crypto";
const KEY = process.env.STRIPE_KEY, SA = process.env.FIREBASE_SA;
if (!KEY || !SA) { console.log("STRIPE_KEY か FIREBASE_SA がないのでスキップ"); process.exit(0); }
const MIN = +(process.env.ADFREE_MIN || 1500), DAYS = +(process.env.ADFREE_DAYS || 3);
const GRACE = 2 * 86400e3, NOW = Date.now();  // 更新日から2日は待つ（カードの再請求など）
const sa = JSON.parse(SA);
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function token() {
  if (process.env.TEST_TOKEN) return process.env.TEST_TOKEN;  // 試すとき
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })), body = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(head + "." + body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j)); return j.access_token;
}
const stripe = async p => { const r = await fetch((process.env.STRIPE_URL || "https://api.stripe.com") + "/v1/" + p, { headers: { authorization: "Bearer " + KEY } }); const j = await r.json(); if (j.error) throw new Error("stripe: " + JSON.stringify(j.error)); return j; };
const tk = await token();
const base = `${process.env.FIRESTORE_URL || "https://firestore.googleapis.com"}/v1/projects/${sa.project_id}/databases/(default)/documents`;
const FS = { headers: { authorization: "Bearer " + tk, "content-type": "application/json" } };
const enc = v => typeof v === "boolean" ? { booleanValue: v } : typeof v === "number" ? { integerValue: String(Math.round(v)) } : { stringValue: String(v) };
const dec = v => !v ? undefined : "booleanValue" in v ? v.booleanValue : "integerValue" in v ? +v.integerValue : "stringValue" in v ? v.stringValue : undefined;
// fields に書く。del の名前は消す
async function put(uid, fields, del = []) {
  const mask = [...Object.keys(fields), ...del].map(k => "updateMask.fieldPaths=" + k).join("&");
  const r = await fetch(`${base}/adfree/${uid}?${mask}`, { method: "PATCH", ...FS, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, enc(v)])) }) });
  if (!r.ok) throw new Error("firestore: " + r.status + " " + await r.text());
  have[uid] = { ...(have[uid] || {}), ...fields }; for (const k of del) delete have[uid][k];
}
// いまの adfree
const have = {}; let pt = "";
do {
  const r = await fetch(`${base}/adfree?pageSize=300${pt ? "&pageToken=" + pt : ""}`, FS); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error));
  for (const d of j.documents || []) have[d.name.split("/").pop()] = Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, dec(v)]));
  pt = j.nextPageToken || "";
} while (pt);
// 応援の勲章を渡す。もう持っていれば何もしない（同じ支払いを何度見てもよい）。金額や支払いの番号は、ほかの人も読める文書なので入れない
const CHEER = ["s1", "s2", "s3", "s4"], cheerDone = new Set(); let cheers = 0;
async function giveCheer(uid, k) {
  if (cheerDone.has(uid + k)) return;
  const g = await fetch(`${base}/cheer/${uid}`, FS); if (!g.ok && g.status !== 404) throw new Error("firestore: " + g.status + " " + await g.text());
  if (!(g.ok && dec(((await g.json()).fields || {})[k]) === true)) {
    const r = await fetch(`${base}/cheer/${uid}?updateMask.fieldPaths=${k}`, { method: "PATCH", ...FS, body: JSON.stringify({ fields: { [k]: enc(true) } }) });
    if (!r.ok) throw new Error("firestore: " + r.status + " " + await r.text());
    cheers++;
  }
  cheerDone.add(uid + k);
}
// 応援のコインを渡す。枚数を変えるときは、site/aff.json と特定商取引法の表記、Stripe の商品名もそろえる
// 有効期限は、資金決済法の対象外になる「発行の日から6か月以内」に収める。延ばしたり、使うたびに更新したりしない
// coin/{uid} の a0〜a5 が残り、x0〜x5 が期限（ミリ秒）。無料のコイン f とは分けておく。渡した支払いは coinpay/{支払いの番号} に残し、二重に渡さない
const COINS = { c1: 300, c2: 1100, c3: 3700, c4: 13000 }, COIN_MS = 180 * 86400e3; let coins = 0, bad = 0;
async function giveCoin(uid, x) {
  const n = COINS[x.metadata.coin], end = x.created * 1000 + COIN_MS, root = base.slice(base.indexOf("projects/"));
  if (!n) throw new Error("知らないコインの種類");
  const g = async p => { const r = await fetch(`${base}/${p}`, FS); if (!r.ok && r.status !== 404) throw new Error("firestore: " + r.status); return r.ok ? r.json() : null; };
  if (await g("coinpay/" + x.id)) return;
  const d = await g("coin/" + uid), f = (d && d.fields) || {};
  const i = [0, 1, 2, 3, 4, 5].find(i => !(dec(f["a" + i]) > 0 && dec(f["x" + i]) > NOW));  // 空いているか、使い切ったか、期限の切れた所
  if (i === undefined) throw new Error("コインを入れる所が空いていない");
  const r = await fetch(`${base}:commit`, { method: "POST", ...FS, body: JSON.stringify({ writes: [
    { update: { name: `${root}/coinpay/${x.id}`, fields: { uid: enc(uid), n: enc(n), end: enc(end) } }, currentDocument: { exists: false } },
    { update: { name: `${root}/coin/${uid}`, fields: { ["a" + i]: enc(n), ["x" + i]: enc(end) } }, updateMask: { fieldPaths: ["a" + i, "x" + i] }, currentDocument: d ? { updateTime: d.updateTime } : { exists: false } },
  ] }) });
  if (!r.ok) throw new Error("firestore: " + r.status);
  coins++;
}
// この数日の、支払いが済んだチェックアウト
const since = Math.floor(NOW / 1000) - DAYS * 86400; let after = "", life = 0, subs = 0;
for (let page = 0; page < 50; page++) {
  const j = await stripe("checkout/sessions?" + new URLSearchParams({ limit: "100", status: "complete", "created[gte]": String(since), ...(after ? { starting_after: after } : {}) }));
  for (const x of j.data || []) {
    const uid = x.client_reference_id || "", d = have[uid];
    // 外国の通貨で払われたとき（Stripe の自動の通貨換算）は、元の円の金額で見る
    const cc = x.currency_conversion, cur = String(cc && cc.source_currency || x.currency).toLowerCase(), amt = cc && typeof cc.amount_total === "number" ? cc.amount_total : x.amount_total;
    if (!/^[A-Za-z0-9]{10,128}$/.test(uid) || cur !== "jpy") continue;
    // 応援は、金額が MIN を超えていても買い切りとして数えない
    const ch = x.metadata && x.metadata.cheer;
    if (ch) { if (CHEER.includes(ch) && x.mode === "payment" && x.payment_status === "paid") await giveCheer(uid, ch); continue; }
    // コインも同じ。1人分に失敗しても、ほかの人の分は続ける（次の回にやり直す）。記録はだれでも見られるので、利用者IDは出さない
    if (x.metadata && x.metadata.coin) { if (x.mode === "payment" && x.payment_status === "paid") try { await giveCoin(uid, x); } catch (e) { bad++; console.error("コインを渡せなかった:", e.message); } continue; }
    if (x.mode === "payment" && x.payment_status === "paid" && amt >= MIN) {
      if (d && d.life && d.sid === x.id) continue;
      // 月額の sub は残す（アプリで「月額がまだ続いていたら解約して」と案内するため）
      await put(uid, { life: true, sid: x.id, amount: amt, ts: x.created * 1000 }, ["until"]); life++;
    } else if (x.mode === "subscription" && x.subscription && (x.payment_status === "paid" || x.payment_status === "no_payment_required")) {
      if (d && d.ts > x.created * 1000) continue;  // 申し込み直した人は、新しいほうだけを見る
      const sub = typeof x.subscription === "string" ? x.subscription : x.subscription.id;
      if (d && (d.life || d.sub === sub)) continue;
      await put(uid, { sub, sid: x.id, ts: x.created * 1000, until: NOW + GRACE }); subs++;
    }
  }
  if (!j.has_more || !(j.data || []).length) break;
  after = j.data[j.data.length - 1].id;
}
console.log("新しい買い切り:", life, "新しい月額・年間:", subs, "渡した応援の勲章:", cheers, "渡したコイン:", coins, "件");
// 月額・年間の人で、期限まで3日を切った人は、サブスクリプションを見て延ばす（続いていなければそのまま期限で切れる）
// 無料お試し中の人は、解約したかをアプリに早く出すため毎回見る。plan（year/month）がまだない人も1回見る
// trial お試し中／plan どのプランか／end 今の期間の終わり／cancel 解約済みで end に終わる
let ext = 0, end = 0;
for (const [uid, d] of Object.entries(have)) {
  if (d.life || !d.sub || (d.plan && !d.trial && typeof d.until === "number" && d.until - NOW > 3 * 86400e3)) continue;
  const s = await stripe("subscriptions/" + encodeURIComponent(d.sub)), it = s.items && s.items.data && s.items.data[0];
  const pe = s.current_period_end || (it && it.current_period_end) || 0;
  if ((s.status === "active" || s.status === "trialing") && pe) {
    const n = { until: pe * 1000 + GRACE, end: pe * 1000, trial: s.status === "trialing", cancel: !!(s.cancel_at_period_end || s.cancel_at), plan: it && it.price && it.price.recurring && it.price.recurring.interval === "year" ? "year" : "month" };
    if (Object.keys(n).some(k => n[k] !== d[k])) { await put(uid, n); ext++; }
  } else if (["canceled", "unpaid", "incomplete_expired", "paused"].includes(s.status)) {
    const u = Math.min(typeof d.until === "number" ? d.until : NOW, s.ended_at ? s.ended_at * 1000 : NOW); if (u !== d.until || d.trial) { await put(uid, { until: u, trial: false }); end++; }
  }
}
console.log("月額・年間を延ばした人:", ext, "終わった人:", end);
// 月額が切れた人の、プレミアム限定の名前の飾りと勲章（profiles/{uid} の fx）を消す。同じ期限で何度も消しに行かないよう、済んだ期限を clr に覚える
let clr = 0;
for (const [uid, d] of Object.entries(have)) {
  if (d.life || typeof d.until !== "number" || d.until >= NOW || d.clr === d.until) continue;
  const r = await fetch(`${base}/profiles/${uid}?updateMask.fieldPaths=fx&currentDocument.exists=true`, { method: "PATCH", ...FS, body: '{"fields":{}}' });
  if (!r.ok && r.status !== 404) throw new Error("firestore: " + r.status + " " + await r.text());  // 404 はプロフィールがない人
  await put(uid, { clr: d.until }); clr++;
}
console.log("特典を外した人:", clr);
if (bad) process.exitCode = 1;
