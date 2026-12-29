# クイズの称号の勲章を描いて site/title/*.webp に書き出す（400x400・背景は透明）。s/ は名前の横に出す小さい版
# 高さの地図を重ねて形を作り、最後に撮影台の光を写り込ませて金属・七宝・宝石に見せる
# 使い方: pip install numpy scipy pillow && python scripts/quiz_titles.py [名前 ...]
import sys, math, re, numpy as np
from multiprocessing import Pool
from pathlib import Path
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter as G, distance_transform_edt as DT, zoom
S, OUTPX = 1600, 400; F4 = np.float32
Y, X = np.mgrid[0:S, 0:S].astype(F4); U, V = (X + .5) / (S / 2) - 1, (Y + .5) / (S / 2) - 1; RR = np.hypot(U, V); AN = np.arctan2(U, -V)
C = lambda h: np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], F4) ** 2.2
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
def poly(*Ps):
    im = Image.new("1", (S, S)); d = ImageDraw.Draw(im); [d.polygon([((x + 1) * S / 2, (y + 1) * S / 2) for x, y in P], fill=1) for P in Ps]; return np.asarray(im)
def line(L, w): im = Image.new("1", (S, S)); d = ImageDraw.Draw(im); [d.line([((x + 1) * S / 2, (y + 1) * S / 2) for x, y in P], fill=1, width=max(1, int(w * S))) for P in L]; return np.asarray(im)
disc = lambda x, y, r: np.hypot(U - x, V - y) < r
star = lambda n, r0, r1, a0=0, x=0, y=0: [(x + math.sin(a0 + i * math.pi / n) * (r1 if i % 2 else r0), y - math.cos(a0 + i * math.pi / n) * (r1 if i % 2 else r0)) for i in range(2 * n)]
leaf = path("M0 0 C.5 -.28 .55 -.75 0 -1 C-.55 -.75 -.5 -.28 0 0 Z"); feather = path("M-.10 0 C-.22 -.35 -.2 -.75 .06 -1 C.2 -.78 .22 -.35 .10 0 Z")
MET = {"gold": ("f6c667", .16), "silver": ("e4e6ea", .14), "bronze": ("ab7440", .26)}
class Relief:  # 高さの地図を重ねて、最後にまとめて光を当てる
    def __init__(s): s.h = np.zeros((S, S), F4); s.c = np.zeros((S, S, 3), F4); s.k = np.zeros((S, S), np.uint8); s.r = np.zeros((S, S), F4); s.z = 0; s.on = np.zeros((S, S), bool)
    def _put(s, m, h, c, kind, r):
        s.h[m] = h[m] if isinstance(h, np.ndarray) else h; s.c[m] = c[m] if isinstance(c, np.ndarray) and c.ndim == 3 else c; s.k[m] = kind; s.r[m] = r; s.on |= m
    def metal(s, m, mat, w=10, z=None, roof=0, slope=.8, max_=True, dome=0):  # w: 縁の丸み。roof: 稜線を立てる
        z = s.z if z is None else z; b = np.nonzero(m)
        if not len(b[0]): return
        y0, y1, x0, x1 = max(b[0].min() - 2, 0), b[0].max() + 3, max(b[1].min() - 2, 0), b[1].max() + 3; d = np.zeros((S, S), F4); d[y0:y1, x0:x1] = G(DT(m[y0:y1, x0:x1]).astype(F4), 2.6 if roof else .8)
        if roof: h = z + np.minimum(d, roof) * slope
        else: q = np.clip(d / w, 0, 1); h = z + w * slope * np.sqrt(1 - (1 - q) ** 2)
        c, r = MET[mat]; s._put(m & (h >= s.h) if max_ else m, h, C(c), 1, r)
    def enamel(s, m, col, z, g=None, dome=10):  # g: 下の金属に彫った模様（0..1）
        d = DT(m); q = np.clip(d / 26, 0, 1); h = z + dome * np.sqrt(1 - (1 - q) ** 2); g = np.ones((S, S), F4) if g is None else g; s._put(m, h, C(col)[None, None] * g[..., None], 2, .03)
    def stones(s, pts, r, col="f4f8ff"):  # 小さい宝石。上から見たカットの面
        for x, y in pts:
            m = disc(x, y, r); a = np.arctan2(V - y, U - x); q = np.hypot(U - x, V - y) / r; f = np.floor((a + math.pi) / (math.pi / 4)); fa = (f + .5) * math.pi / 4 - math.pi; e = q * np.cos(a - fa); R = r * S / 2
            s._put(disc(x, y, r * 1.22), s.z + 5 * np.clip(1.22 - q, 0, 1) * 5, C(MET["silver"][0]), 1, .15); s._put(m, s.z + R * np.clip(1.15 - e, 0, .55) * .9, C(col), 3, .02)
    def render(s):
        H = G(s.h, .9); H2 = G(s.h, 5); gy, gx = np.gradient(H); gy2, gx2 = np.gradient(H2); en = (s.k == 2); gx = np.where(en, gx2, gx); gy = np.where(en, gy2, gy)
        r = np.random.default_rng(5); nz0 = G(r.standard_normal((S, S)).astype(F4), 1.6) * 5; gx = gx + nz0 * s.r * .10 * (s.k == 1); gy = gy + np.roll(nz0, 77, 1) * s.r * .10 * (s.k == 1)
        nz = 1 / np.sqrt(gx * gx + gy * gy + 1); nx, ny = -gx * nz, -gy * nz; Rx, Ry, Rz = 2 * nz * nx, 2 * nz * ny, 2 * nz * nz - 1
        ss = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
        def env(b):  # 撮影台の写り込み。b: ぼけ
            up = -Ry; e = .05 + .30 * ss(up, -.9, .9) + .16 * ss(Rz, .55, 1)
            k = (Rx * -.42 + Ry * -.62 + Rz * .66); e = e + 1.9 * ss(k, .80 - b, .93 + b * .4)          # 左上の大きい面光源
            k = (Rx * .86 + Ry * -.18 + Rz * .47); e = e + .75 * ss(k, .86 - b, .96 + b * .3)            # 右の細い面光源
            k = (Rx * -.25 + Ry * .88 + Rz * .40); e = e + .22 * ss(k, .84 - b, .97)                      # 下からの返し
            return e * (1 - .55 * np.exp(-((Ry - .30) / .13) ** 2) * ss(Rz, -.2, .8))                      # 黒い板の写り込み（金属らしい締まり）
        occ = np.zeros((S, S), F4); sm = H[::4, ::4]
        for q, w in ((2, .5), (6, .6), (16, .5)): b = zoom(G(sm, q), 4, order=1)[:S, :S]; occ += w * np.clip((b - H) / (q * 4) * 1.5, 0, 1)
        ao = 1 / (1 + 2.4 * occ); sh = np.zeros((S, S), F4)
        for t in range(3, 60, 5): sh = np.maximum(sh, np.clip((np.roll(H, (int(t * .8), int(t * .55)), (0, 1)) - H - t * .75) / 9, 0, 1))
        sh = 1 - .62 * G(sh, 2.5); E1, E2 = env(.10), env(.02); lam = np.clip(nx * -.42 + ny * -.62 + nz * .66, 0, 1)
        rgb = s.c * (E1 * 1.25)[..., None]; hot = np.clip(E1 - 1.1, 0, 2)[..., None]; rgb = rgb + hot * .28
        rgb = rgb * (ao ** 1.4 * sh)[..., None]; tint = np.clip(1 - ao, 0, 1)[..., None]; rgb = rgb * (1 - tint * np.array([.10, .35, .55], F4))
        fr = .045 + .55 * (1 - nz) ** 4; el = s.c * (.35 + .95 * lam)[..., None] * (ao ** .8 * sh)[..., None] + (E2 * fr * sh)[..., None]; rgb = np.where(en[..., None], el, rgb)
        gm = (s.k == 3); sp = .5 + .5 * np.sin(Rx * 9 + 1.2) * np.sin(Ry * 8 + .6); ge = s.c * np.stack([.05 + 1.0 * sp ** 1.8, .08 + 1.02 * sp ** 1.6, .16 + 1.05 * sp ** 1.3], -1) * 1.1 + s.c * (.45 * E2)[..., None] + np.clip(E2 - 1.2, 0, 2)[..., None]; rgb = np.where(gm[..., None], ge * (.5 + .5 * ao)[..., None], rgb)
        rgb = rgb * 1.12; rgb = np.clip(rgb * (2.51 * rgb + .03) / (rgb * (2.43 * rgb + .59) + .14), 0, 1)
        a = s.on.astype(F4); f = S // OUTPX; bx = lambda z: z.reshape(OUTPX, f, OUTPX, f, -1).mean((1, 3)); aa = bx(a); c = bx(rgb * a[..., None]); dr = np.roll(G(aa[..., 0], 5), (5, 2), (0, 1)) * .55  # 地に落ちる影
        A = aa[..., 0] + (1 - aa[..., 0]) * dr; c = (c / np.maximum(A, 1e-4)[..., None]) ** (1 / 2.2); return Image.fromarray((np.clip(np.dstack([c, A]), 0, 1) * 255 + .5).astype(np.uint8), "RGBA")
