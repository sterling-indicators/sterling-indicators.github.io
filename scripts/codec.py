"""Compact encoding for [[t,o,h,l,c,v],...] rows (about half the size of plain JSON)."""


def enc(rows, k=10):
    """k: price scale (10 = 0.1 steps for yen, 100 = cents)."""
    if not rows:
        return []
    vs = 100 if all(int(r[5]) % 100 == 0 for r in rows) else 1
    t, p, v = [], [], []
    pt = 0; pc = 0
    for r in rows:
        tt = int(r[0]) // 60
        t.append(tt - pt); pt = tt
        o, h, l, c = (int(round(x * k)) for x in r[1:5])
        p += [c - pc, o - pc, h - max(o, c), min(o, c) - l]
        pc = c
        v.append(int(r[5]) // vs)
    o = {"e": 1, "t": t, "p": p, "v": v, "vs": vs}
    if k != 10:
        o["k"] = k
    return o


def dec(a):
    """enc の逆。[[t,o,h,l,c,v],...] に戻す"""
    if not a or isinstance(a, list):
        return a or []
    k, vs, p = a.get("k", 10), a.get("vs", 1), a["p"]
    n = lambda x: int(x // k) if x % k == 0 else x / k
    out = []; t = c = 0
    for i, dt in enumerate(a["t"]):
        t += dt; o = c + p[i * 4 + 1]; c += p[i * 4]  # 始値も前の終値との差
        out.append([t * 60, n(o), n(max(o, c) + p[i * 4 + 2]), n(min(o, c) - p[i * 4 + 3]), n(c), a["v"][i] * vs])
    return out
