// 「みんなの予想」に投票する bot。1銘柄に8〜20体が、それぞれ決まった3つの指標だけを見て、強気か弱気に1票ずつ入れる
// 同じ銘柄・同じ判定なら必ず同じ票になる（乱数は使わない）。買いと売りが同じ数なら前日比の向きに入れ、前日比も0なら入れない
import crypto from "node:crypto";
export function botVotes(code, [sg, , , chg]) {
  const h = crypto.createHash("sha256").update("botvote:" + code).digest(), n = 8 + h[0] % 13;
  let up = 0, dn = 0;
  for (let k = 0; k < n; k++) {
    const g = crypto.createHash("sha256").update(`botvote:${code}:${k}`).digest(), see = new Set();
    for (let i = 0; see.size < 3 && i < g.length; i++) see.add(g[i] % sg.length);
    let s = 0; for (const i of see) s += sg[i] === "b" ? 1 : sg[i] === "s" ? -1 : 0;
    const v = s || chg; if (v > 0) up++; else if (v < 0) dn++;
  }
  return [up, dn];
}
