// 広場・銘柄の掲示板で、架空ユーザー（bot）が話す中身。AIは使わない。testbots.mjs から使う
// 話の中身は bots/talk.txt に書きためた雑談。1つの会話は1回しか使わず、なくなったら新しいのが足されるまで黙る（使い回さない）。
// 書いてはいけないこと：botの売買や損益の作り話（「買った」「儲かった」）、売り買いのすすめ、この先の予想、確かめていない出来事や数字。足したら node scripts/talkcheck.mjs で確かめる

// ===== 人の書き込みへの返信 =====
// 上から順に見て、最初に当たった話題の文を使う。q＝質問のときだけ、c＝質問でないときだけ。当たらなければ返信しない
const PEOPLE = [
  // 管理人のお知らせ（adm＝管理人の書き込みにだけ使う）
  { adm: true, k: /(追加|公開|リリース|対応|更新|改善|実装|できるように).*(しました|なりました)/, c: ["お知らせありがとうございます！", "新しくなったんですね。お知らせありがとうございます", "更新ありがとうございます！"] },
  { adm: true, k: /(直し|修正し)ました/, c: ["修正ありがとうございます", "直ったんですね。お知らせありがとうございます"] },
  // 損をした・つらいという話や、売り買いの相談には、botは口を出さない
  { k: /死|つらい|辛い|しんどい|助けて|借金|破産|大損|損した|含み損|退場|病気|亡く/ },
  // 不具合や要望は、運営が読むもの。botは口を出さない
  { k: /バグ|不具合|おかしい|消え|できない|できません|できなく|動かない|動きません|重い|遅い|エラー|直して|ほしい|欲しい|要望|なぜ|なんで/ },
  { k: /(買|売)(う|い|っ|え|る|り|れ).*(べき|いい|良い|どう|おすすめ|時|ですか|ますか|かな)|おすすめ.*銘柄|銘柄.*おすすめ|上がりますか|下がりますか|上がるかな|下がるかな/ },
  { k: /はじめまして|初めまして|初めて書|はじめて書/, c: ["はじめまして。よろしくお願いします", "ようこそ。よろしくお願いします"] },
  { k: /^.{0,6}おはよう/, c: ["おはようございます！", "おはようございます。今日もよろしくお願いします"] },
  { k: /^.{0,6}こんにち[はわ]/, c: ["こんにちは！", "こんにちは。よろしくお願いします"] },
  { k: /^.{0,6}こんばん[はわ]/, c: ["こんばんは！", "こんばんは。よろしくお願いします"] },
  { k: /おつかれ|お疲れ/, c: ["おつかれさまです！", "おつかれさまです。ゆっくり休んでください"] },
  { k: /RSI/i, v: ["{d}の終値で、{n}のRSIは{rsi}です"], q: ["RSIは、70以上が買われすぎ、30以下が売られすぎの目安です"] },
  { k: /MACD/i, q: ["MACDは、シグナルとの交差と、0の線より上か下かを見るのが基本です"] },
  { k: /ボリンジャー/, q: ["ボリンジャーバンドは、値動きがふだんの幅に収まっているかを見る線です"] },
  { k: /移動平均|25日線|75日線|ゴールデンクロス|デッドクロス/, v: ["{d}の終値で、{n}の25日線からの離れは{d25}%です"], q: ["移動平均線は、線の向きと、株価が線の上か下かを見るのが基本です"] },
  { k: /一目均衡|雲の(上|下|中)/, q: ["一目均衡表は、まず株価が雲の上か下かを見ると分かりやすいです"] },
  { k: /ストキャス/, q: ["ストキャスティクスは、80以上が買われすぎ、20以下が売られすぎの目安です"] },
  { k: /出来高/, v: ["{d}の{n}の出来高は、25日平均の{vr}倍です"], q: ["出来高は、25日平均と比べると、多いか少ないかが分かりやすいです"] },
  { k: /52週|年初来高値/, v: ["{n}の52週高値は、日足で見ると{hp}です"], q: ["52週高値は、このアプリの指標の一覧で確かめられます"] },
  { from: "2026-12-24", k: /ローソク足/, q: ["ローソク足は、実体の長さとヒゲの向きから見ると分かりやすいです"] },
  { from: "2026-12-18", k: /決算/, q: ["決算発表日は銘柄のページに出ます。会社の公式サイトでも確かめておくと確実です"] },
  { k: /配当|優待/, q: ["配当や優待の予定は、会社の公式サイトで確かめるのが確実です"] },
  { k: /円安|円高|為替/, q: ["海外で多く売る会社には円安が追い風、輸入が多い会社には負担になりやすいです"] },
  { from: "2026-12-24", k: /クイズ/, q: ["クイズは、下のタブの「ローソク足」から遊べます"] },
  { from: "2026-12-29", k: /着せ替え/, q: ["着せ替えは、設定の画面から選べます"] },
  { k: /週足|日足/, q: ["先に週足で大きな流れを見て、そのあと日足を見ると整理しやすいです"] },
];
export const isQ = t => /[？?]|ますか|でしたっけ|ですか|でしょうか|教えて|(どう|どこ|いつ|なに|何|どれ)[^。！!]{0,12}(かな|の)$/.test(t || "");


