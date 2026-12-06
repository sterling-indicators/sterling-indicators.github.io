// テスト用の架空ユーザー（testbot01〜）で、広場の書き込み・返信・引用・👍👎・フォロー・DMを本番のFirestoreに入れる／消す
// 文面は下の定型文の組み合わせ（AIは使わない）。架空ユーザーの uid はすべて "testbot" で始まり、画面では「#test」と出る
//   node scripts/testbots.mjs seed   … 架空ユーザーを作って、書き込み・フォロー・DMをまとめて入れる
//   node scripts/testbots.mjs more   … 書き込みを少し足し、自分（ME）の書き込みやDMに架空ユーザーが返事する
//   node scripts/testbots.mjs clear  … 架空ユーザーに関するものを全部消す（自分の書き込みについた架空ユーザーの👍👎も戻す）
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）。ME（自分のuid、カンマ区切りで複数可）がなければ admins の全員を「自分」とする
import crypto from "node:crypto";

const MODE = process.argv[2] || "more";
const SA = process.env.FIREBASE_SA;
if (!SA) { console.log("FIREBASE_SA がないので何もしない"); process.exit(0); }
const sa = JSON.parse(SA);
const NB = 150, BOT = i => "testbot" + String(i + 1).padStart(2, "0"), BOTS = Array.from({ length: NB }, (_, i) => BOT(i));
const isBot = u => typeof u === "string" && u.startsWith("testbot");
const R = a => a[Math.floor(Math.random() * a.length)], RI = (a, b) => a + Math.floor(Math.random() * (b - a + 1)), P = p => Math.random() < p;
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ===== Firestore REST =====
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })), body = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign("RSA-SHA256", Buffer.from(head + "." + body), sa.private_key));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error("token: " + JSON.stringify(j)); return j.access_token;
}
const TK = await token();
const ROOT = `projects/${sa.project_id}/databases/(default)/documents`, API = "https://firestore.googleapis.com/v1/";
async function call(path, body, method) {
  const r = await fetch(API + path, { method: method || (body ? "POST" : "GET"), headers: { authorization: "Bearer " + TK, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (j && j.error) { const e = new Error(path + ": " + JSON.stringify(j.error)); e.status = j.error.code; throw e; } return j;
}
const enc = v => v === null ? { nullValue: null } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === "string" ? { stringValue: v } : typeof v === "boolean" ? { booleanValue: v }
  : Number.isInteger(v) ? { integerValue: String(v) } : typeof v === "number" ? { doubleValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : { mapValue: { fields: encF(v) } };
const encF = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, enc(v)]));
const dec = v => !v ? undefined : "stringValue" in v ? v.stringValue : "integerValue" in v ? +v.integerValue : "doubleValue" in v ? v.doubleValue : "booleanValue" in v ? v.booleanValue : "timestampValue" in v ? new Date(v.timestampValue)
  : "nullValue" in v ? null : "arrayValue" in v ? (v.arrayValue.values || []).map(dec) : "mapValue" in v ? decF(v.mapValue.fields || {}) : undefined;
const decF = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, dec(v)]));
const nm = p => `${ROOT}/${p}`, idOf = name => name.split("/").pop(), rel = name => name.slice(ROOT.length + 1);
// まとめて書く（500件ずつ）
let W = [];
const put = (p, data) => W.push({ update: { name: nm(p), fields: encF(data) } });
const del = p => W.push({ delete: nm(p) });
const inc = (p, field, by) => W.push({ transform: { document: nm(p), fieldTransforms: [{ fieldPath: field, increment: { integerValue: String(by) } }] } });
async function flush() { while (W.length) { const w = W.splice(0, 450); await call(ROOT + ":commit", { writes: w }); } }
async function get(p) { try { const d = await call(nm(p)); return decF(d.fields); } catch (e) { if (e.status === 404) return null; throw e; } }
async function getMany(paths) {
  const out = {};
  for (let i = 0; i < paths.length; i += 100) {
    const r = await call(ROOT + ":batchGet", { documents: paths.slice(i, i + 100).map(nm) });
    for (const x of r) if (x.found) out[rel(x.found.name)] = decF(x.found.fields);
  }
  return out;
}
async function list(coll) {
  const out = []; let pt = "";
  do { const j = await call(`${nm(coll)}?pageSize=300${pt ? "&pageToken=" + pt : ""}`); for (const d of j.documents || []) out.push({ id: idOf(d.name), ...decF(d.fields) }); pt = j.nextPageToken || ""; } while (pt);
  return out;
}
const F = (field, op, value) => ({ fieldFilter: { field: { fieldPath: field }, op, value: enc(value) } });
async function query(parent, coll, where, extra) {
  const sq = { from: [{ collectionId: coll }], ...(where ? { where } : {}), ...(extra || {}) };
  const r = await call(`${parent ? nm(parent) : ROOT}:runQuery`, { structuredQuery: sq });
  return r.filter(x => x.document).map(x => ({ id: idOf(x.document.name), ...decF(x.document.fields) }));
}
// IN は30件までなので分けて聞く
async function queryBots(parent, coll, field) {
  const out = [];
  for (let i = 0; i < BOTS.length; i += 30) out.push(...await query(parent, coll, F(field, "IN", BOTS.slice(i, i + 30))));
  return out;
}

