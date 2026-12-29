"""コインの絵を site/coin.webp（大きい用 320px）と site/coin-s.webp（文字の横に置く小さい用 72px）に書き出す。

アプリのアイコン（銀のローソク足・金の星・金の線・紺の地）を刻んだ金貨。高さの図を作り、傾きから光を当てて描く。
必要なもの: numpy, scipy, pillow。使い方: python3 scripts/coin_art.py
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter as G

OUT = os.environ.get("OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site")
FONT = os.environ.get("COIN_FONT", "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf")
N = 1280
C = N / 2


def mask(draw):
    im = Image.new("L", (N, N)); draw(ImageDraw.Draw(im)); return np.asarray(im, float) / 255


def ring_text(text, r, size, start, step):
    f, im = ImageFont.truetype(FONT, size), Image.new("L", (N, N))
    for i, ch in enumerate(text):
        a = start + step * i
        t = Image.new("L", (size * 2, size * 2)); ImageDraw.Draw(t).text((size, size), ch, 255, font=f, anchor="mm")
        t = t.rotate(-a, resample=Image.BICUBIC); x, y = C + r * np.sin(np.radians(a)), C - r * np.cos(np.radians(a))
        im.paste(255, (int(x - size), int(y - size)), t)
    return np.asarray(im, float) / 255


def star(d, x, y, R, w, fill=255):
    d.polygon([p for i in range(8) for p in [(x + (R if i % 2 == 0 else w) * np.sin(i * np.pi / 4), y - (R if i % 2 == 0 else w) * np.cos(i * np.pi / 4))]], fill)


def coin(small):
    y, x = np.mgrid[0:N, 0:N].astype(float); u, v = (x - C) / C, (y - C) / C; r = np.hypot(u, v); th = np.arctan2(v, u)
    aa = lambda e: np.clip(e * C + .5, 0, 1)
    body = aa(.985 - r); inner = .80 if small else .655
    # 高さの図（1 が一番高い）
    rim = np.clip((r - (.87 if small else .895)) / .02, 0, 1); h = rim * 26
    lip = np.exp(-((r - inner - .012) / .013) ** 2); h += lip * 20
    if not small:
        n = 96; b = np.hypot((r - .862) * 1.0, ((th * n / (2 * np.pi)) % 1 - .5) * 2 * np.pi / n * .862)
        h += np.sqrt(np.clip(1 - (b / .0185) ** 2, 0, 1)) * 13
        tx = ring_text("STERLING INDICATORS", .752 * C, 92, -109, 218 / 18)
        orn = mask(lambda d: [star(d, C + .752 * C * np.sin(a), C + .752 * C * np.cos(a), 34 if i == 1 else 24, 9 if i == 1 else 7) for i, a in enumerate((-.42, 0, .42))])
        h += G(np.maximum(tx, orn), 2.2) * 16
    # 真ん中の絵：アイコンと同じ4本のローソク足
    s = 1.0 if small else .92; X = lambda q: C + q * C * s; Y = lambda q: C + (q + (0 if small else .035)) * C * s
    bodyw, wick = (.135, .034) if small else (.074, .0135)
    B = [(-.36, .13, .22, .07, .28), (-.13, .01, .16, -.06, .22), (.10, -.15, .06, -.23, .125), (.33, -.33, -.06, -.40, .01)]
    if small: B = [(-.42, .10, .38, -.02, .50), (0, -.16, .22, -.30, .36), (.42, -.42, .02, -.56, .16)]  # 小さいときは、つぶれないように3本だけにする
    can = mask(lambda d: [(d.rounded_rectangle([X(a - wick), Y(t), X(a + wick), Y(e)], wick * C * s, 255), d.rounded_rectangle([X(a - bodyw), Y(p), X(a + bodyw), Y(q)], .026 * C, 255)) for a, p, q, t, e in B])
    line = mask(lambda d: d.rounded_rectangle([X(-.46), Y(.36), X(.46), Y(.36 + (.045 if small else .03))], .014 * C, 255))
    sx, sy, sR = X(.33), Y(-.53), .125 * C * s
    st = mask(lambda d: star(d, sx, sy, sR, sR * .24))
    if small: line, st = line * 0, st * 0
    fld = aa(inner - r); can, line, st = can * fld, line * fld, st * fld
    dome = np.zeros((N, N))
    for a, p, q, t, e in B: dome = np.maximum(dome, np.sqrt(np.clip(1 - ((x - X(a)) / (bodyw * C * s * 1.04)) ** 2, 0, 1)))
    h += G(can, 2) * (10 + 26 * dome) + G(line, 2) * 12
    ang = np.arctan2(y - sy, x - sx); facet = np.where(np.floor(ang / (np.pi / 4)) % 2 == 0, 1., -1.)
    h = G(h, 1.6); gy, gx = np.gradient(h); k = 1.0; nz = 1 / np.sqrt(1 + (k * gx) ** 2 + (k * gy) ** 2); nx, ny = -k * gx * nz, -k * gy * nz
    # 金属：面の向きで映り込みを変える。平らな所は、円を描くように磨いた跡の光
    sweep = .5 + .5 * np.cos(2 * (th + np.pi * .27)); sweep = sweep ** 3
    rng = np.random.default_rng(3); br = np.interp(r * C, np.arange(N), G(rng.normal(size=N), .8)) * .02
    lit = -(nx * .62 + ny * .78); base = .40 + .34 * sweep + br - .10 * v
    m = np.clip(base + lit * .62, 0, 1); spec = np.clip(lit - .55, 0, 1) ** 2 * 2.4 + np.clip(sweep - .9, 0, 1) * 1.2
    ao = np.clip((G(h, 9) - h) / 26, 0, 1); m = m * (1 - .55 * ao)
    pal = lambda q, st_: np.stack([np.interp(q, [a for a, _ in st_], [int(c[i:i + 2], 16) for _, c in st_]) for i in (0, 2, 4)], -1)
    gold = pal(m, [(0, "2c1804"), (.2, "6e450d"), (.4, "b07c1f"), (.58, "dcae49"), (.76, "f6dc8f"), (1, "fffbe6")]) + spec[..., None] * 70
    silver = pal(np.clip(m - .40 + .72 * dome ** 1.6, 0, 1), [(0, "2a2f3d"), (.25, "6d7484"), (.5, "b3b9c5"), (.72, "e6e9ef"), (1, "ffffff")]) + spec[..., None] * 60
    g = np.exp(-((u + .25) ** 2 + (v + .32) ** 2) * 4.5); gl = 0 if small else np.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * (.17 * C) ** 2))
    en = np.stack([9 + 34 * g + 90 * gl, 13 + 46 * g + 72 * gl, 34 + 98 * g + 34 * gl], -1)
    en *= (1 - .55 * np.clip((r - inner + .10) / .10, 0, 1) ** 2)[..., None]
    sh = np.roll(G(np.maximum(np.maximum(can, st), line), 9), (12, 9), (0, 1)); en *= (1 - .6 * sh)[..., None]
    sheen = np.clip(1 - np.abs((u * .8 + v) + .52) / .17, 0, 1) * .07; en += sheen[..., None] * 255
    im = gold * (1 - fld[..., None]) + en * fld[..., None]
    im = im * (1 - can[..., None]) + silver * can[..., None]; im = im * (1 - line[..., None]) + gold * 1.12 * line[..., None]
    sg = pal(np.clip(.66 + facet * .30, 0, 1), [(0, "6e450d"), (.36, "b07c1f"), (.66, "e9bf58"), (.96, "fff4c6"), (1, "fffbe6")]); im = im * (1 - st[..., None]) + sg * st[..., None]
    # ふちのギザギザ
    ed = np.clip((r - .955) / .012, 0, 1) * (.5 + .5 * np.cos(th * (90 if small else 180))); im *= (1 - .5 * ed)[..., None]
    return Image.fromarray(np.dstack([np.clip(im, 0, 255), body * 255]).astype("uint8"), "RGBA")


for name, small, px in (("coin", False, 320), ("coin-s", True, 72)):
    coin(small).resize((px, px), Image.LANCZOS).save(f"{OUT}/{name}.webp", quality=90, method=6)
    print(name, os.path.getsize(f"{OUT}/{name}.webp"))
