# クイズの称号の札に敷く絵を描いて site/title/*.webp に書き出す。1080x264（表示は 360x88）
# 使い方: pip install numpy scipy pillow && python scripts/quiz_titles.py [名前 ...]
import sys, math, numpy as np
from pathlib import Path
from multiprocessing import Pool
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter as G, map_coordinates
W, H = 1080, 264
Y, X = np.mgrid[0:H, 0:W].astype(np.float32); U, V = X / H, Y / H; CX, CY = W / H / 2, .5
def noise(r, fx, fy, o=5):
    out = np.zeros((H, W), np.float32); a = 1; s = 0
    for _ in range(o):
        g = r.random((int(fy) + 3, int(fx) + 3)).astype(np.float32)
        out += a * map_coordinates(g, [V * fy, U / (W / H) * fx], order=3, mode="wrap"); s += a; a *= .5; fx *= 2; fy *= 2
    return out / s
def mask(f):  # f(draw, 倍率) で白く描く
    im = Image.new("L", (W * 2, H * 2)); f(ImageDraw.Draw(im)); return np.asarray(im.resize((W, H), Image.LANCZOS), np.float32) / 255
def pts(p): return [(x * 2, y * 2) for x, y in p]
C = lambda h: np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], np.float32) ** 2.2
def add(im, m, c, k=1): im += m[..., None] * C(c) * k
def glow(im, m, c, k=1, core="ffffff", s=(3, 9, 28)):
    for i, q in enumerate(s): add(im, G(m, q), c, k * (1.2 + i * .9))
    add(im, m, core, 1.6 * k)
def ramp(t, cs):  # 0..1 を色の並びへ
    t = np.clip(t, 0, 1) * (len(cs) - 1); a = np.stack([C(c) for c in cs]); i = np.minimum(t.astype(int), len(cs) - 2); f = (t - i)[..., None]; return a[i] * (1 - f) + a[i + 1] * f
def rays(cx, cy, n, r, p=3): a = np.arctan2(V - cy, U - cx); q = r.random(n) * 6.283; return sum(np.abs(np.cos((a - x) / 2)) ** (9000 / p) * (.2 + .8 * r.random()) for x in q)
def sparks(r, n, up=1):
    m = np.zeros((H, W), np.float32)
    def f(d):
        for _ in range(n):
            x, y, s = r.random() * W, r.random() ** up * H, r.random() ** 3 * 3.2 + .7; d.ellipse([(x - s) * 2, (y - s) * 2, (x + s) * 2, (y + s) * 2], fill=int(110 + 145 * r.random()))
    return mask(f)
def warp(n, dx, dy): return map_coordinates(n, [np.clip(Y + dy, 0, H - 1), np.clip(X + dx, 0, W - 1)], order=1)
def fire(r, h, cs, fx=9):  # 舌の形に伸びる炎。根元だけ明るく、先は暗い赤
    a, b = noise(r, fx, 1.1, 4), noise(r, fx * 2, 2.4, 5); yy = 1 - V
    n = warp(a, (b - .5) * 190 * (yy + .25), (b - .5) * 110); f = 1 - abs(2 * warp(b, (a - .5) * 160, 0) - 1)
    t = h * (.35 + 1.5 * np.clip(n - .22, 0, 1)); q = np.clip(1 - yy / t, 0, 1)
    return ramp(np.clip(q ** .8 * (.35 + .75 * f), 0, 1), cs) * 1.5
def bolt(r, x0, y0, x1, y1, w=5, br=.35, out=None):
    out = [] if out is None else out; p = [(x0, y0), (x1, y1)]; d = math.hypot(x1 - x0, y1 - y0) * .2
    for _ in range(6):
        q = [p[0]]
        for a, b in zip(p, p[1:]): q += [((a[0] + b[0]) / 2 + (r.random() - .5) * d, (a[1] + b[1]) / 2 + (r.random() - .5) * d), b]
        p = q; d *= .52
    out.append((p, w))
    if w > 1.6:
        for i in range(8, 56, 8):
            if r.random() < br + .25: a = p[i]; g = math.atan2(y1 - y0, x1 - x0) + (r.random() - .5) * 1.9; l = 40 + r.random() * 110; bolt(r, *a, a[0] + math.cos(g) * l, a[1] + math.sin(g) * l, w * .45, br * .6, out)
    return out
