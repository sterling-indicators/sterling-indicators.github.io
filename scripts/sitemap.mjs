// _site/sitemap.xml と _site/robots.txt を書く。Google は robots.txt の Sitemap の行から見つけるので、手での登録はいらない
// 更新日（lastmod）は、ページの中の <time datetime> があるときだけ入れる（正しい日付でないと Google が使わなくなるため）
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./engine.mjs";
import { BASE } from "./page_base.mjs";
const site = path.join(ROOT, "_site"), urls = [[BASE]];
for (const d of ["learn", "stock"]) {
  const top = path.join(site, d); if (!fs.existsSync(path.join(top, "index.html"))) continue;
  const add = (p, u) => { const m = fs.readFileSync(p, "utf8").match(/<time datetime="([\d-]+)"/); urls.push([u, m && m[1]]); };
  add(path.join(top, "index.html"), `${BASE}${d}/`);
  for (const f of fs.readdirSync(top).sort()) { const p = path.join(top, f, "index.html"); if (fs.existsSync(p)) add(p, `${BASE}${d}/${f}/`); }
}
fs.writeFileSync(path.join(site, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, d]) => `<url><loc>${u}</loc>${d ? `<lastmod>${d}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>\n`);
fs.writeFileSync(path.join(site, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${BASE}sitemap.xml\n`);
console.log("sitemap:", urls.length);
