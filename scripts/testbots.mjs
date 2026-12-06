// テスト用の架空ユーザー（testbot0001〜）で、広場と銘柄の掲示板の書き込み・返信・引用・👍👎・フォロー・DMを本番のFirestoreに入れる／消す
// 文面は下の定型文の組み合わせ（AIは使わない）。架空ユーザーの uid はすべて "testbot" で始まり、画面では「#test」と出る
//   node scripts/testbots.mjs seed   … 架空ユーザーを作って、書き込み・フォロー・DMをまとめて入れる
//   node scripts/testbots.mjs more   … 書き込みを少し足し、自分（ME）の書き込みやDMに架空ユーザーが返事する
//   node scripts/testbots.mjs clear  … 架空ユーザーに関するものを全部消す（自分の書き込みについた架空ユーザーの👍👎も戻す）
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）。ME（自分のuid、カンマ区切りで複数可）がなければ admins の全員を「自分」とする
import crypto from "node:crypto";
import fsys from "node:fs";

const MODE = process.argv[2] || "more";
const SA = process.env.FIREBASE_SA;
if (!SA) { console.log("FIREBASE_SA がないので何もしない"); process.exit(0); }
const sa = JSON.parse(SA);
const NB = 1500, BOT = i => "testbot" + String(i + 1).padStart(4, "0"), BOTS = Array.from({ length: NB }, (_, i) => BOT(i));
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
// 足りない分は「前半＋後半（＋番号）」の組み合わせで作る。毎回同じ名前になるよう、並びは固定
const NA = ["朝の", "夜の", "週末", "のんびり", "コツコツ", "ゆるふわ", "見習い", "まったり", "北の", "南の", "海辺の", "山の", "猫好き", "珈琲", "読書家の", "早起き", "東京の", "大阪の", "福岡の", "札幌の", "名古屋の", "兼業", "長期", "ひよっこ", "ベテラン"];
const NB2 = ["投資家", "チャート係", "たぬき", "うさぎ", "パンダ", "ペンギン", "ひつじ", "かえる", "らっこ", "こぐま", "トレーダー", "研究生", "見張り番", "旅人", "すずめ", "きつね", "いるか", "こあら", "もぐら", "ハムスター", "インコ", "くじら", "サラリーマン", "主婦", "学生", "おじさん", "ねこ", "いぬ"];
{ const combos = NA.flatMap(a => NB2.map(b => a + b)), seen = new Set(NAMES);
  for (let k = 0; NAMES.length < NB; k++) { const c = combos[(k * 389) % combos.length] + (k >= combos.length ? String(Math.floor(k / combos.length) + 1) : ""); if (!seen.has(c)) { seen.add(c); NAMES.push(c); } } }