def lines(L): return mask(lambda d: [d.line(pts(p), fill=255, width=max(1, int(w * 2)), joint="curve") for p, w in L])
def poly(*P): return mask(lambda d: [d.polygon(pts(p), fill=255) for p in P])
def slash(x0, y0, x1, y1, w):  # 両端が細い斬撃
    n = 40; dx, dy = x1 - x0, y1 - y0; l = math.hypot(dx, dy); nx, ny = -dy / l, dx / l; a, b = [], []
    for i in range(n + 1):
        t = i / n; k = math.sin(math.pi * t) ** .8 * w; c = math.sin(math.pi * t) * l * .05; x, y = x0 + dx * t + nx * c, y0 + dy * t + ny * c; a.append((x + nx * k, y + ny * k)); b.append((x - nx * k * .3, y - ny * k * .3))
    return a + b[::-1]
def base(cs, r, k=.5): return ramp(np.clip(noise(r, 6, 2.4) * 1.4 - .25, 0, 1), cs) * k
def triple(r):
    im = base(["0a0302", "3a1206", "7a2c0c"], r); add(im, rays(.5, 1.4, 60, r), "ff7a2a", .13)
    s = [slash(90 + i * 95, 285, 330 + i * 95, -25, 15 + i * 3) for i in range(3)] + [slash(660 + i * 95, 285, 900 + i * 95, -25, 21 - i * 3) for i in range(3)]
    glow(im, poly(*s), "ff6a1c", .8, "fff0d0"); add(im, sparks(r, 170), "ffb060", 2.2); return im
def blaze(r):
    im = base(["0a0000", "2c0302", "5a0a02"], r); im += fire(r, 1.5, ["000000", "500400", "c81e00", "ff5a00", "ffa020", "ffe890"]); im += np.flip(fire(r, .9, ["000000", "300200", "b01800", "ff6a10", "ffc860"], fx=15), 1) * .6
    m = sparks(r, 220); add(im, m, "ffb040", 3); add(im, G(m, 4), "ff6010", 4); return im
def eye(r):
    im = base(["000806", "04291c", "0b5a38"], r); d = np.hypot((U - CX), (V - CY)); a = np.arctan2(V - CY, U - CX); lid = .5 * np.clip(1 - ((U - CX) / 1.75) ** 2, 0, 1) ** .9; ins = np.clip((lid - abs(V - CY)) * 60, 0, 1)
    fib = noise(r, 4, 4) * .5 + .5 * np.interp(a, np.linspace(-3.15, 3.15, 260), G(r.random(260), .8)); iris = np.clip((.47 - d) * 40, 0, 1) * ins
    im *= 1 - ins[..., None] * .55; im += ramp(np.clip(fib * 1.5 - .35, 0, 1), ["032012", "0c8a4c", "e8d040", "fffbd0"]) * (iris * np.clip(d * 3.1, .1, 1.3))[..., None] * 1.5
    e = np.exp(-((lid - abs(V - CY)) / .008) ** 2) * (abs(U - CX) < 1.72); glow(im, e, "ffd040", .55, "fff4c0"); ring = np.exp(-((d - .47) / .008) ** 2) * ins; glow(im, ring, "60ff90", .5)
    for q in (.62, .8): add(im, np.exp(-((d - q) / .004) ** 2) * (np.cos(a * 24) > .1), "ffd860", .55)
    add(im, rays(CX, CY, 70, r) * (1 - ins), "18c878", .22); add(im, sparks(r, 90), "d8ffb0", 1.6); return im
def thunder(r):
    n = noise(r, 7, 3, 6); im = ramp(np.clip(n * 1.9 - .55, 0, 1), ["04020e", "1a0c44", "4a2a9c", "8a6ae0"]) * .75; L = []
    for x0, x1 in ((120, 210), (330, 250), (800, 880), (1010, 930)): L += bolt(r, x0, -10, x1, 275, 6)
    L += bolt(r, 230, 30, 840, 215, 3, .5); m = lines(L); glow(im, m, "8a5aff", 1, "ffffff", (2, 8, 30)); add(im, G(m, 5), "ffe060", 1.6); add(im, sparks(r, 80), "d8c8ff", 2); return im
