// 銘柄ごとの分析ページ（Google検索の入口）を _site/stock/<コード>/index.html に作る。
// あわせて銘柄一覧 _site/stock/index.html も書く。サイトマップは sitemap.mjs が作る。
//
// 決めごと
//  ・株価の数字（終値・前日比・四本値・指標の価格水準）とチャートは載せない。載せるのは、このサイトで計算した判定・指標の値・集計だけ
//    （株価データの再配布にしないため。株価はリンク先のアプリで見てもらう）
//  ・同じ文章に銘柄名だけ入れ替えたページにしない。銘柄ごとに変わる中身（判定の理由、スコアの推移、この銘柄での過去の成績、決算の比率）を主役にする
//  ・まず東証プライムだけ（MARKETS）。Google に登録されるのを確かめてから市場を足す
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { loadT16, dec, toBars, ROOT } from "./engine.mjs";
import { BASE, esc, HEAD, FOOT, crumbs } from "./page_base.mjs";

const MARKETS = { P: "東証プライム" };
const DAYS = 1000, SPARK = 60, H = 20, MIN_BARS = 300, MIN_N = 10;
const dir = path.join(ROOT, "cache", "all"), out = path.join(ROOT, "_site", "stock");

// 指標の名前から、教科書の章へのリンク（NAMES と同じ順。章がない指標は空）
const BOOK = ["ma", "band", "ichimoku", "dmi", "dmi", "dmi", "band", "fibo", "osc", "osc", "osc", "macd", "osc", "osc", "osc", "macd", "volume", "volume", "fibo"];

