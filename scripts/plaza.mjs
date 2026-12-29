// 広場・銘柄の掲示板で、架空ユーザー（bot）が話す中身。AIは使わない。testbots.mjs から使う
// 話は、実際の日足（data/d/{code}.json）から毎回作る。銘柄・日付・数字が違うので、同じ文は出ない（seen でも確かめる）。用意した文の使い回しや、初歩的な質問はしない。
// 1つの会話（書き込み → 返信 → 書いた人の返し …）を最初にまとめて作り、順番に出す。返信は必ず、直前の文に出た銘柄・日・値動きについての別の数字で返す。
// 書いてはいけないこと：botの売買や損益の作り話（「買った」「儲かった」）、売り買いのすすめ、この先の予想、確かめていない理由や数字。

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
const ud = (s, a, b) => s > 0 ? a : b;

// ---- 書き込みの種（1つ＝その日その銘柄で本当に起きたこと）。w が大きいほど目立つ話 ----
// 返すもの：k＝話の種類、w、s＝話の向き（＋1上げ −1下げ 0なし）、t＝文の候補、re＝この話にだけ付く返信（続けて出す順）
function roots(x, i, y) {
  const o = [], C = x.C, b = x.b[i], D = x.at(i), n = x.n, c = x.chg(i), s = Math.sign(r1(c)), y0 = x.year(i), add = (k, w, sg, t, re) => o.push({ k, w, s: sg, t, re });
  const since = j => j > 0 ? x.at(j, i) + "以来" : "この数年で初めて";
  if (Math.abs(c) >= 3) { const j = x.back(i, k => Math.sign(x.chg(k)) === s && Math.abs(x.chg(k)) >= Math.abs(c)); if (i - j >= 30) add("big", 6, s, [
    `${D}の${n}、${pct(c)}で終わりました。1日でここまで${ud(s, "上げた", "下げた")}のは${since(j)}です`, `${n}が${D}に${pct(c)}。この大きさの${ud(s, "上げ", "下げ")}は${since(j)}ですね`, `${since(j)}の大きな${ud(s, "上げ", "下げ")}です。${n}、${D}は${pct(c)}でした`]); }
  if (b.v > 0 && x.vr(i) >= 2) { const j = x.back(i, k => x.b[k].v >= b.v); if (i - j >= 40) add("vmax", 5, s, [
    `${n}の${D}の出来高、${since(j)}の多さでした。25日平均の${x.vr(i)}倍です`, `${D}は${n}の売買がふくらみました。出来高は25日平均の${x.vr(i)}倍で、${since(j)}です`, `出来高が${since(j)}の水準まで増えています。${n}の${D}、25日平均の${x.vr(i)}倍でした`]); }
  { const j = x.back(i, k => C[k] >= C[i]); if (i - j >= 40) add("high", 5, 1, [`${n}の${D}の終値は${x.yen(C[i])}。${since(j)}の高い終値です`, `${x.yen(C[i])}で終わった${D}の${n}、終値では${since(j)}の高さですね`, `${n}が${since(j)}の高値圏です。${D}の終値は${x.yen(C[i])}でした`]);
    const l = x.back(i, k => C[k] <= C[i]); if (i - l >= 40) add("low", 5, -1, [`${n}の${D}の終値は${x.yen(C[i])}。${since(l)}の安い終値です`, `${x.yen(C[i])}で終わった${D}の${n}、終値では${since(l)}の低さですね`, `${n}が${since(l)}の安値圏まで来ました。${D}の終値は${x.yen(C[i])}です`]); }
  if (s) { let k = 1; while (k < 15 && Math.sign(C[i - k] - C[i - k - 1]) === s) k++; if (k >= 4) add("run", 4, s, [`${n}、${D}で${k}日続けて${ud(s, "上げ", "下げ")}ました。合わせて${pct(x.chg(i, k))}です`, `${k}日${ud(s, "続伸", "続落")}の${n}。${x.at(i - k + 1, i)}からの${k}日で${pct(x.chg(i, k))}動いています`, `${n}は${x.at(i - k + 1, i)}から${D}まで${k}日続けて${ud(s, "プラス", "マイナス")}で、合計${pct(x.chg(i, k))}でした`]); }
  { const g = (b.o / C[i - 1] - 1) * 100, r = (b.c / b.o - 1) * 100; if (Math.abs(g) >= 1.2 && Math.abs(r) >= 1.2 && g * r < 0) add("fade", 5, Math.sign(r), [
    `${D}の${n}、始値は前の日より${pct(g)}だったのに、終値は${pct(c)}。寄ってから${ud(r, "買い戻された", "売られた")}形です`, `${n}は${D}、${pct(g)}で始まって${pct(c)}で終わりました。始値からだと${pct(r)}です`, `寄り付きと引けで向きが変わりました。${n}の${D}は、始値${pct(g)}、終値${pct(c)}です`]); }
  { const up = x.dev(i, 25) > 0, p = x.back(i, k => k < 26 || (x.dev(k, 25) > 0) === up), k = i - p - 1; if (p > 26 && k >= 10) add("cross", 4, up ? 1 : -1, [
    `${n}が${D}、${k}日ぶりに25日線の${up ? "上" : "下"}で終わりました。線からの離れは${pct(x.dev(i, 25))}です`, `${k}日間ずっと25日線の${up ? "下" : "上"}だった${n}が、${D}に線を${up ? "上" : "下"}へ抜けました。終値は${x.yen(C[i])}`, `25日線を${up ? "上" : "下"}に抜けた${n}（${D}）。${up ? "下" : "上"}にいた期間は${k}日でした`]); }
  { // 25日線を上に抜けた日の、10日後
    const h = []; for (let k = Math.max(27, i - 740); k <= i - 10; k++) if (x.dev(k, 25) > 0 && x.dev(k - 1, 25) <= 0) h.push([k, (C[k + 10] / C[k] - 1) * 100]);
    if (h.length >= 8) { const u = h.filter(z => z[1] > 0).length, wr = h.reduce((p, z) => z[1] < p[1] ? z : p), be = h.reduce((p, z) => z[1] > p[1] ? z : p), a = mean(h.map(z => z[1])), z = h[h.length - 1];
      add("bt25", 3, 0, [`${n}で数えてみました。${D}までの約3年で25日線を上に抜けたのは${h.length}回、10日後に上がっていたのは${u}回です`, `${n}が25日線を上に抜けたあと、10日後もプラスだったのは${h.length}回中${u}回でした（${D}までの約3年）`, `${D}までの約3年分で確かめると、${n}の「25日線を上抜け」は${h.length}回。10日後に高かったのは${u}回です`],
        [[`${u}回でも、10日後の平均は${pct(a)}です。いちばん下げたのは${x.at(wr[0], i)}のあとの${pct(wr[1])}ですね`, `平均すると10日で${pct(a)}。外れたときの最大は${x.at(wr[0], i)}に抜けたあとの${pct(wr[1])}です`],
         [`逆にいちばん伸びたのは${x.at(be[0], i)}のあとで${pct(be[1])}です。${be[1] / h.length > Math.abs(a) ? "平均はこの1回にかなり引っぱられていますね" : "この1回を除いても、平均の向きは変わりません"}`, `上げの最大は${x.at(be[0], i)}からの${pct(be[1])}でした。下げの最大とは${ab(be[1] + wr[1])}の差で、${be[1] + wr[1] > 0 ? "上のほうが大きい" : "下のほうが大きい"}です`],
         [`直近だと${x.at(z[0], i)}に抜けていて、10日後は${pct(z[1])}でした`, `いちばん新しい例は${x.at(z[0], i)}で、そのときは10日で${pct(z[1])}です`]]); } }
  { // 同じ月の成績
    const a = new Date(b.t * 1000 + 9 * 36e5), m = a.getUTCMonth(), yr = a.getUTCFullYear(), g = {}; for (let k = 1; k <= i; k++) { const d = new Date(x.b[k].t * 1000 + 9 * 36e5); if (d.getUTCMonth() === m) { const q = g[d.getUTCFullYear()] = g[d.getUTCFullYear()] || [k - 1, k]; q[1] = k; } }
    const full = Object.entries(g).filter(([q, [p, e]]) => +q < yr && e - p >= 15).map(([q, [p, e]]) => [q, (C[e] / C[p] - 1) * 100]), cur = g[yr] && (C[i] / C[g[yr][0]] - 1) * 100;
    if (full.length >= 3 && cur != null) { const u = full.filter(z => z[1] > 0).length, hi = full.reduce((p, z) => z[1] > p[1] ? z : p), lo = full.reduce((p, z) => z[1] < p[1] ? z : p), l = full[full.length - 1];
      add("month", 3, 0, [`${n}の${m + 1}月は、これまでの${full.length}年で上げたのが${u}回。今年は${D}までで${pct(cur)}です`, `今年の${m + 1}月の${n}は${D}までで${pct(cur)}。去年までの${full.length}年では、${m + 1}月に上げた年が${u}回ありました`],
        [[`いちばん上げた${m + 1}月は${hi[0]}年の${pct(hi[1])}、いちばん下は${lo[0]}年の${pct(lo[1])}です`, `年ごとの差が大きいですね。${hi[0]}年は${pct(hi[1])}、${lo[0]}年は${pct(lo[1])}でした`],
         [`去年の${m + 1}月は${pct(l[1])}でした。今年は今のところ、それより${cur > l[1] ? "上" : "下"}ですね`, `平均だと${pct(mean(full.map(z => z[1])))}なので、今年の${pct(cur)}は${cur > mean(full.map(z => z[1])) ? "平均より上" : "平均より下"}です`]]); } }
  { // 値幅が縮んでいる
    const rg = k => { const q = x.b.slice(k - 9, k + 1); return (Math.max(...q.map(r => r.h)) / Math.min(...q.map(r => r.l)) - 1) * 100; }, w = rg(i), j = x.back(i - 10, k => k < 10 || rg(k) <= w), q = x.b.slice(i - 9, i + 1), hh = Math.max(...q.map(r => r.h)), ll = Math.min(...q.map(r => r.l));
    if (i - j >= 60 && j > 10) { const e = (C[Math.min(i, j + 10)] / C[j] - 1) * 100; add("tight", 4, 0, [`${n}、ここ10日の値幅が${ab(w)}しかありません。ここまで狭いのは${x.at(j, i)}以来です（${D}時点）`, `${D}までの10日間、${n}は${x.yen(ll)}〜${x.yen(hh)}の中だけで動いています。値幅${ab(w)}は${x.at(j, i)}以来の狭さです`],
      [[`前にそこまで縮んだ${x.at(j, i)}は、10日後に${pct(e)}でした`, `${x.at(j, i)}のときは、そこから10日で${pct(e)}動いています`], [`上は${x.yen(hh)}、下は${x.yen(ll)}ですね。${D}の終値は、上まで${ab((hh / C[i] - 1) * 100)}、下まで${ab((1 - ll / C[i]) * 100)}の位置です`]]); } }
  { // 上げた日と下げた日の出来高
    const u = [], d = []; for (let k = i - 19; k <= i; k++) (C[k] > C[k - 1] ? u : C[k] < C[k - 1] ? d : []).push(x.b[k].v); const q = u.length > 3 && d.length > 3 ? mean(u) / mean(d) : 1;
    if (q >= 1.4 || q <= 0.7) { const up = q > 1, g = x.chg(i, 20); add("obv", 3, up ? 1 : -1, [`${n}のこの20日、${up ? "上げた" : "下げた"}日の出来高は${up ? "下げた" : "上げた"}日の${r1(up ? q : 1 / q)}倍でした（${D}まで）`, `${D}までの20日で見ると、${n}は${up ? "上げる" : "下げる"}日のほうに売買が集まっています。出来高の差は${r1(up ? q : 1 / q)}倍です`],
      [[`日数だと上げた日が${u.length}日、下げた日が${d.length}日です。株価は20日で${pct(g)}なので、${g > 0 === up ? "出来高と同じ向きですね" : "出来高の片寄りとは逆ですね"}`, `その20日で株価は${pct(g)}です。${g > 0 === up ? "売買の片寄りと値動きがそろっています" : "売買の片寄りほどには動いていません"}`]]); } }
  if (y) { // 同じ業種との差
    const j = y.last(x.b[i].t * 1000 + OPEN), a = x.chg(i, 20), e = j > 260 ? y.chg(j, 20) : NaN; if (Math.abs(a - e) >= 7) { const f = x.chg(i, 240), g = y.chg(j, 240); add("pair", 4, 0, [
      `同じ${x.sec}でも差が出ています。${D}までの20日で、${n}は${pct(a)}、${y.n}は${pct(e)}です`, `${n}と${y.n}、20日で${ab(a - e)}も差がつきました。${pct(a)}と${pct(e)}です（${D}まで）`],
      [[`1年くらいで見ると、${n}が${pct(f)}、${y.n}が${pct(g)}です。${(f > g) === (a > e) ? "長めでも順番は同じですね" : "長めだと順番が逆になりますね"}`, `240日だと${pct(f)}と${pct(g)}なので、${(f > g) === (a > e) ? "最近だけの差ではなさそうです" : "この20日で流れが入れ替わった形ですね"}`],
       [`25日線からの離れは、${n}が${pct(x.dev(i, 25))}、${y.n}が${pct(y.dev(j, 25))}です`, `RSIだと${n}が${r1(x.rsi[i])}、${y.n}が${r1(y.rsi[j])}ですね`]]); } }
  // どの日でも話せるもの（目立つ話がないとき用）
  add("five", 1, Math.sign(r1(x.chg(i, 5))), [`${n}は${D}までの5日で${pct(x.chg(i, 5))}、20日だと${pct(x.chg(i, 20))}です`, `${D}の${n}の終値は${x.yen(C[i])}。5日前と比べて${pct(x.chg(i, 5))}、60日前とは${pct(x.chg(i, 60))}です`]);
  { const m = Math.max(...x.b.slice(y0, i + 1).map(r => r.h)), l = Math.min(...x.b.slice(y0, i + 1).map(r => r.l)); if (m > l) add("pos", 1.5, 0, [`${n}は${D}の時点で、この1年の値幅の下から${Math.round((C[i] - l) / (m - l) * 100)}%の位置です。安値${x.yen(l)}、高値${x.yen(m)}`, `この1年の${n}は${x.yen(l)}〜${x.yen(m)}。${D}の終値${x.yen(C[i])}は、下から${Math.round((C[i] - l) / (m - l) * 100)}%のところです`]); }
  { const a = mean(Array.from({ length: 20 }, (_, k) => Math.abs(x.chg(i - k)))), e = mean(Array.from({ length: 240 }, (_, k) => Math.abs(x.chg(i - k)))); add("vola", Math.abs(a / e - 1) > 0.3 ? 3 : 1, 0, [`${n}の1日の動きは、${D}までの20日の平均で${ab(a)}。1年の平均${ab(e)}より${a > e ? "荒く" : "静かに"}なっています`, `${D}までの20日、${n}は1日平均${ab(a)}動いています。1年平均は${ab(e)}なので、${r1(a / e)}倍です`]); }
  return o;
}

