// firestore.rules を Firebase に公開する
//   node scripts/rules.mjs check    確かめるだけ（文法と、公開中のルールとの違い）。何も書き換えない
//   node scripts/rules.mjs publish  確かめてから公開し、公開されたものを読み直して同じか見る
// 公開中のルールが、このリポジトリの履歴のどの版とも違うとき（Firebase の画面で直接直されたとき）は、消してしまわないように止まる。
// そのときは、公開中の中身を firestore.rules に取り込んで1度コミットし、その上に変更を重ねる
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）、git の全履歴（checkout の fetch-depth: 0）
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const MODE = process.argv[2], FILE = "firestore.rules";
if (!["check", "publish"].includes(MODE)) { console.error("check か publish を付ける"); process.exit(1); }
if (!process.env.FIREBASE_SA) { console.error("FIREBASE_SA がないので、ルールを公開できない"); process.exit(1); }
const sa = JSON.parse(process.env.FIREBASE_SA), P = `projects/${sa.project_id}`, REL = `${P}/releases/cloud.firestore`;

const b64u = b => Buffer.from(b).toString("base64url");
async function token() {
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j)); return j.access_token;
}
const TK = await token();
async function call(method, path, body) {
  const r = await fetch("https://firebaserules.googleapis.com/v1/" + path, { method, headers: { authorization: "Bearer " + TK, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(j.error || j)}`); return j;
}
// 貼り付けで変わりやすい、改行の種類・行末の空白・末尾の空行の違いは無視して比べる
const norm = s => s.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();
async function live() {
  const rel = await call("GET", REL), files = (await call("GET", rel.rulesetName)).source.files;
  if (files.length !== 1) throw new Error("公開中のルールのファイルが1つではない: " + files.length);
  return files[0].content;
}

const next = readFileSync(FILE, "utf8"), source = { files: [{ name: FILE, content: next }] };
const issues = (await call("POST", `${P}:test`, { source })).issues || [];
for (const i of issues) console.log(`${i.severity} ${i.sourcePosition?.line ?? "?"}行目: ${i.description}`);
if (issues.some(i => i.severity === "ERROR")) { console.error("ルールの文法に間違いがあるので止めた"); process.exit(1); }
console.log("文法：OK");

const cur = norm(await live());
if (cur === norm(next)) { console.log("公開中のルールは、もうこのファイルと同じ"); process.exit(0); }

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 26 });
const known = git("log", "--format=%H", "--", FILE).split("\n").filter(Boolean).find(h => {
  try { return norm(git("show", `${h}:${FILE}`)) === cur; } catch { return false; }  // ファイルを消したコミットは飛ばす
});
if (!known) {
  const have = new Set(norm(next).split("\n").map(l => l.trim()));
  const lost = cur.split("\n").map((l, i) => [i + 1, l.trim()]).filter(([, l]) => l && !have.has(l));
  // ログは誰でも見られるので、中身は出さずに行番号だけ出す
  console.error(`公開中のルールが、履歴のどの版とも違うので止めた。公開中にだけある行：${lost.length}行（${lost.map(([n]) => n).join(", ")}）`);
  process.exit(1);
}
console.log("公開中のルールは、履歴の版と同じ：", known.slice(0, 7));
if (MODE === "check") { console.log("確かめただけで、公開はしていない"); process.exit(0); }

const { name: rulesetName } = await call("POST", `${P}/rulesets`, { source });
await call("PATCH", REL, { release: { name: REL, rulesetName } });
if (norm(await live()) !== norm(next)) { console.error("公開したのに、読み直した中身が違う"); process.exit(1); }
console.log("公開した：", rulesetName);