# ---------- 部品 ----------
def rays(A, n, k, L, w, mat, z, dip=.10, a0=0, r0=.2, seq=None):  # 細い光の筋の束。n 方向に k 本ずつ、真ん中が長い
    P = [[], []]
    for i in range(n):
        for j in range(k):
            t = (j - (k - 1) / 2) / ((k - 1) / 2 if k > 1 else 1); a = a0 + (i + (t * .5 * (k - 1) / k)) * 2 * math.pi / n; l = L * (1 - dip * abs(t) ** 1.25); h = math.pi / (n * k) * w
            P[(i * k + j) % 2 if seq is None else 0].append(tf([(-math.sin(h) * r0, -math.cos(h) * r0), (-math.sin(h) * l * .90, -math.cos(h) * l * .90), (0, -l), (math.sin(h) * l * .90, -math.cos(h) * l * .90), (math.sin(h) * r0, -math.cos(h) * r0)], 0, 0, a))
    for i, p in enumerate(P):
        if p:
            for q in (p[::2], p[1::2]): A.metal(poly(*q), mat, z=z + i * 5, roof=60, slope=.62)
def rim(A, r0, r1, mat, z, w=9): A.metal((RR > r0) & (RR < r1), mat, w, z=z)
def beads(A, r, n, q, mat, z):
    a = (AN % (2 * math.pi / n)) - math.pi / n; x, y = RR * np.sin(a), RR * np.cos(a) - r; d = np.hypot(x, y) / q; A._put(d < 1, z + q * S / 2 * np.sqrt(np.clip(1 - d * d, 0, 1)), C(MET[mat][0]), 1, MET[mat][1])