// ===== 架空ユーザーと定型文 =====
const NAMES = ["たけのこ", "朝活トレーダー", "みかん", "ゆるりと投資", "ぽんず", "しろくま", "コツコツ太郎", "まめ", "夜更かし猫", "りんご飴", "のんびり屋", "そら", "ひよこ豆", "ちくわ", "テクニカル初心者", "こたつ", "はなまる", "うどん県民", "しずく", "カフェオレ",
  "さくら餅", "あおい", "ねぎま", "ローソク足好き", "ぴよ", "まったり", "くろねこ", "ほうじ茶", "おにぎり", "みどり", "つばめ", "やまびこ", "こまち", "ちょこ", "ぎんなん", "もみじ", "なぎさ", "とうふ", "ふくろう", "いちご大福"];
// 足りない分は「前半＋後半」の組み合わせで作る（重ならないように）
const NA = ["朝の", "夜の", "週末", "のんびり", "コツコツ", "ゆるふわ", "見習い", "まったり", "北の", "南の", "海辺の", "山の", "猫好き", "珈琲", "読書家の", "早起き"];
const NB2 = ["投資家", "チャート係", "たぬき", "うさぎ", "パンダ", "ペンギン", "ひつじ", "かえる", "らっこ", "こぐま", "トレーダー", "研究生", "見張り番", "旅人", "すずめ", "きつね"];
for (const c of shuffle(NA.flatMap(a => NB2.map(b => a + b)))) { if (NAMES.length >= NB) break; if (!NAMES.includes(c)) NAMES.push(c); }
const BIOS = ["チャートを見るのが好きです。", "投資歴3年。のんびりやってます。", "テクニカル指標を勉強中。", "朝の気配値チェックが日課。", "長期でゆっくり。", "最近はじめました。よろしくお願いします。", "猫と株と珈琲。", "週末にまとめてチャートを見てます。", "", ""];
const TOPIC = ["おはようございます", "こんばんは", "今日もおつかれさまです", "雨ですね", "寒くなってきましたね", "週末ですね", "やっと金曜", "月曜からがんばりましょう"];
const BODY = [
  "RSIの見方がやっと分かってきた気がする", "MACDとシグナルの交差、だましも多いですよね", "ボリンジャーバンドの±2σって皆さんどう使ってます？", "移動平均線は5日と25日を見てます",
  "このアプリの判定一覧、毎朝見てます", "出来高が増えると気になっちゃう", "ローソク足の形、まだ覚えきれない", "一目均衡表、雲の見方むずかしい", "ストキャスの設定変えてみた人いますか",
  "今日は相場ほとんど見られなかった", "ウォッチリストが増えすぎて整理中", "通知をオンにしてみました", "チャートを横にすると見やすいですね", "地合いが読めない日はおとなしくしてます",
  "初心者向けのおすすめ本ってありますか", "コーヒー飲みながらチャート眺める時間が好き", "指標が全部そろう日ってあんまりないですね", "損切りのルール決めるのが一番むずかしい", "仕事終わりにまとめてチェック",
  "広場できたんですね、よろしくお願いします", "週足で見ると印象かわりますね", "分足はつい見すぎてしまう", "52週高値の通知、便利", "決算シーズンはそわそわする", "メモ代わりにここ使ってもいいのかな",
  "今日はおとなしく見てるだけ", "スクリーニング機能いろいろ試してます", "英語表示にもできるの知らなかった", "夜はアメリカ株のチャート見てます", "寝る前にチャート見ると眠れなくなる",
];
const END = ["", "", "", "。", "！", "笑", "🙏", "📈", "☕", "🐻", "🐂", "…", "ですね", "かな"];
const REPLY = ["わかります", "それな", "参考になります！", "たしかに", "自分もそれ気になってました", "おはようございます！", "おつかれさまです", "なるほど", "ありがとうございます", "同じくです",
  "自分は25日線を見てます", "最初は全部ちがって見えますよね", "設定はデフォルトのままです", "ゆっくりいきましょう", "いいですね👍", "わかる、つい見ちゃう", "よろしくお願いします！", "それ便利ですよね"];
