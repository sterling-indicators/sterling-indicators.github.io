// テスト用の架空ユーザー（1500人）で、広場と銘柄の掲示板の書き込み・返信・引用・👍👎・フォロー・DM・クイズの成績を本番のFirestoreに入れる／消す
// 書き込みと返信の文は bots/talk.txt に書きためた雑談を1回ずつ使う（使い回さない。なくなったら黙る）。架空ユーザーの uid は番号から決まる英数字28文字
//   node scripts/testbots.mjs seed   … 架空ユーザーを作って、書き込み・フォロー・DMをまとめて入れる
//   node scripts/testbots.mjs more   … 書き込みを少し足し、自分（ME）の書き込みやDMに架空ユーザーが返事する
//   node scripts/testbots.mjs live   … ずっと動かす（3〜5分ごとに1件書き込みと、最近の書き込みへの👍👎、20分ごとに自分の書き込みやDMに返事）。LIVE_MIN 分で終わる
// Firestoreの無料枠（1日 読み取り5万・書き込み2万）は本物の利用者と共有。架空ユーザーは1日 書き込み約2,100・読み取り約7,000に抑える（liveの👍👎で 書き込み約600・読み取り約900、人の書き込みを見るのに約2,000）
//   node scripts/testbots.mjs quiz   … クイズに1回だけ答える（live の中でも約20分ごとに1人が答える。1日 書き込み約150・読み取り約150）
//   node scripts/testbots.mjs clear  … 架空ユーザーに関するものを全部消す（自分の書き込みについた架空ユーザーの👍👎も戻す）
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）。ME（自分のuid、カンマ区切りで複数可）がなければ admins の全員を「自分」とする
import crypto from "node:crypto";
import fsys from "node:fs";
import { parseTalks, toHuman, values, rewrite } from "./plaza.mjs";

