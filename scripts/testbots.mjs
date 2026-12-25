// テスト用の架空ユーザー（1500人）で、広場と銘柄の掲示板の書き込み・返信・引用・👍👎・フォロー・DM・クイズの成績を本番のFirestoreに入れる／消す
// 文面は下の定型文の組み合わせ（AIは使わない）。架空ユーザーの uid は番号から決まる英数字28文字
//   node scripts/testbots.mjs seed   … 架空ユーザーを作って、書き込み・フォロー・DMをまとめて入れる
//   node scripts/testbots.mjs more   … 書き込みを少し足し、自分（ME）の書き込みやDMに架空ユーザーが返事する
//   node scripts/testbots.mjs live   … ずっと動かす（3〜5分ごとに1件書き込みと、最近の書き込みへの👍👎、20分ごとに自分の書き込みやDMに返事）。LIVE_MIN 分で終わる
// Firestoreの無料枠（1日 読み取り5万・書き込み2万）は本物の利用者と共有。架空ユーザーは1日 書き込み約2,100・読み取り約5,000に抑える（liveの👍👎で 書き込み約600・読み取り約900）
//   node scripts/testbots.mjs quiz   … クイズに1回だけ答える（live の中でも約20分ごとに1人が答える。1日 書き込み約150・読み取り約150）
//   node scripts/testbots.mjs clear  … 架空ユーザーに関するものを全部消す（自分の書き込みについた架空ユーザーの👍👎も戻す）
// 必要なもの：環境変数 FIREBASE_SA（サービスアカウントのJSON）。ME（自分のuid、カンマ区切りで複数可）がなければ admins の全員を「自分」とする
import crypto from "node:crypto";
import fsys from "node:fs";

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
// ===== 噛み合う返信（AIは使わない）=====
// 返信先の書き込みを読んで、話題（キーワード）と「質問かどうか」で返し文を選ぶ。どれにも当たらなければ今までの相づち
// 並びは上から優先。q＝質問への答え、c＝感想・報告へのコメント。{n} は銘柄名
const TOPICS = [
  { k: /RSI/, q: ["今は50くらいで真ん中あたりでしたよ", "70は超えてなかったと思います", "30近くまで下がってました", "日足だと60前後でした", "このアプリの指標の欄に出てますよ"], c: ["RSIは70・30より、50を上か下かで見てます", "RSIだけだとだましが多いのでMACDと合わせて見てます", "RSI、自分は期間を9にしてます", "週足のRSIも見ると落ち着きますよ"] },
  { k: /MACD|シグナル/, q: ["まだ交差してなかったと思います", "ヒストグラムは縮んできてました", "0の線の下での交差でした"], c: ["MACDは0の線より上か下かも大事ですよね", "交差の前にヒストグラムが縮むのを見てます", "だましを減らすなら週足のMACDも見るといいですよ", "MACDは遅れて出るので、確認用に使ってます"] },
  { k: /ボリンジャー|σ|バンド/, q: ["自分は+2σにタッチで利確の目安にしてます", "バンドが広がり始めたら動く合図と見てます", "±2σの中に9割くらい収まると言われてますね"], c: ["バンドウォークになると上で張り付きますよね", "スクイーズのあとは大きく動くことが多い気がします", "上のほう歩いてるときは逆張りしないようにしてます"] },
  { k: /移動平均|25日線|5日|75日|ゴールデン|デッド/, q: ["自分も5日と25日です", "25日と75日も見てます", "長期なら200日線も見ますね"], c: ["25日線が上向きかどうかでだいぶ印象変わりますね", "25日線で跳ね返されること多いですね", "ゴールデンクロスのあと、押し目を待ってます", "移動平均線の向きのほうを重視してます"] },
  { k: /一目|雲|転換線|基準線/, q: ["雲の上か下かだけまず見てます", "転換線と基準線の交差から見ると分かりやすいですよ", "遅行スパンは後回しでいいと思います"], c: ["雲が薄いところは抜けやすいって言いますね", "三役好転なんてめったに出ないですよね", "一目は週足で見ると分かりやすいです"] },
  { k: /ストキャス/, q: ["自分はデフォルトのままです", "スローの方を見てます"], c: ["ストキャスは動きが速いので目安くらいにしてます", "ストキャスは横ばいの相場で効きますね"] },
  { k: /出来高.*(少な|減)/, c: ["今日は閑散としてましたね", "出来高少ないと動きにくいですよね", "みんな様子見なんですかね"] },
  { k: /出来高/, q: ["平均の倍くらい出てました", "ニュースが出てから増えてましたね"], c: ["出来高をともなって上がると本物っぽいですよね", "出来高が少ないと値動きも信用しにくいですね", "出来高増えてましたね、何かあったのかな", "急に出来高増えると気になりますよね"] },
  { k: /決算/, q: ["来月の中旬だったと思います", "会社のIRページに予定が出てますよ", "このアプリの決算の欄に日付出てますよ", "たしか月末あたりです"], c: ["決算前はポジション軽くしてます", "決算またぎは怖いですよね", "決算の数字より、来期の見通しで動きますよね", "決算シーズンはほんとそわそわします"] },
  { k: /配当|優待/, q: ["3月と9月だったはずです", "年1回だったと思います", "権利付き最終日は公式サイトで確認しました"], c: ["配当目当てで長く持ってます", "権利落ちの日は下がりやすいですよね", "配当は利回りより、続けて出してるかを見てます"] },
  { k: /52週|高値|安値/, q: ["このアプリの52週の欄に出てますよ", "去年の夏ごろが高値だったはず"], c: ["高値更新すると上に重しがないので軽いですよね", "安値圏はなかなか手が出せないです", "高値圏はつい慎重になります"] },
  { k: /為替|円安|円高|ドル/, q: ["輸出が多いので円安はプラスだと思います", "決算資料に為替の想定レートが載ってますよ"], c: ["為替で動く日は個別の材料が効かないですね", "円安のときは強いですよね", "夜はドル円も気にしてます"] },
  { k: /ニュース|材料|IR/, q: ["IRのページに出てましたよ", "開示の欄に今日の分出てます"], c: ["ニュース見ました、反応うすかったですね", "材料出たあとの値動きが気になります", "IRは毎日チェックしてます"] },
  { k: /週足|日足|分足/, c: ["週足で見ると落ち着きますよね", "分足ばかり見てると疲れますね笑", "日足と週足で向きが違うと迷います", "自分は週足で方向を決めて日足でタイミング見てます"] },
  { k: /損切り|ルール/, c: ["自分は-5%で機械的に切ってます", "損切りできるようになってから成績安定しました", "ルール決めても守るのが一番むずかしいですよね", "わかります、ずるずる持っちゃうんですよね"] },
  { k: /初心者|本|はじめ|勉強/, q: ["最初は移動平均線とRSIだけで十分だと思います", "チャートの本は1冊読めば十分でした", "少額で実際にやってみるのが一番でした"], c: ["最初はみんなそうですよ", "自分もまだ勉強中です", "ゆっくりいきましょう"] },
  { k: /バラバラ|読めない|わからな|迷/, c: ["指標がそろうまで待つのもありですよね", "そういうときは様子見してます", "わかります、迷う日はおとなしくしてます", "週足で見ると方向が分かりやすいかもです"] },
  { k: /眠れ|寝る|夜ふかし/, c: ["わかります、つい見ちゃいますよね", "寝る前はスマホ置くようにしてます笑", "夜ふかしになりがちです"] },
  { k: /英語/, c: ["設定から切り替えられるんですね", "英語表示、知らなかったです"] },
  { k: /通知/, c: ["通知、便利ですよね", "自分は52週高値の通知だけオンにしてます", "通知多すぎると疲れるので絞ってます"] },
  { k: /スクリーニング/, c: ["スクリーニングで知らない銘柄見つかるの楽しいです", "買い優勢で絞って見てます", "スクリーニングいいですよね"] },
  { k: /アメリカ|米国|NY|夜/, c: ["夜はナスダック見てから寝ます", "米国株の動きで翌朝が読めたりしますね", "夜ふかしになりがちです笑"] },
  { k: /おはよう/, c: ["おはようございます！", "おはようございます、今日もよろしくです", "おはようございます☕"] },
  { k: /こんばんは|おつかれ|金曜|月曜|週末/, c: ["おつかれさまです！", "こんばんは〜", "今週もおつかれさまでした", "週末はゆっくりしましょう"] },
  { k: /寒|雨/, c: ["寒いですね、あったかくしてください", "こっちも雨です", "風邪ひかないようにしてください"] },
  { k: /引け/, c: ["引けにかけて動きましたね", "大引け前にまとまった注文入ってましたね", "最後にちょっと戻しましたね"] },
  { k: /寄り/, c: ["寄りから動いてましたね", "寄り天っぽかったですね", "朝いちばんは見てられなかったです"] },
  { k: /静か/, c: ["今日はほんとに静かでしたね", "嵐の前の静けさだったりして", "動かない日もありますよね"] },
  { k: /ギザギザ|動いて|上がって|下がって/, c: ["今日は上下に振られましたね", "地合いに引っぱられてる感じですね", "分足だと忙しかったですね"] },
];
// 質問っぽいか
const isQ = t => /[？?]|ますか|でしたっけ|ですか|人いますか|どう使って/.test(t || "");
// 返信先が「質問への答え」や返信なら、お礼や相づちで返す
const THANKS = ["ありがとうございます！", "なるほど、ありがとうございます", "助かります🙏", "参考にします！", "そうなんですね、ありがとうございます"];
function answer(text, s) {
  const t = String(text || ""), nm = s ? s.name : "";
  if (!t) return (s ? R(SREPLY) : R(REPLY)) + R(RE);
  const hit = TOPICS.filter(x => x.k.test(t));
  if (hit.length) {
    const x = hit[0], q = isQ(t);
    const pool = q && x.q ? x.q : x.c;
    return R(pool).replace("{n}", nm) + R(RE);
  }
  if (isQ(t)) return R(["自分も気になってました", "自分もわからないです…", "詳しい人いないかな", "公式サイトに出てたと思います"]) + R(RE);
  return R(s ? ["たしかに", "自分も見てました", "わかります", "ですね〜", "様子見してます", "自分はまだ見てるだけです", "同じこと思ってました"]
    : ["わかります", "それな", "たしかに", "なるほど", "同じくです", "わかる、つい見ちゃう", "いいですね👍", "ほんとそれです"]) + R(RE);
}
// 自分の書き込みへの返信に、さらに元の人（架空ユーザー）が返す
const thanksFor = () => R(THANKS);
const say = () => (P(0.3) ? R(TOPIC) + "。" : "") + R(BODY) + R(END);
// 銘柄の掲示板。codes.txt の主要銘柄に書く。売買をすすめる言い方はしない（様子・感想・質問だけ）
const STOCKS = fsys.readFileSync(new URL("../codes.txt", import.meta.url), "utf8").split("\n").map(l => l.match(/^\s*([0-9][0-9A-Z]{3})\s*#\s*(.+?)\s*$/)).filter(Boolean).map(m => ({ code: m[1], name: m[2] }));
const SBODY = ["{n}、今日は出来高多めですね", "{n}の決算発表っていつでしたっけ", "{n}、25日線に近づいてきた", "{n}はずっとウォッチしてます", "{n}の判定、中立に変わってた", "{n}の配当って何月でしたっけ",
  "{n}、ニュース出てましたね", "{n}の週足、きれいな形してる", "{n}のRSI、今どのくらいですか", "{n}、今日は静かでしたね", "{n}のチャート、ボリンジャーの上のほう歩いてる", "{n}は長い目で見てます",
  "{n}、寄り付きから動いてましたね", "{n}の掲示板はじめて書き込みます", "{n}、52週高値どのへんでしたっけ", "{n}、MACDがシグナルに近づいてる", "{n}の出来高、平均よりだいぶ少ない", "{n}、為替の影響どのくらいあるんでしょう",
  "同業の中で{n}がいちばん気になってる", "{n}の分足、今日はギザギザ", "{n}、指標がバラバラで読めない", "{n}、引けにかけて動いた"];
const SREPLY = ["たしかに", "自分も見てました", "決算はたしか来月だったはず", "様子見してます", "出来高は増えてましたね", "週足で見ると落ち着いて見えます", "ニュース見ました", "参考になります", "わかります", "ですね〜", "配当月は公式サイトで確認しました", "自分はまだ見てるだけです"];
// 全銘柄（site/stocks.json：日本株・米国株・ETFなど）。掲示板のIDに使える形のものだけ
const ALL = JSON.parse(fsys.readFileSync(new URL("../site/stocks.json", import.meta.url), "utf8")).map(x => ({ code: x[0], name: String(x[1] || x[0]).slice(0, 30), mk: x[2] }))
  .filter(x => /^([0-9][0-9A-Z]{3}|[A-Z][A-Z.]{0,5})$/.test(x.code));
const stockOf = code => STOCKS.find(s => s.code === code) || ALL.find(s => s.code === code);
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
    if (k > 3 && P(0.4)) {
      it.rk = RI(Math.max(0, k - 12), k - 1); const tg = items[it.rk];
      // 返信へは、元の書き込みの人がお礼を言うことがある
      if (tg.rk != null && P(0.5)) { const o = items[tg.rk]; it.uid = o.uid; it.name = o.name; it.text = thanksFor(); } else it.text = reply(tg.text);
    }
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
  // 広場：過去6時間に150件
  const ps = await postBoard("free", thread(150, 6, say, t => answer(t, null)));
  console.log("広場に", ps.length, "件");
  // 銘柄の掲示板：1銘柄あたり15〜35件
  for (const s of STOCKS) { const q = await postBoard(s.code, thread(RI(15, 35), 24, () => sayStock(s), t => answer(t, s))); console.log(s.code, s.name, "に", q.length, "件"); }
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
  const boards = [{ code: "free", text: say, reply: t => answer(t, null), n: few ? RI(3, 8) : RI(10, 20) },
    ...shuffle(STOCKS).slice(0, few ? RI(2, 5) : STOCKS.length).map(s => ({ code: s.code, text: () => sayStock(s), reply: t => answer(t, s), n: few ? RI(1, 3) : RI(3, 8) }))];
  // 自分が書いた掲示板は、選ばれていなくても見る（返信と👍をつけるため）
  for (const s of STOCKS) if (!boards.some(b => b.code === s.code)) boards.push({ code: s.code, text: () => sayStock(s), reply: t => answer(t, s), n: 0 });
  let np = 0, nv = 0;
  for (const bd of boards) {
    const recent = await query("boards/" + bd.code, "posts", null, { orderBy: [{ field: { fieldPath: "no" }, direction: "DESCENDING" }], limit: 100 });
    const mine = recent.filter(p => ME.includes(p.uid) && now - +p.ts < 7 * 86400e3);
    if (!bd.n && !mine.length) continue;
    const answered = new Set(recent.filter(p => isBot(p.uid) && p.r).map(p => p.r)), items = [];
    // 自分の書き込みに、まだ架空ユーザーの返信がなければ1〜3人が返信する
    for (const p of mine) if (!answered.has(p.no)) for (let k = RI(1, 3); k > 0; k--) { const i = RI(0, NB - 1); items.push({ uid: BOT(i), name: NAMES[i], text: bd.reply(p.text), r: p.no }); }
    for (let k = bd.n; k > 0; k--) {
      const i = RI(0, NB - 1), tgt = recent.length && P(0.35) ? R(recent.slice(0, 30)) : null;
      items.push(tgt ? { uid: BOT(i), name: NAMES[i], text: bd.reply(tgt.text), r: tgt.no } : { uid: BOT(i), name: NAMES[i], text: bd.text(), up: P(0.4) ? RI(0, 4) : 0 });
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

// まだ書き込みが少ない銘柄の掲示板に、2〜3件ずつ入れる（1回 max 銘柄まで。Firestoreの無料枠を食いつぶさないよう少しずつ）
// 順番：プライム → スタンダード → グロース → 米国株 → その他（ETFなど）
async function backfill(max) {
  const order = ["P", "S", "G", "U"], grp = k => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
  const cand = shuffle(ALL).sort((a, b) => grp(a.mk) - grp(b.mk));
  let filled = 0, posts = 0;
  // 1回に見るのは600銘柄まで（全部見ると1回で6,000件以上読むため）
  for (let i = 0; i < Math.min(cand.length, 600) && filled < max; i += 300) {
    const chunk = cand.slice(i, i + 300), have = await getMany(chunk.map(s => "boards/" + s.code));
    for (const s of chunk) {
      if (filled >= max) break;
      const c = have["boards/" + s.code]; if (c && c.n >= 2) continue;
      posts += (await postBoard(s.code, thread(RI(2, 3), 48, () => sayStock(s), t => answer(t, s)))).length; filled++;
    }
  }
  console.log("書き込みの少ない銘柄", filled, "件に", posts, "件");
  return filled;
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

// ずっと動かす：1〜3分ごとに、どこかの掲示板に1〜2件書く。10分ごとに自分の書き込み・DMを見て返事する
// GitHub Actions の1回の実行は6時間までなので、LIVE_MIN 分（既定350分）で終わり、次の実行が引き継ぐ。Firestoreの読み取りは控えめにする
async function live() {
  const ME = await me(), end = Date.now() + (+process.env.LIVE_MIN || 350) * 60e3, done = new Set();
  let lastCheck = 0, np = 0, nr = 0, nv = 0, nq = 0, nextQuiz = 0;
  console.log("live 開始。自分:", ME.join(", "));
  // 自分の登録銘柄（ここに書き込んだら返事が来るように見る）
  const watch = new Set(); for (const m of ME) { const w = await get("watch/" + m); for (const x of (w && w.items) || []) if (x && x.code) watch.add(x.code); }
  // Firestoreの読み取りの無料枠（5万回／日）に余裕を残すため、見るのは広場・主要銘柄・登録銘柄の先頭20件まで、10分ごと
  const checkCodes = [...new Set(["free", ...STOCKS.map(s => s.code), ...[...watch].slice(0, 10)])];
  await backfill(+(process.env.BACKFILL ?? 60));
  const pickBoard = () => { const x = Math.random(); return x < 0.3 ? "free" : x < 0.5 ? R(STOCKS).code : x < 0.6 && watch.size ? R([...watch]) : R(ALL).code; };
  while (Date.now() < end) {
    try {
      // 書く（夜中の1〜6時はゆっくり）
      for (let rep = 1; rep > 0; rep--) {
      const code = pickBoard(), st = code === "free" ? null : stockOf(code), cnt = await get("boards/" + code), n = cnt ? cnt.n || 0 : 0, i = RI(0, NB - 1);
      // 返信するときは返信先を1件だけ読んで、内容に合う返し文を選ぶ（読み取り +1）
      let it;
      if (n > 3 && P(0.35)) {
        const r = RI(Math.max(1, n - 15), n), tg = await get(`boards/${code}/posts/${r}`);
        it = { uid: BOT(i), name: NAMES[i], text: answer(tg && tg.text, st), r };
      } else it = { uid: BOT(i), name: NAMES[i], text: st ? sayStock(st) : say() };
      np += (await postBoard(code, [it])).length;
      // 同じ掲示板の最近の書き込み（本物の人の分も）に、ほかの架空ユーザーが👍（たまに👎）をつける
      // live では書くだけで票を入れていなかったので、新しい書き込みがずっと0のままだった。1回に読むのは数件だけ
      if (n > 0 && P(0.7)) nv += await voteRecent(code, n + 1);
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
            const s2 = c === "free" ? null : stockOf(c), items = [];
            for (let k = RI(1, 3); k > 0; k--) { const j = RI(0, NB - 1); items.push({ uid: BOT(j), name: NAMES[j], text: answer(p.text, s2), r: p.no }); }
            nr += (await postBoard(c, items)).length;
            for (const b of shuffle(BOTS).slice(0, RI(2, 10))) { const v = P(0.85) ? 1 : -1; put(`boards/${c}/posts/${p.id}/votes/${b}`, { v }); inc(`boards/${c}/posts/${p.id}`, v === 1 ? "up" : "down", 1); }
            await flush();
          }
        }
        for (const m of ME) for (const c of await query(null, "chats", F("members", "ARRAY_CONTAINS", m))) {
          const b = (c.members || []).find(x => x !== m); if (!isBot(b) || c.lastBy !== m) continue;
          const t = new Date(), l = sendDm(b, m, R(DM_TALK), t);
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