def king(r):
    im = base(["060000", "2a0206", "5c0410"], r, .8); add(im, rays(CX, .55, 120, r, 2), "ff4a18", .3); im += fire(r, 1.1, ["000000", "3a0008", "a80a18", "ff4a10", "ffb840"], fx=11) * .8
    P = []  # 冠を大きく後ろに置く
    top = [(-300, 8), (-215, 120), (-150, -14), (-75, 105), (0, -40), (75, 105), (150, -14), (215, 120), (300, 8)]; c = [(540 + x, 34 + y * .82) for x, y in top]; P = c + [(540 + 268, 236), (540 - 268, 236)]
    m = poly(P); shade = ramp(np.clip(.5 + .5 * np.sin(U * 9 + V * 5 + noise(r, 5, 3) * 5), 0, 1), ["1c0800", "5a2a02", "c07a10", "ffd860"]); im = im * (1 - m[..., None] * .85) + shade * m[..., None] * .5
    e = lines([(P + [P[0]], 4), ([(278, 212), (802, 212)], 3), ([(270, 224), (810, 224)], 2)]); glow(im, e, "ffb020", .75, "fff2b0"); j = mask(lambda d: [d.ellipse([(540 + x - s) * 2, (34 + y * .82 - s) * 2, (540 + x + s) * 2, (34 + y * .82 + s) * 2], fill=255) for x, y, s in ((-300, 8, 9), (-150, -14, 10), (0, -24, 12), (150, -14, 10), (300, 8, 9))]); glow(im, j, "ff2040", 1, "ffb0b0"); add(im, sparks(r, 200), "ffd060", 2.6); return im
def rookie(r):
    im = ramp(np.clip(V * 1.25, 0, 1), ["06040f", "2a1020", "8a3414", "d0601c"]) * .42; add(im, np.exp(-(np.hypot(U - CX, (V - 1.05)) / .5) ** 2), "ffb050", 1.8); add(im, rays(CX, 1.05, 46, r, 2), "ff9a40", .28)
    x = 40; L = []; B = []; y = 215
    while x < 1060:
        u = r.random() < .68; h = 22 + r.random() * 40; y2 = y - h if u else y + h * .75; B.append([(x - 13, min(y, y2)), (x + 13, min(y, y2)), (x + 13, max(y, y2)), (x - 13, max(y, y2))]); L.append(([(x, min(y, y2) - 14 - r.random() * 18), (x, max(y, y2) + 10 + r.random() * 16)], 2.5)); y = np.clip(y2, 45, 235); x += 38
        if y < 60: y = 150
    m = np.maximum(poly(*B), lines(L)); glow(im, m, "ff7a2a", .4, "ffb060"); add(im, sparks(r, 90), "ffd8a0", 1.6); return im
def katana(r):
    im = ramp(np.clip(noise(r, 5, 2) * 1.5 - .35, 0, 1), ["02040c", "0a1a3c", "24508c"]) * .55; d = np.hypot(U - CX, V - .5); moon = np.clip((.44 - d) * 90, 0, 1); im = im * (1 - moon[..., None]) + ramp(np.clip(noise(r, 9, 5) * 1.3 - .1, 0, 1), ["7a96c8", "dce8ff", "ffffff"]) * moon[..., None] * .5; add(im, np.exp(-np.maximum(d - .44, 0) * 5) * (1 - moon), "5a90ff", .6)
    for f in (1, -1):
        g = lambda P: [(540 + f * (x - 540), y) for x, y in P]
        bl = poly(g([(300, 214), (860, 26), (905, 2), (872, 48), (306, 230)])); ed = lines([(g([(303, 226), (872, 42), (905, 2)]), 3)]); hd = poly(g([(300, 208), (130, 262), (138, 284), (308, 234)])); gd = poly(g([(290, 196), (304, 192), (318, 240), (304, 244)]))
        im = im * (1 - np.maximum.reduce([bl, hd, gd])[..., None]); im += ramp(np.clip(V * 1.2 + .1, 0, 1), ["f4f8ff", "8aa4cc", "dbe6fa"]) * bl[..., None] * .75; add(im, hd * (.5 + .5 * np.sign(np.sin((X * f - Y) * .22))), "a01830", .8); add(im, gd, "ffcc50", 1.1); glow(im, ed, "70a8ff", .7)
    add(im, sparks(r, 90), "cfe0ff", 1.8); return im
def star(r):
    im = ramp(np.clip(noise(r, 5, 2.5, 6) * 2 - .55, 0, 1), ["01020c", "0a1450", "4a2a90", "c060c0"]) * .55; add(im, sparks(r, 420), "e8f0ff", 1.7); d = np.hypot(U - CX, V - .46); a = np.arctan2(V - .46, U - CX)
    add(im, np.exp(-d * 5), "ffd860", 1.8); k = (.055 / (abs(U - CX) * 6 + .06)) * .02 / (abs(V - .46) + .02) ; f = np.exp(-abs(V - .46) / (.012 + .02 * np.exp(-abs(U - CX) * 2))) * np.exp(-abs(U - CX) * 1.1) + np.exp(-abs(U - CX) / .02) * np.exp(-abs(V - .46) * 2.6); add(im, f, "fff0b0", 2.4)
    p = [(540 + math.sin(i * math.pi / 5) * (112 if i % 2 == 0 else 46), 124 - math.cos(i * math.pi / 5) * (112 if i % 2 == 0 else 46)) for i in range(10)]; m = poly(p); im = im * (1 - m[..., None] * .7) + ramp(np.clip(.5 + .5 * np.cos(a * 5 + np.sign(np.sin(a * 5 + 1.57)) * 1), 0, 1), ["c87800", "ffd030", "fffbd8"]) * m[..., None] * .75; glow(im, lines([(p + [p[0]], 3)]), "ffc030", .8, "ffffff")
    for x, y, l in ((210, 40, 190), (980, 60, 170), (330, 190, 120)): t = np.clip(((X - x) * -.94 + (Y - y) * .34) * -1 / l, 0, 1); q = abs((X - x) * .34 + (Y - y) * .94); add(im, np.exp(-q / (.6 + 2.2 * t)) * t * (((X - x) * .94 - (Y - y) * .34) < l), "bfe0ff", 2.2)
    return im
