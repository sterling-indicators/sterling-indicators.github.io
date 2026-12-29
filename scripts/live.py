#!/usr/bin/env python3
"""During trading hours, fetch quotes for every stock about once a minute and
force-push them as live.json to the `live` branch (one commit, no history).
usage: python3 scripts/live.py END_HHMM [us H0-H1]
  日本株: END_HHMM は日本時間。米国株 (us): END_HHMM はニューヨーク時間で、H0〜H1時の間に始まった実行だけ動く
  （夏時間と冬時間の両方の時刻に起動しておき、合わない方はすぐ終わる）。
live.json は日本株と米国株の両方の最新値を持つ（相手側の値は前回の live.json から引き継ぐ）。"""
import json, os, shutil, subprocess, sys, time, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_all import ROOT
from sym import sym, code_of, is_us, rnd
import http.cookiejar, urllib.request, urllib.parse
from zoneinfo import ZoneInfo

JST = datetime.timezone(datetime.timedelta(hours=9))
FIELDS = "regularMarketTime,regularMarketOpen,regularMarketDayHigh,regularMarketDayLow,regularMarketPrice,regularMarketVolume,regularMarketPreviousClose"
PC = {}  # コード -> 前日の終値（株価の通知の判定用）


def session():
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    op.addheaders = [("User-Agent", "Mozilla/5.0")]
    try:
        op.open("https://fc.yahoo.com", timeout=20)
    except Exception:
        pass
    crumb = op.open("https://query1.finance.yahoo.com/v1/test/getcrumb", timeout=20).read().decode().strip()
    return op, crumb


def r2(x):
    return round(x, 1) if abs(x - round(x)) > 1e-6 else int(round(x))


def quotes(op, crumb, codes):
    out = {}
    for i in range(0, len(codes), 150):
        syms = ",".join(sym(c) for c in codes[i:i + 150])
        url = f"https://query1.finance.yahoo.com/v7/finance/quote?fields={FIELDS}&symbols={syms}&crumb={urllib.parse.quote(crumb)}"
        res = json.load(op.open(url, timeout=30))["quoteResponse"]["result"]
        for x in res:
            try:
                v = [x["regularMarketTime"], x["regularMarketOpen"], x["regularMarketDayHigh"],
                     x["regularMarketDayLow"], x["regularMarketPrice"], x.get("regularMarketVolume") or 0]
            except KeyError:
                continue
            if None in v[:5] or not v[1]:
                continue
            if x.get("regularMarketPreviousClose"):
                PC[code_of(x["symbol"])] = float(x["regularMarketPreviousClose"])
            out[code_of(x["symbol"])] = [int(v[0])] + [rnd(code_of(x["symbol"]), float(a)) for a in v[1:5]] + [int(v[5])]
        time.sleep(0.3)
    return out


class Alerts:
    """株価の通知（push.mjs watch）を横で動かし、1分ごとの株価を渡す。通知が失敗しても株価の更新は止めない"""

    def __init__(self):
        self.p = None
        self.on = bool(os.environ.get("FIREBASE_SA")) and os.path.isdir(os.path.join(ROOT, "node_modules", "web-push"))
        if not self.on:
            print("株価の通知は動かさない（FIREBASE_SA か web-push がない）")

    def feed(self, q):
        if not self.on:
            return
        try:
            if self.p is None or self.p.poll() is not None:
                self.p = subprocess.Popen(["node", os.path.join(ROOT, "scripts", "push.mjs"), "watch"], stdin=subprocess.PIPE)
            self.p.stdin.write((json.dumps({"q": q, "pc": PC}, separators=(",", ":")) + "\n").encode())
            self.p.stdin.flush()
        except Exception as e:
            print("alert error:", e, flush=True)
            self.close()

    def close(self):
        p, self.p = self.p, None
        if not p:
            return
        try:
            p.stdin.close()
        except Exception:
            pass
        try:
            p.wait(60)
        except Exception:
            p.kill()


def git(*a, cwd):
    subprocess.run(["git", *a], cwd=cwd, check=True, capture_output=True)