def wreath(A, r, mat, z, n=13, size=.105, op=.25):
    for g in (0, 1):
        L = []
        for i in range(g, n * 2, 2):
            a = op + (math.pi - op - .12) * (i // 2 + (.5 if i % 2 else 0)) / n
            for k in (.62, -.62): F = tf(leaf, math.sin(a) * r, math.cos(a) * r, math.pi / 2 - a + k, size, size * .52); L += [F, mir(F)]
        A.metal(poly(*L), mat, z=z + g * 5, roof=16, slope=.7)
def arms(A, P, n, mat, col, z, e=9, a0=0, g=None, s=1):
    Q = [tf(P, 0, 0, a0 + i * 2 * math.pi / n, s) for i in range(n)]; m = poly(*Q); A.metal(m, mat, 9, z=z, slope=.9); A.enamel(DT(m) > e + 5, col, z + 2, g, 9)
MALT = path("M-.05 -.12 Q-.09 -.50 -.27 -.80 L0 -.68 L.27 -.80 Q.09 -.50 .05 -.12 Z"); PATT = path("M-.06 -.12 Q-.10 -.46 -.27 -.76 Q0 -.84 .27 -.76 Q.10 -.46 .06 -.12 Z")
PET = path("M-.05 -.14 C-.23 -.36 -.27 -.66 -.13 -.79 L0 -.71 L.13 -.79 C.27 -.66 .23 -.36 .05 -.14 Z"); SPEAR = path("M-.21 -.2 L0 -.86 L.21 -.2 Z")
guil = lambda n, k=.22: 1 - k + k * np.cos(AN * n + np.sin(RR * 60) * 1.2) * 1.0
WHT, CRM, NAV, GRN, VIO, SKY, BLK, WIN = "e9e6dc", "7a0a18", "0b1e4e", "0a4030", "32145e", "1a5a90", "0c0c12", "5a0a2c"
def medal(kind, tier, col, motif):  # kind で形が決まる（0 十字、1 花、2 星）。tier は同じ形のまま材質だけ上げる
    A = Relief(); mt = ("bronze", "silver", "silver", "gold", "gold")[tier]; g2 = "gold" if tier > 1 else mt; rm = ("bronze", "silver", "silver", "gold", "silver")[tier]
    n, P, s, k = ((4, MALT, 1.0, 5), (6, PET, 1.0, 5), (5, SPEAR, 1.0, 5))[kind]; hp = math.pi / n
    rays(A, n * 2, k, .975, .98, rm, 2, .30)  # 外へ広がる光の筋
    if tier == 4: rays(A, n, 5, .90, .60, "gold", 22, .20, hp)
    if tier > 1: arms(A, P, n, "gold", WHT if tier == 3 else col, 46, g=None if tier == 3 else guil(90), s=s)
    else:  # 銅と銀は、七宝のかわりに地金を彫る
        m = poly(*[tf(P, 0, 0, i * 2 * hp, s) for i in range(n)]); A.metal(m, mt, 9, z=46, slope=.9); A.metal(DT(m) > 15, mt, 4, z=44, roof=200, slope=.32, max_=False)
    if tier == 4: A.z = 44; [A.stones([(math.sin(hp + i * 2 * hp) * r, -math.cos(hp + i * 2 * hp) * r) for r in (.60, .685, .755)], .036) for i in range(n)]
    q = {0: ((-.27, -.80), (.27, -.80)), 1: ((0, -.725),), 2: ((0, -.87),)}[kind]
    for i in range(n):  # 腕の先の玉
        for p in q: x, y = tf([p], 0, 0, i * 2 * hp, s)[0]; d = np.hypot(U - x, V - y) / .032; A._put(d < 1, 44 + 26 * np.sqrt(np.clip(1 - d * d, 0, 1)), C(MET[g2][0]), 1, .14)
    z = 56; rc = .33; A.metal(RR < .475, g2, 14, z=z)
    if tier > 1: A.enamel((RR < .452) & (RR > .352), WHT if tier == 4 else col, z + 8, None, 6); A.z = z + 12; wreath(A, .402, "gold", z + 12, 15, .062, .2)
    else: A.metal(RR < .45, g2, 4, z=z + 2, slope=.01, max_=False); wreath(A, .40, g2, z + 3, 14, .075, .2)
    beads(A, .468, 88, .0095, g2, z + 9); rim(A, rc - .002, rc + .022, g2, z + 9, 8)
    if tier: A.enamel(RR < rc, col, z + 5, guil(72, .30), 14)
    A.z = z + (18 if tier else 5)
    if tier == 4: beads(A, rc + .010, 40, .0135, "silver", z + 12)
    motif(A, mt if tier < 2 else "gold", tier); return A.render()
M = lambda A, t, L, w=9, dz=0, roof=0, sl=.8: A.metal(poly(*L), t, w, z=A.z + dz, roof=roof, slope=sl)
q_ = lambda P, s=1, x=0, y=0, a=0: tf(P, x, y, a, s)
def m_triple(A, t, k):
    for i, x in enumerate((-.15, 0, .15)): y = .09 - i * .07; A.metal(line([[(x, y - .20), (x, y + .18)]], .010), t, 6, z=A.z); M(A, t, [q_([(-.052, -.125), (.052, -.125), (.052, .11), (-.052, .11)], 1, x, y)], 12, 2)
def m_blaze(A, t, k):
    f = path("M.02 -.50 C.10 -.24 .33 -.12 .33 .16 C.33 .38 .18 .52 0 .52 C-.18 .52 -.33 .38 -.33 .16 C-.33 -.02 -.23 -.10 -.20 -.28 C-.11 -.22 -.07 -.14 -.06 -.05 C.03 -.16 .06 -.32 .02 -.50 Z"); M(A, t, [q_(f, .54)], 30); g = path("M.01 -.02 C.05 .12 .16 .2 .16 .30 C.16 .40 .08 .46 0 .46 C-.08 .46 -.16 .40 -.16 .30 C-.16 .2 -.03 .14 .01 -.02 Z"); M(A, t, [q_(g, .52)], 22, 24)
def m_eye(A, t, k):  # 羅針盤
    A.metal((RR > .232) & (RR < .252), t, 6, z=A.z); M(A, t, [tf([(-.005, -.262), (.005, -.262), (.005, -.285), (-.005, -.285)], 0, 0, i * math.pi / 16) for i in range(32)], 4)
    M(A, t, [star(4, .205, .062, math.pi / 4)], 9, 4, 60, .55); M(A, t, [star(4, .30, .058)], 9, 16, 60, .75); A.metal(disc(0, 0, .044), t, 8, z=A.z + 46); A.enamel(disc(0, 0, .031), CRM, A.z + 50, None, 14)
def m_thunder(A, t, k):  # 稲妻をつかんだ鷲
    bolt = path("M-.30 -.012 L-.10 -.040 L-.115 -.008 L.02 -.030 L.0 .004 L.10 -.012 L.30 .012 L.10 .040 L.115 .008 L-.02 .030 L.0 -.004 L-.10 .012 Z")
    for i in range(9):  # 翼：外の羽ほど長く、上へ開く
        a = 2.25 - i * .205; F = q_(feather, .155 + .0135 * i, .055 + .004 * i, -.035 - .004 * i, a); M(A, t, [F, mir(F)], 6, 2 + (i % 2) * 5, 14, .6)
    for i in range(6): a = 2.1 - i * .25; F = q_(feather, .10 + .008 * i, .045, -.045 - .004 * i, a); M(A, t, [F, mir(F)], 6, 12 + (i % 2) * 4, 12, .6)
    M(A, t, [q_(feather, .17 - abs(i) * .012, i * .008, .06, math.pi - i * .21) for i in range(-2, 3)], 6, 2, 14, .6)
    M(A, t, [path("M-.062 -.09 C-.075 -.02 -.055 .07 0 .115 C.055 .07 .075 -.02 .062 -.09 C.05 -.13 .042 -.15 .045 -.185 C.04 -.235 -.02 -.245 -.045 -.215 C-.07 -.212 -.098 -.200 -.100 -.168 C-.085 -.180 -.065 -.180 -.045 -.172 C-.043 -.145 -.052 -.12 -.062 -.09 Z")], 22, 16)
    for j in range(6): y = .075 - j * .032; w = (.030, .040, .046, .048, .046, .040)[j]; M(A, t, [q_(leaf, .042, x * w, y - .03, math.pi) for x in ((-.5, .5) if j % 2 else (-.85, 0, .85))], 5, 34 + j, 10, .5)  # 胸の羽
    A._put(disc(-.038, -.200, .0075), A.z + 30, C("1a1006"), 2, .3)
    M(A, t, [tf(bolt, 0, .135, sd * .30) for sd in (1, -1)], 7, 22, 14, .8); M(A, t, [q_(leaf, .06, x, .10, math.pi) for x in (-.07, .07)], 9, 36)
def m_king(A, t, k):  # 星と交差した剣
    for j, sd in enumerate((1, -1)): sword(A, t, lambda P: [(p[0] * sd, p[1]) for p in tf(P, -.165, .165, .785, 1.02)], j * 12, .50)
    M(A, t, [star(5, .105, .042, 0, 0, -.185)], 9, 8, 50, .62)
def m_rookie(A, t, k): M(A, t, [q_([(-.022, -.13), (0, -.36 if i % 2 == 0 else -.29), (.022, -.13)], 1, 0, .10, a) for i, a in enumerate(np.linspace(-1.42, 1.42, 13))], 6, 0, 14, .7); A.metal(disc(0, .10, .125) & (V < .10), t, 30, z=A.z); M(A, t, [[(-.31, .12), (.31, .12), (.28, .155), (-.28, .155)], [(-.24, .185), (.24, .185), (.20, .22), (-.20, .22)], [(-.15, .25), (.15, .25), (.10, .285), (-.10, .285)]], 8)
def m_katana(A, t, k):
    for j, sd in enumerate((1, -1)):
        q = lambda P: [(p[0] * sd, p[1]) for p in tf(P, -.155, .165, .78)]; dz = j * 12; M(A, t, [q([(-.022, 0), (-.022, -.36), (.024, -.43), (.022, 0)])], 9, dz, 14, .7); M(A, t, [q([(-.018, .01), (.018, .01), (.016, .135), (-.016, .135)])], 8, dz)
        M(A, t, [q([(-.026, y), (.026, y), (.026, y + .012), (-.026, y + .012)]) for y in (.03, .06, .09, .12)], 5, dz + 6); M(A, t, [q([(-.055, -.012), (.055, -.012), (.055, .012), (-.055, .012)])], 7, dz + 4)
def m_star(A, t, k): M(A, t, [star(5, .285, .112)], 9, 0, 90, .55)
def m_diamond(A, t, k):
    s = .60; y0, y1, y2 = -.27, -.10, .42; X4 = [-.42, -.21, 0, .21, .42]; T3 = [[(X4[i], y1), (X4[i + 1], y1), (0, y2)] for i in range(4)] + [[(-.24, y0), (-.42, y1), (-.21, y1)], [(-.24, y0), (-.08, y0), (-.21, y1)], [(-.08, y0), (-.21, y1), (0, y1)], [(-.08, y0), (.08, y0), (0, y1)], [(.08, y0), (0, y1), (.21, y1)], [(.08, y0), (.24, y0), (.21, y1)], [(.24, y0), (.21, y1), (.42, y1)]]
    z = lambda P: q_(P, s, 0, -.035); M(A, t, [z([(-.27, -.32), (.27, -.32), (.48, -.10), (0, .49), (-.48, -.10)])], 9)
    for i, p in enumerate(T3): cx, cy = sum(q[0] for q in p) / 3, sum(q[1] for q in p) / 3; gx, gy = (cx * 2.2 + .25 * math.sin(i * 2.4), (cy + .05) * 2.0 + .22 * math.cos(i * 1.7)); m = poly(z(p)); A._put(m, A.z + 34 - (U * gx + V * gy) * 420, C("dcecff"), 3, .02)
def m_phoenix(A, t, k):
    fe = [(p[0] * .60, p[1]) for p in feather]
    M(A, t, [q_(fe, l, 0, .05, math.pi + a) for a, l in ((0, .27), (.24, .25), (-.24, .25), (.5, .20), (-.5, .20))], 6, 0, 14, .6)
    for i in range(8): a = 2.0 - i * .22; F = q_(feather, .20 + .014 * i, .035, .03 - .008 * i, a); M(A, t, [F, mir(F)], 6, 3 + (i % 2) * 5, 14, .6)
    for i in range(5): a = 1.8 - i * .25; F = q_(feather, .12 + .008 * i, .03, .01 - .008 * i, a); M(A, t, [F, mir(F)], 6, 12 + (i % 2) * 4, 12, .6)
    M(A, t, [path("M.005 -.245 C.045 -.25 .058 -.215 .052 -.19 L.105 -.172 L.045 -.150 C.035 -.10 .058 -.06 .052 .0 C.045 .07 .02 .10 0 .12 C-.02 .10 -.045 .07 -.052 .0 C-.058 -.06 -.035 -.10 -.038 -.155 C-.05 -.21 -.03 -.242 .005 -.245 Z")], 20, 16); M(A, t, [q_(fe, .08, -.005, -.225, a) for a in (-.5, 0, .5)], 5, 10)
def sword(A, t, q, dz=0, L=.52):  # 両刃の剣。つばを原点に、切っ先を上に
    M(A, t, [q([(-.026, 0), (-.020, -L * .88), (0, -L), (.020, -L * .88), (.026, 0)])], 9, dz, 30, .62); M(A, t, [q([(-.013, 0), (.013, 0), (.013, .10), (-.013, .10)])], 8, dz + 2); M(A, t, [q(path("M-.10 -.022 Q0 .012 .10 -.022 L.10 .008 Q0 .034 -.10 .008 Z"))], 8, dz + 8); x, y = q([(0, .118)])[0]; d = np.hypot(U - x, V - y) / .024; A._put(d < 1, A.z + dz + 19 * np.sqrt(np.clip(1 - d * d, 0, 1)), C(MET[t][0]), 1, .15)
def m_mosa(A, t, k):
    for j, sd in enumerate((1, -1)): sword(A, t, lambda P: [(p[0] * sd, p[1]) for p in tf(P, -.17, .17, .785)], j * 12, .52)
def m_sanketsu(A, t, k):
    for x, y in ((0, -.135), (-.145, .095), (.145, .095)): M(A, t, [star(5, .135, .053, 0, x, y)], 9, 0, 60, .6)
def m_tenka(A, t, k):  # 太陽
    M(A, t, [tf([(-.034, -.12), (0, -.295 if i % 2 == 0 else -.245), (.034, -.12)], 0, 0, i * math.pi / 12) for i in range(0, 24, 2)], 9, 0, 30, .62); M(A, t, [tf([(-.030, -.12), (0, -.235), (.030, -.12)], 0, 0, i * math.pi / 12) for i in range(1, 24, 2)], 9, 0, 30, .55)
    A.metal(RR < .155, t, 10, z=A.z + 8); d = np.clip(1 - (RR / .13) ** 2, 0, 1); A._put(RR < .13, A.z + 14 + 46 * np.sqrt(d), C("9c0a18"), 2, .03)
def m_musou(A, t, k):  # 月桂樹に立つ一本の剣
    for sd in (1, -1):
        L = []
        for i in range(8):
            a = .28 + 2.05 * i / 8
            for o in (.6, -.6): F = tf(leaf, math.sin(a) * .215 * sd, .02 + math.cos(a) * .215, (math.pi / 2 - a + o) * sd, .085, .045); L.append(F)
        M(A, t, L[::2], 6, 0, 14, .7); M(A, t, L[1::2], 6, 3, 14, .7)
    sword(A, t, lambda P: tf(P, 0, .145), 12, .43)
def m_shinwa(A, t, k):  # 大きなダイヤと星
    M(A, t, [star(8, .30, .17)], 9, 0, 60, .5); M(A, t, [star(8, .235, .17, math.pi / 8)], 9, 0, 60, .5); A.metal(RR < .175, t, 10, z=A.z + 12); z0 = A.z + 24; f = lambda n, o=0: (np.floor(((AN + o) % (2 * math.pi)) / (2 * math.pi / n)) + .5) * 2 * math.pi / n - o
    q = RR / .155; e8 = q * np.cos(AN - f(8)); e16 = q * np.cos(AN - f(16)); h = z0 + 60 * np.minimum(np.minimum(1.02 - e16 * .92, (1.0 - e8) * .72 + .28), .50); A._put(q < 1, h, C("eaf4ff"), 3, .02)
def burst(A, n, f, w, mat, z, off=0, r0=.2):  # 外へ広がる光の筋を n 本。f(角度) が長さで、外側の輪郭を決める
    P = [[], [], [], []]
    for i in range(n):
        a = (i + off) * 2 * math.pi / n; l = f(a); h = math.pi / n * w; b = l - 1.5 * h * l
        P[i % 2 * 2 + i // 2 % 2].append(tf([(-math.sin(h) * r0, -math.cos(h) * r0), (-math.sin(h) * b, -math.cos(h) * b), (0, -l), (math.sin(h) * b, -math.cos(h) * b), (math.sin(h) * r0, -math.cos(h) * r0)], 0, 0, a))
    for i, p in enumerate(P): A.metal(poly(*p), mat, z=z + i // 2 * 5, roof=60, slope=.62)
def near(a, n): h = math.pi / n; return abs((a + h) % (2 * h) - h)  # いちばん近い腕からの角度
def m_admin(A, t, k):  # アプリのロゴ：右上がりのローソク足4本と星
    for i in range(4):
        x, y, h = -.168 + i * .100, .095 - i * .055, .052 + i * .010; A.metal(line([[(x, y - h - .042), (x, y + h + .038)]], .0085), "silver", 5, z=A.z)
        M(A, "silver", [[(x - .036, y - h), (x + .036, y - h), (x + .036, y + h), (x - .036, y + h)]], 14, 3)
    M(A, "gold", [star(4, .078, .022, 0, .045, -.200)], 6, 6, 30, .8); M(A, "gold", [[(-.205, .204), (.205, .204), (.205, .222), (-.205, .222)]], 6)
def admin(kind, tier, col, motif):  # 運営だけの勲章：八方へ伸びる光の筋、月桂樹の輪、宝石の輪
    A = Relief(); f = lambda a: float(np.interp(math.degrees(near(a, 8)), (0, 5, 10, 15, 22.5), (.985, .87, .78, .71, .66) if near(a, 4) < .4 else (.93, .85, .77, .71, .66)))
    burst(A, 72, f, .98, "silver", 2); burst(A, 40, lambda a: f(a) * .86, .66, "gold", 20); A.z = 44
    for i in range(8): a = i * math.pi / 4; A.stones([(math.sin(a) * r, -math.cos(a) * r) for r in (.635, .705, .770)], .033)
    for g in (0, 1):  # 月桂樹の輪
        L = []
        for i in range(g, 32, 2):
            a = .10 + (math.pi - .16) * i / 32
            for q in (.6, -.6): F = tf(leaf, math.sin(a) * .487, math.cos(a) * .487, math.pi / 2 - a + q, .125, .066); L += [F, mir(F)]
        A.metal(poly(*L), "gold", z=44 + g * 6, roof=22, slope=.65)
    z = 62; A.metal(RR < .425, "gold", 16, z=z); A.enamel((RR < .403) & (RR > .318), CRM, z + 8, None, 6); A.z = z + 12; A.stones([(math.sin(i * math.pi / 14) * .361, -math.cos(i * math.pi / 14) * .361) for i in range(28)], .0315)
    beads(A, .418, 80, .0095, "gold", z + 9); rim(A, .296, .320, "gold", z + 9, 8); A.enamel(RR < .298, col, z + 5, guil(72, .30), 14); A.z = z + 18; motif(A, "gold", tier); return A.render()
def m_creator(A, t, k):  # ペン先と月桂樹
    for sd in (1, -1):
        L = []
        for i in range(8):
            a = .55 + 1.75 * i / 8
            for o in (.6, -.6): L.append(tf(leaf, math.sin(a) * .215 * sd, .010 + math.cos(a) * .215, (math.pi / 2 - a + o) * sd, .078, .042))
        M(A, "gold", L[::2], 6, 0, 14, .7); M(A, "gold", L[1::2], 6, 3, 14, .7)
    nib = path("M-.052 -.225 L.052 -.225 L.060 -.120 C.100 -.060 .108 .000 .088 .055 C.066 .120 .024 .170 0 .225 C-.024 .170 -.066 .120 -.088 .055 C-.108 .000 -.100 -.060 -.060 -.120 Z")
    M(A, "silver", [nib], 12, 10, 60, .55); M(A, "gold", [[(-.066, -.150), (.066, -.150), (.066, -.118), (-.066, -.118)]], 8, 34); m = line([[(0, .010), (0, .215)]], .0065) | disc(0, .0, .024); A._put(m, A.z + 6, C("0a0c12"), 2, .3)
def creator(kind, tier, col, motif):  # クリエイターの勲章：六方へ伸びる金の筋、細い七宝の腕、白い輪
    A = Relief(); f = lambda a: float(np.interp(math.degrees(near(a, 6)), (0, 6, 12, 20, 30), (.985, .87, .79, .74, .76)))
    burst(A, 72, f, .98, "gold", 2); burst(A, 36, lambda a: f(a) * .84, .60, "silver", 20); arms(A, path("M-.115 -.2 L0 -.80 L.115 -.2 Z"), 6, "gold", col, 44, 8); A.z = 40
    for i in range(6): a = math.pi / 6 + i * math.pi / 3; A.stones([(math.sin(a) * r, -math.cos(a) * r) for r in (.545, .610)], .033)
    z = 58; A.metal(RR < .465, "gold", 16, z=z); A.enamel((RR < .442) & (RR > .350), WHT, z + 8, None, 6); A.z = z + 12; wreath(A, .396, "gold", z + 12, 15, .062, .2)
    beads(A, .458, 88, .0095, "gold", z + 9); rim(A, .326, .350, "gold", z + 9, 8); A.enamel(RR < .328, col, z + 5, guil(72, .30), 14); A.z = z + 18; motif(A, "gold", tier); return A.render()
def gem(A, r, col, z):  # 真ん中の大きな宝石。上から見たブリリアントカット（八角のテーブル、星・ベゼル・下の細かい面）
    a = np.arctan2(U, -V); R = r * S / 2; q = RR / r; m = q < 1; h = np.full((S, S), 1e9, F4)
    for n, off, t, sl in ((8, 0, .60, .62), (8, math.pi / 8, .74, .95), (16, math.pi / 16, .90, 1.5)):  # (面の数, 向き, 稜線の位置, 傾き)
        w = 2 * math.pi / n; e = q * np.cos((a - off + w / 2) % w - w / 2); h = np.minimum(h, (t - e) * sl * R)
    h = np.minimum(h, 0) + .30 * R; k = np.floor(a / (math.pi / 8)) + np.floor(q * 3.2) * 5; f = .80 + .34 * np.sin(k * 2.4) ** 2
    A._put(m, z + np.maximum(h, 0), C(col)[None, None] * f[..., None].astype(F4), 3, .02)
def premium(kind, tier, col, motif):  # プレミアムの勲章：丸く広がる金の光の筋、宝石の輪、月桂樹、真ん中に大きな宝石
    A = Relief(); f = lambda a: float(np.interp(math.degrees(near(a, 4)), (0, 5, 14, 30, 45), (.985, .90, .80, .74, .86)))
    burst(A, 80, f, .98, "gold", 2); burst(A, 40, lambda a: f(a) * .86, .58, "silver", 20); A.z = 40
    for i in range(4): a = i * math.pi / 2; A.stones([(math.sin(a) * r, -math.cos(a) * r) for r in (.700, .775)], .036); b = a + math.pi / 4; A.stones([(math.sin(b) * .705, -math.cos(b) * .705)], .036, motif)
    z = 58; A.metal(RR < .625, "gold", 16, z=z); wreath(A, .555, "gold", z + 12, 19, .10, .16); rim(A, .455, .490, "gold", z + 10, 8); A.enamel((RR < .458) & (RR > .36), BLK, z + 6, None, 6); A.z = z + 12
    A.stones([(math.sin(i * math.pi / 12) * .409, -math.cos(i * math.pi / 12) * .409) for i in range(24)], .036); rim(A, .335, .368, "gold", z + 18, 9); gem(A, .338, motif, z + 14); return A.render()
def m_sprout(A, t, k):  # 応援の勲章：双葉
    A.metal(line([[(0, .23), (.012, .10), (0, -.02)]], .012), t, 9, z=A.z); L = tf(leaf, 0, .0, 1.02, .275, .25); M(A, t, [L, mir(L)], 16, 6, 60, .6)
    A.metal(line([[(.02, -.012), (.185, -.115)], [(-.02, -.012), (-.185, -.115)]], .005), t, 4, z=A.z + 34)
def m_clover(A, t, k):  # 四つ葉
    h = path("M0 0 C-.10 -.07 -.20 -.13 -.16 -.215 C-.125 -.275 -.03 -.255 0 -.195 C.03 -.255 .125 -.275 .16 -.215 C.20 -.13 .10 -.07 0 0 Z"); A.metal(line([[(0, 0), (.03, .13), (.10, .255)]], .013), t, 9, z=A.z)
    for i in range(4): M(A, t, [tf(h, 0, 0, math.pi / 4 + i * math.pi / 2, .98)], 20, 8, 40, .6)
SAKURA = path("M0 0 C-.20 -.18 -.25 -.52 -.10 -.74 L0 -.64 L.10 -.74 C.25 -.52 .20 -.18 0 0 Z")
def m_bloom(A, t, k):  # 満開の桜
    for i in range(5): P = tf(SAKURA, 0, 0, i * 2 * math.pi / 5, .385, .46); A.metal(poly(P), "gold", 8, z=A.z); A.enamel(DT(poly(P)) > 9, "f28ab0", A.z + 5, None, 10)
    A.z += 14; M(A, "gold", [star(10, .115, .03)], 5, 0); A.metal(disc(0, 0, .036), "gold", 9, z=A.z + 6)
def m_tree(A, t, k):  # 実のなる大樹
    M(A, "gold", [path("M-.115 .262 C-.05 .22 -.036 .14 -.034 .02 L.034 .02 C.036 .14 .05 .22 .115 .262 Z")], 12, 0); A.metal(line([[(0, .06), (-.12, -.06)], [(0, .05), (.12, -.07)]], .012), "gold", 7, z=A.z)
    for g, (r, n, s) in enumerate(((.205, 17, .105), (.135, 12, .10), (.062, 7, .095))): M(A, "gold", [tf(leaf, math.sin(a) * (r - .05), -.075 - math.cos(a) * (r - .05) * .86, a, s, s * .62) for a in [i * 2 * math.pi / n + g * .2 for i in range(n)]], 6, 8 + g * 9, 14, .7)
    z = A.z; A.z += 26; A.stones([(-.115, -.10), (.115, -.115), (0, -.20), (-.03, -.035)], .024, "ff4a5e"); A.z = z
def cheer(kind, tier, col, motif):  # 応援の勲章：丸い花びらの形。値段が上がるほど、銅・銀・金・宝石と豪華になる
    A = Relief(); mt = ("bronze", "silver", "gold", "gold")[tier]; n = (8, 8, 10, 12)[tier]; PT = path("M-.09 -.3 C-.25 -.5 -.27 -.82 0 -.90 C.27 -.82 .25 -.5 .09 -.3 Z"); w = 8 / n
    if tier > 1: burst(A, n * 6, lambda a: float(np.interp(near(a + math.pi / n, n) * n / math.pi, (0, .5, 1), (.985, .87, .80))), .95, "silver" if tier == 3 else "gold", 2)
    s = .98 if tier < 2 else .90
    for g in (0, 1):
        for i in range(g, n, 2):
            m = poly(tf(PT, 0, 0, i * 2 * math.pi / n, s, s * w * (1.12 if tier < 2 else 1.0))); A.metal(m, mt, 12, z=22 + g * 7, slope=.9)
            if tier: A.enamel(DT(m) > 17, col if tier != 2 else "f7dfe8", 27 + g * 7, None, 9)
    if tier == 3: A.z = 44; A.stones([(math.sin(i * 2 * math.pi / n) * .735, -math.cos(i * 2 * math.pi / n) * .735) for i in range(n)], .040)
    z = 54; A.metal(RR < .53, mt, 16, z=z)
    if tier == 0: A.metal(RR < .49, mt, 4, z=z + 2, slope=.01, max_=False); wreath(A, .435, mt, z + 3, 14, .08, .2)
    elif tier < 3: A.enamel((RR < .505) & (RR > .385), WHT if tier == 1 else CRM, z + 8, None, 6); A.z = z + 12; wreath(A, .445, mt, z + 12, 16, .07, .2)
    else: A.enamel((RR < .505) & (RR > .385), BLK, z + 6, None, 6); A.z = z + 12; A.stones([(math.sin(i * math.pi / 14) * .446, -math.cos(i * math.pi / 14) * .446) for i in range(28)], .036, "38d890")
    beads(A, .520, 96, .0095, mt, z + 9); rim(A, .358, .385, mt, z + 9, 8)
    if tier: A.enamel(RR < .36, col, z + 5, guil(72, .30), 14)
    A.z = z + (18 if tier else 5); motif(A, mt, tier); return A.render()
def ring(A, x, y, r, w, mat, z, cut=None):  # 丸い輪。cut: 上を通すところ（重なりを交互に見せる）
    d = np.abs(np.hypot(U - x, V - y) - r) / w; m = d < 1
    if cut is not None: m &= cut
    A._put(m, z + w * S / 2 * np.sqrt(np.clip(1 - d * d, 0, 1)), C(MET[mat][0]), 1, MET[mat][1])
def m_kizuna(A, t, k):  # 招待の勲章：結ばれた2つの輪
    ring(A, -.088, 0, .150, .030, "silver", A.z); ring(A, .088, 0, .150, .030, "gold", A.z + 16); ring(A, -.088, 0, .150, .030, "silver", A.z + 32, (V < 0) & (U > -.03))
def m_hashi(A, t, k):  # 太鼓橋と星
    arc = lambda r, y, a=1.02: [(math.sin(b) * r, y - math.cos(b) * r) for b in np.linspace(-a, a, 40)]
    A.metal(line([arc(.29, .235)], .018), t, 9, z=A.z + 6); A.metal(line([arc(.29, .155)], .009), t, 6, z=A.z + 6)
    A.metal(line([[(math.sin(b) * .29, .235 - math.cos(b) * .29), (math.sin(b) * .29, .145 - math.cos(b) * .29)] for b in np.linspace(-.92, .92, 7)], .009), t, 6, z=A.z + 9)
    A.metal(line([[(x, .235 - math.sqrt(.29 ** 2 - x * x)), (x, .20)] for x in (-.12, .12)], .013), t, 7, z=A.z); M(A, t, [star(5, .062, .026, 0, 0, -.225)], 6, 6, 30, .7)
    for y, w in ((.185, .20), (.225, .13)): A.metal(line([[(x, y + .010 * math.sin(x * 44)) for x in np.linspace(-w, w, 40)]], .008), t, 5, z=A.z)
def m_nakama(A, t, k):  # つながった3つの輪
    P = [(math.sin(i * 2 * math.pi / 3) * .112, -math.cos(i * 2 * math.pi / 3) * .112 + .012) for i in range(3)]
    for i, (x, y) in enumerate(P): ring(A, x, y, .138, .025, "gold", A.z + i * 12)
    x, y = P[0]; q = P[2]; ring(A, x, y, .138, .025, "gold", A.z + 36, np.hypot(U - (x + q[0]) / 2 + .10, V - (y + q[1]) / 2 + .06) < .075)
    M(A, "gold", [star(5, .050, .021, 0, 0, .012)], 6, 6, 30, .7)
def m_taishi(A, t, k):  # 星をいただく地球儀
    y0 = .035; A.metal(disc(0, y0, .205), "gold", 9, z=A.z); q = np.clip(1 - ((np.hypot(U, V - y0)) / .190) ** 2, 0, 1); A._put(q > 0, A.z + 6 + 40 * np.sqrt(q), C("0e5aa8"), 2, .03); d = A.h.copy()
    L = [[(math.sin(b) * .19 * e, y0 - math.cos(b) * .19) for b in np.linspace(0, math.pi, 50)] for e in (-.92, -.5, 0, .5, .92)] + [[(-math.sqrt(.19 ** 2 - y * y), y0 + y), (math.sqrt(.19 ** 2 - y * y), y0 + y)] for y in (-.105, 0, .105)]
    m = line(L, .0055); A._put(m, d + 7, C(MET["gold"][0]), 1, .14); M(A, "gold", [star(5, .085, .035, 0, 0, -.222)], 7, 44, 40, .7)
KNOT = path("M-.07 -.25 C-.30 -.42 -.30 -.74 0 -.93 C.30 -.74 .30 -.42 .07 -.25 Z")
def invite(kind, tier, col, motif):  # 友達招待の勲章：六枚の葉がつながる形。人数が増えるほど、銀・金・宝石と豪華になる
    A = Relief(); mt = ("silver", "silver", "gold", "gold")[tier]; o = ("gold", "bronze", "silver", "silver")[tier]; h = math.pi / 6
    burst(A, 72, lambda a: float(np.interp(near(a + h, 6) / h, (0, .35, 1), (.97, .84, .74))), .95, o, 2)
    if tier == 3: burst(A, 36, lambda a: float(np.interp(near(a, 6) / h, (0, .5, 1), (.985, .86, .80))), .60, "gold", 14)
    for g in (0, 1):
        for i in range(g, 6, 2):
            P = tf(KNOT, 0, 0, i * 2 * h, .97, .97); m = poly(P); dd = DT(m); A.metal(m, mt, 12, z=26 + g * 8, slope=.9); A.enamel(dd > 16, col, 30 + g * 8, None, 9); A.metal((dd > 40) & (dd < 50), mt, 5, z=38 + g * 8)
    if tier > 1: A.z = 46; A.stones([(math.sin(i * 2 * h) * .705, -math.cos(i * 2 * h) * .705) for i in range(6)], .046 if tier == 3 else .034)
    if tier == 3: A.stones([(math.sin(h + i * 2 * h) * r, -math.cos(h + i * 2 * h) * r) for i in range(6) for r in (.60, .68)], .032, "7fe9ff")
    z = 56; A.metal(RR < .50, mt, 16, z=z); A.enamel((RR < .475) & (RR > .375), WHT if tier < 3 else NAV, z + 8, None, 6); A.z = z + 12
    if tier < 3: wreath(A, .420, mt, z + 12, 16, .064, .2)
    else: A.stones([(math.sin(i * math.pi / 14) * .426, -math.cos(i * math.pi / 14) * .426) for i in range(28)], .034)
    beads(A, .490, 92, .0095, mt, z + 9); rim(A, .348, .375, mt, z + 9, 8); A.enamel(RR < .350, col if tier < 3 else "0a2a5e", z + 5, guil(72, .30), 14); A.z = z + 18; motif(A, mt, tier); return A.render()
FM = [("triple", 0, 0, CRM, m_triple), ("blaze", 0, 1, CRM, m_blaze), ("eye", 0, 2, GRN, m_eye), ("thunder", 0, 3, VIO, m_thunder), ("king", 0, 4, CRM, m_king),
      ("rookie", 1, 0, NAV, m_rookie), ("katana", 1, 1, NAV, m_katana), ("star", 1, 2, NAV, m_star), ("diamond", 1, 3, WIN, m_diamond), ("phoenix", 1, 4, SKY, m_phoenix),
      ("mosa", 2, 0, NAV, m_mosa), ("sanketsu", 2, 1, NAV, m_sanketsu), ("tenka", 2, 2, CRM, m_tenka), ("musou", 2, 3, BLK, m_musou), ("shinwa", 2, 4, NAV, m_shinwa),
      ("admin", 3, 4, NAV, m_admin), ("creator", 3, 4, "0a4a55", m_creator),
      ("pruby", 3, 4, "", "e0183c"), ("psapphire", 3, 4, "", "2a62f0"), ("pemerald", 3, 4, "", "10b070"),
      ("futaba", 4, 0, "", m_sprout), ("yotsuba", 4, 1, "0c5a38", m_clover), ("mankai", 4, 2, "5a1238", m_bloom), ("taiju", 4, 3, "06402c", m_tree),
      ("kizuna", 5, 0, "0b6a72", m_kizuna), ("hashi", 5, 1, "a8481a", m_hashi), ("nakama", 5, 2, "0c4f9a", m_nakama), ("taishi", 5, 3, "3a1c86", m_taishi),
      ("w1", "gold", "d8102a"), ("w2", "silver", "2a6cff"), ("w3", "bronze", "0f9a5c")]  # w1〜w3 はランキングの上位3人の輪
PRM = ("pruby", "psapphire", "pemerald")  # プレミアムプランの人だけが選べる勲章
CHR = ("futaba", "yotsuba", "mankai", "taiju")  # 応援の勲章
INV = ("kizuna", "hashi", "nakama", "taishi")  # 友達招待の勲章
OUT = Path(__file__).resolve().parent.parent / "site" / "title"
def laurel(mat, gem):  # ランキングの上位3人の顔を囲む月桂樹の輪。真ん中は透明
    A = Relief(); rim(A, .660, .715, mat, 30, 10); beads(A, .688, 96, .0105, mat, 38); rim(A, .640, .662, mat, 26, 7)
    for g, (r, k, w) in enumerate(((.775, .50, .205), (.835, .30, .215), (.80, -.42, .19))):  # 内・外の葉を重ねる
        L = []
        for i in range(15): a = .10 + (math.pi - .62) * (i + g * .33) / 15; F = tf(leaf, math.sin(a) * (r - .03), math.cos(a) * (r - .03), math.pi / 2 - a + k, w * (1 - i * .016), w * .50); L.append(F)
        for q in (L[::2], L[1::2]): A.metal(poly(*q, *map(mir, q)), mat, z=34 + g * 9, roof=26, slope=.85)
    A.metal(disc(0, .80, .082), mat, 14, z=76); A.z = 90; A.stones([(0, .80)], .052, gem); return A.render()
def small(im): x0, y0, x1, y1 = im.split()[3].point(lambda v: 255 * (v > 150)).getbbox(); w = max(x1 - x0, y1 - y0); cx, cy = (x0 + x1) // 2, (y0 + y1) // 2; return im.crop((cx - w // 2, cy - w // 2, cx - w // 2 + w, cy - w // 2 + w)).resize((96, 96), Image.LANCZOS)
def run(x):
    if x[0][0] == "w" and x[0][1:].isdigit(): laurel(*x[1:]).save(OUT / f"{x[0]}.webp", quality=88, method=6); return
    im = {"admin": admin, "creator": creator, "p": premium, "c": cheer, "i": invite}.get("p" if x[0] in PRM else "c" if x[0] in CHR else "i" if x[0] in INV else x[0], medal)(*x[1:]); im.save(OUT / f"{x[0]}.webp", quality=86, method=6); small(im).save(OUT / "s" / f"{x[0]}.webp", quality=88, method=6)
if __name__ == "__main__":
    (OUT / "s").mkdir(parents=True, exist_ok=True)
    with Pool(4) as p: p.map(run, [x for x in FM if len(sys.argv) < 2 or x[0] in sys.argv[1:]], chunksize=1)