// ---- 返信（[返信, 書いた人の返し]。どちらも、直前の話の銘柄と日について別の数字を足す）。not＝もう出た話と重なるので使わない種類 ----
function replies(x, i, y, s, root) {
  const o = [], C = x.C, b = x.b[i], D = x.at(i), n = x.n, c = x.chg(i), dir = ud(s, "上げ", "下げ"), y0 = x.year(i), w5 = x.chg(i, 5), w20 = x.chg(i, 20), add = (k, not, a, z) => { if (!not.includes(root.k)) o.push({ k, a, z }); };
  const day = ["big", "run", "fade", "high", "low", "cross"].includes(root.k) && Math.sign(r1(c)) === s;  // その日1日の値動きの話
  const v = x.vr(i), v1 = x.vr(i - 1);
  if (day && v > 0 && v1 > 0) add("vol", [], v >= 1.5 ? [`出来高も25日平均の${v}倍なので、売買をともなった${dir}ですね`, `その日は出来高が25日平均の${v}倍ありました。${dir}に売買がついてきています`] : v <= 0.8 ? [`ただ、出来高は25日平均の${v}倍しかありません。${dir}のわりに売買は少なめです`, `出来高のほうは25日平均の${v}倍で、盛り上がった${dir}という感じではなさそうです`] : [`出来高は25日平均の${v}倍で、ふだんとあまり変わりません。株価だけが動いた日ですね`, `売買はふだん並みでした。出来高は25日平均の${v}倍です`],
    [v > v1 * 1.3 ? `前の日は${v1}倍だったので、1日で急に増えたんですね` : v < v1 * 0.77 ? `前の日が${v1}倍だったので、売買の山は${D}より前だったことになりますね` : `前の日も${v1}倍だったので、売買の量は続けて同じくらいですね`]);
  if (day && y) { const j = y.last(b.t * 1000 + OPEN); if (j > 260 && y.at(j) === D) { const e = y.chg(j), dn = x.dev(i, 25), dm = y.dev(j, 25), same = Math.sign(r1(e)) === s; add("peer", [], [same ? (Math.abs(e) < Math.abs(c) / 2 ? `同じ${x.sec}の${y.n}は${pct(e)}でした。向きは同じでも、${n}の${dir}のほうが目立ちます` : `同じ日に${y.n}も${pct(e)}動いています。${n}だけの${dir}ではなさそうですね`) : `同じ${x.sec}の${y.n}は${pct(e)}でした。業種でそろった${dir}ではないですね`],
    [dn * dm > 0 ? `25日線との離れは${n}が${pct(dn)}、${y.n}が${pct(dm)}。どちらも線の${dn > 0 ? "上" : "下"}ですね` : `25日線で見ると${n}は${pct(dn)}、${y.n}は${pct(dm)}で、線の上と下に分かれています`]); } }
  if (day && Math.abs(c) >= 2) { const j = x.back(i - 5, k => k > 30 && Math.sign(x.chg(k)) === s && Math.abs(x.chg(k)) >= Math.abs(c) * 0.9); if (j > 30) { const e = (C[j + 5] / C[j] - 1) * 100, q = x.vr(j); add("before", [], [`前に同じくらい${ud(s, "上げた", "下げた")}のは${x.at(j, i)}の${pct(x.chg(j))}で、そのあと5日で${pct(e)}でした`, `${x.at(j, i)}にも${pct(x.chg(j))}の日がありました。そこから5日後は${pct(e)}です`],
    [q > 0 && v > 0 ? `そのときの出来高は25日平均の${q}倍、${D}は${v}倍です。${v > q * 1.2 ? "売買は今回のほうが多いですね" : v < q * 0.83 ? "売買は前回のほうが多かったんですね" : "売買の量は似ています"}` : `そのときの終値は${x.yen(C[j])}でした。${D}は${x.yen(C[i])}なので、株価の水準は${pct((C[i] / C[j] - 1) * 100)}違います`]); } }
  if (day) { const p = b.h > b.l ? Math.round((b.c - b.l) / (b.h - b.l) * 100) : -1; if (p >= 0) add("in", ["fade"], [p >= 75 ? `引けの位置も高いです。その日の値幅の下から${p}%のところで終わっています` : p <= 25 ? `引けにかけて弱かったようです。その日の値幅の下から${p}%のところで終わっています` : `その日は${x.yen(b.l)}〜${x.yen(b.h)}で動いて、値幅の下から${p}%で引けています`],
    [`始値が${x.yen(b.o)}なので、寄りからだと${pct((b.c / b.o - 1) * 100)}ですね`]); }
  if (day) { const a = mean(Array.from({ length: 60 }, (_, k) => Math.abs(x.chg(i - 1 - k)))), q = Array.from({ length: Math.min(240, i - 1) }, (_, k) => Math.abs(x.chg(i - 1 - k))).filter(z => z >= Math.abs(c)).length; if (Math.abs(c) > a * 1.5) add("sig", [], [`${n}のふだんの動きは1日平均${ab(a)}なので、${r1(Math.abs(c) / a)}倍くらい動いた日ですね`, `直前60日の平均が1日${ab(a)}ですから、${pct(c)}はその${r1(Math.abs(c) / a)}倍です`],
    [q ? `これより大きく動いた日は、その前の1年で${q}日だけでした` : `その前の1年には、これより大きく動いた日が1日もありませんでした`]); }
  { const d = x.dev(i, 75), sl = (x.ma(i, 75) / x.ma(i - 20, 75) - 1) * 100; add("m75", [], [s ? (d > 0) === (s > 0) ? `75日線からも${pct(d)}で、長めに見ても${ud(s, "上", "下")}にいますね` : `75日線からは${pct(d)}です。長めの流れとは逆向きの${dir}ですね` : `75日線からは${pct(d)}の位置です。長めに見ると線の${d > 0 ? "上" : "下"}ですね`],
    [`その75日線は20日で${pct(sl)}動いています。${Math.abs(sl) < 0.5 ? "線はほぼ横ばいですね" : sl > 0 ? "線の向きは上ですね" : "線の向きは下ですね"}`]); }
  { let h = y0; for (let k = y0; k <= i; k++) if (x.b[k].h >= x.b[h].h) h = k; const g = (1 - C[i] / x.b[h].h) * 100; if (i - h >= 5) add("hi", ["high", "pos"], [`この1年の高値は${x.yen(x.b[h].h)}なので、まだ${ab(g)}下ですね`, `1年の高値${x.yen(x.b[h].h)}からは${ab(g)}下の位置です`], [`高値をつけたのは${x.at(h, i)}ですね。そこから${i - h}日たっています`, `その高値は${x.at(h, i)}で、取引日で数えて${i - h}日前ですね`]); }
  if (r1(w5) && r1(w20)) add("w20", ["five", "run", "obv"], [`5日で見ると${pct(w5)}、20日だと${pct(w20)}です。${w5 * w20 > 0 ? "短めと長めで向きがそろっています" : "短めと長めで向きが違います"}`], [`60日まで広げると${pct(x.chg(i, 60))}ですね。${Math.sign(x.chg(i, 60)) === Math.sign(w20) ? "20日と同じ向きです" : "20日とは逆の向きです"}`]);
  { const r = x.rsi[i], p = x.rsi[i - 5]; if (Math.abs(r - p) >= 4) add("rsi", ["pair"], [`RSIは${r1(r)}です。5日前の${r1(p)}から${r > p ? "上がって" : "下がって"}きました`, `5日前に${r1(p)}だったRSIが、${D}は${r1(r)}ですね`], (() => { const z = x.back(i, k => k > 14 && (r > p ? x.rsi[k] >= r : x.rsi[k] <= r)); return z > 14 ? [`RSIがこの水準${r > p ? "以上" : "以下"}だったのは${x.at(z, i)}以来ですね`] : null; })()); }
  return o;
}