def main():
    end = sys.argv[1] if len(sys.argv) > 1 else "1555"
    us = len(sys.argv) > 2 and sys.argv[2] == "us"
    TZ = ZoneInfo("America/New_York") if us else JST
    if us:
        h0, h1 = (int(v) for v in (sys.argv[3] if len(sys.argv) > 3 else "9-16").split("-"))
        if not h0 <= datetime.datetime.now(TZ).hour < h1:
            print("not this run's hour in New York:", datetime.datetime.now(TZ).strftime("%H:%M")); return
    allc = [x[0] for x in json.load(open(os.path.join(ROOT, "site", "stocks.json"), encoding="utf-8"))]
    codes = [c for c in allc if is_us(c) == us]
    other = set(allc) - set(codes)
    wt = os.path.join(ROOT, "_live")
    # 同じ実行の中で2回目以降に呼ばれたとき（米国株→日本株など）、前回の作業場所が残っていると git remote add で落ちるので作り直す
    shutil.rmtree(wt, ignore_errors=True)
    os.makedirs(wt, exist_ok=True)
    git("init", "-q", "-b", "live", cwd=wt)
    git("config", "user.name", "github-actions[bot]", cwd=wt)
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com", cwd=wt)
    url = subprocess.run(["git", "remote", "get-url", "origin"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    git("remote", "add", "origin", url, cwd=wt)
    # reuse the checkout's auth header
    hdr = subprocess.run(["git", "config", "--get-regexp", r"http\..*\.extraheader"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    if hdr:
        k, v = hdr.split(" ", 1)
        git("config", k, v, cwd=wt)
    # 前回の live ブランチの中身を引き継ぐ: 相手側（日本株なら米国株）の最新値と、今日すでに集めた分足のもと（m/）
    keep = {}; prev_m = {}
    try:
        git("fetch", "-q", "--depth", "1", "origin", "live", cwd=wt)
        git("checkout", "FETCH_HEAD", "--", ".", cwd=wt)
        j = json.load(open(os.path.join(wt, "live.json")))
        keep = {c: v for c, v in (j.get("q") or {}).items() if c in other}
        md = os.path.join(wt, "m")
        for f in os.listdir(md) if os.path.isdir(md) else []:
            c = f[:-5]
            try:
                prev_m[c] = json.load(open(os.path.join(md, f)))
            except Exception:
                pass
    except Exception as e:
        print("previous live branch not loaded:", e)
    print("codes", len(codes), "kept quotes", len(keep), "kept m/ files", len(prev_m))
    op, crumb = session()
    n = 0; fails = 0
    alerts = None if us else Alerts()  # 条件を作れるのは日本株だけ
    hist = {}  # code -> [[quote_time, price, cum_volume], ...] for today
    day = datetime.datetime.now(TZ).strftime("%Y-%m-%d"); last_flush = 0
    for c, mj in prev_m.items():
        if c in codes and mj.get("d") == day and isinstance(mj.get("s"), list):
            hist[c] = mj["s"]
        elif c in codes:
            os.remove(os.path.join(wt, "m", f"{c}.json"))  # 前の日の分は消す
    os.makedirs(os.path.join(wt, "m"), exist_ok=True)
    while datetime.datetime.now(TZ).strftime("%H%M") < end:
        t0 = time.time()
        try:
            q = quotes(op, crumb, codes)
            if len(q) < len(codes) * 0.3:
                raise RuntimeError(f"only {len(q)} quotes")
            if alerts:
                alerts.feed(q)
            today = datetime.datetime.now(TZ).strftime("%Y-%m-%d")
            if today != day:
                hist = {}; day = today
            for c, v in q.items():
                if datetime.datetime.fromtimestamp(v[0], TZ).strftime("%Y-%m-%d") != today:
                    continue
                h = hist.setdefault(c, [])
                if not h or h[-1][0] != v[0]:
                    h.append([v[0], v[4], v[5]])
            if time.time() - last_flush >= 300 or datetime.datetime.now(TZ).strftime("%H%M") >= end:
                for c, h in hist.items():
                    with open(os.path.join(wt, "m", f"{c}.json"), "w") as f:
                        json.dump({"d": today, "s": h}, f, separators=(",", ":"))
                git("add", "-A", "m", cwd=wt)
                last_flush = time.time()
            with open(os.path.join(wt, "live.json"), "w") as f:
                json.dump({"t": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "q": {**keep, **q}}, f, separators=(",", ":"))
            git("add", "live.json", cwd=wt)
            git("commit", "-q", *(["--amend"] if n else []), "-m", "live", cwd=wt)
            git("push", "-q", "-f", "origin", "HEAD:live", cwd=wt)
            n += 1; fails = 0
            print(datetime.datetime.now(JST).strftime("%H:%M:%S"), len(q), "quotes", f"{time.time() - t0:.0f}s", flush=True)
        except Exception as e:
            fails += 1
            print("error:", e, flush=True)
            if fails % 3 == 0:
                try:
                    op, crumb = session()
                except Exception as e2:
                    print("session error:", e2, flush=True)
            if fails > 30:
                raise SystemExit("too many errors")
        time.sleep(max(5, 60 - (time.time() - t0)))
    if alerts:
        alerts.close()
    try:
        for c, h in hist.items():
            with open(os.path.join(wt, "m", f"{c}.json"), "w") as f:
                json.dump({"d": day, "s": h}, f, separators=(",", ":"))
        if hist:
            git("add", "m", cwd=wt)
            git("commit", "-q", "--amend", "-m", "live", cwd=wt)
            git("push", "-q", "-f", "origin", "HEAD:live", cwd=wt)
    except Exception as e:
        print("final flush error:", e)
    print("done", n, "pushes")


if __name__ == "__main__":
    main()
