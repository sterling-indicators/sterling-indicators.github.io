# クイズの称号の紋章を描いて site/title/*.webp に書き出す（400x400・背景は透明）
# 使い方: pip install numpy scipy pillow && python scripts/quiz_titles.py [名前 ...]
import sys, math, re, numpy as np
from multiprocessing import Pool
from pathlib import Path
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter as G, distance_transform_edt as DT, map_coordinates
S, OUTPX = 800, 400
Y, X = np.mgrid[0:S, 0:S].astype(np.float32)
def view(z):  # z: 全体の大きさ。1 で -1..1 がちょうど入る
    global Z, U, V; Z = z; U, V = ((X + .5) / (S / 2) - 1) / z, ((Y + .5) / (S / 2) - 1) / z
view(1)
C = lambda h: np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], np.float32) ** 2.2
def ramp(t, cs): t = np.clip(t, 0, 1) * (len(cs) - 1); a = np.stack([C(c) for c in cs]); i = np.minimum(t.astype(int), len(cs) - 2); f = (t - i)[..., None]; return a[i] * (1 - f) + a[i + 1] * f
def noise(r, f, o=5, fy=None):
    out = 0; a = 1; s = 0; fy = fy or f
    for _ in range(o): out = out + a * map_coordinates(r.random((int(fy) + 3, int(f) + 3)).astype(np.float32), [(V + 1) / 2 * fy, (U + 1) / 2 * f], order=3, mode="wrap"); s += a; a *= .5; f *= 2; fy *= 2
    return out / s
# --- 形 ---
def path(d, n=22):  # M L Q C Z だけの SVG 風パス
    out = []; t = re.findall(r"[MLQCZ]|-?\d*\.?\d+", d); i = 0; c = "M"; p = (0, 0); f = lambda k: [(float(t[i + 2 * j]), float(t[i + 2 * j + 1])) for j in range(k)]
    while i < len(t):
        if t[i].isalpha(): c = t[i]; i += 1
        if c == "Z": continue
        k = {"M": 1, "L": 1, "Q": 2, "C": 3}[c]; q = f(k); i += 2 * k
        if k == 1: out.append(q[0])
        else:
            for j in range(1, n + 1):
                s = j / n; u = 1 - s; w = (u * u, 2 * u * s, s * s) if k == 2 else (u ** 3, 3 * u * u * s, 3 * u * s * s, s ** 3); z = [p] + q; out.append((sum(a * b[0] for a, b in zip(w, z)), sum(a * b[1] for a, b in zip(w, z))))
        p = q[-1]
    return out
def tf(P, x=0, y=0, a=0, s=1, sx=None): sx = s if sx is None else sx; c, z = math.cos(a), math.sin(a); return [(x + p[0] * sx * c - p[1] * s * z, y + p[0] * sx * z + p[1] * s * c) for p in P]
mir = lambda P: [(-x, y) for x, y in P]
def draw(f, k=2):
    im = Image.new("L", (S * k, S * k)); f(ImageDraw.Draw(im), lambda p: [((x * Z + 1) * S * k / 2, (y * Z + 1) * S * k / 2) for x, y in p]); return np.asarray(im.resize((S, S), Image.BOX), np.float32) / 255
def poly(*P): return draw(lambda d, q: [d.polygon(q(p), fill=255) for p in P])
def line(*L): return draw(lambda d, q: [d.line(q(p), fill=255, width=max(1, int(w * S * Z)), joint="curve") for p, w in L])
def disc(x, y, r): return np.clip((r - np.hypot(U - x, V - y)) * S / 2 * Z + .5, 0, 1)
def star(n, r0, r1, a0=0, x=0, y=0): return [(x + math.sin(a0 + i * math.pi / n) * (r0 if i % 2 == 0 else r1), y - math.cos(a0 + i * math.pi / n) * (r0 if i % 2 == 0 else r1)) for i in range(2 * n)]
leaf = path("M0 0 C.5 -.28 .55 -.75 0 -1 C-.55 -.75 -.5 -.28 0 0 Z")
feather = path("M-.10 0 C-.22 -.35 -.2 -.75 .06 -1 C.2 -.78 .22 -.35 .10 0 Z")
# --- 金属と宝石 ---
MET = {
 "bronze": ["180803", "4a1e0a", "8f4a1e", "c9793c", "f0b070", "fff0d0", "d08848", "7a3a16", "e8a868", "fff4e0"],
 "silver": ["0a1020", "2c3a54", "66789a", "a4b4cc", "dce6f4", "ffffff", "a8b8d0", "52648a", "d4e0f0", "ffffff"],
 "gold": ["1c0a00", "5c2c00", "9a5600", "d08c0c", "ffd050", "fffbe0", "f0b020", "8a4c00", "ffd050", "fffdf0"],
 "steel": ["04060e", "10182a", "26324c", "465878", "7a90b4", "e8f2ff", "4c6084", "18223a", "6a80a4", "ffffff"],
 "dark": ["020208", "080a18", "141830", "242a4c", "3c4676", "a0b0ff", "20284a", "0a0c1c", "38427a", "c8d4ff"],
 "crimson": ["100004", "3a0210", "7a0824", "b81838", "f04860", "ffe0e0", "a01030", "4a0416", "e03858", "fff0f0"],
 "violet": ["08021c", "220a54", "4a20a0", "7a48e0", "b090ff", "ffffff", "6030c0", "240c60", "9a70ff", "ffffff"],
 "ice": ["020c28", "0a2c74", "1a60c8", "48a4f8", "a8e4ff", "ffffff", "3a88e8", "0c3890", "80d0ff", "ffffff"],
 "plat": ["100a30", "3a3478", "7a7ac8", "b0c0f4", "e4f0ff", "ffffff", "d0b0f0", "6a58b0", "c0e8ff", "ffffff"],
 "jade": ["001008", "023420", "067040", "18b068", "80f0b0", "ffffff", "0c8850", "024028", "50d890", "ffffff"]}