const DM_OPEN = ["フォローありがとうございます！", "はじめまして、よろしくお願いします", "広場の書き込み見ました", "いつも参考にしてます", "こんばんは〜"];
const DM_TALK = ["最近どの指標をよく見てますか？", "このアプリいつから使ってます？", "通知の設定どうしてます？", "週末はチャート見ないようにしてます笑", "またお話ししましょう", "なるほどです！", "ありがとうございます😊", "了解です！", "たしかにそうですね", "自分もそう思います"];
const say = () => (P(0.3) ? R(TOPIC) + "。" : "") + R(BODY) + R(END);

// ===== 自分（ME）=====
async function me() {
  const env = (process.env.ME || "").split(/[\s,]+/).filter(Boolean);
  if (env.length) return env;
  return (await list("admins")).map(x => x.id);
}

// 広場に書き込む（番号はトランザクションで取る）
async function postFree(items) {
  if (!items.length) return [];
  const tx = (await call(ROOT + ":beginTransaction", {})).transaction;
  const b = await call(`${nm("boards/free")}?transaction=${encodeURIComponent(tx)}`).catch(e => { if (e.status === 404) return null; throw e; });
  let n = b ? decF(b.fields).n || 0 : 0;
  const writes = [], out = [];
  for (const it of items) {
    n++;
    const d = { uid: it.uid, name: it.name, text: it.text.slice(0, 500), ts: it.ts || new Date(), no: n, up: it.up || 0, down: it.down || 0 };
    if (it.r && it.r < n) d.r = it.r; if (it.q && it.q < n) d.q = it.q;
    writes.push({ update: { name: nm("boards/free/posts/" + n), fields: encF(d) } });
    out.push(d);
  }
  writes.push({ update: { name: nm("boards/free"), fields: encF({ n }) } });
  await call(ROOT + ":commit", { writes, transaction: tx });
  return out;
}
const chatId = (a, b) => a < b ? a + "_" + b : b + "_" + a;
let msgSeq = 0;
const msgId = t => "tb" + t.getTime().toString(36) + (msgSeq++).toString(36) + crypto.randomBytes(3).toString("hex");
function sendDm(from, to, text, t, seenBy) {
  const id = chatId(from, to);
  put(`chats/${id}/msgs/${msgId(t)}`, { uid: from, text, ts: t });
  return { id, last: text.slice(0, 60), lastTs: t, lastBy: from };
}