const readJ = (p, d) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return d; } };
const half = s => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, " ");  // ＫＤＤＩ → KDDI（検索される書き方に合わせる）
const jd = iso => `${+iso.slice(0, 4)}年${+iso.slice(5, 7)}月${+iso.slice(8, 10)}日`;
const md = iso => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
const ok = v => typeof v === "number" && isFinite(v);
const sg = (v, k = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(k)}`;
const cls = s => s === "買" ? "b" : s === "売" ? "s" : "n";
const word = s => s === "買" ? "買い" : s === "売" ? "売り" : "中立";
const tone = sc => sc > 0 ? "b" : sc < 0 ? "s" : "n";

// 指標ごとの「いまの状態」。株価の水準は書かず、並び・割合・指標の値だけにする
function states(a) {
  const x = a.x, T = x.T, C = x.C, f = (v, k = 1) => ok(v) ? v.toFixed(k) : "−";
  const order = [["5日線", x.ma5[T]], ["25日線", x.ma25[T]], ["75日線", x.ma75[T]]].sort((p, q) => q[1] - p[1]).map(v => v[0]).join(" ＞ ");
  const i = x.ichi, vr = x.vavg[T] ? x.V[T] / x.vavg[T] : NaN, h = (C[T] / x.h52 - 1) * 100, l = (C[T] / x.l52 - 1) * 100;
  const side = C[T] >= x.ma25[T] ? "終値は25日線より上" : "終値は25日線より下";
  const uf = x.upf.length ? x.upf[x.upf.length - 1] : null, df = x.dnf.length ? x.dnf[x.dnf.length - 1] : null;
  const fr = uf !== null && C[T] > x.H[uf] ? `${md(x.D[uf])}の山を上抜け` : df !== null && C[T] < x.L[df] ? `${md(x.D[df])}の谷を下抜け` : "直近の山と谷の間";
  return [
    `上から ${order}。${side}`,
    `%B ${f(x.pctb[T], 2)}（1以上で買われ過ぎ、0以下で売られ過ぎ）、バンド幅 ${f(x.bw[T])}%`,
    `${i.st}。株価は${i.c2 > 0 ? "雲の上" : i.c2 < 0 ? "雲の下" : "雲の中"}`,
    `+DI ${f(x.pdi[T])}、−DI ${f(x.mdi[T])}、ADX ${f(x.adx[T])}${x.adx[T] < 20 ? "（トレンドは弱い）" : ""}`,
    `${x.pt[T] > 0 ? "上昇" : "下降"}トレンド`,
    fr,
    `25日線から ${sg(x.dev25[T], 2)}%`,
    ok(x.fib.ret) ? `直近40日の下げ幅の ${f(x.fib.ret)}%を戻した位置` : "直近40日の高値圏",
    `RSI ${f(x.rsi[T])}`,
    `9日 ${Math.round(x.rci9[T])}、26日 ${Math.round(x.rci26[T])}、52日 ${Math.round(x.rci52[T])}`,
    `CCI ${f(x.cci[T])}`,
    `MACDはシグナルより${x.macd[T] > x.sig[T] ? "上" : "下"}、0ラインより${x.macd[T] > 0 ? "上" : "下"}`,
    `%K ${f(x.k[T])}、%D ${f(x.dd[T])}、Slow%D ${f(x.sd[T])}`,
    `直近12日のうち${Math.round(x.psy[T] * 12 / 100)}日上昇（${f(x.psy[T])}%）`,
    `%R ${f(x.wr[T])}`,
    `10日前より${x.mom[T] > 0 ? "上" : x.mom[T] < 0 ? "下" : "変わらず"}`,
    `OBVは20日平均より${x.obv[T] > x.obvma[T] ? "上" : "下"}、5日前より${x.obv[T] > x.obv[T - 5] ? "増加" : x.obv[T] < x.obv[T - 5] ? "減少" : "横ばい"}`,
    ok(vr) ? `出来高は20日平均の${f(vr)}倍` : "出来高データなし",
    ok(h) && ok(l) ? `${h > 0 ? "52週高値を更新" : `52週高値まで${f(-h)}%`}、${l < 0 ? "52週安値を更新" : `52週安値から+${f(l)}%`}` : "計算不可",
  ];
}

// この銘柄で、総合判定が「優勢」に変わった日の翌日始値から20営業日後までの成績（株価そのものは出さない）
function past(bars, bt) {
  const n = bars.length, a = bt.hist.ov, r = { 買: [0, 0, 0], 売: [0, 0, 0], all: [0, 0, 0] };
  const put = (k, g) => { r[k][0]++; if (g > 0) r[k][1]++; r[k][2] += g; };
  let from = "";
  for (let T = bt.start + 1; T + H < n; T++) {
    const e = bars[T + 1].o; if (!(e > bars[T].c * 0.5 && e < bars[T].c * 2)) continue;
    // 途中に株価データの乱れがある区間は数えない（track.mjs と同じ基準）
    if (bars.slice(T + 1, T + H + 1).some(b => b.c < e * 0.2 || b.c > e * 5)) continue;
    const g = bars[T + H].c / e - 1; if (!from) from = bars[T].d;
    put("all", g);
    if ((a[T] === "買" || a[T] === "売") && a[T - 1] !== a[T]) put(a[T], g);
  }
  return { ...r, from };
}

function calc(codes) {
  Number.prototype.toLocaleString = function () { return String(this); };  // 使わない桁区切りが計算時間のほとんどを占めるので省く（track.mjs と同じ）
  const T16 = loadT16(), res = {};
  for (const code of codes) {
    try {
      const bars = toBars(dec(readJ(path.join(dir, code + ".json"), {})["1d"])).filter(b => b.c > 0);
      if (bars.length < MIN_BARS) continue;
      const p = bars.slice(-251, -1), ext = { h52: Math.max(...p.map(b => b.h)), l52: Math.min(...p.map(b => b.l)), w52: p.length };
      const a = T16.analyze(bars.slice(-160), ext), long = bars.slice(-(DAYS + 270)), bt = T16.backtest(long, DAYS, [H]);
      if (!bt) continue;
      const n = long.length, score = [];
      for (let T = Math.max(bt.start, n - SPARK); T < n; T++) {
        let s = 0; for (let i = 0; i < T16.NAMES.length; i++) { const v = (bt.hist["i" + i] || [])[T]; s += v === "買" ? 1 : v === "売" ? -1 : 0; }
        score.push([long[T].d, s]);
      }
      score[score.length - 1][1] = a.ov.sc;  // 最後の日は、画面の判定と同じ計算の値にそろえる
      res[code] = {
        d: bars[bars.length - 1].d, ov: a.ov, rows: a.rows.map(r => r[1]), st: states(a), trend: a.trend.map(t => [t[0], t[1], t[0].startsWith("高値") ? "" : t[2]]),
        combo: a.combo.map(c => [c[0], c[1]]), score, past: past(long, bt),
      };
    } catch (e) { console.log("  stock page", code, e.message); }
  }
  return { names: T16.NAMES, res };
}

const label = sc => sc >= 4 ? "買いシグナル優勢" : sc >= 1 ? "やや買い" : sc === 0 ? "中立" : sc > -4 ? "やや売り" : "売りシグナル優勢";

function spark(score) {
  const W = 600, h = 120, m = Math.max(6, ...score.map(s => Math.abs(s[1]))), w = W / score.length, z = h / 2;
  const bars = score.map(([d, s], i) => { const y = Math.max(1.5, Math.abs(s) / m * (z - 4)); return `<rect class="${tone(s)}" x="${(i * w + 1).toFixed(1)}" y="${(s > 0 ? z - y : s < 0 ? z : z - 0.75).toFixed(1)}" width="${(w - 2).toFixed(1)}" height="${y.toFixed(1)}"/>`; }).join("");
  return `<svg class="sp" viewBox="0 0 ${W} ${h}" role="img" aria-label="直近${score.length}営業日の総合スコアの推移"><path d="M0 ${z}H${W}"/>${bars}</svg><div class="ax"><span>${md(score[0][0])}</span><span>上が買い・下が売り</span><span>${md(score[score.length - 1][0])}</span></div>`;
}

function summary(s, r, names) {
  const g = (k, idx) => idx.filter(i => r.rows[i] === k).map(i => names[i]);
  const tr = [0, 2, 3, 4, 5, 11, 15, 16], os = [1, 6, 7, 8, 9, 10, 12, 13, 14];
  const prev = r.score.length > 1 ? r.score[r.score.length - 2][1] : null, now = r.ov.sc;
  let run = 0; for (let i = r.score.length - 1; i >= 0 && Math.sign(r.score[i][1]) === Math.sign(now); i--) run++;
  const t = [];
  t.push(`${s.name}（${s.code}）は、${jd(r.d)}の終値で計算した総合判定が<b class="${tone(now)}">${label(now)}</b>です。19の指標のうち、買いが${r.ov.b}、売りが${r.ov.s}、中立が${r.ov.n}でした。`);
  if (prev !== null) t.push(label(prev) !== label(now) ? `前の営業日の「${label(prev)}」から変わりました。` : now ? `${now > 0 ? "買い" : "売り"}寄りの判定が${run >= r.score.length ? `${run}営業日以上` : `${run}営業日`}続いています。` : "前の営業日も中立でした。");
  const tb = g("買", tr), ts = g("売", tr), ob = g("買", os), oss = g("売", os), j = a => a.slice(0, 3).join("・") + (a.length > 3 ? "など" : "");
  t.push(tb.length > ts.length ? `流れを見る指標は買いが多く、${j(tb)}が買いです。` : ts.length > tb.length ? `流れを見る指標は売りが多く、${j(ts)}が売りです。` : tb.length ? `流れを見る指標は、買い（${j(tb)}）と売り（${j(ts)}）が同じ数です。` : "流れを見る指標に、はっきりした向きは出ていません。");
  t.push(oss.length > ob.length ? `行き過ぎを見る指標では、${j(oss)}が買われ過ぎを示しています。` : ob.length > oss.length ? `行き過ぎを見る指標では、${j(ob)}が売られ過ぎを示しています。` : oss.length ? "行き過ぎを見る指標は、買われ過ぎと売られ過ぎに分かれています。" : "買われ過ぎ・売られ過ぎを示す指標はありません。");
  return t.join("");
}

function pastHTML(s, p) {
  const [bn, bw] = p.all; if (bn < 200) return "";
  const pct = c => (c[1] / c[0] * 100).toFixed(0) + "%", avg = c => sg(c[2] / c[0] * 100) + "%";
  const row = (t, c) => `<tr><th>${t}</th><td>${c[0]}回</td>${c[0] < MIN_N ? `<td colspan="2" class="mute">回数が少ないため省略</td>` : `<td>${pct(c)}</td><td>${avg(c)}</td>`}</tr>`;
  const b = p.買, base = bw / bn;
  const say = b[0] < MIN_N ? "" : `<p>${esc(s.name)}では、買いシグナル優勢に変わったあと20営業日後に上がっていた割合は${pct(b)}でした。シグナルに関係なく毎日買った場合の${pct(p.all)}と比べて、${Math.abs(b[1] / b[0] - base) < 0.03 ? "ほとんど差がありません" : b[1] / b[0] > base ? "高い結果です" : "低い結果です"}。</p>`;
  return `<section><h2>${esc(s.name)}での過去の成績</h2>${say}