class Art:
    def __init__(s): s.c = np.zeros((S, S, 3), np.float32); s.a = np.zeros((S, S), np.float32); s.glow = np.zeros((S, S, 3), np.float32)
    def over(s, rgb, m): s.c = s.c * (1 - m[..., None]) + rgb * m[..., None]; s.a = s.a + m * (1 - s.a)
    def shadow(s, m, k=.7, q=9, dy=9): z = np.roll(G(m, q), dy, 0) * k * s.a; s.c *= (1 - z)[..., None]
    def metal(s, m, mat, w=9, ridge=False, cut=None, shade=1, tint=.12, edge=2.2, sh=.75):  # w: 縁の丸み（px）。ridge: 中心線まで尖らせる
        if sh: s.shadow(m, sh)
        d = DT(m > .5).astype(np.float32); h = d * .8 if ridge else np.minimum(d, w) * 1.15
        h = G(h, 2.1 if ridge else 1.9)
        if cut is not None: h = h - G(cut, 1.2) * 5
        gy, gx = np.gradient(h); n = 1 / np.sqrt(gx * gx + gy * gy + 1); nx, ny = -gx * n, -gy * n
        t = np.clip(.45 + (-(ny * .74) - nx * .42) * .8 + tint * np.sin((U * .9 + V * 1.6) * 5.5 + d * .02) + (n - .8) * .1, 0, 1)
        rgb = ramp(t, MET[mat][:6]) * shade; sp = np.clip(-(ny * .75) - nx * .5 + n * .42, 0, 1) ** 14; rgb = rgb + sp[..., None] * C(MET[mat][5]) * .85
        rgb = rgb + np.clip(ny - .25, 0, 1)[..., None] * C(MET[mat][8]) * .22  # 下からの照り返し
        if edge: rgb = rgb * np.clip((d - .2) / edge, .06, 1)[..., None]
        s.over(rgb, m); return d
    def gem(s, m, cs, fac=None, k=1):  # cs: 暗→明
        s.shadow(m, .6, 5, 4); d = DT(m > .5); q = np.clip(d / max(d.max(), 1), 0, 1); ys = V[m > .5]; y0, y1 = ys.min(), ys.max(); xs = U[m > .5]; x0, x1 = xs.min(), xs.max(); y = (V - y0) / (y1 - y0 + 1e-6); x = (U - x0) / (x1 - x0 + 1e-6)
        t = .05 + .6 * np.clip(y, 0, 1) ** 1.5 + .16 * (1 - q)
        if fac is not None: t = t * .55 + fac * .6
        rgb = ramp(t, cs) * k; hi = np.exp(-(((x - .34) / .2) ** 2 + ((y - .24) / .12) ** 2) * 1.4); rgb = rgb + hi[..., None] * .95; rgb = rgb * np.clip(d / 2.2, .1, 1)[..., None]; s.over(rgb, m); s.add(G(m, 12), cs[-2], .28 * k)
    def add(s, m, c, k=1): s.glow += m[..., None] * C(c) * k
    def light(s, m, c, k=1, core="ffffff", q=(3, 9, 24)):  # 光る線。絵の上に足す
        for i, z in enumerate(q): s.add(G(m, z), c, k * (1.2 + i * .7))
        s.add(m, core, 1.5 * k)
    def field(s, rgb, m, sh=26):  # 枠の中の絵。ふちを暗く、上に薄いつや
        d = DT(m > .5); rgb = rgb * (np.clip(d / sh, 0, 1) ** .7 * .9 + .1)[..., None]; s.over(rgb, m); s.gloss = m
    def aura(s, c, k=.6, q=(14, 44)):
        z = sum(G(s.a, x) for x in q) / len(q); s.back = z[..., None] * C(c) * k
    def out(s, exp=1.15):
        g = s.glow; fr = s.c * 1.0 + g; a = np.clip(s.a + (1 - s.a) * np.clip(g.max(-1) * 1.3, 0, 1), 0, 1); b = getattr(s, "back", 0); rgb = fr + (1 - a)[..., None] * b; ba = np.clip((np.asarray(b).max(-1) if np.ndim(b) else 0) * 1.5, 0, 1); A = a + (1 - a) * ba; rim = np.minimum(np.minimum(X, S - 1 - X), np.minimum(Y, S - 1 - Y))  # ふちまでの距離
        rgb = (1 - np.exp(-rgb * exp * 1.25)) / (1 - math.exp(-1.25 * exp)); rgb = np.clip(rgb, 0, 1) / np.maximum(A, 1e-3)[..., None]
        A = A * np.clip(rim / 34, 0, 1) ** .8  # 光が四角く切れないように
        im = np.dstack([np.clip(rgb, 0, 1) ** (1 / 2.2), np.clip(A, 0, 1)]); pm = im.copy(); pm[..., :3] *= pm[..., 3:]
        z = np.stack([np.asarray(Image.fromarray(pm[..., i]).resize((OUTPX, OUTPX), Image.LANCZOS)) for i in range(4)], -1); z[..., :3] /= np.maximum(z[..., 3:], 1e-3); return Image.fromarray((np.clip(z, 0, 1) * 255).astype(np.uint8), "RGBA")
def ring(m, w0, w1): d = DT(m > .5); return (np.clip(d - w0 + .5, 0, 1) * np.clip(w1 - d + .5, 0, 1)).astype(np.float32)
def inner(m, w): return np.clip(DT(m > .5) - w + .5, 0, 1).astype(np.float32)
def framed(A, m, mat, art, w=34, mat2="dark", w2=10, cut=None):  # 太い枠＋細い内枠＋中の絵
    A.metal(m, "dark", 6); A.metal(ring(m, 4, w), mat, 13, cut=cut); A.field(art, inner(m, w + w2 - 1)); A.metal(ring(m, w + 1, w + w2), mat2, 5, sh=.4)
def wing(A, mats, n=(9, 7, 5), x=.36, y=.12, L=.78, a0=-.25, a1=1.55, w=.17, sc=(1, .72, .46), up=0):  # 外側の長い羽根から順に3段
    for j, (k, s) in enumerate(zip(n, sc)):
        for i in range(k):
            t = i / (k - 1); a = a1 + (a0 - a1) * t; l = L * s * (.62 + .38 * math.sin(math.pi * (.2 + .62 * t))); px, py = x + .05 * j * 0 + .05 * math.sin(a), y - .30 * t * .8 + up
            sx = l * w * 4.2 / (1 + .15 * j); bend = lambda P: [(q[0] - .9 * q[1] ** 2 * (.45 + .4 * t), q[1]) for q in P]; F = tf(bend(feather), px, py, a, l, sx); ln = tf(bend([(0, -.02), (.02, -.25), (.02, -.5), (.03, -.72), (.05, -.93)]), px, py, a, l, sx)
            m = poly(F, mir(F)); c = line((ln, .006), (mir(ln), .006)); A.metal(m, mats[j % len(mats)], 7, ridge=True, cut=c, sh=.8, tint=.05)
def laurel(A, mat, r=.80, n=9, a0=.42, a1=2.0, size=.2, cy=.06):
    st = [(math.sin(a0 + (a1 - a0) * i / 30) * r, cy + math.cos(a0 + (a1 - a0) * i / 30) * r) for i in range(31)]; A.metal(line((st, .022), (mir(st), .022)), mat, 4, ridge=True)
    for i in range(n):
        a = a0 + (a1 - a0) * (i + .3) / n; x, y = math.sin(a) * r, cy + math.cos(a) * r
        for sd in (1, -1):
            F = tf(leaf, x, y, math.pi - a - math.pi / 2 - math.pi / 2 * 0 + sd * .62 + math.pi * 0 + .0, size * (1 - .35 * i / n), size * .62 * (1 - .3 * i / n)); F = tf(leaf, x, y, (math.pi / 2 - a) + sd * .6 , size * (1 - .3 * i / n), size * .6 * (1 - .3 * i / n)); A.metal(poly(F, mir(F)), mat, 5, ridge=True, sh=.7, tint=.05)
def crown(A, y, s, mat="gold", gem=("40000c", "c00020", "ff6070", "ffe0e0"), cx=0):
    b = tf([(-.5, .22), (-.62, -.3), (-.33, -.02), (-.2, -.46), (0, -.08), (.2, -.46), (.33, -.02), (.62, -.3), (.5, .22)], cx, y, 0, s); A.metal(poly(b), mat, 8, ridge=False); bd = tf(path("M-.52 .16 Q0 .30 .52 .16 L.5 .34 Q0 .48 -.5 .34 Z"), cx, y, 0, s); A.metal(poly(bd), mat, 6)
    for px, py in ((-.62, -.33), (-.2, -.5), (.2, -.5), (.62, -.33)): A.metal(disc(cx + px * s, y + py * s, .065 * s), mat, 9, ridge=True)
    A.gem(poly(tf([(0, -.2), (.11, .0), (0, .2), (-.11, 0)], cx, y + .02 * s, 0, s)), gem); [A.gem(disc(cx + px * s, y + .29 * s, .05 * s), gem) for px in (-.3, .3)]; A.gem(disc(cx, y + .33 * s, .055 * s), gem)
def bolt(r, x0, y0, x1, y1, w=.02):
    p = [(x0, y0), (x1, y1)]; d = math.hypot(x1 - x0, y1 - y0) * .22; L = []
    for _ in range(5):
        q = [p[0]]
        for a, b in zip(p, p[1:]): q += [((a[0] + b[0]) / 2 + (r.random() - .5) * d, (a[1] + b[1]) / 2 + (r.random() - .5) * d), b]
        p = q; d *= .52
    L.append((p, w))
    if w > .007:
        for i in range(6, 30, 6): a = p[i]; g = math.atan2(y1 - y0, x1 - x0) + (r.random() - .5) * 2; l = .12 + r.random() * .22; L += bolt(r, *a, a[0] + math.cos(g) * l, a[1] + math.sin(g) * l, w * .45)
    return L