async function seed() {
  const ME = await me(); console.log("自分:", ME.join(", ") || "（なし）");
  // プロフィールとニックネーム
  for (let i = 0; i < NB; i++) {
    const bio = R(BIOS);
    put("profiles/" + BOT(i), { name: NAMES[i], ...(bio ? { bio: bio + "（テスト用アカウント）" } : { bio: "（テスト用アカウント）" }), ts: new Date() });
    put("users/" + BOT(i), { name: NAMES[i], blocked: [], bnames: {} });
  }
  // 架空ユーザーどうしのフォロー（1人あたり10〜45人）
  const now = Date.now(); let nf = 0;
  for (const a of BOTS) for (const b of shuffle(BOTS.filter(x => x !== a)).slice(0, RI(10, 45))) { put(`follows/${a}_${b}`, { from: a, to: b, ts: new Date(now - RI(1, 72) * 3600e3) }); nf++; }
  // 自分をフォローする人（120人）と、自分がフォローしている人（60人、うち40人はお互い）
  const fans = shuffle(BOTS).slice(0, 120), mutualB = fans.slice(0, 40), iFollow = [...mutualB, ...shuffle(BOTS.filter(x => !fans.includes(x))).slice(0, 20)];
  for (const m of ME) {
    for (const b of fans) { put(`follows/${b}_${m}`, { from: b, to: m, ts: new Date(now - RI(1, 48) * 3600e3) }); nf++; }
    for (const b of iFollow) { put(`follows/${m}_${b}`, { from: m, to: b, ts: new Date(now - RI(1, 48) * 3600e3) }); nf++; }
  }
  await flush(); console.log("プロフィール", NB, "人・フォロー", nf, "件");
  // 広場：過去6時間に150件くらい（スレッド・返信・引用・👍👎つき）
  const items = [], start = now - 6 * 3600e3, N = 150;
  for (let k = 0; k < N; k++) {
    const i = RI(0, NB - 1), t = new Date(start + (k + Math.random() * 0.8) * (6 * 3600e3 / N));
    items.push({ uid: BOT(i), name: NAMES[i], text: say(), ts: t, up: P(0.6) ? RI(0, 30) : 0, down: P(0.2) ? RI(0, 3) : 0 });
  }
  // 返信と引用は、番号が決まってから前の書き込みを指す（同じトランザクション内なので相対で決める）
  const b0 = await get("boards/free"), base = b0 ? b0.n || 0 : 0;
  items.forEach((it, k) => {
    if (k > 3 && P(0.4)) { it.r = base + 1 + RI(Math.max(0, k - 12), k - 1); it.text = R(REPLY) + R(END); }
    else if (k > 3 && P(0.1)) it.q = base + 1 + RI(0, k - 1);
  });
  const ps = await postFree(items);
  console.log("広場に", ps.length, "件（", ps[0].no, "〜", ps[ps.length - 1].no, "）");
  // お互いフォローの人のうち10人からDM（最後が相手なので未読になる）
  for (const m of ME) for (const b of mutualB.slice(0, 10)) {
    let t = now - RI(10, 180) * 60e3, last;
    const n = RI(2, 6);
    for (let k = 0; k < n; k++) { const from = k % 2 === 0 || k === n - 1 ? b : m; last = sendDm(from, from === b ? m : b, k === 0 ? R(DM_OPEN) : R(DM_TALK), new Date(t)); t += RI(1, 15) * 60e3; }
    put("chats/" + last.id, { members: [m, b].sort(), last: last.last, lastTs: last.lastTs, lastBy: b, seen: { [b]: last.lastTs, [m]: new Date(now - 4 * 3600e3) } });
  }
  await flush(); console.log("DM", ME.length * 10, "件の会話");
  await more(ME, true);
}

