// 検索に出すための静的なページ（銘柄ごとの分析・教科書）で共通に使う部品
export const BASE = "https://sterling-indicators.github.io/";
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const HEAD = (title, desc, url, ld) => `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Sterling Indicators">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${BASE}icon-512.png">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
<link rel="icon" href="/icon-192.png?v=3">
<link rel="stylesheet" href="/page.css">
<script src="/hold.js" defer></script>
<script>try{if(JSON.parse(localStorage.getItem("t16color")||"{}").bg==="white")document.documentElement.dataset.bg="white"}catch(e){}</script>
</head>
<body>
<main>
`;
export const FOOT = `<footer><p class="mute">判定は過去の株価から機械的に計算したもので、投資の助言ではありません。投資の判断はご自身の責任でお願いします。</p>
<p class="mute">© 2026 Sterling Indicators ・ <a href="/privacy.html">プライバシーポリシー</a> ・ <a href="/tokushoho.html">特定商取引法に基づく表記</a></p></footer>
</main>
</body>
</html>
`;
export const crumbs = list => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: list.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) });

export const CSS = `:root{color-scheme:dark;--bg:#060914;--card:#16213c;--ink:#e8ebf2;--sub:#cfd5e2;--mute:#a9b4cf;--line:#2c3a5c;--b:#ff6b61;--s:#4fd75e;--n:#a9b4cf;--a:#7fd8c6;--plot:#0b1226}
html[data-bg=white]{color-scheme:light;--bg:#eef1f7;--card:#fff;--ink:#18213c;--sub:#2c3654;--mute:#5b6580;--line:#cfd7e6;--b:#c8241a;--s:#13752a;--n:#5b6580;--a:#0b7f6c;--plot:#f7f9fd}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--sub);font:16px/1.8 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP","Yu Gothic UI",Meiryo,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:760px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:24px;line-height:1.35;margin:10px 0 4px;color:var(--ink)}h2{font-size:18px;line-height:1.4;margin:36px 0 8px;color:var(--ink)}
a{color:var(--a)}.mute,.bc{color:var(--mute);font-size:13px}h1+.mute{margin-top:0}b{color:var(--ink)}
b.b,i.b,.ov.b b{color:var(--b)}b.s,i.s,.ov.s b{color:var(--s)}i{font-style:normal;color:var(--n);white-space:nowrap}
.ov{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 16px;padding:14px 16px;border-radius:12px;background:var(--card)}.ov b{font-size:22px}
.cta{display:block;margin:20px 0;padding:12px 16px;border-radius:12px;background:var(--a);color:var(--bg);text-align:center;text-decoration:none;font-weight:700}
.sp{display:block;width:100%;height:auto}.sp path{stroke:var(--line)}.sp .b{fill:var(--b)}.sp .s{fill:var(--s)}.sp .n{fill:var(--n)}
.ax{display:flex;justify-content:space-between;color:var(--mute);font-size:13px}
.tw{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.55}th,td{padding:9px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-weight:400}thead th{color:var(--mute);font-size:13px;white-space:nowrap}tbody th{color:var(--ink)}
.ind tbody th{width:9.5em}ul{padding-left:1.3em}
.near{list-style:none;padding:0;margin:0}.near li{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--line);font-size:15px}.near i{font-size:13px}
.jump{display:flex;flex-wrap:wrap;gap:4px 14px;margin:14px 0;font-size:14px}
#f{width:100%;padding:11px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);font:inherit}
.ind tbody th a{color:inherit;text-decoration-color:var(--mute);text-underline-offset:3px}
.tb-no{color:var(--a);font-weight:700;font-size:13px;margin:12px 0 0}.tb-no+h1{margin-top:2px}
.tb-g{margin:18px 0}.tb-f{display:block;width:100%;height:auto;border-radius:10px;background:var(--plot);border:1px solid var(--line)}.tb-g figcaption{margin-top:6px;font-size:13px;line-height:1.6;color:var(--mute)}.tb-g figcaption b{margin-right:8px}
.tb-2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0}.tb-2 .tb-g{margin:0}
.tb-a{margin:22px 0;padding:10px 0;border:solid var(--line);border-width:1px 0;font-size:14px;color:var(--mute)}.tb-a b{display:block;font-size:13px}
.tb-t{overflow-x:auto;margin:12px 0}.tb-t th,.tb-t td{border:1px solid var(--line);font-size:13px}.tb-t th{background:var(--card)}.tb-t td:first-child{min-width:5em;color:var(--ink);font-weight:700}
.tb-q h2{font-size:16px}.tb-q details{border-top:1px solid var(--line);padding:12px 0}.tb-q summary{cursor:pointer;color:var(--ink);font-weight:600}.tb-q p{margin:6px 0 0}
.qz-lg{display:flex;flex-wrap:wrap;gap:2px 9px;margin:6px 0;font-size:11px;color:var(--mute)}.qz-lg i{display:inline-block;width:10px;height:3px;border-radius:2px;margin-right:4px;vertical-align:3px}
.tb-n{display:flex;flex-wrap:wrap;gap:10px;margin:24px 0}.tb-n a{flex:1 1 40%;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);text-decoration:none;line-height:1.5;font-size:15px}
.bk-i{display:grid;grid-template-columns:110px 1fr;gap:14px;padding:14px 0;border-bottom:1px solid var(--line)}.bk-i h3{margin:0 0 4px;font-size:16px;color:var(--ink)}.bk-i p{margin:4px 0;font-size:15px}.bk-f{border-radius:10px;background:var(--plot);max-width:100%;height:auto}
.toc{padding:0;list-style:none}.toc li{padding:10px 0;border-bottom:1px solid var(--line);line-height:1.5}.toc small{display:block;color:var(--mute);font-size:13px}
footer{margin-top:44px;border-top:1px solid var(--line)}
`;