def fire(r, cs, h=1.0, y0=.75, fx=5):
    a, b = noise(r, fx, 4, 1.6), noise(r, fx * 2, 5, 4); yy = (y0 - V) / 1.5; n = map_coordinates(a, [np.clip(Y + (b - .5) * 80, 0, S - 1), np.clip(X + (b - .5) * 230 * (yy + .25), 0, S - 1)], order=1); f = 1 - abs(2 * b - 1); t = h * (.35 + 1.5 * np.clip(n - .22, 0, 1)); q = np.clip(1 - yy / t, 0, 1); return ramp(np.clip(q ** .8 * (.35 + .75 * f), 0, 1), cs) * 1.3
def rays(n, cx=0, cy=0, sharp=.5): a = np.arctan2(V - cy, U - cx); return np.clip((np.cos(a * n) - 1 + sharp) / sharp, 0, 1)
SHIELD = path("M0 -.70 C.16 -.60 .34 -.56 .56 -.58 C.52 -.44 .54 -.30 .56 -.10 C.58 .30 .30 .60 0 .80 C-.30 .60 -.58 .30 -.56 -.10 C-.54 -.30 -.52 -.44 -.56 -.58 C-.34 -.56 -.16 -.60 0 -.70 Z")
fit = lambda P, s, y=0: tf(P, 0, y, 0, s)
RED, GRN, BLU, VIO, AMB = ("300008", "b00020", "ff2848", "ff8090"), ("002010", "008848", "30f090", "d0ffe0"), ("001040", "1050d0", "50b0ff", "e0f8ff"), ("180040", "6020d0", "b080ff", "f0e0ff"), ("401400", "d06000", "ffb030", "fff0c0")
# ---------- 連続正解：盾 ----------
def triple(r):
    A = Art(); m = poly(fit(SHIELD, 1.0)); bg = ramp(noise(r, 4) * 1.3 - .2 + .3 * (V + .6) * 0, ["0c0200", "3a0e04", "8a2c0a"]) * .8; bg += (np.exp(-np.hypot(U, V - .45) * 2.6))[..., None] * C("ff7a20") * .4
    rv = [disc(x, y, .028) for x, y in ((.44, -.49), (-.44, -.49), (.49, -.1), (-.49, -.1), (.36, .39), (-.36, .39), (0, .69), (0, -.6))]; framed(A, m, "bronze", bg, 44, "bronze", 12); [A.metal(z, "gold", 9, ridge=True, sh=.5) for z in rv]
    for i, (x, y0, y1, w0, w1) in enumerate(((-.23, .10, .36, -.02, .46), (0, -.10, .22, -.24, .34), (.23, -.34, .06, -.48, .19))):
        A.metal(line(([(x, w0), (x, w1)], .026)), "gold", 6, ridge=True); A.metal(poly([(x - .078, y0), (x + .078, y0), (x + .078, y1), (x - .078, y1)]), "gold", 14)
    sl = []
    for i in range(3):
        x0, y0, x1, y1 = -.74 + i * .24, .52 + i * .1, .28 + i * .24, -.78 + i * .1; n = 30; a, b = [], []; l = math.hypot(x1 - x0, y1 - y0); nx, ny = -(y1 - y0) / l, (x1 - x0) / l
        for j in range(n + 1): t = j / n; k = math.sin(math.pi * t) ** .8 * .017; q = math.sin(math.pi * t) * .12; x, y = x0 + (x1 - x0) * t + nx * q, y0 + (y1 - y0) * t + ny * q; a.append((x + nx * k, y + ny * k)); b.append((x - nx * k, y - ny * k))
        sl.append(a + b[::-1])
    A.light(poly(*sl), "ff6a18", .62, "fff0d0", (3, 8, 18)); A.aura("ff6a18", .35); return A.out()
def blaze(r):
    A = Art(); T = [(-.05, .2, -.62, 1.0), (.5, .15, -.35, .95), (.95, 0, 0, .8)]
    for a, s, w in ((1.75, .5, .2), (1.35, .66, .24), (.95, .82, .27), (.55, .86, .27), (.2, .72, .24)):
        F = path("M-.5 0 C-.7 -.4 -.1 -.55 -.25 -1 C.3 -.75 .65 -.4 .5 0 Z"); F = tf(F, .30 * math.sin(a), .12 - .24 * math.cos(a), a, s, s * w * 1.9); A.metal(poly(F, mir(F)), "crimson" if s < .6 else "gold", 8, ridge=True)
    m = poly(fit(SHIELD, .86, .04)); framed(A, m, "silver", fire(r, ["000000", "400400", "c01c00", "ff5a00", "ffa828", "fff0a0"], 1.35, .72), 34, "crimson", 11)
    fl = path("M.02 -.50 C.10 -.24 .33 -.12 .33 .16 C.33 .38 .18 .52 0 .52 C-.18 .52 -.33 .38 -.33 .16 C-.33 -.02 -.23 -.10 -.20 -.28 C-.11 -.22 -.07 -.14 -.06 -.05 C.03 -.16 .06 -.32 .02 -.50 Z"); fl2 = path("M.02 .04 C.05 .16 .16 .2 .16 .33 C.16 .43 .09 .48 0 .48 C-.09 .48 -.16 .43 -.16 .33 C-.16 .22 -.02 .18 .02 .04 Z")
    A.metal(poly(fl), "gold", 26, ridge=False); A.gem(poly(fl2), RED, k=1.3); A.metal(poly(star(4, .13, .06, 0, 0, -.62)), "silver", 9, ridge=True); A.gem(disc(0, -.62, .045), RED)
    sp = sum(disc(*(r.random(2) * 1.7 - .85), .004 + .008 * r.random()) for _ in range(45)); A.light(sp, "ff7a20", .9, "ffe0a0", (3, 8)); A.aura("ff3a08", .75); return A.out()
def eye(r):
    A = Art(); laurel(A, "gold", .78, 9, .30, 2.15, .25, -.02)
    for a in (0, .42, -.42): A.metal(poly(tf([(-.045, 0), (0, -.98 + abs(a) * .25), (.045, 0)], 0, .02, a)), "gold", 6, ridge=True)
    m = poly(fit(SHIELD, .84, .06)); bg = ramp(noise(r, 5) * .9 - .1, ["000c06", "024026", "0a8a50"]) * .7 + (rays(18, 0, .02, .7) * np.exp(-np.hypot(U, V) * 1.6))[..., None] * C("50ffa0") * .5; framed(A, m, "gold", bg, 36, "jade", 11)
    ey = path("M-.42 .02 Q0 -.36 .42 .02 Q0 .40 -.42 .02 Z"); em = poly(ey); A.metal(em, "gold", 12); A.over(ramp(.5 + .5 * V, ["03140c", "0a3a24"]) * .8, inner(em, 17)); q = np.hypot(U, V - .02); an = np.arctan2(V - .02, U); fc = np.abs(np.sin(an * 8)) * .5 + .5 * np.clip(q / .16, 0, 1); A.gem(disc(0, .02, .165) * np.clip(em, 0, 1), GRN, fc, 1.35); A.over(np.zeros(3), disc(0, .02, .055)); A.metal(poly(star(4, .10, .022, 0, 0, .02)), "gold", 6, ridge=True, sh=0)
    for i in range(-3, 4): a = i * .30; A.metal(poly(tf([(-.018, -.27), (0, -.27 - (.18 if i % 2 == 0 else .11)), (.018, -.27)], 0, .08, a)), "gold", 5, ridge=True)
    for i in range(-2, 3): a = math.pi + i * .34; A.metal(poly(tf([(-.014, -.27), (0, -.38), (.014, -.27)], 0, -.03, a)), "gold", 5, ridge=True)
    A.gem(poly(tf([(0, -.09), (.06, 0), (0, .09), (-.06, 0)], 0, -.55)), GRN, k=1.3); A.aura("20ff90", .42); return A.out()