// 上場してまもない銘柄（1年分の日足がない）は、短い期間の数字だけで1件書く
function young(x, i, seen) {
  const q = x.b.slice(Math.max(0, i - 19), i + 1), hh = Math.max(...q.map(r => r.h)), ll = Math.min(...q.map(r => r.l)), D = x.at(i), n = x.n;
  const t = shuf([`${n}の${D}の終値は${x.yen(x.C[i])}。5日で${pct(x.chg(i, 5))}、20日で${pct(x.chg(i, 20))}です`, `${n}はこの20日、${x.yen(ll)}〜${x.yen(hh)}で動いています。${D}の終値は${x.yen(x.C[i])}でした`, `${D}の${n}は${x.yen(x.b[i].o)}で始まって、終値は${x.yen(x.C[i])}。前の日と比べて${pct(x.chg(i))}です`]).find(z => !seen.has(z));
  if (!t || /NaN|Infinity/.test(t)) return null; seen.add(t); return [{ who: 0, text: t }];
}

// 会話を1つ作る。[{ who: 0, text }, { who: 1, text }, …]（who＝話す人の番号。0が書いた人。順に、1つ前への返信になる）。作れなければ null
// x＝銘柄、y＝同じ業種の銘柄（なくてもよい）、t＝書く時刻、seen＝もう使った文と話（Set）。min＝話の目立ち具合の下限
export function talk(x, y, t, seen, min = 0) {
  const i = x.last(t); if (i >= 25 && i < 270 && !min) return young(x, i, seen); if (i < 270 || t - x.b[i].t * 1000 > 12 * DAY || !(x.C[i] > 0)) return null;
  if (Array.from({ length: 244 }, (_, k) => Math.abs(x.chg(i - k))).some(z => !(z < 40))) return null;  // 分割などで数字がおかしい銘柄は使わない
  const id = k => `${x.st.code}|${x.at(i)}|${k}`, fresh = a => shuf(a || []).find(z => z && z.length <= 200 && !seen.has(z)), c = shuf(roots(x, i, y).filter(q => q.w >= min && !seen.has(id(q.k)))); if (!c.length) return null;
  // 目立つ話ほど選ばれやすい
  const cnt = seen.kinds = seen.kinds || {}, wt = q => q.w * q.w / (1 + (cnt[q.k] || 0)) ** 1.5;  // 同じ種類の話が続かないよう、出た回数だけ選ばれにくくする
  let z = Math.random() * c.reduce((s, q) => s + wt(q), 0); const root = c.find(q => (z -= wt(q)) <= 0) || c[0], t0 = fresh(root.t); if (!t0) return null;
  const out = [{ who: 0, text: t0 }], say = (who, text) => { if (text && !out.some(q => q.text === text)) { out.push({ who, text }); return true; } return false; };
  const n = pick([2, 3, 3, 4, 5]);  // 会話の長さ
  if (root.re) for (const [k, a] of root.re.entries()) { if (out.length >= n || !say(k % 2 ? 0 : 1, fresh(a))) break; }
  else { const c2 = shuf(replies(x, i, y, root.s, root).filter(q => !seen.has(id(q.k)))); let who = 1;
    for (const q of c2.slice(0, 2)) { if (out.length >= n || !say(who, fresh(q.a))) break; seen.add(id(q.k)); if (out.length >= n || !say(0, fresh(q.z))) break; who = pick([1, 2]); } }
  cnt[root.k] = (cnt[root.k] || 0) + 1; seen.add(id(root.k)); for (const q of out) seen.add(q.text);
  return out;
}

