#!/usr/bin/env python3
"""Fetch prices from Yahoo and build the static site into _site/.
usage: python3 scripts/build.py  (reads codes.txt, site/)"""
import json, os, shutil, sys, time, datetime, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from codec import dec, enc
from sym import sym

SETS = [("1m", "30d"), ("5m", "60d"), ("60m", "2y"), ("1d", "max"), ("1wk", "max"), ("1mo", "max")]
JST = 9 * 3600
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "_site")


def get(code, iv, rg, p1=None, p2=None):
    for attempt in range(3):
        for h in ("query1", "query2"):
            q = f"period1={p1}&period2={p2}" if p1 is not None else f"range={rg}"
            url = f"https://{h}.finance.yahoo.com/v8/finance/chart/{sym(code)}?{q}&interval={iv}"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    return json.load(r)["chart"]["result"][0]
            except Exception as e:
                print("  retry", code, iv, h, e)
        time.sleep(3 * (attempt + 1))
    return None


def r2(x):
    return None if x is None else (round(x, 1) if abs(x - round(x)) > 1e-6 else int(round(x)))


def dk(t):
    return (t + JST) // 86400


def fix(o):
    # Yahoo intraday lacks auction (itayose) volume: the 09:00 open and 15:30 close show null/0.
    # Rebuild 60m from 5m where 5m exists, then put (daily vol - intraday sum) on the 15:30 bar of each day.
    dv = {dk(r[0]): r[5] for r in o.get("1d", [])}
    f5 = o.get("5m", [])
    if f5:
        start = dk(f5[0][0]); hb = {}
        for r in f5:
            k = (r[0] + JST) // 3600
            if k in hb:
                b = hb[k]; b[2] = max(b[2], r[2]); b[3] = min(b[3], r[3]); b[4] = r[4]; b[5] += r[5]
            else:
                hb[k] = [k * 3600 - JST] + r[1:6]
        o["60m"] = [r for r in o.get("60m", []) if dk(r[0]) < start] + [hb[k] for k in sorted(hb)]
    for iv in ("1m", "5m", "60m"):
        rows = o.get(iv, []); days = {}
        for i, r in enumerate(rows):
            days.setdefault(dk(r[0]), []).append(i)
        add = []
        for d, ix in days.items():
            if d not in dv:
                continue
            res = dv[d] - sum(rows[i][5] for i in ix)
            if res <= 0:
                continue
            last = rows[ix[-1]]
            if (last[0] + JST) % 86400 >= 15 * 3600 + 25 * 60 or iv == "60m":
                last[5] += res
            else:
                add.append([d * 86400 - JST + 15 * 3600 + 30 * 60, last[4], last[4], last[4], last[4], res])
        if add:
            o[iv] = sorted(rows + add)


def parse(r):
    rows = []
    if not r or "timestamp" not in r:
        return rows
    q = r["indicators"]["quote"][0]
    for i, t in enumerate(r["timestamp"]):
        v = [q[k][i] for k in ("open", "high", "low", "close", "volume")]
        if None in v[:4]:
            continue
        if not (v[1] >= max(v[0], v[3]) - 1e-6 and v[2] <= min(v[0], v[3]) + 1e-6):
            continue
        rows.append([t, r2(v[0]), r2(v[1]), r2(v[2]), r2(v[3]), int(v[4] or 0)])
    return rows