const BIOS = ["チャートを見るのが好きです。", "投資歴3年。のんびりやってます。", "テクニカル指標を勉強中。", "朝の気配値チェックが日課。", "長期でゆっくり。", "最近はじめました。よろしくお願いします。", "猫と株と珈琲。", "週末にまとめてチャートを見てます。", "商社株が好き。", "海運株をよく見てます。", "", ""];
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
const RE = ["", "", "", "！", "笑", "🙏", "👍"];
const say = () => (P(0.3) ? R(TOPIC) + "。" : "") + R(BODY) + R(END);
// 銘柄の掲示板。codes.txt の主要銘柄に書く。売買をすすめる言い方はしない（様子・感想・質問だけ）
const STOCKS = fsys.readFileSync(new URL("../codes.txt", import.meta.url), "utf8").split("\n").map(l => l.match(/^\s*([0-9][0-9A-Z]{3})\s*#\s*(.+?)\s*$/)).filter(Boolean).map(m => ({ code: m[1], name: m[2] }));
const SBODY = ["{n}、今日は出来高多めですね", "{n}の決算発表っていつでしたっけ", "{n}、25日線に近づいてきた", "{n}はずっとウォッチしてます", "{n}の判定、中立に変わってた", "{n}の配当って何月でしたっけ",
  "{n}、ニュース出てましたね", "{n}の週足、きれいな形してる", "{n}のRSI、今どのくらいですか", "{n}、今日は静かでしたね", "{n}のチャート、ボリンジャーの上のほう歩いてる", "{n}は長い目で見てます",
  "{n}、寄り付きから動いてましたね", "{n}の掲示板はじめて書き込みます", "{n}、52週高値どのへんでしたっけ", "{n}、MACDがシグナルに近づいてる", "{n}の出来高、平均よりだいぶ少ない", "{n}、為替の影響どのくらいあるんでしょう",
  "同業の中で{n}がいちばん気になってる", "{n}の分足、今日はギザギザ", "{n}、指標がバラバラで読めない", "{n}、引けにかけて動いた"];
const SREPLY = ["たしかに", "自分も見てました", "決算はたしか来月だったはず", "様子見してます", "出来高は増えてましたね", "週足で見ると落ち着いて見えます", "ニュース見ました", "参考になります", "わかります", "ですね〜", "配当月は公式サイトで確認しました", "自分はまだ見てるだけです"];
const sayStock = s => R(SBODY).replace("{n}", s.name) + R(END);

// ===== 自分（ME）=====
async function me() {
  const env = (process.env.ME || "").split(/[\s,]+/).filter(Boolean);
  if (env.length) return env;
  return (await list("admins")).map(x => x.id);
}

// 掲示板に書き込む（番号はトランザクションで取る）。r / q は相対（items の何番目か）で指すときは rk / qk
async function postBoard(code, items) {
  if (!items.length) return [];
  const tx = (await call(ROOT + ":beginTransaction", {})).transaction;
  const b = await call(`${nm("boards/" + code)}?transaction=${encodeURIComponent(tx)}`).catch(e => { if (e.status === 404) return null; throw e; });
  const base = b ? decF(b.fields).n || 0 : 0;
  let n = base;
  const writes = [], out = [];
  for (const it of items) {
    n++;
    const d = { uid: it.uid, name: it.name, text: it.text.slice(0, 500), ts: it.ts || new Date(), no: n, up: it.up || 0, down: it.down || 0 };
    const r = it.rk != null ? base + 1 + it.rk : it.r, q = it.qk != null ? base + 1 + it.qk : it.q;
    if (r && r < n) d.r = r; if (q && q < n) d.q = q;
    writes.push({ update: { name: nm(`boards/${code}/posts/${n}`), fields: encF(d) } });
    out.push(d);
  }
  writes.push({ update: { name: nm("boards/" + code), fields: encF({ n }) } });
  await call(ROOT + ":commit", { writes, transaction: tx });
  return out;
}
// 過去 hours 時間に count 件の会話（返信・引用・👍👎つき）を作る
function thread(count, hours, text, reply) {
  const items = [], now = Date.now(), start = now - hours * 3600e3;
  for (let k = 0; k < count; k++) {
    const i = RI(0, NB - 1), t = new Date(start + (k + Math.random() * 0.8) * (hours * 3600e3 / count));
    const it = { uid: BOT(i), name: NAMES[i], text: text(), ts: t, up: P(0.6) ? RI(0, 30) : 0, down: P(0.2) ? RI(0, 3) : 0 };
    if (k > 3 && P(0.4)) { it.rk = RI(Math.max(0, k - 12), k - 1); it.text = reply(); }
    else if (k > 3 && P(0.1)) it.qk = RI(0, k - 1);
    items.push(it);
  }
  return items;
}
const chatId = (a, b) => a < b ? a + "_" + b : b + "_" + a;
let msgSeq = 0;
const msgId = t => "tb" + t.getTime().toString(36) + (msgSeq++).toString(36) + crypto.randomBytes(3).toString("hex");
function sendDm(from, to, text, t) {
  const id = chatId(from, to);
  put(`chats/${id}/msgs/${msgId(t)}`, { uid: from, text, ts: t });
  return { id, last: text.slice(0, 60), lastTs: t, lastBy: from };
}

async function seed() {
  const ME = await me(); console.log("自分:", ME.join(", ") || "（なし）");
  // プロフィール
  for (let i = 0; i < NB; i++) { const bio = R(BIOS); put("profiles/" + BOT(i), { name: NAMES[i], bio: (bio ? bio : "") + "（テスト用アカウント）", ts: new Date() }); }
  await flush(); console.log("プロフィール", NB, "人");
  // 架空ユーザーどうしのフォロー（1人あたり2〜10人。Firestoreの無料枠に収まるように控えめ）
  const now = Date.now(); let nf = 0;
  for (let i = 0; i < NB; i++) { const a = BOT(i), seen = new Set([i]); for (let k = RI(2, 10); k > 0; k--) { const j = RI(0, NB - 1); if (seen.has(j)) continue; seen.add(j); put(`follows/${a}_${BOT(j)}`, { from: a, to: BOT(j), ts: new Date(now - RI(1, 72) * 3600e3) }); nf++; } }
  // 自分をフォローする人（800人）と、自分がフォローしている人（200人、うち150人はお互い）
  const sh = shuffle(BOTS), fans = sh.slice(0, 800), mutualB = fans.slice(0, 150), iFollow = [...mutualB, ...sh.slice(800, 850)];
  for (const m of ME) {
    for (const b of fans) { put(`follows/${b}_${m}`, { from: b, to: m, ts: new Date(now - RI(1, 48) * 3600e3) }); nf++; }
    for (const b of iFollow) { put(`follows/${m}_${b}`, { from: m, to: b, ts: new Date(now - RI(1, 48) * 3600e3) }); nf++; }
  }
  await flush(); console.log("フォロー", nf, "件");
  // 広場：過去6時間に150件
  const ps = await postBoard("free", thread(150, 6, say, () => R(REPLY) + R(RE)));
  console.log("広場に", ps.length, "件");
  // 銘柄の掲示板：1銘柄あたり15〜35件
  for (const s of STOCKS) { const q = await postBoard(s.code, thread(RI(15, 35), 24, () => sayStock(s), () => R(SREPLY) + R(RE))); console.log(s.code, s.name, "に", q.length, "件"); }
  // お互いフォローの人のうち10人からDM（最後が相手なので未読になる）
  for (const m of ME) for (const b of mutualB.slice(0, 10)) {
    let t = now - RI(10, 180) * 60e3, last;
    const n = RI(2, 6);
    for (let k = 0; k < n; k++) { const from = k % 2 === 0 || k === n - 1 ? b : m; last = sendDm(from, from === b ? m : b, k === 0 ? R(DM_OPEN) : R(DM_TALK), new Date(t)); t += RI(1, 15) * 60e3; }
    put("chats/" + last.id, { members: [m, b].sort(), last: last.last, lastTs: last.lastTs, lastBy: b, seen: { [b]: last.lastTs, [m]: new Date(now - 4 * 3600e3) } });
  }
  await flush(); console.log("DM", ME.length * 10, "件の会話");
}

// 少し足す：新しい書き込み、自分の書き込みへの返信と👍、自分のDMへの返事、フォローの追加
async function more() {
  const ME = await me(), now = Date.now(), few = !!process.env.SCHEDULED;  // 定期実行（30分ごと）は少なめ
  const boards = [{ code: "free", text: say, reply: () => R(REPLY) + R(RE), n: few ? RI(3, 8) : RI(10, 20) },
    ...shuffle(STOCKS).slice(0, few ? RI(2, 5) : STOCKS.length).map(s => ({ code: s.code, text: () => sayStock(s), reply: () => R(SREPLY) + R(RE), n: few ? RI(1, 3) : RI(3, 8) }))];
  // 自分が書いた掲示板は、選ばれていなくても見る（返信と👍をつけるため）
  for (const s of STOCKS) if (!boards.some(b => b.code === s.code)) boards.push({ code: s.code, text: () => sayStock(s), reply: () => R(SREPLY) + R(RE), n: 0 });
  let np = 0, nv = 0;
  for (const bd of boards) {
    const recent = await query("boards/" + bd.code, "posts", null, { orderBy: [{ field: { fieldPath: "no" }, direction: "DESCENDING" }], limit: 100 });
    const mine = recent.filter(p => ME.includes(p.uid) && now - +p.ts < 7 * 86400e3);
    if (!bd.n && !mine.length) continue;
    const answered = new Set(recent.filter(p => isBot(p.uid) && p.r).map(p => p.r)), items = [];
    // 自分の書き込みに、まだ架空ユーザーの返信がなければ1〜3人が返信する
    for (const p of mine) if (!answered.has(p.no)) for (let k = RI(1, 3); k > 0; k--) { const i = RI(0, NB - 1); items.push({ uid: BOT(i), name: NAMES[i], text: bd.reply(), r: p.no }); }
    for (let k = bd.n; k > 0; k--) {
      const i = RI(0, NB - 1), tgt = recent.length && P(0.35) ? R(recent.slice(0, 30)) : null;
      items.push(tgt ? { uid: BOT(i), name: NAMES[i], text: bd.reply(), r: tgt.no } : { uid: BOT(i), name: NAMES[i], text: bd.text(), up: P(0.4) ? RI(0, 4) : 0 });
    }
    np += (await postBoard(bd.code, items)).length;
    // 自分の最近の書き込みに架空ユーザーが👍（たまに👎）。票は votes/{botuid} に入れて、数も足す
    for (const p of mine) {
      const cand = shuffle(BOTS).slice(0, RI(3, 15)), have = await getMany(cand.map(b => `boards/${bd.code}/posts/${p.id}/votes/${b}`));
      for (const b of cand) { const vp = `boards/${bd.code}/posts/${p.id}/votes/${b}`; if (have[vp]) continue; const v = P(0.85) ? 1 : -1; put(vp, { v }); inc(`boards/${bd.code}/posts/${p.id}`, v === 1 ? "up" : "down", 1); nv++; }
    }
  }
  await flush(); console.log("書き込み", np, "件・自分の書き込みに👍👎", nv, "件");
  // 自分が送ったDMに返事する。フォロワーも少し増やす
  let nr = 0;
  for (const m of ME) {
    const chats = await query(null, "chats", F("members", "ARRAY_CONTAINS", m));
    for (const c of chats) {
      const b = (c.members || []).find(x => x !== m); if (!isBot(b) || c.lastBy !== m) continue;
      const t = new Date(), l = sendDm(b, m, R(DM_TALK), t);
      put("chats/" + c.id, { members: c.members, last: l.last, lastTs: t, lastBy: b, seen: { ...(c.seen || {}), [b]: t } }); nr++;
    }
    const cand = shuffle(BOTS).slice(0, 20), fol = await getMany(cand.map(b => `follows/${b}_${m}`));
    for (const b of cand.filter(b => !fol[`follows/${b}_${m}`]).slice(0, few ? RI(0, 2) : RI(3, 8))) put(`follows/${b}_${m}`, { from: b, to: m, ts: new Date() });
  }
  await flush(); if (nr) console.log("DMの返事", nr, "件");
}

async function clear() {
  const ME = await me();
  for (const code of ["free", ...STOCKS.map(s => s.code)]) {
    const all = await list(`boards/${code}/posts`); let np = 0, nv = 0;
    for (const p of all) {
      const vs = await list(`boards/${code}/posts/${p.id}/votes`);
      if (isBot(p.uid)) { for (const v of vs) del(`boards/${code}/posts/${p.id}/votes/${v.id}`); del(`boards/${code}/posts/${p.id}`); np++; }
      // ほかの人の書き込みについた架空ユーザーの票を消して、数を戻す
      else for (const v of vs.filter(v => isBot(v.id))) { del(`boards/${code}/posts/${p.id}/votes/${v.id}`); inc(`boards/${code}/posts/${p.id}`, v.v === 1 ? "up" : "down", -1); nv++; }
    }
    await flush(); if (np || nv) console.log(code, "書き込み", np, "件・👍👎", nv, "件を削除");
  }
  // フォロー
  const fs = new Set([...await queryBots(null, "follows", "from"), ...await queryBots(null, "follows", "to")].map(f => f.id));
  for (const f of fs) del("follows/" + f);
  await flush();
  // DM（架空ユーザーは「自分」とだけ話す）
  let nc = 0;
  for (const m of ME) for (const c of await query(null, "chats", F("members", "ARRAY_CONTAINS", m))) {
    if (!(c.members || []).some(isBot)) continue;
    for (const x of await list(`chats/${c.id}/msgs`)) del(`chats/${c.id}/msgs/${x.id}`); del("chats/" + c.id); nc++;
  }
  // プロフィール
  for (const b of BOTS) del("profiles/" + b);
  await flush(); console.log("フォロー", fs.size, "件・DM", nc, "件・プロフィール", NB, "人を削除");
}

if (MODE === "seed") await seed();
else if (MODE === "clear") await clear();
else if (!await get("profiles/" + BOT(0))) { console.log("架空ユーザーがまだいないので seed から"); await seed(); }
else await more();