def thunder(r):
    A = Art(); wing(A, ["gold", "violet", "gold"], (7, 6, 4), .34, .20, .80, .25, 1.75, .17)
    rr = .70; an = [(-1.32 + 2.64 * i / 6) for i in range(7)]; arc = [(math.sin(-1.45 + 2.9 * i / 50) * rr, .02 - math.cos(-1.45 + 2.9 * i / 50) * rr) for i in range(51)]; A.metal(line((arc, .034)), "gold", 6, ridge=True)
    for a in an:  # 雷神の太鼓
        x, y = math.sin(a) * rr, .02 - math.cos(a) * rr; d = disc(x, y, .118); A.metal(d, "gold", 9); A.metal(disc(x, y, .088), "crimson", 5, sh=.4); T = []
        for k in range(3): z = k * 2.094 + a; T.append(tf(path("M0 -.062 C.034 -.062 .05 -.034 .044 -.006 C.034 .016 .008 .014 0 -.004 C-.006 -.02 .002 -.03 .012 -.03 C.0 -.05 -.03 -.044 -.05 -.018 C-.05 -.046 -.028 -.062 0 -.062 Z"), x, y, z, 1.05))
        A.metal(poly(*T), "gold", 3, sh=.3)
    sh = path("M0 -.62 L.20 -.50 L.52 -.56 L.46 -.30 L.56 -.06 C.50 .34 .28 .60 0 .84 C-.28 .60 -.50 .34 -.56 -.06 L-.46 -.30 L-.52 -.56 L-.20 -.50 Z"); m = poly(fit(sh, .84, .06)); bg = ramp(noise(r, 5) * 1.7 - .45, ["04020e", "1c0c4c", "5030b0", "a080ff"]) * .7; L = bolt(r, -.35, -.5, -.18, .55) + bolt(r, .36, -.5, .15, .6) + bolt(r, .1, -.55, -.32, .1, .012); lm = line(*L); bg = bg + sum(G(lm, q)[..., None] * C("8a5aff") * k for q, k in ((3, 1.5), (10, 2.2))) + lm[..., None] * 1.5
    framed(A, m, "gold", bg, 34, "violet", 11); b = path("M.16 -.56 L-.27 .08 L-.03 .08 L-.17 .62 L.29 -.10 L.05 -.10 L.24 -.56 Z"); bm = poly(b); A.add(G(bm, 22), "ffa010", .22); A.metal(bm, "gold", 16, ridge=True); A.light(line(*(bolt(r, -.86, .1, -.5, .72, .012) + bolt(r, .86, .1, .52, .74, .012))), "8a5aff", .8); A.gem(poly(tf(star(4, .10, .06), 0, -.52)), VIO, k=1.3); A.aura("7a3aff", .8); return A.out()
def sword(A, a, x, y, L=1.5, w=.075, mat="silver", kat=False, hilt="gold"):
    if kat:
        b = path("M-.5 0 L-.5 -.86 C-.5 -.93 -.1 -.98 .75 -1 C.5 -.9 .5 -.86 .5 0 Z"); b = [(p[0] * w + .10 * (p[1] ** 2) * 1.0, p[1] * L) for p in b]; ed = [(w * .22 + .10 * (i / 20) ** 2, -L * i / 20 * .95) for i in range(21)]
        A.metal(poly(tf(b, x, y, a)), mat, 9, cut=line((tf(ed, x, y, a), .007))); hp = [(-.034, 0), (.034, 0), (.03, .40), (-.03, .40)]; A.metal(poly(tf(hp, x, y, a)), "crimson", 8)
        for i in range(5): A.metal(poly(tf([(0, .03 + i * .075), (.026, .06 + i * .075), (0, .09 + i * .075), (-.026, .06 + i * .075)], x, y, a)), "gold", 4, ridge=True, sh=.3)
        A.metal(poly(tf([(-.036, .38), (.036, .38), (.034, .43), (-.034, .43)], x, y, a)), "gold", 5); q = tf([(0, 0)], x, y, a)[0]; A.metal(poly(tf([(-.11, -.026), (.11, -.026), (.11, .026), (-.11, .026)], *q, a)), "gold", 6)
    else:
        A.metal(poly(tf([(-w, 0), (-w * .8, -L * .84), (0, -L), (w * .8, -L * .84), (w, 0)], x, y, a)), mat, 9, ridge=True); A.metal(poly(tf([(-.026, 0), (.026, 0), (.026, .22), (-.026, .22)], x, y, a)), "dark", 6, ridge=True); A.metal(poly(tf(path("M-.20 -.03 Q0 .03 .20 -.03 L.22 -.07 L.24 .03 Q0 .10 -.24 .03 L-.22 -.07 Z"), x, y, a)), hilt, 6); A.metal(poly(tf(star(4, .055, .04, 0, 0, .25), x, y, a)), hilt, 8, ridge=True)
def king(r):
    A = Art(); wing(A, ["gold", "crimson", "gold"], (9, 7, 5), .30, .22, .92, -.02, 1.85, .16)
    sword(A, .62, -.46, .62, 1.36, .06); sword(A, -.62, .46, .62, 1.36, .06)
    m = poly(fit(SHIELD, .80, .13)); bg = ramp(noise(r, 4) * 1.2 - .2, ["080002", "3a0410", "8a0c20"]) * .8 + (rays(20, 0, .1, .6) * np.exp(-np.hypot(U, V - .1) * 1.4))[..., None] * C("ff6020") * .8 + fire(r, ["000000", "300004", "a01000", "ff5010", "ffb040"], .7, .76) * .7; framed(A, m, "gold", bg, 34, "crimson", 11)
    hn = path("M.09 -.10 C.27 -.08 .38 -.18 .33 -.42 C.50 -.24 .44 .06 .13 .07 Z"); A.metal(poly(hn, mir(hn)), "silver", 14, ridge=True); er = path("M.13 .02 L.33 .03 L.24 .12 L.13 .11 Z"); A.metal(poly(er, mir(er)), "gold", 6, ridge=True)  # 雄牛
    A.metal(poly([(-.13, -.12), (.13, -.12), (.18, .06), (.115, .20), (.10, .40), (.05, .47), (-.05, .47), (-.10, .40), (-.115, .20), (-.18, .06)]), "gold", 24); f = [(0, -.15), (.055, -.02), (.035, .28), (0, .34), (-.035, .28), (-.055, -.02)]; A.metal(poly(f), "gold", 10, ridge=True, sh=.5); br = path("M.03 .05 L.16 -.01 L.17 .05 L.05 .10 Z"); A.metal(poly(br, mir(br)), "gold", 6, ridge=True, sh=.8); ee = path("M.055 .10 L.14 .06 L.12 .105 Z"); A.light(poly(ee, mir(ee)), "ff2020", 1, "ffc0a0", (2, 7)); nz = path("M.03 .40 L.075 .37 L.07 .42 Z"); A.over(np.zeros(3), poly(nz, mir(nz))); nr = np.clip(1 - abs(np.hypot(U, V - .49) - .055) / .014, 0, 1); A.metal((nr > .1).astype(np.float32), "silver", 4, ridge=True)
    crown(A, -.56, .56); A.gem(poly(tf([(0, -.10), (.07, 0), (0, .10), (-.07, 0)], 0, .74)), RED, k=1.3); sp = sum(disc(*(r.random(2) * 1.8 - .9), .003 + .007 * r.random()) for _ in range(50)); A.light(sp, "ffa020", .8, "fff0c0", (3, 8)); A.aura("ff3010", .85); return A.out()
