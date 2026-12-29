// コインと交換する着せ替えの絵を、site/bg/ に書き出す。{名前}.webp＝スマホ用、{名前}-w.webp＝横長の画面用、{名前}-s.webp＝選ぶときの小さい絵
//   node scripts/coin_bg.mjs [名前 ...]   （名前を書かなければ全部）
// 必要なもの：playwright（Chromium）。絵の描き方は scripts/coin_bg.js
import { createRequire } from "node:module"; import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright"), OUT = process.env.OUT || new URL("../site/bg/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const b = await chromium.launch(), js = readFileSync(new URL("coin_bg.js", import.meta.url), "utf8"), open = async () => { const p = await b.newPage(); await p.addScriptTag({ content: js }); return p; };
const all = await (await open()).evaluate("Object.keys(SC)"), ks = process.argv.slice(2).length ? process.argv.slice(2) : all, save = (n, s) => { writeFileSync(`${OUT}/${n}.webp`, Buffer.from(s, "base64")); return Math.round(s.length * .75 / 1024); };
await Promise.all([0, 1, 2, 3].map(async () => { const p = await open(); for (let k; k = ks.shift();) { const [a, s] = await p.evaluate(k => paint(k, 800, 1720, 300), k), w = process.env.PHONE ? null : (await p.evaluate(k => paint(k, 1600, 1000), k))[0]; console.log(k, save(k, a), save(k + "-s", s), w ? save(k + "-w", w) : ""); } }));
await b.close();