// 少し足す：新しい書き込み、自分の書き込みへの返信と👍、自分のDMへの返事、フォローの追加
async function more(ME0, quiet) {
  const ME = ME0 || await me(); const now = Date.now();
  const recent = await query("boards/free", "posts", null, { orderBy: [{ field: { fieldPath: "no" }, direction: "DESCENDING" }], limit: 120 });
  const mine = recent.filter(p => ME.includes(p.uid) && now - +p.ts < 7 * 86400e3);
  const answered = new Set(recent.filter(p => isBot(p.uid) && p.r).map(p => p.r));
  const items = [];
  // 自分の書き込みに、まだ架空ユーザーの返信がなければ1〜3人が返信する
  for (const p of mine) if (!answered.has(p.no)) for (let k = RI(1, 3); k > 0; k--) { const i = RI(0, NB - 1); items.push({ uid: BOT(i), name: NAMES[i], text: R(REPLY) + R(END), r: p.no }); }
  // 新しい書き込みと、最近の書き込みへの返信
  // 定期実行（30分ごと）は少なめにする
  const few = !!process.env.SCHEDULED;
  for (let k = few ? RI(3, 8) : RI(10, 20); k > 0; k--) {
    const i = RI(0, NB - 1), tgt = recent.length && P(0.35) ? R(recent.slice(0, 30)) : null;
    items.push(tgt ? { uid: BOT(i), name: NAMES[i], text: R(REPLY) + R(END), r: tgt.no } : { uid: BOT(i), name: NAMES[i], text: say(), up: P(0.4) ? RI(0, 4) : 0 });
  }
  const ps = await postFree(items);
  if (!quiet || ps.length) console.log("広場に", ps.length, "件追加");
  // 自分の最近の書き込みに架空ユーザーが👍（たまに👎）。票は votes/{botuid} に入れて、数も足す
  let nv = 0;
  const vpaths = mine.flatMap(p => BOTS.map(b => `boards/free/posts/${p.id}/votes/${b}`)), have = await getMany(vpaths);
  for (const p of mine) for (const b of shuffle(BOTS).slice(0, RI(3, 15))) {
    const vp = `boards/free/posts/${p.id}/votes/${b}`; if (have[vp]) continue;
    const v = P(0.85) ? 1 : -1; put(vp, { v }); inc(`boards/free/posts/${p.id}`, v === 1 ? "up" : "down", 1); nv++;
  }
  await flush(); if (nv) console.log("自分の書き込みに👍👎", nv, "件");
  // 自分が送ったDMに返事する
  let nr = 0;
  for (const m of ME) {
    const chats = await query(null, "chats", F("members", "ARRAY_CONTAINS", m));
    for (const c of chats) {
      const b = (c.members || []).find(x => x !== m); if (!isBot(b) || c.lastBy !== m) continue;
      const t = new Date(), l = sendDm(b, m, R(DM_TALK), t);
      put("chats/" + c.id, { members: c.members, last: l.last, lastTs: t, lastBy: b, seen: { ...(c.seen || {}), [b]: t } }); nr++;
    }
    // 自分をまだフォローしていない架空ユーザーが3〜8人フォローしてくる
    const fol = await getMany(BOTS.map(b => `follows/${b}_${m}`));
    for (const b of shuffle(BOTS.filter(b => !fol[`follows/${b}_${m}`])).slice(0, few ? RI(0, 2) : RI(3, 8))) put(`follows/${b}_${m}`, { from: b, to: m, ts: new Date() });
  }
  await flush(); if (nr) console.log("DMの返事", nr, "件");
}

async function clear() {
  const ME = await me();
  // 広場の架空ユーザーの書き込み（とその票）
  const bp = await queryBots("boards/free", "posts", "uid");
  for (const p of bp) { for (const v of await list(`boards/free/posts/${p.id}/votes`)) del(`boards/free/posts/${p.id}/votes/${v.id}`); del("boards/free/posts/" + p.id); }
  await flush(); console.log("広場の書き込み", bp.length, "件を削除");
  // ほかの人の書き込みについた架空ユーザーの票を消して、数を戻す
  const others = (await list("boards/free/posts")).filter(p => !isBot(p.uid));
  let nv = 0;
  for (const p of others) for (const v of (await list(`boards/free/posts/${p.id}/votes`)).filter(v => isBot(v.id))) { del(`boards/free/posts/${p.id}/votes/${v.id}`); inc(`boards/free/posts/${p.id}`, v.v === 1 ? "up" : "down", -1); nv++; }
  await flush(); console.log("架空ユーザーの👍👎", nv, "件を削除");
  // フォロー
  const fs = [...await queryBots(null, "follows", "from"), ...await queryBots(null, "follows", "to")];
  for (const f of new Set(fs.map(f => f.id))) del("follows/" + f);
  // DM
  const cs = new Map();
  for (const b of BOTS) for (const c of await query(null, "chats", F("members", "ARRAY_CONTAINS", b))) cs.set(c.id, c);
  for (const id of cs.keys()) { for (const m of await list(`chats/${id}/msgs`)) del(`chats/${id}/msgs/${m.id}`); del("chats/" + id); }
  // プロフィール
  for (const b of BOTS) { del("profiles/" + b); del("users/" + b); }
  await flush(); console.log("フォロー", new Set(fs.map(f => f.id)).size, "件・DM", cs.size, "件・プロフィール", NB, "人を削除");
  void ME;
}

if (MODE === "seed") await seed();
else if (MODE === "clear") await clear();
else if (!await get("profiles/" + BOT(0))) { console.log("架空ユーザーがまだいないので seed から"); await seed(); }
else await more();