const MODE = process.argv[2] || "more";
const SA = process.env.FIREBASE_SA;
if (!SA) { console.log("FIREBASE_SA がないので何もしない"); process.exit(0); }
const sa = JSON.parse(SA);
// uid は本物と同じ見た目（英数字28文字）にする。番号から毎回同じものが決まるので、消すときもこの一覧で見分ける
const NB = 1500, B62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const BOTS = Array.from({ length: NB }, (_, i) => [...crypto.createHash("sha256").update("sterling-testbot:" + i).digest()].slice(0, 28).map(x => B62[x % 62]).join(""));
const BOT = i => BOTS[i], BOTSET = new Set(BOTS);
const isBot = u => BOTSET.has(u) || (typeof u === "string" && /^testbot\d+$/.test(u));  // testbot01〜 は最初の版（150人）の架空ユーザー
// 番号ごとに決まる乱数（名前・アイコンを毎回同じにするため）
const rng = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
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
// アクセストークンは1時間で切れるので、50分ごとに取り直す
let TK = await token(), TKat = Date.now();
async function tk() { if (Date.now() - TKat > 50 * 60e3) { TK = await token(); TKat = Date.now(); } return TK; }
const ROOT = `projects/${sa.project_id}/databases/(default)/documents`, API = "https://firestore.googleapis.com/v1/";
async function call(path, body, method) {
  const r = await fetch(API + path, { method: method || (body ? "POST" : "GET"), headers: { authorization: "Bearer " + await tk(), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  // Firestoreの1日の上限に当たったら、すぐやめる（印を残して、次の回も起動しない）
  if (j && j.error && (j.error.code === 429 || j.error.status === "RESOURCE_EXHAUSTED")) { console.log("Firestoreの1日の上限に当たったので止める:", j.error.message); fsys.writeFileSync("/tmp/testbots-quota", "1"); process.exit(0); }
  if (j && j.error) { const e = new Error(path + ": " + JSON.stringify(j.error)); e.status = j.error.code; throw e; } return j;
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
// 名前：日本語のニックネーム・ローマ字のハンドル・組み合わせなどを番号ごとにランダムに作る（20文字まで・重ならない）
const JW = ["たけのこ", "みかん", "ぽんず", "しろくま", "まめ", "りんご", "そら", "ひよこ", "ちくわ", "こたつ", "はなまる", "しずく", "さくら", "あおい", "ねぎま", "ぴよ", "くろねこ", "ほうじ茶", "おにぎり", "みどり",
  "つばめ", "やまびこ", "こまち", "ちょこ", "ぎんなん", "もみじ", "なぎさ", "とうふ", "ふくろう", "だいふく", "あんこ", "きなこ", "もち", "わさび", "しらす", "うに", "いくら", "めんたい", "すだち", "ゆず",
  "かぼす", "たまご", "こんぶ", "ひじき", "はるか", "ゆうき", "けんた", "まこと", "ひろし", "あきら", "みさき", "ゆい", "りょう", "しょう", "なおき", "たくみ", "ともこ", "さとし", "かずや", "まさる",
  "ぽち", "たま", "ころ", "むぎ", "こむぎ", "あずき", "ぽてと", "らむね", "ぷりん", "まろん", "ここあ", "みるく", "くるみ", "さつき", "やよい", "うずら", "すずめ", "かもめ", "とんぼ", "ほたる"];
const KW = ["タロウ", "ハナコ", "ポチ", "ミケ", "トラ", "モモ", "ソラ", "レオ", "ルナ", "ココ", "チャーリー", "マックス", "ジョージ", "ベル", "ノア", "ハル", "リン", "ケン", "ユウ", "ショウ",
  "カブ", "チャート", "ローソク", "トレンド", "ボリンジャー", "ゴールデン", "ブル", "ベア", "シグナル", "ウォッチ", "ラッキー", "ハッピー", "スマイル", "マロン", "クッキー", "ビスケット", "ドーナツ", "マフィン", "ワッフル", "プリン"];
const PRE = ["朝の", "夜の", "週末", "のんびり", "コツコツ", "ゆるふわ", "見習い", "まったり", "北国の", "南国の", "海辺の", "山の", "猫好き", "珈琲", "読書家の", "早起き", "東京の", "大阪の", "福岡の", "札幌の",
  "名古屋の", "兼業", "長期", "ひよっこ", "ベテラン", "眠い", "腹ペコ", "元気な", "静かな", "気まぐれ", "雨の日の", "月曜の", "金曜の", "定時退社", "在宅", "通勤中の", "散歩好き", "甘党", "辛党", "夜型"];
const NOUN = ["投資家", "チャート係", "たぬき", "うさぎ", "パンダ", "ペンギン", "ひつじ", "かえる", "らっこ", "こぐま", "トレーダー", "研究生", "見張り番", "旅人", "きつね", "いるか", "こあら", "もぐら", "ハムスター", "インコ",
  "くじら", "会社員", "主婦", "学生", "おじさん", "ねこ", "いぬ", "おばあちゃん", "店長", "エンジニア", "看護師", "先生", "農家", "釣り人", "ランナー", "カメラマン", "料理人", "大学院生", "公務員", "自営業"];
const ROMA = ["ken", "taku", "yuki", "mai", "sho", "ryo", "hiro", "nao", "aki", "kazu", "masa", "tomo", "yu", "rin", "haru", "sora", "mochi", "kuma", "neko", "inu", "tora", "momo", "chibi", "pon", "kabu", "toushi", "chart", "candle", "bull", "bear", "moon", "sun", "kei", "jun", "dai", "sato", "tana", "yama", "kawa", "mori"];
const EMO = ["", "", "", "", "🐱", "🐶", "🐻", "🐼", "🐸", "🐧", "🌸", "🍀", "☕", "🍵", "🍙", "🌙", "⭐", "📈", "🎣", "⚾"];
function makeName(i) {
  const r = rng(i * 7919 + 17), pick = a => a[Math.floor(r() * a.length)], num = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const k = r();
  let n;
  if (k < 0.22) n = pick(JW) + pick(["", "", "", "さん", "ちゃん", "くん", "丸", "太郎", "子", "っち", "2号", String(num(1, 99))]);
  else if (k < 0.40) n = pick(PRE) + pick(NOUN);
  else if (k < 0.58) { const a = pick(ROMA), b = r() < 0.5 ? pick(ROMA) : ""; n = (r() < 0.3 ? a[0].toUpperCase() + a.slice(1) : a) + pick(["", "_", ".", "-", ""]) + b + pick(["", String(num(0, 99)), String(num(1970, 2005)), "_jp", "x", String(num(100, 999))]); }
  else if (k < 0.70) n = pick(KW) + pick(["", "", "さん", "@" + pick(["株", "投資", "長期", "兼業", "勉強中"]), String(num(1, 9)), "の部屋"]);
  else if (k < 0.80) n = pick(JW) + pick(["@", "｜", " "]) + pick(["株修行中", "長期投資", "兼業投資家", "高配当", "チャート勉強中", "のんびり投資", "NISA", "積立派"]);
  else if (k < 0.90) n = pick(["株", "相場", "チャート", "ローソク足", "移動平均", "出来高", "配当", "決算"]) + pick(["好きの", "見習いの", "大好き", "研究中の", "沼の"]) + pick(JW);
  else n = pick(["mr.", "Mr", "the", "", ""]) + pick(ROMA) + pick(ROMA) + String(num(1, 9999));
  n = n + pick(EMO);
  return [...n].slice(0, 20).join("");
}
const NAMES = []; { const seen = new Set(); for (let i = 0; NAMES.length < NB; i++) { let n = makeName(i); while (seen.has(n)) n = [...(n + (i % 10))].slice(-20).join(""); seen.add(n); NAMES.push(n); } }
// アイコン：番号ごとにランダムな模様（ドット絵・顔・景色・水玉・しま模様）を 96px の JPEG にする。全員に付ける
let jpeg = null; try { jpeg = (await import("jpeg-js")).default; } catch (e) { console.log("jpeg-js がないのでアイコンなし"); }
function makeIcon(i) {
  const r = rng(i * 104729 + 3); r(); if (!jpeg) return null;  // 最初の1回は前の版の「3割はアイコンなし」の名残。模様を前と同じにするため読み捨てる
  const S = 96, px = Buffer.alloc(S * S * 4), hsl = (h, s2, l) => { const k = n => (n + h / 30) % 12, a = s2 * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)); return [f(0) * 255, f(8) * 255, f(4) * 255]; };
  const h0 = r() * 360, bg = hsl(h0, 0.3 + r() * 0.5, 0.75 + r() * 0.15), fg = hsl((h0 + 120 + r() * 120) % 360, 0.5 + r() * 0.4, 0.35 + r() * 0.25), ac = hsl(r() * 360, 0.7, 0.55);
  const set = (x, y, c) => { const o = (y * S + x) * 4; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255; };
  const style = Math.floor(r() * 5), cells = [], blobs = Array.from({ length: 3 + Math.floor(r() * 5) }, () => [r() * S, r() * S, 6 + r() * 22, r() < 0.5 ? fg : ac]);
  for (let k = 0; k < 15; k++) cells.push(r() < 0.5);
  const sky = r() < 0.5, sunX = 20 + r() * 56, mt = [r() * S, 30 + r() * 30, r() * S, 40 + r() * 30];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let c = bg;
    if (style === 0) { const cx = Math.floor(x / (S / 5)), cy = Math.floor(y / (S / 5)), m = cx < 3 ? cx : 4 - cx; if (cells[cy * 3 + m]) c = fg; }
    else if (style === 1) { const d = Math.hypot(x - 48, y - 52); if (d < 34) c = fg; if (Math.hypot(x - 36, y - 46) < 5 || Math.hypot(x - 60, y - 46) < 5) c = [30, 30, 40]; if (Math.abs(Math.hypot(x - 48, y - 58) - 12) < 2 && y > 60) c = [30, 30, 40]; if (Math.hypot(x - 22, y - 26) < 10 || Math.hypot(x - 74, y - 26) < 10) c = fg; }
    else if (style === 2) { c = sky ? hsl(200 + y / 4, 0.6, 0.8 - y / 400) : hsl(20 + y / 3, 0.7, 0.7 - y / 500); if (Math.hypot(x - sunX, y - 26) < 12) c = [255, 230, 120]; if (y > mt[1] + Math.abs(x - mt[0]) * 0.8 || y > mt[3] + Math.abs(x - mt[2]) * 0.9) c = fg; }
    else if (style === 3) { for (const [bx, by, br, bc] of blobs) if (Math.hypot(x - bx, y - by) < br) c = bc; }
    else { if (Math.floor((x + y * (0.5 + cells[0])) / (8 + 6 * cells[1])) % 2) c = fg; }
    set(x, y, c);
  }
  return "data:image/jpeg;base64," + Buffer.from(jpeg.encode({ data: px, width: S, height: S }, 80).data).toString("base64");
}
const BIOS = ["チャートを見るのが好きです。", "投資歴3年。のんびりやってます。", "テクニカル指標を勉強中。", "朝の気配値チェックが日課。", "長期でゆっくり。", "最近はじめました。よろしくお願いします。", "猫と株と珈琲。", "週末にまとめてチャートを見てます。", "商社株が好き。", "海運株をよく見てます。", "", ""];
const DM_OPEN = ["フォローありがとうございます！", "はじめまして、よろしくお願いします", "広場の書き込み見ました", "いつも参考にしてます", "こんばんは〜"];
const DM_TALK = ["最近よく見る指標はありますか？", "通知は「自分で決める通知」で銘柄ごとにしぼれますよ", "週足で見ると大きな流れが分かりやすいですよ"];
// 届いたDMへの返事。話題が分かればその話を、分からなければ受け取ったことだけを返す
const dmReply = t => toHuman(t, null, null)[0] || "メッセージありがとうございます。";
// 会話の中身（書き込み・返信の文）は plaza.mjs
// 銘柄の掲示板。codes.txt の主要銘柄に書く。売買をすすめる言い方はしない（様子・感想・質問だけ）
const STOCKS = fsys.readFileSync(new URL("../codes.txt", import.meta.url), "utf8").split("\n").map(l => l.match(/^\s*([0-9][0-9A-Z]{3})\s*#\s*(.+?)\s*$/)).filter(Boolean).map(m => ({ code: m[1], name: m[2] }));
// 全銘柄（site/stocks.json：日本株・米国株・ETFなど）。掲示板のIDに使える形のものだけ
const ALL = JSON.parse(fsys.readFileSync(new URL("../site/stocks.json", import.meta.url), "utf8")).map(x => ({ code: x[0], name: String(x[1] || x[0]).normalize("NFKC").slice(0, 30), mk: x[2], sec: x[3] || "" }))
  .filter(x => /^([0-9][0-9A-Z]{3}|[A-Z][A-Z.]{0,5})$/.test(x.code));
const stockOf = code => ALL.find(s => s.code === code) || STOCKS.find(s => s.code === code);
// 銘柄の数字（RSI・25日線など）を、サイトの日足データから作る。Firestoreは読まない。取れなければ null（数字の要る文は使わない）
const VAL = new Map();
const rowsOf = async st => { const r = await fetch(`https://sterling-indicators.github.io/data/d/${st.code}.json`); return r.ok ? quizFns().toB((await r.json())["1d"]).filter(b => b.c > 0) : null; };
async function valOf(st) {
  if (!st) return null;
  const c = VAL.get(st.code); if (c && Date.now() - c.t < 3600e3) return c.v;
  let v = null;
  try { const b = await rowsOf(st); if (b) v = values(b); } catch (e) { console.log("日足が読めない", st.code, e.message); }
  if (VAL.size > 300) VAL.clear();
  VAL.set(st.code, { t: Date.now(), v }); return v;
}
const byName = u => { const i = BOTS.indexOf(u); return i < 0 ? null : { uid: u, name: NAMES[i] }; };
const someone = not => { let i = RI(0, NB - 1); while (BOT(i) === not) i = RI(0, NB - 1); return { uid: BOT(i), name: NAMES[i] }; };
// 最近の書き込み n 件（返信先・会話の流れを見るため）
const recentOf = (code, n) => query("boards/" + code, "posts", null, { orderBy: [{ field: { fieldPath: "no" }, direction: "DESCENDING" }], limit: n });
// ===== 書きためた雑談 =====
// 新しい雑談は bot-talk ブランチの talk.txt に足していく（main に入れ直さなくても使える）。読めなければ、手元の bots/talk.txt を使う
// 使った会話は bots/talk の u（何番目を使ったかの 0/1 の並び）に残し、二度と使わない。h は人への返信で使った文
const TALK_URL = "https://raw.githubusercontent.com/sterling-indicators/sterling-indicators.github.io/bot-talk/talk.txt";
let TALKS = [], USED = "", SAID = new Set(), talkAt = 0, talks = [];  // talks＝続きを待っている会話。p に残し、次の回が続きを出す
const usedAt = i => USED[i] === "1", SEEN = SAID;
async function loadTalks() {
  if (Date.now() - talkAt < 3600e3) return;
  if (!talkAt) { const d = await get("bots/talk") || {}; USED = d.u || ""; for (const t of d.h || []) SAID.add(t); talks = d.p ? JSON.parse(d.p) : []; }
  const base = fsys.readFileSync(new URL("../bots/talk.txt", import.meta.url), "utf8").trim(); let src = base;
  try { const r = await fetch(TALK_URL); if (r.ok) { const t = (await r.text()).trim(); if (t.startsWith(base)) src = t; else console.log("bot-talk の talk.txt が、手元の続きになっていないので使わない"); } } catch (e) { console.log("bot-talk が読めない（手元のを使う）:", e.message); }
  TALKS = parseTalks(src); talkAt = Date.now(); console.log("雑談", TALKS.length, "本のうち、残り", TALKS.filter((_, i) => !usedAt(i)).length, "本");
}
const saveTalks = () => { put("bots/talk", { u: USED, h: [...SAID].slice(-500), p: JSON.stringify(talks), ts: new Date() }); };
// c の会話を使ったことにして、書き込み先の銘柄と一緒に返す。free＝true なら広場、false なら銘柄、st があればその銘柄に合うもの。keep 本は残す
const forStock = (tag, st) => tag === st.code || tag === "*" || tag === "%" + st.sec;
function takeTalk({ free, st, t = Date.now(), keep = 0 }) {
  const ok = TALKS.map((c, i) => [c, i]).filter(([c, i]) => !usedAt(i) && (free ? c.tag === "free" : c.tag !== "free") && t >= c.from && t < c.to && !(st && !forStock(c.tag, st)));
  if (keep && TALKS.filter((c, i) => !usedAt(i) && (c.tag === "free") === !!free).length <= keep) return null;
  // その銘柄だけの話 → その業種の話 → どこでもの話、の順
  const rank = c => c.tag === "*" ? 2 : c.tag[0] === "%" ? 1 : 0, best = st ? Math.min(...ok.map(([c]) => rank(c))) : 0;
  const x = R(st ? ok.filter(([c]) => rank(c) === best) : ok); if (!x) return null;
  const [c, i] = x; USED = USED.padEnd(i, "0"); USED = USED.slice(0, i) + "1" + USED.slice(i + 1);
  const code = free ? "free" : st ? st.code : c.tag === "*" ? R(P(0.4) ? STOCKS : ALL).code : c.tag[0] === "%" ? R(ALL.filter(s => "%" + s.sec === c.tag)).code : c.tag;
  return { code, turns: c.turns };
}
async function newTalk(o) { await loadTalks(); const c = takeTalk(o); if (c) { saveTalks(); await flush(); } return c; }
// 自分（管理人）の書き込み p への返信を1件。つながる文がないとき・最近使った文しかないときは付けない
function answerMine(p, st, val) {
  return toHuman(p.text, st, val, true).filter(t => !SEEN.has(t)).slice(0, 1).map(text => { SEEN.add(text); saveTalks(); return { ...someone(p.uid), text, r: p.no }; });
}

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
// 過去 hours 時間に count 件くらいの会話（返信・👍👎つき）を作る
async function thread(count, hours, st) {
  const items = [], now = Date.now(), start = now - hours * 3600e3, at = k => new Date(start + (k + Math.random() * 0.8) * (hours * 3600e3 / count));
  while (items.length < count) {
    const c = await newTalk({ free: !st, st, t: +at(items.length) }), who = {}; if (!c) break;
    for (const [i, w] of c.turns.entries()) { who[w.who] = who[w.who] || someone(); items.push({ ...who[w.who], text: w.text, ...(i ? { rk: items.length - 1 } : {}), ts: at(items.length), up: P(0.6) ? RI(0, 30) : 0, down: P(0.2) ? RI(0, 3) : 0 }); }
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

// 架空ユーザー全員のプロフィール（名前・自己紹介・アイコン）を書く
async function putProfiles() {
  for (let i = 0; i < NB; i++) { const bio = R(BIOS), icon = makeIcon(i); put("profiles/" + BOT(i), { name: NAMES[i], bio, ...(icon ? { icon } : {}), ts: new Date() }); if (i % 100 === 99) await flush(); }
  await flush(); console.log("プロフィール", NB, "人");
}
// 前の版で作ったプロフィールに、アイコンなしの人や消えた人がいたら全員分を書き直す（1回だけ。以後は見本の数人を読むだけ）
async function fixProfiles() {
  if (!jpeg) return;
  const probe = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map(BOT), got = await Promise.all(probe.map(b => get("profiles/" + b)));
  if (got.every(p => p && p.name && p.icon)) {
    // 前の版で自己紹介の最後につけていた「（テスト用アカウント）」を消す（1回だけ。名前とアイコンはそのまま）
    const old = "（テスト用アカウント）"; if (!got.some(p => (p.bio || "").includes(old))) return;
    let n = 0; for (let i = NB - 300; i >= 0; i -= 300) {  // 見本の20人は最後に直す（途中で止まっても、次の回が続きを直せる）
      const m = await getMany(BOTS.slice(i, i + 300).map(b => "profiles/" + b));
      for (const k in m) if (m[k] && (m[k].bio || "").includes(old)) { put(k, { ...m[k], bio: m[k].bio.replace(old, "") }); n++; }
      await flush();
    }
    console.log("自己紹介を直した", n, "人"); return;
  }
  console.log("名前かアイコンのない架空ユーザーがいるので、プロフィールを全員分書き直す"); await putProfiles();
}

async function seed() {
  const ME = await me(); console.log("自分:", ME.join(", ") || "（なし）");
  // プロフィール
  await putProfiles();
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
  // 広場：過去6時間に最大60件（同じ話はくり返さない）
  const ps = await postBoard("free", await thread(60, 6, null));
  console.log("広場に", ps.length, "件");
  // 銘柄の掲示板：1銘柄あたり最大12件
  for (const s of STOCKS) { const q = await postBoard(s.code, await thread(RI(6, 12), 24, stockOf(s.code))); console.log(s.code, s.name, "に", q.length, "件"); }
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
  const boards = [{ code: "free", n: few ? RI(3, 8) : RI(10, 20) },
    ...shuffle(STOCKS).slice(0, few ? RI(2, 5) : STOCKS.length).map(s => ({ code: s.code, st: s, n: few ? RI(1, 3) : RI(3, 8) }))];
  // 自分が書いた掲示板は、選ばれていなくても見る（返信と👍をつけるため）
  for (const s of STOCKS) if (!boards.some(b => b.code === s.code)) boards.push({ code: s.code, st: s, n: 0 });
  let np = 0, nv = 0;
  for (const bd of boards) {
    const recent = await query("boards/" + bd.code, "posts", null, { orderBy: [{ field: { fieldPath: "no" }, direction: "DESCENDING" }], limit: 100 });
    const mine = recent.filter(p => ME.includes(p.uid) && now - +p.ts < 7 * 86400e3);
    if (!bd.n && !mine.length) continue;
    const answered = new Set(recent.filter(p => isBot(p.uid) && p.r).map(p => p.r)), items = [];
    const val = await valOf(bd.st);
    // 自分の書き込みに、まだ架空ユーザーの返信がなければ返信する（話がつながるときだけ）
    for (const p of mine) if (!answered.has(p.no)) items.push(...answerMine(p, bd.st, val));
    if (bd.n) { const base = items.length; for (const x of await thread(bd.n, 0.2, bd.st ? stockOf(bd.st.code) : null)) items.push({ ...x, ...(x.rk != null ? { rk: x.rk + base } : {}) }); }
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
      const t = new Date(), l = sendDm(b, m, dmReply(c.last), t);
      put("chats/" + c.id, { members: c.members, last: l.last, lastTs: t, lastBy: b, seen: { ...(c.seen || {}), [b]: t } }); nr++;
    }
    const cand = shuffle(BOTS).slice(0, 20), fol = await getMany(cand.map(b => `follows/${b}_${m}`));
    for (const b of cand.filter(b => !fol[`follows/${b}_${m}`]).slice(0, few ? RI(0, 2) : RI(3, 8))) put(`follows/${b}_${m}`, { from: b, to: m, ts: new Date() });
  }
  await flush(); if (nr) console.log("DMの返事", nr, "件");
}

async function clear() {
  const ME = await me();
  for (const code of (await list("boards")).map(b => b.id)) {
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
  // クイズの成績（参加が始まった週から今週まで）
  for (let t = Date.UTC(2026, 11, 21), w = +qzWeek(); ; t += 7 * 864e5) { const b = new Date(t).toISOString().slice(0, 10).replace(/-/g, ""); if (+b > w) break; for (const i of QZB) del(`quiz/${b}/u/${BOT(i)}`); }
  for (const i of QZB) { del(`quiz/all/u/${BOT(i)}`); del(`quiz/rank/u/${BOT(i)}`); }
  // プロフィール
  for (const b of BOTS) del("profiles/" + b);
  await flush(); console.log("フォロー", fs.size, "件・DM", nc, "件・プロフィール", NB, "人を削除");
}

// 掲示板 code の最近の書き込み（n 番まで）から1件選び、架空ユーザー1〜4人が票を入れる。同じ人が二度入れない・自分の書き込みには入れない
async function voteRecent(code, n) {
  const no = RI(Math.max(1, n - 15), n), pp = `boards/${code}/posts/${no}`, post = await get(pp);
  if (!post) return 0;
  const cand = shuffle(BOTS).slice(0, RI(1, 4)).filter(b => b !== post.uid), have = await getMany(cand.map(b => `${pp}/votes/${b}`));
  let up = 0, down = 0;
  for (const b of cand) { if (have[`${pp}/votes/${b}`]) continue; const v = P(0.9) ? 1 : -1; put(`${pp}/votes/${b}`, { v }); v === 1 ? up++ : down++; }
  if (up) inc(pp, "up", up); if (down) inc(pp, "down", down);
  await flush();
  return up + down;
}

// ===== ローソク足クイズに答える =====
// アプリのクイズと同じ問題を同じ手順で作り（site/index.html の関数をそのまま使う）、番号ごとに決まった考え方で「買い・売り」を答えて、結果どおりに成績を足す。
// 答える前に、その後の値動きは見ない。書き込みは1回（5〜15問）につき2件、1日に約70回
const QZN = 60, QZB = Array.from({ length: QZN }, (_, k) => k * 23 + 5);  // クイズに参加する架空ユーザーの番号
let QZ = null;
function quizFns() {
  if (QZ) return QZ;
  const h = fsys.readFileSync(new URL("../site/index.html", import.meta.url), "utf8"), g = re => { const m = h.match(re); if (!m) throw new Error("クイズの関数が見つからない: " + re); return m[0]; };
  return QZ = new Function([/^const QZ_N = .*$/m, /^function dec\(a\) \{[\s\S]*?\n\}/m, /^const toB = .*$/m, /^function qzMatch\(rows, i\) \{[\s\S]*?\n\}/m, /^const qzMove = .*$/m, /^function qzMake\(code, rows\) \{[\s\S]*?\n\}/m].map(g).join("\n") + "\nreturn { toB, qzMake, T: QZ_N + 24 };")();
}
// 答え方。型どおり・25日線の流れに乗る・直近5日の動きの逆・気分
const QZ_HOW = [q => q.sg, (q, c) => { const a = c.slice(-25).reduce((s, v) => s + v, 0) / 25; return c.at(-1) > a ? 1 : -1; }, (q, c) => c.at(-1) > c.at(-6) ? -1 : 1, () => P(0.5) ? 1 : -1];
const qzWeek = () => { const j = new Date(Date.now() + 9 * 36e5); j.setUTCDate(j.getUTCDate() - (j.getUTCDay() + 6) % 7); return j.toISOString().slice(0, 10).replace(/-/g, ""); };
async function playQuiz(i) {
  const { toB, qzMake, T } = quizFns(), pool = ALL.filter(s => s.mk === "P"), res = [], n = RI(5, 15);
  for (let t = 0; t < 8 && res.length < n; t++) {
    const s = R(pool), r = await fetch(`https://sterling-indicators.github.io/data/d/${s.code}.json`).catch(() => null); if (!r || !r.ok) continue;
    const rows = toB((await r.json())["1d"]).filter(b => b.o > 0 && b.c > 0);
    for (let k = RI(2, 4); k > 0 && res.length < n; k--) {
      const q = qzMake(s.code, rows); if (!q) break;
      const how = QZ_HOW[P(0.8) ? i % 4 : 3], a = how({ sg: q.sg }, q.rows.slice(0, T + 1).map(b => b.c));
      res.push(q.mv > 0 === a > 0 ? 1 : 0);
    }
  }
  if (!res.length) return 0;
  const w = qzWeek(), ps = ["all", w].map(b => `quiz/${b}/u/${BOT(i)}`), have = await getMany(ps);
  for (const p of ps) {
    const d = have[p] || { n: 0, ok: 0, st: 0, best: 0 }; let { n: c, ok, st, best } = d;
    for (const x of res) { c++; ok += x; st = x ? st + 1 : 0; best = Math.max(best, st); }
    const wk = p !== ps[0] ? {} : (d.lw || 0) < +w ? { wk: (d.wk || 0) + 1, lw: +w } : { wk: d.wk, lw: d.lw };
    put(p, { n: c, ok, p: 2 * ok - c, st, best, ts: new Date(), ...wk });
  }
  await flush(); return res.length;
}
// 週の始めなど、今週まだ10人も答えていなければ、12人が続けて答える
async function startQuiz() {
  const a = await query("quiz/" + qzWeek(), "u", null, { limit: 10 }); if (a.length >= 10) return 0;
  let n = 0; for (const i of shuffle(QZB).slice(0, 12)) n += await playQuiz(i); return n;
}

// 前の版の書き込みを、書きためた雑談に書き直す（plaza.mjs の rewrite）。人の書き込みは変えず、何も消さない
// 広場 → 主要銘柄 → ほかの銘柄の順。新しい書き込みに使う分（KEEP 本ずつ）は残し、余っている会話だけを使う。どこまで終わったか（板 at と番号 no）を bots/rewrite に残し、続きは次の回
const FIX_V = 3;  // 書き直しの版。上げると、全部の掲示板を最初からもう一度直す
async function fixOld(maxW, maxR) {
  const KEEP = { free: +(process.env.KEEP_FREE ?? 45), st: +(process.env.KEEP_ST ?? 90) };
  let d = await get("bots/rewrite") || {}; if (d.v !== FIX_V) d = { v: FIX_V, t0: new Date(), at: "free", no: 0 }; if (d.end) return;
  const until = +d.t0, ME = new Set(await me()), codes = ["free", ...new Set([...STOCKS.map(s => s.code), ...ALL.map(s => s.code).sort()])]; let nw = 0, nr = 0, i = Math.max(0, codes.indexOf(d.at)), no = d.no || 0, stop = false;
  for (; i < codes.length && !stop; i += 100) {
    const some = codes.slice(i, i + 100), left = f => TALKS.filter((c, k) => !usedAt(k) && (c.tag === "free") === f).length > (f ? KEEP.free : KEEP.st);
    if (!left(some[0] === "free")) break;  // 余りがなければ、掲示板も読まない
    const have = await getMany(some.map(c => "boards/" + c)); nr += some.length;
    for (const [k, code] of some.entries()) {
      const free = code === "free", st = free ? null : stockOf(code);
      if (nw >= maxW || nr >= maxR || !left(free)) { i += k; stop = true; break; }
      if (have["boards/" + code]) {
        const posts = (await list(`boards/${code}/posts`)).filter(p => p.no); nr += posts.length;
        const next = t => { const c = nw < maxW ? takeTalk({ free, st, t, keep: free ? KEEP.free : KEEP.st }) : null; return c && c.turns; };
        const r = rewrite(posts, isBot, u => ME.has(u), st, next, not => { let a; do a = someone().uid; while (not.includes(a)); return a; }, until, no);
        // 👍👎の数には触らない。文・名前・返信先だけを変える（r が null なら返信先を消す。q は消す）
        saveTalks();
        for (const x of r.out) W.push({ update: { name: nm(`boards/${code}/posts/${x.no}`), fields: encF({ text: x.text, uid: x.uid, name: (byName(x.uid) || {}).name || posts.find(p => p.no === x.no).name, ...(x.r ? { r: x.r } : {}) }) }, updateMask: { fieldPaths: ["text", "uid", "name", "r", "q"] }, currentDocument: { exists: true } });
        nw += r.out.length; no = r.end ? 0 : r.last;
        put("bots/rewrite", { v: FIX_V, t0: d.t0, at: code, no: r.last }); await flush();
        if (!r.end) { i += k; stop = true; break; }
      } else no = 0;
    }
    if (stop) break;
  }
  const end = i >= codes.length; put("bots/rewrite", { v: FIX_V, t0: d.t0, ...(end ? { end: true } : { at: codes[i], no }) }); await flush();
  console.log("古い書き込みを直した", nw, "件", end ? "（全部終わり）" : `（${codes[i]} の ${no} 番まで。続きは次の回）`);
}

// ずっと動かす：3〜5分ごとに、どこかの掲示板に1件書く（書きためた雑談がなければ書かない）。10分ごとに自分の書き込み・DMを見て返事する
// GitHub Actions の1回の実行は6時間までなので、LIVE_MIN 分（既定350分）で終わり、次の実行が引き継ぐ。Firestoreの読み取りは控えめにする
async function live() {
  const ME = await me(), end = Date.now() + (+process.env.LIVE_MIN || 350) * 60e3, done = new Set();
  let lastCheck = 0, np = 0, nr = 0, nv = 0, nq = 0, nextQuiz = 0;
  console.log("live 開始。自分:", ME.join(", "));
  // 自分の登録銘柄（ここに書き込んだら返事が来るように見る）
  const watch = new Set(); for (const m of ME) { const w = await get("watch/" + m); for (const x of (w && w.items) || []) if (x && x.code) watch.add(x.code); }
  // Firestoreの読み取りの無料枠（5万回／日）に余裕を残すため、見るのは広場・主要銘柄・登録銘柄の先頭20件まで、10分ごと
  const checkCodes = [...new Set(["free", ...STOCKS.map(s => s.code), ...[...watch].slice(0, 10)])];
  await loadTalks();
  try { await fixOld(+(process.env.FIX_W ?? 2000), +(process.env.FIX_R ?? 5000)); } catch (e) { W = []; console.log("古い書き込みを直すところでエラー（続ける）:", e.message); }
  const pickBoard = () => { const x = Math.random(); return x < 0.3 ? "free" : x < 0.5 ? R(STOCKS).code : x < 0.6 && watch.size ? R([...watch]) : R(ALL).code; };
  while (Date.now() < end) {
    try {
      // 書く（夜中の1〜6時はゆっくり）
      for (let rep = 1; rep > 0; rep--) {
      const due = talks.filter(c => c.due <= Date.now()), go = due.length && (talks.length > 10 || P(0.65)) ? R(due) : null;
      if (!go) await loadTalks();
      let c = go, code = go ? go.code : pickBoard();
      // 人の書き込みを見に行くのは4割、残りは雑談を1本出す。話に合わせて板が決まる
      if (!go && P(0.6)) { const free = P(0.35), x = await newTalk({ free }) || await newTalk({ free: !free }); if (x) { c = { ...x, i: 0, no: null, who: {} }; code = x.code; } }
      const st = code === "free" ? null : stockOf(code), cnt = await get("boards/" + code), n = cnt ? cnt.n || 0 : 0;
      let it = null;
      // 本物の人の書き込みに、まだ返信がなければ、答えられる質問やあいさつにだけ返す（自分＝管理人の分は、下の1時間ごとの見回りで返す）
      if (!c && n && P(code === "free" ? 0.4 : 1)) {
        const recent = await recentOf(code, 8), h = recent.find(p => !isBot(p.uid) && !ME.includes(p.uid) && !p.r && !recent.some(x => x.r === p.no));
        const a = h && toHuman(h.text, st, await valOf(st)).find(t => !SEEN.has(t)); if (a) { SEEN.add(a); saveTalks(); it = { ...someone(h.uid), text: a, r: h.no }; }
      }
      if (!it) {
        if (!c) { const x = await newTalk({ free: !st, st }); if (x) c = { ...x, i: 0, no: null, who: {} }; }
        if (c) { const w = c.turns[c.i]; if (!c.who[w.who]) { let a; do a = someone(); while (Object.values(c.who).some(b => b.uid === a.uid)); c.who[w.who] = a; } it = { ...c.who[w.who], text: w.text, ...(c.no ? { r: c.no } : {}) }; }
      } else c = null;
      if (it) {
        const [d] = await postBoard(code, [it]); np++;
        if (c) { c.no = d.no; c.i++; c.due = Date.now() + (process.env.TICK_MS ? 0 : RI(5, 40) * 60e3); talks = talks.filter(x => x !== c); if (c.i < c.turns.length) talks.push(c); saveTalks(); await flush(); }
      }
      // 同じ掲示板の最近の書き込み（本物の人の分も）に、ほかの架空ユーザーが👍（たまに👎）をつける
      // live では書くだけで票を入れていなかったので、新しい書き込みがずっと0のままだった。1回に読むのは数件だけ
      if (n > 0 && P(0.7)) nv += await voteRecent(code, it ? n + 1 : n);
      }
      // クイズに答える（約20分ごとに1人）。クイズだけ失敗しても、書き込みは続ける
      if (Date.now() >= nextQuiz) {
        nextQuiz = Date.now() + RI(15, 25) * 60e3;
        try { nq += await startQuiz() || await playQuiz(R(QZB)); } catch (e) { console.log("クイズのエラー（続ける）:", e.message); }
      }
      // 自分の書き込みとDMを見る（1時間ごと。1回で20件以上のクエリを使うので、20分ごとだと1日1,500件以上読んでいた）
      if (Date.now() - lastCheck > (process.env.TICK_MS ? 0 : 60 * 60e3)) {
        lastCheck = Date.now();
        for (const c of checkCodes) {
          const mine = (await query("boards/" + c, "posts", F("uid", "IN", ME.slice(0, 30)), { limit: 30 })).filter(p => Date.now() - +p.ts < 2 * 86400e3 && !done.has(c + "/" + p.no));
          for (const p of mine) {
            done.add(c + "/" + p.no);
            if ((await query("boards/" + c, "posts", F("r", "EQUAL", p.no), { limit: 1 })).length) continue;  // もう返事がある
            const s2 = c === "free" ? null : stockOf(c), items = answerMine(p, s2, await valOf(s2)); if (!items.length) continue;
            nr += (await postBoard(c, items)).length;
            for (const b of shuffle(BOTS).slice(0, RI(2, 10))) { const v = P(0.85) ? 1 : -1; put(`boards/${c}/posts/${p.id}/votes/${b}`, { v }); inc(`boards/${c}/posts/${p.id}`, v === 1 ? "up" : "down", 1); }
            await flush();
          }
        }
        for (const m of ME) for (const c of await query(null, "chats", F("members", "ARRAY_CONTAINS", m))) {
          const b = (c.members || []).find(x => x !== m); if (!isBot(b) || c.lastBy !== m) continue;
          const t = new Date(), l = sendDm(b, m, dmReply(c.last), t);
          put("chats/" + c.id, { members: c.members, last: l.last, lastTs: t, lastBy: b, seen: { ...(c.seen || {}), [b]: t } }); nr++;
        }
        // たまにフォロワーが増える
        if (P(0.3)) for (const m of ME) { const b = R(BOTS); if (!await get(`follows/${b}_${m}`)) put(`follows/${b}_${m}`, { from: b, to: m, ts: new Date() }); }
        await flush();
        console.log(new Date().toISOString(), "書き込み", np, "件・返事", nr, "件・👍👎", nv, "件・クイズ", nq, "問");
      }
    } catch (e) { console.log("エラー（続ける）:", e.message); }
    const h = (new Date().getUTCHours() + 9) % 24, slow = h >= 2 && h < 6 ? 2 : 1;
    await new Promise(ok => setTimeout(ok, process.env.TICK_MS ? +process.env.TICK_MS : RI(180, 300) * 1000 * slow));
  }
  console.log("live 終了。書き込み", np, "件・返事", nr, "件・👍👎", nv, "件");
}

if (MODE === "seed") await seed();
else if (MODE === "clear") await clear();
else if (MODE === "quiz") console.log("クイズ", await startQuiz() || await playQuiz(R(QZB)), "問");
else if (!await get("profiles/" + BOT(0))) { console.log("架空ユーザーがまだいないので seed から"); await seed(); if (MODE === "live") await live(); }
else if (MODE === "live") { await fixProfiles(); await live(); }
else { await fixProfiles(); await more(); }
