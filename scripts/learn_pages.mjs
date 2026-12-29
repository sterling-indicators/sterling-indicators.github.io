// 教科書（site/book.js）を1章ずつの静的なページ _site/learn/<章>/index.html にする（Google検索の入口）。目次は _site/learn/index.html
// 本文と図はアプリの教科書と同じものを使うので、book.js を直せばここも変わる
import fs from "node:fs";
import path from "node:path";
import { loadT16, ROOT } from "./engine.mjs";
import { BASE, CSS, esc, HEAD, FOOT, crumbs } from "./page_base.mjs";

// 実際の株価のチャートを使う章は、検索に出すページにしない（株価データの再配布にしないため）。アプリの中でだけ読める
const SKIP = new Set(["real"]);
const out = path.join(ROOT, "_site", "learn"), html = fs.readFileSync(path.join(ROOT, "site", "index.html"), "utf8");
const T16 = loadT16();
const book = new Function("window", "T16", fs.readFileSync(path.join(ROOT, "site", "book.js"), "utf8") + "\nreturn window.T16Book;")({}, T16);

// 「ローソク足の型」の章だけは index.html の中で作っているので、そこから取り出す
function patterns() {
  const cut = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < 0) throw new Error("index.html に見つからない: " + a); return html.slice(i, j); };
  return new Function(cut("const QZ_P = [", "// i 本目で完成した型を探す") + cut("const BK_FIG = [", "function bkLoad()") + "\nreturn bkPatterns();")();
}
// アプリの中の移動（data-go・#book=）を、ふつうのリンクに直す。見出しはページの題名（h1）の下に来るよう1段上げる
const url = id => SKIP.has(id) ? `/#book=${id}` : `/learn/${id}/`;
const conv = s => s
  .replace(/<button type="button"[^>]*? data-go="#([^"]*)"[^>]*>([\s\S]*?)<\/button>/g, (m, h, t) => `<a class="cta" href="${h.startsWith("book=") ? url(h.slice(5)) : "/#" + h}">${t}</a>`)
  .replace(/href="#book=([^"]*)"/g, (m, id) => `href="${url(id)}"`)
  .replace(/<h3( class="tb-h")?>([\s\S]*?)<\/h3>/g, "<h2>$2</h2>").replace(/<h4>([\s\S]*?)<\/h4>/g, "<h3>$1</h3>");

const L = book.list, pages = L.filter(c => !SKIP.has(c.id)), no = c => L.indexOf(c) + 1;
fs.mkdirSync(out, { recursive: true });
for (const c of pages) {
  const k = pages.indexOf(c), pv = pages[k - 1], nx = pages[k + 1], body = conv(c.f ? book.html(c.id) : patterns());
  const lead = body.replace(/<(svg|figure|table|section)[\s\S]*?<\/\1>/g, "").match(/<p>([\s\S]*?)<\/p>/), text = lead ? lead[1].replace(/<[^>]*>/g, "") : "";
  const desc = `${c.d}。${text}`, u = `${BASE}learn/${c.id}/`;
  const dir = path.join(out, c.id); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), HEAD(`${c.t}｜${c.d} | テクニカル分析の教科書`, desc.length > 120 ? desc.slice(0, 119) + "…" : desc, u, crumbs([["Sterling Indicators", BASE], ["テクニカル分析の教科書", BASE + "learn/"], [c.t, u]])) + `<nav class="bc"><a href="/">Sterling Indicators</a> › <a href="/learn/">教科書</a> › ${esc(c.part)}</nav>
<p class="tb-no">第${no(c)}章</p><h1>${esc(c.t)}</h1>
<p class="mute">${esc(c.d)}</p>
${body}
<nav class="tb-n">${pv ? `<a href="/learn/${pv.id}/">← ${esc(pv.t)}</a>` : ""}${nx ? `<a href="/learn/${nx.id}/">${esc(nx.t)} →</a>` : ""}<a href="/learn/">教科書の目次</a><a href="/stock/">銘柄ごとの分析を見る</a></nav>
` + FOOT);
}
let part = "";
const toc = L.map(c => `${c.part !== part ? `${part ? "</ul>" : ""}<h2>${esc(part = c.part)}</h2><ul class="toc">` : ""}<li><a href="${url(c.id)}">${no(c)}. ${esc(c.t)}</a><small>${esc(c.d)}${SKIP.has(c.id) ? "（アプリで開きます）" : ""}</small></li>`).join("\n") + "</ul>";
fs.writeFileSync(path.join(out, "index.html"), HEAD("テクニカル分析の教科書（無料・図解つき） | Sterling Indicators", `ローソク足の見方から、移動平均線・MACD・RSI・一目均衡表、損切りと資金管理まで。株のテクニカル分析を全${L.length}章の図解で学べる無料の教科書です。`, BASE + "learn/", crumbs([["Sterling Indicators", BASE], ["テクニカル分析の教科書", BASE + "learn/"]])) + `<nav class="bc"><a href="/">Sterling Indicators</a> › 教科書</nav>
<h1>テクニカル分析の教科書</h1>
<p>株のチャートをはじめて見る人が、上から順に読んで身につけられる無料の教科書です。全${L.length}章で、図と練習問題がついています。</p>
<p><a href="/stock/">銘柄ごとの分析を見る</a></p>
${toc}
` + FOOT);
// 白い着せ替えのときの図の色は、アプリと同じ決まりを使う
fs.writeFileSync(path.join(ROOT, "_site", "page.css"), CSS + html.split("\n").filter(l => l.startsWith("html[data-bg=white] :is(.qz-ch,.tb-f")).join("\n") + "\n");
console.log("learn pages:", pages.length);