# ---------- 参加した週：丸い勲章 ----------
def rookie(r):
    A = Art(); gear = [(math.sin(a) * q, -math.cos(a) * q) for i in range(24) for a, q in ((i * math.pi / 12 - .085, .70), (i * math.pi / 12 - .055, .78), (i * math.pi / 12 + .055, .78), (i * math.pi / 12 + .085, .70))]; A.metal(poly(gear), "bronze", 9); m = disc(0, 0, .70); bg = ramp(.5 - V * .9, ["ff9a40", "a03c10", "2a0c08", "0c0404"]) * .55 + (rays(16, 0, .35, .9) * np.exp(-np.hypot(U, V - .35) * 1.3))[..., None] * C("ffa040") * .9; framed(A, m, "bronze", bg, 44, "gold", 11)
    for i in range(32): a = i * math.pi / 16; A.metal(disc(math.sin(a) * .635, -math.cos(a) * .635, .018), "gold", 6, ridge=True, sh=.4)
    hz = disc(0, .98, .72) * inner(m, 56); A.metal(hz, "bronze", 6, shade=.6); A.metal(line(([(0, -.46), (0, .42)], .036)), "gold", 7, ridge=True); A.metal(poly([(-.13, -.27), (.13, -.27), (.13, .24), (-.13, .24)]), "gold", 20); A.gem(poly(tf([(0, -.13), (.055, 0), (0, .13), (-.055, 0)], 0, -.015)), AMB, k=1.2)
    for s in (1, -1): F = path("M.18 .40 C.36 .36 .46 .20 .47 .02 C.36 .10 .24 .2 .18 .40 Z"); A.metal(poly(F if s > 0 else mir(F)), "bronze", 8, ridge=True)
    A.aura("ff7a20", .35); return A.out()
def katana(r):
    A = Art(); mk = [(math.sin(t) * (.70 + .055 * math.cos(4 * t)), -math.cos(t) * (.70 + .055 * math.cos(4 * t))) for t in np.linspace(0, 6.283, 200)]; m = poly(mk); q = np.hypot(U, V + .02); bg = ramp(noise(r, 5) * 1.4 - .3, ["02040e", "0a1a44", "2a58a8"]) * .6; mo = np.clip((.40 - q) * 120, 0, 1); bg = bg * (1 - mo[..., None]) + ramp(noise(r, 8) * 1.2, ["6a88c0", "d0e0ff", "ffffff"]) * .75 * mo[..., None] + (np.exp(-np.maximum(q - .4, 0) * 7) * (1 - mo))[..., None] * C("5a90ff") * .3
    ct = line(*[([(math.sin(a) * .62 + math.cos(a) * .0, -math.cos(a) * .62), (math.sin(a + .13) * .70, -math.cos(a + .13) * .70)], .008) for a in np.arange(0, 6.28, .131)]); framed(A, m, "silver", bg, 46, "steel", 11, cut=ct)
    for a in (0, math.pi / 2, math.pi, -math.pi / 2): A.gem(disc(math.sin(a) * .67, -math.cos(a) * .67, .042), BLU, k=1.2)
    sword(A, .78, -.52, .50, 1.38, .085, kat=True); sword(A, -.90, .52, .50, 1.38, .085, kat=True)
    pt = path("M0 0 C-.5 -.25 -.42 -.8 -.12 -1 L0 -.84 L.12 -1 C.42 -.8 .5 -.25 0 0 Z"); A.shadow(disc(0, -.02, .17), .6)
    for i in range(5): A.metal(poly(tf(pt, 0, -.02, i * 1.2566, .21, .21)), "plat", 7, ridge=True, sh=.4)
    A.gem(disc(0, -.02, .045), RED, k=1.2); A.aura("3a7aff", .5); return A.out()
def starr(r):
    A = Art(); laurel(A, "gold", .80, 10, .25, 2.35, .23, 0); A.metal(poly(star(8, .93, .40, math.pi / 8 * 0)), "gold", 9, ridge=True, shade=.8); A.metal(poly(star(8, .80, .42, math.pi / 8)), "violet", 9, ridge=True); m = disc(0, 0, .60); bg = ramp(noise(r, 5, 6) * 2 - .55, ["01020c", "101858", "5a30a8", "e070d0"]) * .6; st = sum(disc(*(r.random(2) * 1.2 - .6), .003 + .006 * r.random() ** 2) for _ in range(90)); bg += st[..., None] * 1.6; framed(A, m, "gold", bg, 34, "violet", 10)
    for i in range(24): a = i * math.pi / 12; A.metal(disc(math.sin(a) * .553, -math.cos(a) * .553, .015), "silver", 6, ridge=True, sh=.4)
    P = star(5, .47, .195, 0, 0, .015); sm = poly(P); A.add(G(sm, 22), "ffa010", .2); A.metal(sm, "gold", 60, ridge=True); A.gem(poly(star(5, .15, .062, 0, 0, .015)), AMB, k=1.3); f = np.exp(-abs(V + .30) / .006) * np.exp(-abs(U - .17) * 7) + np.exp(-abs(U - .17) / .006) * np.exp(-abs(V + .30) * 7); A.add(f, "fff4d0", 1.6); A.aura("b060ff", .6); return A.out()
def diamond(r):
    A = Art()
    for a, s, w in ((0, .96, .10), (.42, .86, .10), (.80, .90, .10), (1.2, .80, .09), (1.62, .86, .09), (2.05, .74, .085), (2.5, .72, .08)):  # 結晶の柱
        F = [(-w, 0), (-w, -s * .78), (0, -s), (w, -s * .78), (w, 0)]; F = tf(F, 0, 0, a); mm = poly(F, mir(F)); A.metal(mm, "crimson", 14, ridge=True, tint=.2)
    wing(A, ["gold", "gold"], (6, 5), .30, .34, .66, .75, 1.85, .16, (1, .66)); hx = [(math.sin(i * math.pi / 4 + math.pi / 8) * .66, -math.cos(i * math.pi / 4 + math.pi / 8) * .66) for i in range(8)]; m = poly(hx); bg = ramp(noise(r, 4) * .9, ["0c0006", "480420", "a01048"]) * .7 + (rays(24, 0, 0, .6) * np.exp(-np.hypot(U, V) * 1.7))[..., None] * C("ff70a0") * .8; framed(A, m, "gold", bg, 38, "crimson", 11)
    for i in range(8): a = i * math.pi / 4 + math.pi / 8; A.gem(disc(math.sin(a) * .605, -math.cos(a) * .605, .034), RED, k=1.2)
    y0, y1, y2 = -.27, -.10, .42; T = [-.24, -.08, .08, .24]; M = [-.42, -.21, 0, .21, .42]; tri = []  # 宝石の面
    for i in range(4): tri.append([(M[i], y1), (M[i + 1], y1), (0, y2)])
    tri += [[(-.24, y0), (-.42, y1), (-.21, y1)], [(-.24, y0), (-.08, y0), (-.21, y1)], [(-.08, y0), (-.21, y1), (0, y1)], [(-.08, y0), (.08, y0), (0, y1)], [(.08, y0), (0, y1), (.21, y1)], [(.08, y0), (.24, y0), (.21, y1)], [(.24, y0), (.21, y1), (.42, y1)]]; full = poly([(-.24, y0), (.24, y0), (.42, y1), (0, y2), (-.42, y1)]); A.shadow(full, .8, 14, 12); br = [.45, .95, .30, .70, .75, 1, .55, .92, .4, .85, .6]
    for k, t in enumerate(tri): g = np.clip(br[k] + .25 * np.sin(U * 14 + V * 9 + k) * .6 - V * .25, 0, 1); A.over(ramp(g, ["6a0a30", "e03070", "ff90b8", "ffe0ec", "ffffff"]) * 1.0, poly(t))
    A.add(line(*[(t + [t[0]], .005) for t in tri]), "ffffff", .55); A.add(G(full, 20), "ff4080", .35)
    for x, y, s in ((-.24, -.27, 1), (.30, .02, .7), (.02, .42, .6)): A.add(np.exp(-abs(V - y) / .006) * np.exp(-abs(U - x) * 8 / s) + np.exp(-abs(U - x) / .006) * np.exp(-abs(V - y) * 8 / s), "ffffff", 1.5)
    crown(A, -.66, .36); A.aura("ff2068", .75); return A.out()