<div class="tw"><table><thead><tr><th>総合判定</th><th>回数</th><th>20営業日後に上昇</th><th>平均の騰落率</th></tr></thead><tbody>${row("買いシグナル優勢に変わった日", p.買)}${row("売りシグナル優勢に変わった日", p.売)}${row("すべての日（比較用）", p.all)}</tbody></table></div>
<p class="mute">${jd(p.from)}から集計。判定が変わった翌営業日の始値から、20営業日後の終値までで計算しています。手数料と税金は含みません。過去の成績は将来の結果を示すものではありません。</p></section>`;
}

function fundHTML(s, f, earn) {
  const a = f && f.a, rows = [], P = (x, y) => ok(x) && y > 0 ? (x / y * 100).toFixed(1) + "%" : "−";
  if (a && a.d) a.d.forEach((d, i) => { const r = [P(a.oi[i], a.rev[i]), P(a.ni[i], a.eq[i]), P(a.eq[i], a.ta[i])]; if (r.some(v => v !== "−")) rows.push(`<tr><th>${+d.slice(0, 4)}年${+d.slice(5, 7)}月期</th>${r.map(v => `<td>${v}</td>`).join("")}</tr>`); });
  const e = earn && earn[0] >= s.today ? `<p>次の決算発表は、${jd(earn[0])}${earn[1] ? "ごろの見込みです（会社の正式な発表前の予想）" : "の予定です"}。</p>` : "";
  if (!rows.length && !e) return "";
  return `<section><h2>${esc(s.name)}の収益性と財務</h2>${e}${rows.length ? `<div class="tw"><table><thead><tr><th>決算期</th><th>営業利益率</th><th>ROE</th><th>自己資本比率</th></tr></thead><tbody>${rows.reverse().join("")}</tbody></table></div><p class="mute">通期の決算から計算した値です。「−」は、もとの数字がない期です。</p>` : ""}</section>`;
}

function page(s, r, names, near, fund, earn) {
  const url = `${BASE}stock/${s.code}/`, sc = r.ov.sc;
  const title = `${s.name}（${s.code}）のテクニカル分析 | 19指標の買い・売り判定`;
  const desc = `${s.name}（${s.code}）の総合判定は${label(sc)}（${jd(r.d)}時点）。移動平均線・MACD・RSI・一目均衡表など19指標の判定と、過去にシグナルが出たあとの成績を無料で確認できます。`;
  const ld = crumbs([["Sterling Indicators", BASE], ["銘柄一覧", BASE + "stock/"], [s.name, url]]);
  const open = `<a class="cta" href="/#s${s.code}">株価とチャートをアプリで見る</a>`;
  return HEAD(title, desc, url, ld) + `<nav class="bc"><a href="/">Sterling Indicators</a> › <a href="/stock/">銘柄一覧</a> › ${esc(s.sector)}</nav>