const pick = a => a[Math.floor(Math.random() * a.length)];
const shuf = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(x => x[1]);
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const r1 = x => +x.toFixed(1), pct = x => (r1(x) > 0 ? "+" : "") + (r1(x) || 0) + "%", ab = x => Math.abs(r1(x)) + "%";
const DAY = 864e5, OPEN = 7.25 * 36e5;  // 足の時刻は取引の始まり。日本も米国も6時間半で終わる

// 人の書き込みへの返信の文（使える文を全部、順番を混ぜて）。つながる文がなければ空
export function toHuman(text, st, val, adm = false, now = Date.now()) {
  const t = String(text || "").normalize("NFKC"), x = PEOPLE.find(p => (adm || !p.adm) && p.k.test(t));
  if (!x || t.length > 80 || (x.from && +now < Date.parse(x.from + "T00:00:00+09:00"))) return [];  // 長い話は、一部の言葉だけ見て返すとずれるので返さない
  const v = st ? { ...val, n: st.name } : {}, q = isQ(t);
  const fill = s => { const ks = [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]); return ks.some(k => v[k] == null) ? null : s.replace(/\{(\w+)\}/g, (_, k) => k === "d25" ? (v[k] > 0 ? "+" : "") + v[k] : v[k]); };
  // 銘柄の掲示板で数字を聞かれたら、数字で答える
  if (q && st && x.v) { const a = x.v.map(fill).filter(Boolean); if (a.length) return a; }
  return shuf((q ? x.q : x.c) || []);
}

// 1銘柄の日足（古い順の { t, o, h, l, c, v }）。i は何番目の日か
export class Stock {
  constructor(st, rows) {
    this.st = st; this.n = st.name; this.sec = st.sec || ""; this.us = st.mk === "U"; this.b = rows; this.C = rows.map(r => r.c);
    const C = this.C; let u = 0, d = 0; this.rsi = C.map(() => NaN);
    for (let i = 1; i < C.length; i++) { const x = C[i] - C[i - 1], a = Math.max(x, 0), b = Math.max(-x, 0); if (i <= 14) { u += a / 14; d += b / 14; } else { u = (u * 13 + a) / 14; d = (d * 13 + b) / 14; } if (i >= 14) this.rsi[i] = d > 0 ? 100 - 100 / (1 + u / d) : 100; }
  }
  // 時刻 t までに取引が終わった、いちばん新しい日
  last(t) { let i = this.b.length - 1; while (i >= 0 && this.b[i].t * 1000 + OPEN > t) i--; return i; }
  at(i, now = i) { const f = k => new Date(this.b[k].t * 1000 + 9 * 36e5), a = f(i); return (a.getUTCFullYear() !== f(now).getUTCFullYear() ? a.getUTCFullYear() + "年" : "") + `${a.getUTCMonth() + 1}/${a.getUTCDate()}`; }
  chg(i, k = 1) { return (this.C[i] / this.C[i - k] - 1) * 100; }
  ma(i, n) { return mean(this.C.slice(i - n + 1, i + 1)); }
  dev(i, n) { return (this.C[i] / this.ma(i, n) - 1) * 100; }
  vr(i) { const a = mean(this.b.slice(i - 25, i).map(r => r.v)); return a > 0 ? r1(this.b[i].v / a) : 0; }
  yen(x) { return this.us ? x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "ドル" : x.toLocaleString("en-US", { maximumFractionDigits: 1 }) + "円"; }
  back(i, ok) { for (let j = i - 1; j > 0; j--) if (ok(j)) return j; return -1; }  // さかのぼって最初に当てはまる日
  year(i) { return Math.max(1, i - 244); }
}