def phoenix(r):
    A = Art(); f = fire(r, ["000000", "04104a", "1040c0", "20a0ff", "b0f4ff"], 1.1, .95) * (np.clip(1 - np.hypot(U * 1.0, V - .1) / .95, 0, 1) ** 1.3)[..., None]; A.glow += f * .7; rg = disc(0, -.02, .62); A.metal(ring(rg, 1, 22), "gold", 9); A.metal(ring(rg, 25, 33), "ice", 4)
    for i in range(24): a = i * math.pi / 12; A.metal(poly(tf([(-.022, 0), (0, -.10 if i % 2 else -.15), (.022, 0)], math.sin(a) * .615, -.02 - math.cos(a) * .615, a)), "gold", 5, ridge=True, sh=.4)
    for k, (a, l) in enumerate(((.62, .66), (-.62, .66), (.32, .80), (-.32, .80), (0, .90))):  # 尾
        n = 24; c = [(a * .9 * (t / n) ** 1.0 * .8 + .05 * math.sin(t / n * 6) * (1 if a > 0 else -1 if a else 0), .18 + l * .80 * t / n) for t in range(n + 1)]; w = [.012 + .034 * math.sin(math.pi * min(1, t / n * .92 + .04)) for t in range(n + 1)]; A.metal(poly([(x - z, y) for (x, y), z in zip(c, w)] + [(x + z, y) for (x, y), z in zip(c, w)][::-1]), "ice", 7, ridge=True); ex, ey = c[-3]; A.metal(poly(tf(leaf, ex, ey + .07, 0, .19, .13)), "gold", 6, ridge=True); A.gem(disc(ex, ey - .02, .030), BLU, k=1.4)
    wing(A, ["ice", "plat", "gold"], (10, 8, 6), .13, .12, 1.02, .16, 1.75, .15, (1, .70, .42)); bd = path("M0 -.34 C.13 -.28 .19 -.08 .16 .10 C.13 .26 .06 .34 0 .40 C-.06 .34 -.13 .26 -.16 .10 C-.19 -.08 -.13 -.28 0 -.34 Z"); A.metal(poly(bd), "plat", 22)
    for j in range(4):
        for i in range(-1 - j % 2, 2 + j % 2): 
            if abs(i) <= 1 or j in (1,): x = i * .07 + (0 if j % 2 == 0 else 0); A.metal(poly(tf(leaf, x * .9, -.10 + j * .10, math.pi, .13, .09)), "ice" if j % 2 else "plat", 5, ridge=True, sh=.5)
    for a, l in ((-1.05, .20), (-.72, .27), (-.38, .30), (-.05, .24)): A.metal(poly(tf(feather, -.03, -.50, a, l, l * .42)), "gold", 5, ridge=True)
    nk = path("M-.12 -.20 C-.15 -.36 -.13 -.52 -.02 -.57 C.08 -.61 .17 -.57 .20 -.50 C.14 -.47 .11 -.42 .11 -.36 C.11 -.30 .13 -.26 .12 -.20 C.06 -.14 -.06 -.14 -.12 -.20 Z"); A.metal(poly(nk), "plat", 20)
    for y in (-.34, -.27, -.20):
        for x in (-.06, 0, .06): A.metal(poly(tf(leaf, x, y - .05, math.pi, .10, .07)), "ice", 5, ridge=True, sh=.5)
    bk = path("M.12 -.545 C.24 -.56 .33 -.50 .32 -.37 C.28 -.43 .22 -.44 .14 -.43 Z"); A.metal(poly(bk), "gold", 8, ridge=True, sh=.6); br = path("M-.01 -.545 L.15 -.515 L.14 -.49 L.0 -.51 Z"); A.metal(poly(br), "gold", 4, ridge=True, sh=.8); A.light(poly([(.04, -.497), (.125, -.482), (.07, -.462)]), "20a0ff", .8, "ffffff", (2, 6)); A.gem(poly(tf([(0, -.12), (.075, 0), (0, .12), (-.075, 0)], 0, -.02)), BLU, k=1.3)
    sp = sum(disc(*(r.random(2) * 1.8 - .9), .003 + .007 * r.random()) for _ in range(55)); A.light(sp, "30a0ff", .8, "e0ffff", (3, 8)); A.aura("1a80ff", .45); return A.out()
# ---------- 週間ランキングの順位 ----------
def mosa(r):  # 10位以内：角のついた兜と斧
    A = Art(); ax = path("M.02 -.60 C.20 -.66 .34 -.76 .40 -.88 C.50 -.66 .50 -.42 .40 -.20 C.34 -.32 .20 -.42 .02 -.48 Z")
    for q in (lambda P: tf(P, 0, .22, .72, .98), lambda P: mir(tf(P, 0, .22, .72, .98))):
        A.metal(poly(q([(-.032, -.92), (.032, -.92), (.032, .72), (-.032, .72)])), "bronze", 8, ridge=True); A.metal(poly(q(ax)), "steel", 20); A.metal(poly(q(tf(mir(ax), 0, 0, 0, .72))), "steel", 14); A.metal(poly(q(star(4, .10, .05, 0, 0, -.96))), "gold", 8, ridge=True); A.metal(poly(q([(-.05, .68), (.05, .68), (.03, .80), (-.03, .80)])), "gold", 6)
    m = disc(0, .08, .60); bg = ramp(noise(r, 5) * 1.2 - .2, ["080402", "2c1208", "7a3414"]) * .8 + (np.exp(-np.hypot(U, V - .1) * 2.4))[..., None] * C("ff8030") * .35; framed(A, m, "bronze", bg, 44, "silver", 10)
    for i in range(16): a = (i + .5) * math.pi / 8; A.metal(disc(math.sin(a) * .54, .08 - math.cos(a) * .54, .024), "gold", 7, ridge=True, sh=.4)
    hn = path("M.24 -.06 C.46 -.04 .62 -.20 .60 -.52 C.78 -.24 .72 .14 .28 .16 Z"); A.metal(poly(hn, mir(hn)), "plat", 18, ridge=True, shade=.9); hb = path("M.23 -.10 L.35 -.09 L.37 .17 L.25 .19 Z"); A.metal(poly(hb, mir(hb)), "gold", 7)
    dm = path("M-.30 .16 C-.32 -.22 -.16 -.40 0 -.42 C.16 -.40 .32 -.22 .30 .16 Z"); A.metal(poly(dm), "steel", 40); A.metal(poly(path("M-.035 .10 L-.05 -.42 L0 -.52 L.05 -.42 L.035 .10 Z")), "gold", 7, ridge=True)
    fc = path("M-.33 .08 Q0 .0 .33 .08 L.32 .30 C.30 .46 .20 .56 .10 .62 L.05 .36 L-.05 .36 L-.10 .62 C-.20 .56 -.30 .46 -.32 .30 Z"); ho = path("M.07 .20 C.14 .15 .22 .15 .27 .18 C.24 .27 .14 .31 .07 .27 Z"); A.metal(poly(fc), "silver", 16); A.over(ramp(V * 0, ["050101", "050101"]), poly(ho, mir(ho)))
    ey = tf(ho, .045, .06, 0, .72); A.light(poly(ey, mir(ey)), "ff5a10", .55, "fff0b0", (3, 9)); A.metal(poly(path("M-.35 .06 Q0 -.02 .35 .06 L.35 .13 Q0 .05 -.35 .13 Z")), "gold", 7); A.gem(poly(tf([(0, -.07), (.05, 0), (0, .07), (-.05, 0)], 0, .06)), AMB, k=1.2)
    A.aura("ff8030", .4); return A.out()