<h1>${esc(s.name)}（${s.code}）のテクニカル分析</h1>
<p class="mute">${MARKETS[s.mk]} ・ ${esc(s.sector)}${s.en ? ` ・ ${esc(s.en)}` : ""} ・ <time datetime="${r.d}">${jd(r.d)}</time>の終値で計算</p>
<div class="ov ${tone(sc)}"><b>${label(sc)}</b><span>スコア ${sc > 0 ? "+" : sc < 0 ? "−" : ""}${Math.abs(sc)}</span><span>買い${r.ov.b}・売り${r.ov.s}・中立${r.ov.n}</span></div>
<p>${summary({ ...s, name: esc(s.name) }, r, names)}</p>
${open}
<section><h2>総合スコアの推移</h2>${spark(r.score)}<p class="mute">スコアは、買いの指標の数から売りの指標の数を引いた値です。+4以上を買いシグナル優勢、−4以下を売りシグナル優勢としています。</p></section>
<section><h2>19指標の判定</h2><p class="mute">指標の名前を押すと、見方の解説を読めます。</p><div class="tw"><table class="ind"><thead><tr><th>指標</th><th>判定</th><th>いまの状態</th></tr></thead><tbody>${names.map((n, i) => `<tr><th><a href="/learn/${BOOK[i]}/">${n}</a></th><td><i class="${cls(r.rows[i])}">${word(r.rows[i])}</i></td><td>${r.st[i]}</td></tr>`).join("")}</tbody></table></div></section>
<section><h2>トレンドと組み合わせシグナル</h2><ul>${r.trend.map(t => `<li>${t[0]}：<b>${t[1]}</b>${t[2] ? `　${t[2]}` : ""}</li>`).join("")}</ul>
<p>${(() => { const on = r.combo.filter(c => c[1] !== "中"); return on.length ? `定番の指標を2つ組み合わせたシグナルでは、${on.map(c => `「${c[0]}」が<b class="${cls(c[1])}">${word(c[1])}</b>`).join("、")}です。` : "定番の指標を2つ組み合わせたシグナルは、どれも出ていません。"; })()}</p></section>
${pastHTML(s, r.past)}
${fundHTML(s, fund, earn)}
${near.length ? `<section><h2>${esc(s.sector)}のほかの銘柄</h2><ul class="near">${near.map(n => `<li><a href="/stock/${n.code}/">${esc(n.name)}（${n.code}）</a><i class="${tone(n.sc)}">${label(n.sc)}</i></li>`).join("")}</ul></section>` : ""}
${open}
` + FOOT;
}

function hub(list, asof) {
  const url = BASE + "stock/", cnt = k => list.filter(s => tone(s.sc) === k).length, by = new Map();
  for (const s of list) { if (!by.has(s.sector)) by.set(s.sector, []); by.get(s.sector).push(s); }
  const secs = [...by.entries()].sort((a, b) => b[1].length - a[1].length);
  return HEAD("銘柄別テクニカル分析の一覧 | Sterling Indicators", `東証プライム${list.length}銘柄のテクニカル分析。移動平均線・MACD・RSIなど19指標による買い・売り・中立の判定を、業種別に確認できます。`, url, crumbs([["Sterling Indicators", BASE], ["銘柄一覧", url]])) + `<nav class="bc"><a href="/">Sterling Indicators</a> › 銘柄一覧</nav>
