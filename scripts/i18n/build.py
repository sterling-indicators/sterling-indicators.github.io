"""Build site/i18n/<lang>.json from the TSV files in this folder.

base.tsv : translations of the English tables already in index.html (EXACT / PH / RX / SEC), keyed by the Japanese text or regex source
new.tsv  : NE/NR = new exact strings / regexes (the English column is written into index.html too), D = static en() strings, XP = extra phrase fixes per language
dyn.tsv  : translations of window.T16DYN strings (English lives in index.html)
"␣" marks a meaningful leading/trailing space. "-" means "drop this phrase rule for that language".
zh-TW is generated from zh-CN with OpenCC (pip install opencc-python-reimplemented).
Run: python3 scripts/i18n/build.py
"""
import json, os, re
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
LANGS = ["zh-CN", "ko", "es"]
sp = lambda s: s.replace("␣", " ")

def rows(name):
    for line in open(os.path.join(HERE, name), encoding="utf8"):
        line = line.rstrip("\n")
        if line and not line.startswith("#"):
            yield [sp(x) for x in line.split("\t")]

out = {l: {"e": {}, "p": {}, "r": {}} for l in LANGS}
new_e, new_r = {}, []
for k, key, *v in rows("base.tsv"):
    slot = {"E": "e", "P": "p", "S": "p", "R": "r"}[k]
    for l, x in zip(LANGS, v):
        out[l][slot][key] = None if x == "-" else x
for k, *f in rows("new.tsv"):
    if k == "XP":
        l, key, x = f; out[l]["p"][key] = x; continue
    key, en, *v = f
    if k == "NE": new_e[key] = en
    if k == "NR": new_r.append([key, en])
    for l, x in zip(LANGS, v):
        out[l]["r" if k == "NR" else "e"][key] = x
for key, *v in rows("dyn.tsv"):
    for l, x in zip(LANGS, v):
        out[l]["e"][key] = x

import opencc
cc = opencc.OpenCC("s2twp")
tw = lambda x: None if x is None else cc.convert(x)
zh = out["zh-CN"]
out["zh-TW"] = {"e": {k: tw(v) for k, v in zh["e"].items()}, "r": {k: tw(v) for k, v in zh["r"].items()}}
# XP keys are Chinese text produced by our own translations, so they must be converted too; Japanese keys stay as they are
base_p = {r[1] for r in rows("base.tsv") if r[0] in "PS"}
out["zh-TW"]["p"] = {(k if k in base_p else tw(k)): tw(v) for k, v in zh["p"].items()}

os.makedirs(os.path.join(ROOT, "site", "i18n"), exist_ok=True)
for l, d in out.items():
    with open(os.path.join(ROOT, "site", "i18n", l + ".json"), "w", encoding="utf8") as f:
        json.dump(d, f, ensure_ascii=False, separators=(",", ":"))

# English for the new strings goes straight into index.html between the markers
js = ("  Object.assign(EXACT, " + json.dumps(new_e, ensure_ascii=False) + ");\n"
      "  const RX0 = [" + ", ".join("[/" + r + "/g, " + json.dumps(e, ensure_ascii=False) + "]" for r, e in new_r) + "];\n")
p = os.path.join(ROOT, "site", "index.html")
s = open(p, encoding="utf8").read()
a, b = "  // <i18n-new>\n", "  // </i18n-new>\n"
i, j = s.index(a) + len(a), s.index(b)
s = s[:i] + js + s[j:]
open(p, "w", encoding="utf8").write(s)
print({l: {k: len(v) for k, v in d.items()} for l, d in out.items()})