def sanketsu(r):  # 3位以内：三本の剣と三つの冠
    A = Art(); laurel(A, "silver", .80, 10, .30, 2.2, .24, 0)
    for a in (.58, -.58, 0): x, y = (-.46 if a > 0 else .46 if a < 0 else 0), .62; sword(A, a, x, y, 1.62 if a else 1.55, .085, "ice" if a == 0 else "silver")
    m = poly(fit(SHIELD, .74, .14)); bg = ramp(noise(r, 5) * 1.3 - .25, ["01040e", "08245c", "2470d0"]) * .8 + (rays(16, 0, .12, .7) * np.exp(-np.hypot(U, V - .12) * 2))[..., None] * C("70c0ff") * .5; framed(A, m, "silver", bg, 34, "gold", 10)
    for x, y, s, t in ((-.19, .30, .27, "bronze"), (.19, .30, .27, "silver"), (0, -.02, .40, "gold")): crown(A, y, s, t, BLU, x)
    A.metal(poly(star(4, .13, .05, 0, 0, .58)), "gold", 8, ridge=True); A.gem(disc(0, .58, .035), BLU, k=1.3); A.aura("50a0ff", .5); return A.out()
def tenka(r):  # 1位：金の鍬形の兜
    A = Art(); A.metal(poly(star(24, .92, .66)), "gold", 9, ridge=True, shade=.85); m = disc(0, 0, .72); sun = np.exp(-np.hypot(U, V + .05) * 1.5)[..., None]; bg = ramp(noise(r, 4) * 1.2 - .2, ["100002", "5a0410", "b81420"]) * .8 + sun * C("ff5020") * .6 + (rays(16, 0, 0, .8) * .5)[..., None] * C("ff8030") * .4; framed(A, m, "gold", bg, 34, "crimson", 10)
    for j in range(4):  # しころ
        y = .02 + j * .115; w = .40 + j * .055; F = path(f"M.18 {y} C.30 {y} {w - .04} {y + .03} {w} {y + .10} L{w + .02} {y + .21} C{w - .10} {y + .16} .30 {y + .14} .20 {y + .15} Z"); A.metal(poly(F, mir(F)), "crimson" if j % 2 == 0 else "dark", 8); L = [(w + .02, y + .205), (w - .09, y + .155), (.22, y + .14)]; A.metal(line((L, .012), (mir(L), .012)), "gold", 4, sh=.3)
    ku = path("M.05 -.20 C.16 -.24 .26 -.38 .25 -.62 C.25 -.78 .30 -.90 .42 -.98 C.40 -.90 .41 -.84 .47 -.80 C.53 -.56 .40 -.22 .08 -.08 Z"); A.metal(poly(ku, mir(ku)), "gold", 16, ridge=True)
    A.metal(poly(path("M-.31 .06 C-.34 -.24 -.18 -.40 0 -.41 C.18 -.40 .34 -.24 .31 .06 Z")), "dark", 40, cut=line(*[([(x * .25, -.40), (x, .06)], .008) for x in (-.24, -.16, -.08, .08, .16, .24)]))
    for x in (-.20, -.10, 0, .10, .20):
        for t in (.35, .6, .85): A.metal(disc(x * (.3 + .8 * t), -.40 + .44 * t, .013), "gold", 5, ridge=True, sh=.3)
    A.metal(poly(path("M-.40 .10 C-.24 -.06 .24 -.06 .40 .10 C.24 .05 -.24 .05 -.40 .10 Z")), "gold", 8)
    mk = path("M-.22 .20 C-.12 .26 -.07 .22 0 .20 C.07 .22 .12 .26 .22 .20 C.24 .36 .16 .50 .08 .56 L0 .60 L-.08 .56 C-.16 .50 -.24 .36 -.22 .20 Z"); A.over(ramp(V * 0, ["040103", "040103"]), poly(path("M-.23 .05 L.23 .05 L.22 .26 L-.22 .26 Z"))); e = path("M.045 .15 L.17 .10 L.15 .155 Z"); A.light(poly(e, mir(e)), "ff3010", .6, "ffe0a0", (3, 9))
    A.metal(poly(mk), "steel", 16); A.metal(poly(path("M-.05 .19 L0 .10 L.05 .19 L.045 .28 L-.045 .28 Z")), "steel", 9, ridge=True); A.over(ramp(V * 0, ["040103", "040103"]), poly(path("M-.09 .37 Q0 .33 .09 .37 Q0 .42 -.09 .37 Z")))
    for sd in (1, -1): F = path("M.02 .32 C.08 .29 .14 .31 .18 .38 C.12 .36 .07 .35 .02 .345 Z"); A.metal(poly(F if sd > 0 else mir(F)), "plat", 5, ridge=True, sh=.4)
    A.metal(disc(0, -.18, .125), "gold", 12); A.metal(poly(star(8, .10, .055, 0, 0, -.18)), "crimson", 6, ridge=True, sh=.4); A.gem(disc(0, -.18, .04), RED, k=1.3)
    sp = sum(disc(*(r.random(2) * 1.7 - .85), .004 + .007 * r.random()) for _ in range(35)); A.light(sp, "ffa020", .8, "fff0c0", (3, 8)); A.aura("ff6018", .6); return A.out()
def musou(r):  # 1位を3回：鬼の面と交差した刀
    A = Art(); f = fire(r, ["000000", "14043a", "4a10b0", "9a40ff", "f0c8ff"], 1.15, .95) * (np.clip(1 - np.hypot(U, V - .05) / .98, 0, 1) ** 1.1)[..., None]; A.glow += f * .8
    for a in (.86, -.86): sword(A, a, -.60 if a > 0 else .60, .56, 1.80, .095, kat=True)
    for i in range(7):  # たてがみ
        a = -1.9 + i * .633; 
        if abs(a) < .2: continue
        F = path("M-.5 0 C-.6 -.4 -.2 -.6 .1 -1 C.3 -.6 .6 -.35 .5 0 Z"); A.metal(poly(tf(F if a > 0 else mir(F), .22 * math.sin(a), .10 - .2 * math.cos(a), a, .56, .24)), "violet", 9, ridge=True)
    hn = path("M.12 -.26 C.22 -.42 .24 -.62 .16 -.92 C.42 -.74 .50 -.40 .34 -.16 Z"); A.metal(poly(hn, mir(hn)), "gold", 20, ridge=True, cut=line(*[([(.10, y), (.44, y - .06)], .008) for y in (-.32, -.40, -.48, -.56, -.64)], *[([(-.10, y), (-.44, y - .06)], .008) for y in (-.32, -.40, -.48, -.56, -.64)]))
    fc = path("M0 -.34 C.16 -.36 .32 -.30 .38 -.14 C.44 .02 .42 .20 .36 .36 C.30 .54 .16 .68 0 .72 C-.16 .68 -.30 .54 -.36 .36 C-.42 .20 -.44 .02 -.38 -.14 C-.32 -.30 -.16 -.36 0 -.34 Z"); A.metal(poly(fc), "crimson", 46)
    so = path("M.05 .0 C.14 -.10 .28 -.12 .37 -.06 C.38 .05 .28 .14 .12 .11 Z"); A.over(ramp(V * 0, ["0a0006", "0a0006"]), poly(so, mir(so)))
    ey = path("M.09 .055 C.16 -.02 .26 -.045 .33 -.02 C.29 .07 .19 .10 .09 .055 Z"); A.metal(poly(ey, mir(ey)), "gold", 10); A.gem(poly(tf([(0, -.045), (.022, 0), (0, .045), (-.022, 0)], .215, .025), tf([(0, -.045), (.022, 0), (0, .045), (-.022, 0)], -.215, .025)), RED); A.light(poly(tf(ey, .02, 0, 0, .9), mir(tf(ey, .02, 0, 0, .9))), "ffb020", .16, "ffe080", (4, 12))
    bw = path("M.02 .05 C.08 -.10 .24 -.20 .43 -.20 C.40 -.12 .34 -.09 .28 -.08 C.18 -.06 .10 .0 .05 .09 Z"); A.metal(poly(bw, mir(bw)), "gold", 11, ridge=True); ns = path("M0 .02 C.05 .06 .05 .14 .13 .20 C.12 .28 .05 .29 0 .27 C-.05 .29 -.12 .28 -.13 .20 C-.05 .14 -.05 .06 0 .02 Z"); A.metal(poly(ns), "crimson", 16)
    mo = path("M-.25 .36 C-.12 .30 .12 .30 .25 .36 C.24 .52 .12 .60 0 .61 C-.12 .60 -.24 .52 -.25 .36 Z"); A.metal(poly(tf(mo, 0, -.045, 0, 1.1)), "gold", 9); A.over(ramp(V * 0, ["120004", "120004"]), poly(mo)); T = [[(x - .028, .335), (x + .028, .335), (x + .022, .41), (x - .022, .41)] for x in (-.09, -.03, .03, .09)] + [[(x - .026, .59 - abs(x) * .3), (x + .026, .59 - abs(x) * .3), (x + .02, .51), (x - .02, .51)] for x in (-.055, 0, .055)]; A.metal(poly(*T), "plat", 7, sh=.3)
    fg = path("M.13 .32 L.215 .34 C.21 .43 .19 .49 .165 .53 C.14 .47 .13 .40 .13 .32 Z"); fu = path("M.09 .60 L.17 .55 C.185 .48 .18 .42 .165 .36 C.12 .42 .09 .50 .09 .60 Z"); A.metal(poly(fg, mir(fg)), "plat", 10, ridge=True); A.metal(poly(tf([(0, -.13), (.07, 0), (0, .13), (-.07, 0)], 0, -.20)), "gold", 9); A.gem(poly(tf([(0, -.09), (.045, 0), (0, .09), (-.045, 0)], 0, -.20)), VIO, k=1.4)
    sp = sum(disc(*(r.random(2) * 1.8 - .9), .003 + .007 * r.random()) for _ in range(45)); A.light(sp, "a050ff", .8, "f0e0ff", (3, 8)); A.aura("8030ff", .8); return A.out()
