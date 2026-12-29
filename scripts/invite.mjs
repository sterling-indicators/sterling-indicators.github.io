// 友達招待を確かめて、招待した人とされた人に勲章を渡す（adfree.yml が10分ごとに動かす）
//   node scripts/invite.mjs         確かめて渡す
//   node scripts/invite.mjs check   読めるかどうかだけを確かめる（何も書かない）
// アプリが invited/{uid} に「だれの招待か」と使った日数を書き、3日めに st が chk になる。ここで次の2つを見て、よければ ok、だめなら ng にする
//   ・新しい人か：アカウントが、招待を受けた時刻の前後1日以内に作られている（前から使っている人は数えない）。Google でログインしている
//   ・同じ Google アカウントを前に数えていないか：アカウントを消して作り直しても、invseen の印で分かる（印は元に戻せない形にして保存する）
// ok になったら、された人に iw、招待した人に人数に応じて i1・i3・i10 を、cheer/{uid} に true で入れる
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）
import crypto from "node:crypto";
const SA = process.env.FIREBASE_SA, CHECK = process.argv[2] === "check";
if (!SA) { console.log("FIREBASE_SA がないのでスキップ"); process.exit(0); }
const sa = JSON.parse(SA), DAY = 864e5, TIERS = [1, 3, 10];
const FSH = process.env.FIRESTORE_URL || "https://firestore.googleapis.com", IDH = process.env.IDENTITY_URL || "https://identitytoolkit.googleapis.com";  // 試すときに差し替える
const b64u = b => Buffer.from(b).toString("base64url");
async function token() {
  if (process.env.TEST_TOKEN) return process.env.TEST_TOKEN;
  const now = Math.floor(Date.now() / 1000), scope = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit";
  const body = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64u(JSON.stringify({ iss: sa.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${body}.${sig}` }) });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + (j.error_description || j.error)); return j.access_token;
}
const TK = await token(), ROOT = `projects/${sa.project_id}/databases/(default)/documents`;
async function call(url, body) {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { authorization: "Bearer " + TK, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const j = await r.json(), er = Array.isArray(j) ? j[0] && j[0].error : j.error;
  if (er) { const e = new Error(url.replace(/^https?:\/\/[^/]+/, "").replace(/projects\/[^/]+/, "projects/…") + ": " + er.code + " " + er.message); e.code = er.code; e.status = er.status; throw e; }
  return j;
}
const get = path => call(`${FSH}/v1/${ROOT}/${path}`).catch(e => { if (e.code === 404) return null; throw e; });
const users = async ids => new Map(((await call(`${IDH}/v1/projects/${sa.project_id}/accounts:lookup`, { localId: ids })).users || []).map(u => [u.localId, u]));
const str = v => ({ stringValue: v }), T = { booleanValue: true };
// Google アカウントの番号そのものは残さない。サービスアカウントの鍵がないと作れない印にする（鍵を作り直すと、それより前の印とは照らし合わせられなくなる）
const seenId = id => crypto.createHmac("sha256", crypto.createHash("sha256").update("invite:" + sa.private_key).digest()).update(id).digest("hex");

const rows = (await call(`${FSH}/v1/${ROOT}:runQuery`, { structuredQuery: { from: [{ collectionId: "invited" }], where: { fieldFilter: { field: { fieldPath: "st" }, op: "EQUAL", value: str("chk") } }, limit: 100 } })).filter(x => x.document).map(x => x.document);
if (CHECK) { await users(["invitecheck00000000000000000"]); console.log(`読めた。確認待ち ${rows.length}人`); process.exit(0); }
if (!rows.length) { console.log("確認待ちはいない"); process.exit(0); }
const U = await users(rows.map(d => d.name.split("/").pop()));
let ok = 0, ng = 0, bad = 0;
for (const d of rows) {
  const uid = d.name.split("/").pop(), f = d.fields, u = U.get(uid), g = u && (u.providerUserInfo || []).find(p => p.providerId === "google.com");
  const judge = (st, why) => ({ update: { name: d.name, fields: { st: str(st), ...(why ? { why: str(why) } : {}) } }, updateMask: { fieldPaths: ["st", "why"] }, currentDocument: { updateTime: d.updateTime } });
  const commit = writes => call(`${FSH}/v1/${ROOT}:commit`, { writes });
  const no = async why => { await commit([judge("ng", why)]); ng++; };
  try {
    if (!u || u.disabled || !g || !g.rawId || Math.abs(Date.parse(f.ts.timestampValue) - +u.createdAt) > DAY) { await no("old"); continue; }
    const seen = seenId(g.rawId);
    if (await get("invseen/" + seen)) { await no("seen"); continue; }
    const code = await get("invcode/" + f.by.stringValue), from = code && code.fields.uid.stringValue;
    if (!from || from === uid) { await no("old"); continue; }
    const n = +((code.fields.n || {}).integerValue || 0) + 1, keys = TIERS.filter(t => n >= t).map(t => "i" + t);
    // 全部を同時に書く。途中で止まっても、片方だけに渡ることや二重に数えることがない
    await commit([
      judge("ok"),
      { update: { name: `${ROOT}/invseen/${seen}`, fields: { ts: { timestampValue: new Date().toISOString() } } }, currentDocument: { exists: false } },
      { update: { name: code.name, fields: { n: { integerValue: String(n) } } }, updateMask: { fieldPaths: ["n"] }, currentDocument: { updateTime: code.updateTime } },
      { update: { name: `${ROOT}/cheer/${uid}`, fields: { iw: T } }, updateMask: { fieldPaths: ["iw"] } },
      { update: { name: `${ROOT}/cheer/${from}`, fields: Object.fromEntries(keys.map(k => [k, T])) }, updateMask: { fieldPaths: keys } },
    ]);
    ok++;
  } catch (e) { bad++; console.error("1人分を確かめられなかった:", e.code || "", e.status || e.name); }  // 次の回にやり直す。記録はだれでも見られるので、利用者IDは出さない
}
console.log(`確認 ${rows.length}人：成立 ${ok}、対象外 ${ng}${bad ? `、やり直し ${bad}` : ""}`);
if (bad) process.exitCode = 1;