// ===== 雑談（bots/talk.txt）=====
// 1かたまり＝1つの会話。「#板」の行から下が、その板の会話になる。板：free＝広場、*＝どの銘柄でも、%業種＝その業種の銘柄、それ以外＝証券コード。後ろに「年-月-日..年-月-日」があれば、その期間の書き込みにだけ使う
// 行の頭の A・B・C は話す人。ファイルは下に足すだけにする（何番目かで「使った」印を付けるので、途中を消したり入れ替えたりしない）
export function parseTalks(src) {
  let tag = "free", from = 0, to = Infinity; const out = [];
  for (const b of String(src).trim().split(/\n\s*\n/)) {
    const turns = [];
    for (const l of b.split("\n")) {
      const h = l.match(/^#(\S+)(?:\s+(\S+)\.\.(\S+))?/), m = l.match(/^([A-F]) (.+)$/);
      if (h) { tag = h[1]; from = h[2] ? Date.parse(h[2] + "T00:00:00+09:00") : 0; to = h[3] ? Date.parse(h[3] + "T24:00:00+09:00") : Infinity; }
      else if (m) turns.push({ who: m[1].charCodeAt(0) - 65, text: m[2].trim() });
    }
    if (turns.length) out.push({ tag, from, to, turns });
  }
  return out;
}
// 文や型の重なりを見つける。記号と数字を除いて、続けて NG 文字が前のどこかの文と同じなら重なりとする（数字や記号だけを変えた文も見つかる）
const NG = 9, bare = t => t.normalize("NFKC").replace(/[\d\s\p{P}\p{S}]/gu, "");
export function overlaps(texts) {
  const at = new Map(), bad = [];
  texts.forEach((t, i) => { const s = bare(t), k = s.length < NG ? [s] : Array.from({ length: s.length - NG + 1 }, (_, j) => s.slice(j, j + NG)), hit = k.find(x => at.has(x)); if (hit) bad.push([at.get(hit), i, hit]); for (const x of k) if (!at.has(x)) at.set(x, i); });
  return bad;
}

// ===== 前の版の書き込みを、雑談に書き直す =====
// posts（1つの板の全部）のうち、番号が done より後の古い bot の書き込みを順に直す。next(t) は新しい会話を1つ返す（なければ null）。newUid(除く人) は別の bot
// 変えないもの：人の書き込み、人が返信・引用した書き込みとその流れ、人への返信、until より後の書き込み。会話が足りなくなったら、そこで止めて何番まで見たか（last）を返す
export function rewrite(posts, isBot, isMe, st, next, newUid, until = Infinity, done = 0) {
  const all = posts.slice().sort((a, b) => a.no - b.no), was = {}, keep = new Set(), out = []; let open = [], dry = false, last = done;
  for (const p of all) was[p.no] = p;
  for (const p of all) if (!isBot(p.uid) || +p.ts >= until) for (const s of [p.r, p.q]) for (let n = s, g = 0; n && was[n] && g++ < 99 && !keep.has(n); n = was[n].r) keep.add(n);
  for (const p of all) {
    if (p.no <= done) continue;
    if (!isBot(p.uid) || +p.ts >= until || keep.has(p.no)) { last = p.no; continue; }
    const par = p.r && was[p.r]; if (par && !isBot(par.uid) && answers(par.text, p.text, st, isMe(par.uid))) { last = p.no; continue; }
    open = open.filter(c => c.i < c.turns.length);
    let c = open.length && (dry || open.length >= 4 || Math.random() < 0.62) ? pick(open) : null;
    if (!c && !dry) { const turns = next(+p.ts); if (turns) { c = { turns, i: 0, no: null, uids: [] }; open.push(c); } else dry = true; }
    if (!c) c = open[0]; if (!c) return { out, last, end: false };
    const w = c.turns[c.i], uid = c.uids[w.who] || (c.uids.includes(p.uid) ? newUid(c.uids) : p.uid); c.uids[w.who] = uid;
    out.push({ no: p.no, text: w.text, uid, r: c.no }); c.no = p.no; c.i++; last = p.no;
  }
  return { out, last, end: true };
}
const answers = (q, a, st, adm) => { const t = String(q).normalize("NFKC"), x = PEOPLE.find(p => (adm || !p.adm) && p.k.test(t)); return !!x && [...(x.q || []), ...(x.c || []), ...(st && x.v || [])].some(s => new RegExp("^" + s.split(/\{\w+\}/).map(z => z.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+?") + "$").test(a)); };

// 日足から、人の質問に答えるときの数字を作る
export function values(rows, now = Date.now()) {
  const x = new Stock({ name: "" }, rows), i = x.last(now); if (i < 60) return null;
  const y0 = i - 244, ok = y0 > 0;
  return { d: x.at(i), rsi: r1(x.rsi[i]), d25: r1(x.dev(i, 25)), vr: x.vr(i) || null, hp: ok ? Math.max(...rows.slice(y0, i + 1).map(r => r.h)).toLocaleString("en-US", { maximumFractionDigits: 2 }) : null };
}