<h1>銘柄別テクニカル分析の一覧</h1>
<p>東証プライムの${list.length}銘柄を19の指標で判定しています。<time datetime="${asof}">${jd(asof)}</time>の終値では、買い寄りが${cnt("b")}銘柄、売り寄りが${cnt("s")}銘柄、中立が${cnt("n")}銘柄でした。</p>
<input id="f" type="search" placeholder="銘柄名かコードで絞り込む" aria-label="銘柄名かコードで絞り込む" autocomplete="off">
<nav class="jump">${secs.map(([n, a], i) => `<a href="#g${i}">${esc(n)}（${a.length}）</a>`).join("")}</nav>
${secs.map(([n, a], i) => `<section id="g${i}"><h2>${esc(n)}</h2><ul class="near">${a.map(s => `<li><a href="/stock/${s.code}/">${esc(s.name)}（${s.code}）</a><i class="${tone(s.sc)}">${label(s.sc)}</i></li>`).join("")}</ul></section>`).join("\n")}
<script>document.getElementById("f").addEventListener("input",e=>{const n=t=>t.normalize("NFKC").toLowerCase(),q=n(e.target.value.trim());document.querySelectorAll("section").forEach(s=>{let c=0;s.querySelectorAll("li").forEach(l=>{const h=q&&!n(l.firstChild.textContent).includes(q);l.hidden=h;if(!h)c++});s.hidden=!c});document.querySelector(".jump").hidden=!!q})</script>
` + FOOT;
}

if (!isMainThread) parentPort.postMessage(calc(workerData));
else {
  if (!fs.existsSync(dir)) { console.log("cache/all がないのでスキップ"); process.exit(0); }
  const t0 = Date.now(), en = readJ(path.join(ROOT, "site", "en_names.json"), {}), earn = readJ(path.join(ROOT, "site", "fund", "_earn.json"), {}).d || {};
  const mcap = readJ(path.join(dir, "_meta.json"), {}).mcap || {};
  const today = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
  const all = readJ(path.join(ROOT, "site", "stocks.json"), []).filter(x => MARKETS[x[2]] && /^[0-9A-Z]{4,5}$/.test(x[0]) && fs.existsSync(path.join(dir, x[0] + ".json")));
  const W = Math.max(1, Math.min(8, os.availableParallelism()));
  const parts = await Promise.all(Array.from({ length: W }, (_, i) => new Promise((done, ng) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: all.filter((x, j) => j % W === i).map(x => x[0]) }); w.once("message", done); w.once("error", ng); })));
  const names = parts[0].names, res = Object.assign({}, ...parts.map(p => p.res));
  const asof = Object.values(res).reduce((a, r) => r.d > a ? r.d : a, "");
  // 売買が止まっている銘柄（最後の株価が2週間以上前）は、古い判定を出さない
  const old = new Date(Date.parse(asof) - 14 * 864e5).toISOString().slice(0, 10);
  const list = all.filter(x => res[x[0]] && res[x[0]].d >= old).map(x => ({ code: x[0], name: half(x[1]), mk: x[2], sector: x[3] || "その他", en: en[x[0]] || "", sc: res[x[0]].ov.sc, cap: mcap[x[0]] || 0, today }));
  if (!list.length) throw new Error("銘柄ページが1つも作れなかった");
  fs.mkdirSync(out, { recursive: true });
  for (const s of list) {
    // 同じ業種で時価総額が近い6銘柄
    const near = list.filter(n => n.sector === s.sector && n !== s).sort((a, b) => Math.abs(Math.log((a.cap || 1) / (s.cap || 1))) - Math.abs(Math.log((b.cap || 1) / (s.cap || 1)))).slice(0, 6);
    fs.mkdirSync(path.join(out, s.code), { recursive: true });
    fs.writeFileSync(path.join(out, s.code, "index.html"), page(s, res[s.code], names, near, readJ(path.join(ROOT, "site", "fund", s.code + ".json"), null), earn[s.code]));
  }
  fs.writeFileSync(path.join(out, "index.html"), hub(list, asof));
  console.log("stock pages:", list.length, "/", all.length, "asof", asof, Date.now() - t0, "ms");
}