def shinwa(r):  # 1位を10回：翼と光輪の大杯
    A = Art(); ry = rays(24, 0, -.12, .45) * np.exp(-np.hypot(U, V + .12) * 1.1) * np.clip(1 - np.hypot(U, V + .1) / .98, 0, 1); A.add(ry, "ffc040", 1.1)
    wing(A, ["plat", "ice", "plat"], (10, 8, 6), .26, .26, .98, .10, 1.78, .15, (1, .72, .45)); h = disc(0, -.14, .54); A.metal(ring(h, 1, 26), "gold", 10)
    for i in range(20): a = (i + .5) * math.pi / 10; A.metal(poly(tf([(-.035, 0), (0, -.17 if i % 2 else -.11), (.035, 0)], math.sin(a) * .53, -.14 - math.cos(a) * .53, a)), "gold", 6, ridge=True, sh=.4)
    for i in range(10): a = i * math.pi / 5; A.gem(disc(math.sin(a) * .505, -.14 - math.cos(a) * .505, .028), (RED, BLU, GRN, VIO, AMB)[i % 5], k=1.3)
    for y, w, hh in ((.74, .34, .12), (.64, .26, .11)): A.metal(poly(path(f"M{-w} {y + hh} L{-w * .86} {y} Q0 {y - .04} {w * .86} {y} L{w} {y + hh} Q0 {y + hh + .06} {-w} {y + hh} Z")), "gold", 12)
    A.metal(poly(path("M-.06 .30 C-.04 .44 -.07 .54 -.19 .65 L.19 .65 C.07 .54 .04 .44 .06 .30 Z")), "gold", 16); A.metal(poly(path("M-.11 .42 Q0 .36 .11 .42 L.10 .50 Q0 .55 -.10 .50 Z")), "gold", 14)
    hd = path("M.33 -.26 C.52 -.36 .62 -.20 .54 -.02 C.47 .13 .34 .19 .22 .22 L.23 .15 C.34 .10 .42 .03 .46 -.08 C.50 -.20 .44 -.25 .34 -.17 Z"); A.metal(poly(hd, mir(hd)), "gold", 9, ridge=True)
    bw = path("M-.38 -.34 C-.37 .02 -.24 .26 -.06 .36 L.06 .36 C.24 .26 .37 .02 .38 -.34 Z"); A.metal(poly(bw), "gold", 60)
    for i in range(7): F = tf(leaf, (i - 3) * .062, .32 - abs(i - 3) * .022, (i - 3) * .22, .28, .11); A.metal(poly(F), "gold", 7, ridge=True, sh=.6)
    A.over(ramp(.5 + (V + .36) * 5, ["1c0a00", "5c2c00", "ffd050"]), draw(lambda d, q: [d.ellipse(q([(-.36, -.41), (.36, -.29)])[0] + q([(-.36, -.41), (.36, -.29)])[1], fill=255)])); A.metal(poly(path("M-.41 -.36 Q0 -.22 .41 -.36 L.40 -.27 Q0 -.13 -.40 -.27 Z")), "plat", 8)
    P = star(5, .20, .085, 0, 0, -.02); A.metal(poly(star(5, .245, .11, 0, 0, -.02)), "gold", 8); A.gem(poly(P), ("0a1060", "4040e0", "60c0ff", "ffe0ff"), rays(5, 0, -.02, 1.4) * .25, k=1.0); A.glow *= (1 - A.a * .85)[..., None]
    crown(A, -.68, .42, "gold", RED)
    for x, y, s in ((-.33, -.30, .7), (.10, -.12, .45)): A.add(np.exp(-abs(V - y) / .006) * np.exp(-abs(U - x) * 8 / s) + np.exp(-abs(U - x) / .006) * np.exp(-abs(V - y) * 8 / s), "ffffff", 1.4)
    sp = sum(disc(*(r.random(2) * 1.8 - .9), .003 + .008 * r.random()) for _ in range(60)); A.light(sp, "ffd060", .8, "ffffff", (3, 8)); A.aura("ffb030", .55); return A.out()
F = [("triple", triple, 3), ("blaze", blaze, 5), ("eye", eye, 7), ("thunder", thunder, 11), ("king", king, 13), ("rookie", rookie, 4), ("katana", katana, 8), ("star", starr, 9), ("diamond", diamond, 21), ("phoenix", phoenix, 2),
     ("mosa", mosa, 6), ("sanketsu", sanketsu, 10), ("tenka", tenka, 12), ("musou", musou, 14), ("shinwa", shinwa, 15)]
ZOOM = {"triple": 1.12, "blaze": 1.0, "eye": .98, "thunder": .87, "king": .85, "rookie": 1.12, "katana": 1.12, "star": 1.0, "diamond": .92, "phoenix": .87, "mosa": 1.0, "sanketsu": .95, "tenka": .98, "musou": .98, "shinwa": .81}
OUT = Path(__file__).resolve().parent.parent / "site" / "title"
def small(im):  # 名前の横に出す小さい版。まわりの光を落として、絵を枠いっぱいに寄せる
    a = np.asarray(im).copy(); a[..., 3] = np.clip((a[..., 3].astype(np.float32) - 120) * 1.9, 0, 255).astype(np.uint8); im = Image.fromarray(a, "RGBA"); x0, y0, x1, y1 = im.getbbox(); w = max(x1 - x0, y1 - y0); q = Image.new("RGBA", (w, w)); q.paste(im.crop((x0, y0, x1, y1)), ((w - x1 + x0) // 2, (w - y1 + y0) // 2)); return q.resize((96, 96), Image.LANCZOS)
def run(a): n, f, s = a; view(ZOOM[n]); im = f(np.random.default_rng(s)); im.save(OUT / f"{n}.webp", quality=82, method=6); small(im).save(OUT / "s" / f"{n}.webp", quality=84, method=6)
if __name__ == "__main__":
    (OUT / "s").mkdir(parents=True, exist_ok=True)
    with Pool() as p: p.map(run, [x for x in F if len(sys.argv) < 2 or x[0] in sys.argv[1:]], chunksize=1)