// ===== 前に書いた書き込みを、新しい会話に書き直す =====
// 1つの掲示板の書き込み全部（posts）を古い順に見て、botの書き込みを next(時刻) が作る会話に置きかえる。変えるものだけを { no, text, uid, r } で返す（r が null なら独立した書き込み）
// 人の書き込みは変えない。人が返信・引用した botの書き込み（とその返信先）、人への返事でつながっているもの、until よりあとのものも変えない。何も消さない
export function rewrite(posts, isBot, isMe, st, next, newUid, until = Infinity) {
  const all = posts.slice().sort((a, b) => a.no - b.no), was = {}, keep = new Set(), out = []; let open = [];
  for (const p of all) was[p.no] = p;
  for (const p of all) if (!isBot(p.uid) || +p.ts >= until) for (const s of [p.r, p.q]) for (let n = s, g = 0; n && was[n] && g++ < 99 && !keep.has(n); n = was[n].r) keep.add(n);
  for (const p of all) {
    if (!isBot(p.uid) || +p.ts >= until || keep.has(p.no)) continue;
    const par = p.r && was[p.r]; if (par && !isBot(par.uid) && answers(par.text, p.text, st, isMe(par.uid))) continue;
    open = open.filter(c => p.no - c.no <= 14 && c.i < c.turns.length);  // 間があきすぎた会話は、そこで終わり
    let c = open.length && (open.length >= 4 || Math.random() < 0.62) ? pick(open) : null;
    if (!c) { const turns = next(+p.ts); if (turns) { c = { turns, i: 0, no: null, uids: [] }; open.push(c); } else c = open[0]; }
    if (!c) continue;
    const w = c.turns[c.i], uid = c.uids[w.who] || (c.uids.includes(p.uid) ? newUid(c.uids) : p.uid); c.uids[w.who] = uid;
    out.push({ no: p.no, text: w.text, uid, r: c.no }); c.no = p.no; c.i++;
  }
  return out;
}
const answers = (q, a, st, adm) => { const t = String(q).normalize("NFKC"), x = PEOPLE.find(p => (adm || !p.adm) && p.k.test(t)); return !!x && [...(x.q || []), ...(x.c || []), ...(st && x.v || [])].some(s => new RegExp("^" + s.split(/\{\w+\}/).map(z => z.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+?") + "$").test(a)); };

// 日足から、人の質問に答えるときの数字を作る
export function values(rows, now = Date.now()) {
  const x = new Stock({ name: "" }, rows), i = x.last(now); if (i < 60) return null;
  const y0 = i - 244, ok = y0 > 0;
  return { d: x.at(i), rsi: r1(x.rsi[i]), d25: r1(x.dev(i, 25)), vr: x.vr(i) || null, hp: ok ? Math.max(...rows.slice(y0, i + 1).map(r => r.h)).toLocaleString("en-US", { maximumFractionDigits: 2 }) : null };
}
