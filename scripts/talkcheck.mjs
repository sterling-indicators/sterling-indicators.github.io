// bots/talk.txt（botの雑談）を確かめる：文や型の重なり、書いてはいけない言葉、長さ、つながりの形。だめなら1で終わる
//   node scripts/talkcheck.mjs [ファイル…]   … 2つ以上なら、全部をつなげて重なりを見る
import fsys from "node:fs";
import { parseTalks, overlaps } from "./plaza.mjs";
const T = parseTalks((process.argv.length > 2 ? process.argv.slice(2) : ["bots/talk.txt"]).map(f => fsys.readFileSync(f, "utf8").trim()).join("\n\n"));
const all = T.flatMap(c => c.turns.map(w => w.text)), NO = /(株|銘柄|現物|信用|ここ).{0,6}(買|売)っ|買い増|売り抜|利確|損切り|儲|含み[損益]|爆益|(買|売)(おう|うべき|いどき|り時|い時)|おすすめ銘柄|上がりそう|下がりそう|上がるはず|下がるはず/;
let bad = 0; const ng = (...a) => { bad++; console.log(...a); };
for (const [i, j, k] of overlaps(all)) ng("重なり「" + k + "」\n  ", all[i], "\n  ", all[j]);
for (const c of T) {
  if (c.turns[0].who !== 0 || c.turns.some((w, i) => i && w.who === c.turns[i - 1].who)) ng("話す人の順番:", c.turns[0].text);
  for (const w of c.turns) { if (NO.test(w.text)) ng("使わない言葉:", w.text); if (w.text.length > 90) ng("長い:", w.text); }
}
const n = {}, l = {}; for (const c of T) { const k = c.tag === "free" ? "広場" : "銘柄"; n[k] = (n[k] || 0) + 1; l[c.turns.length] = (l[c.turns.length] || 0) + 1; }
console.log("会話", T.length, n, "・文", all.length, "・長さごとの数", l, bad ? "・だめなところ " + bad : "・問題なし"); process.exit(bad ? 1 : 0);
