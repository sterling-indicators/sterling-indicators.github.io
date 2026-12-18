#!/usr/bin/env python3
"""決算発表日 -> site/fund/_earn.json（決算カレンダーと「決算発表の前日」の通知に使う）
Yahoo の quote API の earningsTimestamp（Start/End）から、日本時間の日付にする。
 d: {コード: [YYYY-MM-DD, 予定なら1]}   「予定」= 会社が正式に発表する前の見込み（isEarningsDateEstimate）
1週間前より古い日付は入れない。usage: python3 scripts/earn.py [先頭N銘柄だけ]"""
import json, os, sys, time, datetime, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_all import ROOT
from live import session
from sym import sym, code_of

OUT = os.path.join(ROOT, "site", "fund", "_earn.json")
F = "earningsTimestamp,earningsTimestampStart,earningsTimestampEnd,isEarningsDateEstimate"
JST = datetime.timezone(datetime.timedelta(hours=9))


def main():
    codes = [x[0] for x in json.load(open(os.path.join(ROOT, "site", "stocks.json"), encoding="utf-8")) if x[2] != "U"]
    if len(sys.argv) > 1: codes = codes[: int(sys.argv[1])]
    op, crumb = session()
    since = (datetime.datetime.now(JST) - datetime.timedelta(days=7)).date().isoformat()
    out, got = {}, 0
    for i in range(0, len(codes), 150):
        syms = ",".join(sym(c) for c in codes[i:i + 150])
        url = f"https://query1.finance.yahoo.com/v7/finance/quote?fields={F}&symbols={syms}&crumb={urllib.parse.quote(crumb)}"
        for t in range(3):
            try:
                for x in json.load(op.open(url, timeout=30))["quoteResponse"]["result"]:
                    got += 1
                    ts = x.get("earningsTimestampStart") or x.get("earningsTimestamp")
                    if not isinstance(ts, (int, float)) or ts <= 0: continue
                    d = datetime.datetime.fromtimestamp(ts, JST).date().isoformat()
                    if d < since: continue
                    out[code_of(x["symbol"])] = [d, 1 if x.get("isEarningsDateEstimate") else 0]
                break
            except Exception as e:
                print("  retry", i, e); time.sleep(3 * (t + 1))
        time.sleep(0.4)
    print("quotes:", got, "with earnings date:", len(out))
    if got < len(codes) * 0.5: raise SystemExit("too many failures")
    with open(OUT, "w") as f:
        json.dump({"u": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "d": dict(sorted(out.items()))}, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
