#!/usr/bin/env python3
"""Fetch daily (5y), monthly (max) and intraday (1m 7d, 5m 60d, 60m 1y) bars for every stock in site/stocks.json into cache/all/.
usage: python3 scripts/fetch_all.py [LIMIT]"""
import json, os, sys, time, datetime, threading, urllib.request, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import fix
from codec import enc
from sym import sym, code_of, rnd, is_us
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.path.join(ROOT, "cache", "all")
JST = 9 * 3600
lock = threading.Lock()
pause = [0.0]
NAMES = {}
DIVS = {}  # コード -> [[権利落ち日, 1株の配当], ...]（直近およそ1年と、発表済みのこれからの分）
LITE = set()


def r2(x):
    return round(x, 1) if abs(x - round(x)) > 1e-6 else int(round(x))


SETS = [("1d", "5y"), ("1mo", "max"), ("1m", "7d"), ("5m", "60d"), ("60m", "1y")]


def fetch(code, iv="1d", rg="2y"):
    for attempt in range(5):
        with lock:
            wait = pause[0] - time.time()
        if wait > 0:
            time.sleep(wait)
        h = "query1" if attempt % 2 == 0 else "query2"
        q = f"period1=0&period2={int(time.time())}" if rg == "max" else f"range={rg}"
        url = f"https://{h}.finance.yahoo.com/v8/finance/chart/{sym(code)}?{q}&interval={iv}{'&events=div' if iv == '1d' else ''}"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                res = json.load(r)["chart"]["result"][0]
            m = res.get("meta") or {}
            nm = (m.get("longName") or m.get("shortName") or "").strip()
            if nm:
                NAMES[code] = nm
            if iv == "1d" and not is_us(code):
                since = time.time() - 400 * 86400
                dv = sorted((int(x["date"]), x["amount"]) for x in ((res.get("events") or {}).get("dividends") or {}).values() if x.get("amount"))
                dv = [[time.strftime("%Y-%m-%d", time.gmtime(t + JST)), round(float(v), 4)] for t, v in dv if t >= since]
                if dv:
                    DIVS[code] = dv
            q = res["indicators"]["quote"][0]; rows = []
            for i, t in enumerate(res.get("timestamp") or []):
                v = [q[k][i] for k in ("open", "high", "low", "close", "volume")]
                if None in v[:4]:
                    continue
                if not (v[1] >= max(v[0], v[3]) - 1e-6 and v[2] <= min(v[0], v[3]) + 1e-6):
                    continue
                rows.append([t, rnd(code, v[0]), rnd(code, v[1]), rnd(code, v[2]), rnd(code, v[3]), int(v[4] or 0)])
            return rows
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 429:
                with lock:
                    pause[0] = max(pause[0], time.time() + 20 * (attempt + 1))
            time.sleep(2 * (attempt + 1))
        except Exception:
            time.sleep(2 * (attempt + 1))
    return None


def fetch_fx():
    try:
        url = "https://query1.finance.yahoo.com/v8/finance/chart/JPY=X?range=5d&interval=1d"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            cl = [x for x in json.load(r)["chart"]["result"][0]["indicators"]["quote"][0]["close"] if x]
        return round(cl[-1], 2) if cl else None
    except Exception as e:
        print("fx failed:", e)
        return None


def market_caps(codes):
    """Market cap from Yahoo's quote API (needs a session cookie + crumb). Returns {} on failure."""
    import http.cookiejar
    try:
        cj = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
        op.addheaders = [("User-Agent", "Mozilla/5.0")]
        try:
            op.open("https://fc.yahoo.com", timeout=20)
        except Exception:
            pass
        crumb = op.open("https://query1.finance.yahoo.com/v1/test/getcrumb", timeout=20).read().decode().strip()
        out = {}
        for i in range(0, len(codes), 150):
            syms = ",".join(sym(c) for c in codes[i:i + 150])
            url = f"https://query1.finance.yahoo.com/v7/finance/quote?fields=marketCap&symbols={syms}&crumb={urllib.parse.quote(crumb)}"
            for attempt in range(3):
                try:
                    res = json.load(op.open(url, timeout=30))["quoteResponse"]["result"]
                    for x in res:
                        if x.get("marketCap"):
                            out[code_of(x["symbol"])] = int(x["marketCap"])
                    break
                except Exception as e:
                    print("  mcap retry", i, e); time.sleep(3 * (attempt + 1))
            time.sleep(0.5)
        return out
    except Exception as e:
        print("mcap failed:", e)
        return {}


def main():
    rows = json.load(open(os.path.join(ROOT, "site", "stocks.json"), encoding="utf-8"))
    codes = [x[0] for x in rows]
    LITE.update(x[0] for x in rows if len(x) > 4 and x[4])
    if len(sys.argv) > 1:
        codes = codes[: int(sys.argv[1])]
    os.makedirs(DIR, exist_ok=True)
    mcap = {}
    for attempt in range(3):
        mcap = market_caps(codes)
        if mcap:
            break
        time.sleep(30 * (attempt + 1))
    print("market caps:", len(mcap))
    # 米国株の時価総額・売買代金はドル建てなので、円に直して日本株と並べられるようにする
    fx = 0
    if any(is_us(c) for c in codes):
        r = fetch_fx()
        fx = r or 150.0
        print("USDJPY:", fx)
        for c in list(mcap):
            if is_us(c):
                mcap[c] = int(mcap[c] * fx)
    miss = []; last = [0]; t0 = time.time(); tv = {}

    def job(code):
        o = {}
        for iv, rg in SETS:
            if code in LITE and iv in ("1m", "5m"):
                continue  # 軽い銘柄（米国の追加分）は 1分足・5分足を持たない
            o[iv] = fetch(code, iv, rg) or []
            if iv == "1d" and not o[iv]:
                miss.append(code); return
        if not is_us(code):
            fix(o)  # 寄り・引けの板寄せ出来高の補正は東証の時間割なので日本株だけ
        d20 = o["1d"][-20:]
        tv[code] = int(sum(r[4] * r[5] for r in d20) / max(1, len(d20)) * (fx if is_us(code) else 1))
        with open(os.path.join(DIR, f"{code}.json"), "w") as f:
            json.dump({k: enc(v, 100 if is_us(code) else 10) for k, v in o.items()}, f, separators=(",", ":"))
        last[0] = max(last[0], o["1d"][-1][0])

    with ThreadPoolExecutor(8) as ex:
        for i, _ in enumerate(ex.map(job, codes)):
            if i % 500 == 0:
                print(i, len(codes), f"{time.time() - t0:.0f}s", flush=True)
    d = datetime.datetime.fromtimestamp(last[0] + JST, datetime.timezone.utc)
    meta = {"u": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "asof": f"{d.month}/{d.day} 終値", "n": len(codes) - len(miss), "miss": sorted(miss),
            "mcap": mcap, "tv": tv}
    with open(os.path.join(DIR, "_en.json"), "w", encoding="utf-8") as f:
        json.dump(NAMES, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    # 朝のレポートの配当の予定に使う（build.py が data/div.json として出す）
    with open(os.path.join(DIR, "_div.json"), "w") as f:
        json.dump({"u": meta["u"], "d": DIVS}, f, separators=(",", ":"), sort_keys=True)
    with open(os.path.join(DIR, "_meta.json"), "w") as f:
        json.dump(meta, f, separators=(",", ":"))
    print("done", meta["n"], "ok,", len(miss), "missing", f"{time.time() - t0:.0f}s")
    if meta["n"] < len(codes) * 0.5:
        raise SystemExit("too many failures")


if __name__ == "__main__":
    main()