def diamond(r):
    from scipy.spatial import Delaunay
    P = np.concatenate([np.stack([r.random(95) * (W + 200) - 100, r.random(95) * (H + 120) - 60], 1), [[-200, -200], [W + 200, -200], [-200, H + 200], [W + 200, H + 200]]]); T = Delaunay(P); t = T.find_simplex(np.stack([X.ravel(), Y.ravel()], 1)).reshape(H, W); b = r.random(len(T.simplices)) ** 1.6; g = r.random((len(T.simplices), 2)) * 2 - 1
    v = b[t] + (g[t, 0] * (U - CX) * .25 + g[t, 1] * (V - .5) * .5); im = ramp(np.clip(v, 0, 1), ["0c0208", "2c0214", "7a0830", "d02058", "ff9ab8"]) * .62
    e = lines([([tuple(P[s[i]]), tuple(P[s[(i + 1) % 3]])], 1.2) for s in T.simplices for i in range(3)]); glow(im, e * .6, "ffb040", .35, "ffe8b0", (2, 6)); q = np.zeros((H, W), np.float32)
    for _ in range(9): x, y, s = r.random() * W / H, r.random(), .5 + r.random(); q += np.exp(-abs(U - x) * 9 / s) * np.exp(-abs(V - y) * 140) + np.exp(-abs(V - y) * 9 / s) * np.exp(-abs(U - x) * 140)
    add(im, q, "ffffff", 2.4); return im
def phoenix(r):
    im = base(["01020c", "08123c", "101c70"], r, .8); im += fire(r, 1.05, ["000000", "04104a", "1040c0", "20a0ff", "a0f0ff"], fx=10) * .7; L = []
    for f in (1, -1):
        for j in range(3):
            for i in range(17):
                t = i / 16; g = -1.42 + t * 1.55; l = (470 - j * 125) * (1 - .32 * t); x0, y0 = 540 + f * (50 + t * 30), 150 + t * 40; p = []
                for k in range(15): s = k / 14; h = g + s * (.55 - .3 * t); p.append((x0 + f * math.cos(h) * l * s, y0 + math.sin(h) * l * s * .62))
                w = 11 - j * 2; a = [(x, y - w * math.sin(math.pi * min(1, (n / 14) ** .7 * .98 + .02))) for n, (x, y) in enumerate(p)]; L.append(a + p[::-1])
    m = sum(poly(*L[i::3]) * .5 for i in range(3)); add(im, m, "3a7cff", .55); e = lines([(a + [a[0]], 1.3) for a in L]); glow(im, e * .75, "2a8cff", .42, "d8fbff", (2, 7, 24)); add(im, np.exp(-(np.hypot(U - CX, (V - .55) * 1.2) / .3) ** 2), "a0f0ff", 1.3); add(im, sparks(r, 170), "a0e8ff", 2.2); return im
F = [("triple", triple, 3), ("blaze", blaze, 5), ("eye", eye, 7), ("thunder", thunder, 11), ("king", king, 13), ("rookie", rookie, 4), ("katana", katana, 8), ("star", star, 9), ("diamond", diamond, 21), ("phoenix", phoenix, 2)]
OUT = Path(__file__).resolve().parent.parent / "site" / "title"
def run(a):
    n, f, s = a; im = f(np.random.default_rng(s)); im = im * (1 - .5 * np.clip(np.hypot((U - CX) / CX, (V - .5) * 1.5) - .55, 0, 1))[..., None]
    im = (1 - np.exp(-im * 1.25)) ** (1 / 2.2); Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8)).save(OUT / f"{n}.webp", quality=74, method=6)
if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    with Pool() as p: p.map(run, [x for x in F if len(sys.argv) < 2 or x[0] in sys.argv[1:]], chunksize=1)