def fill_daily(code, rows):
    """Yahoo の日足は、引け後しばらくたつと当日の終値が空欄に戻ることがある（2026-12-23 など）。
    引け後に全銘柄を取ったときの日足（cache/all）に残っていれば、抜けた日をそこから補う（直近10日分）。"""
    alld = os.path.join(ROOT, "cache", "all")
    try:
        u = json.load(open(os.path.join(alld, "_meta.json")))["u"]
        saved = dec(json.load(open(os.path.join(alld, f"{code}.json")))["1d"])
    except (OSError, KeyError, ValueError):
        return rows
    u = datetime.datetime.strptime(u, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()
    have = {dk(r[0]) for r in rows}
    # Yahoo は約15分遅れなので、その日の15:50より後に取ったものだけを終値とみなす
    add = [r for r in saved[-10:] if dk(r[0]) not in have and dk(r[0]) * 86400 - JST + 15 * 3600 + 50 * 60 <= u]
    if add:
        print("  filled", code, [str(datetime.date(1970, 1, 1) + datetime.timedelta(days=dk(r[0]))) for r in add])
    return sorted(rows + add)


def build_code(code):
    o = {}
    for iv, rg in SETS:
        if iv == "1m" and rg == "30d":
            # Yahoo serves 1-minute bars for the last 30 days, at most 7 days per request
            now = int(time.time()); rows = {}
            for k in range(5):
                p2 = now - k * 6 * 86400; p1 = max(now - 29 * 86400, p2 - 6 * 86400)
                if p1 >= p2:
                    break
                for row in parse(get(code, "1m", None, p1, p2)):
                    rows[row[0]] = row
                time.sleep(0.4)
            o[iv] = [rows[t] for t in sorted(rows)]
            continue
        r = get(code, iv, None, 0, int(time.time())) if rg == "max" else get(code, iv, rg)
        if not r or "timestamp" not in r:
            o[iv] = []; continue
        q = r["indicators"]["quote"][0]; rows = []
        for i, t in enumerate(r["timestamp"]):
            v = [q[k][i] for k in ("open", "high", "low", "close", "volume")]
            if None in v[:4]:
                continue
            if not (v[1] >= max(v[0], v[3]) - 1e-6 and v[2] <= min(v[0], v[3]) + 1e-6):
                continue
            rows.append([t, r2(v[0]), r2(v[1]), r2(v[2]), r2(v[3]), int(v[4] or 0)])
        o[iv] = rows
        time.sleep(0.5)
    if o.get("1d"):
        o["1d"] = fill_daily(code, o["1d"])
    fix(o)
    return o


def n225(now):
    """成績表で比べる日経平均の終値（5年分）を data/n225.json に書く。取引が終わっていない日は入れない"""
    try:
        for h in ("query1", "query2"):
            try:
                req = urllib.request.Request(f"https://{h}.finance.yahoo.com/v8/finance/chart/%5EN225?range=5y&interval=1d", headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    res = json.load(r)["chart"]["result"][0]
                break
            except Exception as e:
                print("  retry n225", h, e)
        else:
            return
        rows = {}
        for t, c in zip(res["timestamp"], res["indicators"]["quote"][0]["close"]):
            d = dk(t)
            # Yahoo は遅れるので、その日の15:50より後に取ったものだけを終値とみなす
            if c and d * 86400 - JST + 15 * 3600 + 50 * 60 <= now.timestamp():
                rows[str(datetime.date(1970, 1, 1) + datetime.timedelta(days=d))] = round(c, 2)
        if rows:
            with open(os.path.join(OUT, "data", "n225.json"), "w") as f:
                json.dump({"d": sorted(rows.items())}, f, separators=(",", ":"))
            print("n225", len(rows), max(rows))
    except Exception as e:
        print("n225 failed:", e)


def main():
    now = datetime.datetime.now(datetime.timezone.utc)
    nowj = now + datetime.timedelta(hours=9)
    codes = [l.split("#")[0].strip() for l in open(os.path.join(ROOT, "codes.txt"), encoding="utf-8")]
    codes = [c for c in codes if c]
    lst = {x[0]: x for x in json.load(open(os.path.join(ROOT, "site", "stocks.json"), encoding="utf-8"))}
    if os.path.exists(OUT):
        shutil.rmtree(OUT)
    shutil.copytree(os.path.join(ROOT, "site"), OUT)
    os.makedirs(os.path.join(OUT, "data"), exist_ok=True)
    idx = {"u": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "codes": {}}
    for code in codes:
        o = build_code(code)
        if not o.get("1d"):
            print("NO DATA", code); continue
        out = {k: enc(v) for k, v in o.items()}
        out["u"] = idx["u"]
        with open(os.path.join(OUT, "data", f"{code}.json"), "w") as f:
            json.dump(out, f, separators=(",", ":"))
        x = lst.get(code, [code, code, "", ""])
        last = datetime.datetime.fromtimestamp(o["1d"][-1][0] + JST, datetime.timezone.utc)
        today = last.date() == nowj.date()
        live = today and (nowj.hour, nowj.minute) < (15, 30)
        asof = f"{last.month}/{last.day} " + (f"{nowj.hour}:{nowj.minute:02d}時点" if live else "終値")
        idx["codes"][code] = {"name": x[1], "market": x[2], "sector": x[3] if len(x) > 3 else "", "asof": asof, "live": live}
        print(code, {k: len(v) for k, v in o.items()})
    n225(now)
    idx["order"] = [c for c in codes if c in idx["codes"]]
    alld = os.path.join(ROOT, "cache", "all")
    if os.path.exists(os.path.join(alld, "_meta.json")):
        shutil.copytree(alld, os.path.join(OUT, "data", "d"), ignore=shutil.ignore_patterns("_meta.json", "_en.json", "_track.json", "_topic.json", "_boards.json", "_div.json", "_xsrc.json", "_xlog.json", "_xpost.json"))
        if os.path.exists(os.path.join(alld, "_track.json")):
            shutil.copy(os.path.join(alld, "_track.json"), os.path.join(OUT, "data", "track.json"))
        if os.path.exists(os.path.join(alld, "_topic.json")):
            shutil.copy(os.path.join(alld, "_topic.json"), os.path.join(OUT, "data", "topic.json"))
        if os.path.exists(os.path.join(alld, "_xpost.json")):
            shutil.copy(os.path.join(alld, "_xpost.json"), os.path.join(OUT, "data", "xpost.json"))
        if os.path.exists(os.path.join(alld, "_en.json")):
            shutil.copy(os.path.join(alld, "_en.json"), os.path.join(OUT, "data", "en.json"))
        if os.path.exists(os.path.join(alld, "_div.json")):
            shutil.copy(os.path.join(alld, "_div.json"), os.path.join(OUT, "data", "div.json"))
        idx["all"] = json.load(open(os.path.join(alld, "_meta.json")))
        print("all stocks:", idx["all"]["n"])
    if not idx["codes"]:
        raise SystemExit("no data fetched")
    with open(os.path.join(OUT, "data", "index.json"), "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
