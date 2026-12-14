#!/usr/bin/env python3
"""site/yomi.json に、漢字を含む日本株の銘柄名の読み（ひらがな）を足す。
検索窓・仮想売買の銘柄欄で「みつい」のように、かな漢字変換の前のひらがなで打っても
三井物産などが候補に出るようにするためのもの。
 - すでに入っている読みは変えない（手で直した読みを守る）
 - 一覧から消えた銘柄の読みは消す
 - 読みは pykakasi で作り、よく間違える読みだけ FIX で直す
 - 英字はアプリと同じ読み方（a→えー …）でかなにする"""
import json, os, re, unicodedata

import pykakasi

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KANJI = re.compile(r"[㐀-鿿豈-﫿々〆]")
LETTER = {"a": "えー", "b": "びー", "c": "しー", "d": "でぃー", "e": "いー", "f": "えふ", "g": "じー", "h": "えいち", "i": "あい", "j": "じぇー",
          "k": "けー", "l": "える", "m": "えむ", "n": "えぬ", "o": "おー", "p": "ぴー", "q": "きゅー", "r": "あーる", "s": "えす", "t": "てぃー",
          "u": "ゆー", "v": "ぶい", "w": "だぶりゅー", "x": "えっくす", "y": "わい", "z": "ぜっと", "&": "あんど"}
# 辞書と違う読みになる社名を直す（前から順に置き換える）
FIX_HIRA = [("やまとはうす", "だいわはうす"), ("やまとしょうけん", "だいわしょうけん"), ("やまとさいしょうけん", "だいわしょうけん")]


def reading(kks, name):
    s = unicodedata.normalize("NFKC", name).lower()
    h = "".join(x["hira"] for x in kks.convert(s))
    for a, b in FIX_HIRA:
        h = h.replace(a, b)
    h = "".join(LETTER.get(c, c) for c in h)
    return re.sub(r"\s+", "", h)


def main():
    stocks = json.load(open(os.path.join(ROOT, "site/stocks.json"), encoding="utf-8"))
    path = os.path.join(ROOT, "site/yomi.json")
    try:
        old = json.load(open(path, encoding="utf-8"))
    except FileNotFoundError:
        old = {}
    kks = pykakasi.kakasi()
    out, added = {}, 0
    for code, name, mk, *_ in stocks:
        if mk == "U":
            continue
        if code in old:
            out[code] = old[code]
        elif KANJI.search(name):
            out[code] = reading(kks, name); added += 1
    with open(path, "w", encoding="utf-8") as f:
        json.dump(dict(sorted(out.items())), f, ensure_ascii=False, separators=(",", ":"))
    print(f"yomi: {len(out)} 銘柄（新しく {added}、前からの {len(out) - added}）")


if __name__ == "__main__":
    main()
