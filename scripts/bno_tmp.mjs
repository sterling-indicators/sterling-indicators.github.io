// 一度だけ使う：残っている書き込みの番号（数字だけ）を読み取り、消えた番号の一覧を出す。Firestoreには何も書かない
import crypto from "node:crypto"; import fs from "node:fs";
const sa = JSON.parse(process.env.FIREBASE_SA), b64u = b => Buffer.from(b).toString("base64url"), now = Math.floor(Date.now() / 1000);
const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(h), sa.private_key));
const tk = (await (await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${h}.${sig}` })).json()).access_token;
const root = `projects/${sa.project_id}/databases/(default)/documents`, live = {}; let at = null, reads = 0;
for (;;) {
  const r = await fetch(`https://firestore.googleapis.com/v1/${root}:runQuery`, { method: "POST", headers: { authorization: "Bearer " + tk }, body: JSON.stringify({ structuredQuery: { select: { fields: [{ fieldPath: "no" }] }, from: [{ collectionId: "posts", allDescendants: true }], orderBy: [{ field: { fieldPath: "__name__" } }], limit: 500, ...(at ? { startAt: { values: [{ referenceValue: at }], before: false } } : {}) } }) });
  const j = await r.json(); if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 300));
  const d = j.filter(x => x.document).map(x => x.document); reads += d.length; if (reads > 8000) throw new Error("多すぎるので止める");
  for (const x of d) { const m = x.name.slice(root.length + 1).match(/^boards\/([^/]+)\/posts\/(\d+)$/); if (m && m[1] !== "HONOR.") (live[m[1]] = live[m[1]] || []).push(+m[2]); }
  if (d.length < 500) break; at = d.at(-1).name;
}
const hist = JSON.parse(fs.readFileSync("cache/all/_boards.json", "utf8")), day = Object.keys(hist).sort().pop(), n = hist[day], out = {};
for (const c of new Set([...Object.keys(n), ...Object.keys(live)])) {
  const a = (live[c] || []).sort((x, y) => x - y), gone = []; let p = 0;
  for (const x of a) { if (x > p + 1) gone.push(p + 1, x - 1); p = x; }
  if ((n[c] || 0) > p) gone.push(p + 1, n[c]);
  if (gone.length) out[c] = gone.length === 2 && gone[0] === 1 ? gone[1] : gone;
}
console.log("読んだ", reads, "残っている板", Object.keys(live).length, "広場", (live.free || []).length, "記録の日", day, "板の記録", Object.keys(n).length);
const s = Buffer.from(JSON.stringify(out)).toString("base64"); for (let i = 0; i < s.length; i += 4000) console.log("BNO:" + s.slice(i, i + 4000));
