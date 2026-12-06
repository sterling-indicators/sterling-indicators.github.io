#!/usr/bin/env python3
"""Refresh site/stocks.json.
 - JPX's monthly list of listed issues (TSE Prime/Standard/Growth, TOKYO PRO Market, ETF/ETN and REIT/infrastructure funds)
 - 札証・福証の単独上場銘柄（各取引所の「単独上場会社」ページ）
 - 米国株: S&P 500 構成銘柄（Wikipedia）と主要ETF。日本語名は Wikidata から
Rows: [code, name, P|S|G|T|E|R|H|F|U, sector].
名証単独の銘柄は株価データ（Yahoo Finance）が無いので入れていない。"""
import io, json, os, re, sys, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGE = "https://www.jpx.co.jp/markets/statistics-equities/misc/01.html"
MK = {"プライム": "P", "スタンダード": "S", "グロース": "G"}


def main():
    ua = {"User-Agent": "Mozilla/5.0"}
    html = urllib.request.urlopen(urllib.request.Request(PAGE, headers=ua), timeout=60).read().decode("utf-8", "ignore")
    links = re.findall(r'href=["\']([^"\']+\.xlsx?)["\']', html, re.I)
    print("links:", links[:10])
    if not links:
        print(html[:3000])
        raise SystemExit("xls link not found on JPX page")
    link = next((x for x in links if "data_j" in x), links[0])
    url = urllib.parse.urljoin(PAGE, link); print("source:", url)
    data = urllib.request.urlopen(urllib.request.Request(url, headers=ua), timeout=60).read()
    if data[:2] == b"PK":
        import openpyxl
        ws = openpyxl.load_workbook(io.BytesIO(data), read_only=True).worksheets[0]
        table = [list(r) for r in ws.iter_rows(values_only=True)]
    else:
        import xlrd
        sh = xlrd.open_workbook(file_contents=data).sheet_by_index(0)
        table = [sh.row_values(r) for r in range(sh.nrows)]
    table = [[("" if c is None else c) for c in r] for r in table]
    head = [str(c).strip() for c in table[0]]
    ci = {k: head.index(k) for k in ("コード", "銘柄名", "市場・商品区分", "33業種区分")}
    rows, mk = [], {}
    for v in table[1:]:
        mkt = str(v[ci["市場・商品区分"]])
        mk[mkt] = mk.get(mkt, 0) + 1
        if "PRO" in mkt.upper():
            m = "T"
        elif mkt.startswith("ETF"):
            m = "E"
        elif mkt.startswith("REIT"):
            m = "R"
        else:
            m = next((MK[k] for k in MK if mkt.startswith(k)), None)
            if not m or "株式" not in mkt:
                continue
        code = v[ci["コード"]]
        code = str(int(code)) if isinstance(code, (int, float)) else str(code).strip().upper()
        sec = str(v[ci["33業種区分"]]).strip()
        rows.append([code, str(v[ci["銘柄名"]]).strip(), m, "" if sec in ("-", "") else sec])
    if len(rows) < 3000:
        raise SystemExit(f"too few rows: {len(rows)}")
    print("markets:", mk)
    p = os.path.join(ROOT, "site", "stocks.json")
    prev = json.load(open(p, encoding="utf-8"))
    have = {x[0] for x in rows}
    for mk, fn in (("H", sapporo), ("F", fukuoka), ("U", us)):
        try:
            got = [x for x in fn() if x[0] not in have]
            print(mk, len(got))
            if mk != "U" and not got or mk == "U" and len(got) < 400:
                raise RuntimeError("too few rows")
        except Exception as e:
            got = [x for x in prev if x[2] == mk]
            print(mk, "failed, keeping previous:", e, len(got))
        if mk == "U":
            # Wikidata が落ちた日でも、前回の日本語名を英語名で上書きしない
            jp = re.compile(r"[ぁ-んァ-ヶ一-龯]")
            pj = {x[0]: x[1] for x in prev if x[2] == "U" and jp.search(x[1])}
            for x in got:
                if not jp.search(x[1]) and x[0] in pj and x[3] != "ETF":
                    x[1] = pj[x[0]]
        rows += got; have |= {x[0] for x in got}
    rows.sort(key=lambda x: x[0])
    old = {x[0] for x in prev}
    new = {x[0] for x in rows}
    print("stocks:", len(rows), "added:", len(new - old), "removed:", len(old - new))
    with open(p, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, separators=(",", ":"))
    write_en(rows)


def write_en(rows):
    pe = os.path.join(ROOT, "site", "en_names.json")
    try:
        en = json.load(open(pe, encoding="utf-8"))
    except Exception:
        en = {}
    try:
        en.update(jpx_en())
    except Exception as e:
        print("JPX English list failed, keeping previous:", e)
    en.update(EN)
    codes = {x[0] for x in rows}
    en = {c: n for c, n in sorted(en.items()) if c in codes}
    print("english names:", len(en))
    with open(pe, "w", encoding="utf-8") as f:
        json.dump(en, f, ensure_ascii=False, separators=(",", ":"))


UA = {"User-Agent": "Mozilla/5.0"}
EN = {}  # 英語表示用の銘柄名（Yahoo の名前が無いときの予備）。site/en_names.json に書く


def jpx_en():
    """JPX 英語版の上場銘柄一覧から英語の銘柄名を取る。"""
    page = "https://www.jpx.co.jp/english/markets/statistics-equities/misc/01.html"
    html = urllib.request.urlopen(urllib.request.Request(page, headers=UA), timeout=60).read().decode("utf-8", "ignore")
    link = next(x for x in re.findall(r'href=["\']([^"\']+\.xlsx?)["\']', html, re.I))
    data = urllib.request.urlopen(urllib.request.Request(urllib.parse.urljoin(page, link), headers=UA), timeout=60).read()
    if data[:2] == b"PK":
        import openpyxl
        table = [list(r) for r in openpyxl.load_workbook(io.BytesIO(data), read_only=True).worksheets[0].iter_rows(values_only=True)]
    else:
        import xlrd
        sh = xlrd.open_workbook(file_contents=data).sheet_by_index(0)
        table = [sh.row_values(r) for r in range(sh.nrows)]
    head = [str(c or "").strip().lower() for c in table[0]]
    ic = next(i for i, h in enumerate(head) if "code" in h)
    iname = next(i for i, h in enumerate(head) if "name" in h)
    out = {}
    for v in table[1:]:
        c, n = v[ic], str(v[iname] or "").strip()
        c = str(int(c)) if isinstance(c, (int, float)) else str(c).strip().upper()
        if c and n:
            if n == n.upper():  # 全部大文字の名前は読みやすくする（短い略語はそのまま）
                n = re.sub(r"[A-Z][A-Z'&\-]{4,}", lambda m: m.group(0).capitalize(), n)
                n = re.sub(r"\bCO\.,\s*LTD\.", "Co., Ltd.", n).replace(" INC.", " Inc.").replace(" CORP.", " Corp.")
            out[c] = n
    print("JPX English names:", len(out))
    return out


def get(url, timeout=60):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read().decode("utf-8", "ignore")


def clean(n):
    import html, unicodedata
    n = unicodedata.normalize("NFKC", html.unescape(n)).strip()
    return re.sub(r"^(株式会社|\(株\))\s*|\s*(株式会社|\(株\))$", "", n).strip()


def sapporo():
    s = get("https://www.sse.or.jp/tandoku")
    a = s.find("単独上場会社 - 本則市場"); b = s.find("重複上場会社", a)
    part = s[a:b] if a >= 0 and b > a else ""
    out = []
    for code, name in re.findall(r'<dt>\s*([0-9][0-9A-Z]{3})\s*</dt>\s*<dd>.*?alt="([^"]+)"', part, re.S):
        if code != "0000":
            out.append([code, clean(name), "H", ""])
    return out


def fukuoka():
    s = get("https://www.fse.or.jp/market-info/single-listings/")
    out = []
    for blk in s.split("<th>業種</th>")[1:]:
        sec = re.search(r"<td[^>]*>([^<]*)</td>", blk)
        code = re.search(r"<th>コード</th>\s*<td[^>]*>\s*([0-9][0-9A-Z]{3})\s*</td>", blk)
        name = re.search(r'alt="([^"]+)"', blk)
        if code and name:
            out.append([code.group(1), clean(name.group(1)), "F", sec.group(1).strip() if sec else ""])
    return out


GICS = {"Information Technology": "情報技術", "Health Care": "ヘルスケア", "Financials": "金融", "Consumer Discretionary": "一般消費財",
        "Communication Services": "コミュニケーション", "Industrials": "資本財", "Consumer Staples": "生活必需品", "Energy": "エネルギー",
        "Utilities": "公益", "Real Estate": "不動産", "Materials": "素材"}
# Wikidata に日本語名が無い有名銘柄
JA_FIX = {"AAPL": "アップル", "AMZN": "アマゾン・ドット・コム", "NVDA": "エヌビディア", "GOOGL": "アルファベット（クラスA）", "GOOG": "アルファベット（クラスC）",
          "ABNB": "エアビーアンドビー", "EBAY": "イーベイ", "PYPL": "ペイパル", "UBER": "ウーバー・テクノロジーズ", "T": "AT&T", "TMUS": "Tモバイル US",
          "MMM": "スリーエム", "COIN": "コインベース", "NOW": "サービスナウ", "FTNT": "フォーティネット", "DDOG": "データドッグ", "MRVL": "マーベル・テクノロジー",
          "APP": "アップラビン", "XYZ": "ブロック", "UNP": "ユニオン・パシフィック", "NDAQ": "ナスダック", "ILMN": "イルミナ", "DXCM": "デクスコム",
          "CPRT": "コパート", "FAST": "ファスナル", "IBM": "IBM", "CSX": "CSX", "FIS": "フィデリティ・ナショナル・インフォメーション・サービシズ",
          "FISV": "ファイサーブ", "VST": "ビストラ", "VRT": "バーティブ", "GDDY": "ゴーダディ", "TWLO": "トゥイリオ", "CVNA": "カーバナ", "IQV": "IQVIA",
          "EW": "エドワーズ・ライフサイエンシズ", "IDXX": "アイデックス・ラボラトリーズ", "RMD": "レスメド", "MSCI": "MSCI"}
# よく使われる米国ETFと、S&P 500 に入っていない有名な銘柄
US_EXTRA = [("SPY", "SPDR S&P 500 ETF"), ("VOO", "バンガード S&P 500 ETF"), ("IVV", "iシェアーズ S&P 500 ETF"), ("VTI", "バンガード トータル・ストック・マーケットETF"),
            ("VT", "バンガード トータル・ワールド・ストックETF"), ("QQQ", "インベスコ QQQ（ナスダック100）"), ("QQQM", "インベスコ ナスダック100 ETF"),
            ("DIA", "SPDR ダウ工業株平均ETF"), ("IWM", "iシェアーズ ラッセル2000 ETF"), ("VYM", "バンガード 米国高配当株式ETF"), ("HDV", "iシェアーズ コア米国高配当株ETF"),
            ("SPYD", "SPDR ポートフォリオS&P500高配当株式ETF"), ("SCHD", "シュワブ 米国配当株式ETF"), ("VGT", "バンガード 米国情報技術セクターETF"),
            ("XLK", "テクノロジー・セレクト・セクターSPDR"), ("XLF", "金融セレクト・セクターSPDR"), ("XLE", "エネルギー・セレクト・セクターSPDR"),
            ("SOXX", "iシェアーズ 半導体ETF"), ("SMH", "ヴァンエック 半導体ETF"), ("SOXL", "ディレクシオン 半導体ブル3倍ETF"), ("TQQQ", "プロシェアーズ ウルトラプロQQQ"),
            ("TLT", "iシェアーズ 米国国債20年超ETF"), ("AGG", "iシェアーズ コア米国総合債券ETF"), ("GLD", "SPDR ゴールド・シェア"), ("SLV", "iシェアーズ シルバー・トラスト"),
            ("EEM", "iシェアーズ MSCI エマージング・マーケットETF"), ("VWO", "バンガード FTSE エマージング・マーケッツETF"), ("EFA", "iシェアーズ MSCI EAFE ETF"),
            ("ASML", "ASML"), ("ARM", "アーム・ホールディングス"), ("TSM", "TSMC（台湾積体電路製造）"), ("MELI", "メルカドリブレ"), ("SHOP", "ショッピファイ"),
            ("PDD", "PDDホールディングス"), ("BABA", "アリババ・グループ"), ("NVO", "ノボ ノルディスク"), ("SNOW", "スノーフレイク"), ("RIVN", "リビアン"),
            ("SOFI", "ソーファイ・テクノロジーズ"), ("HOOD", "ロビンフッド"), ("COIN", "コインベース"), ("MSTR", "ストラテジー"), ("RKLB", "ロケット・ラボ"),
            ("ANT", "アンソロピック"), ("IONQ", "イオンキュー"), ("SOUN", "サウンドハウンドAI"), ("ASTS", "ASTスペースモバイル")]


def ja_names():
    """Japanese labels for NYSE/NASDAQ tickers from Wikidata (P414 stock exchange + P249 ticker)."""
    q = """SELECT ?t ?l WHERE { VALUES ?ex { wd:Q13677 wd:Q82059 } ?i p:P414 ?st . ?st ps:P414 ?ex ; pq:P249 ?t .
           ?i rdfs:label ?l . FILTER(LANG(?l) = "ja") }"""
    try:
        url = "https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(q)
        req = urllib.request.Request(url, headers={"User-Agent": "SterlingIndicators/1.0 (stock list builder)", "Accept": "application/sparql-results+json"})
        res = json.load(urllib.request.urlopen(req, timeout=120))["results"]["bindings"]
        out = {}
        for b in res:
            t = b["t"]["value"].strip().upper(); l = b["l"]["value"].strip()
            if t and l and re.search(r"[ぁ-んァ-ヶ一-龯]", l):
                out.setdefault(t, l)
        print("ja names from Wikidata:", len(out))
        return out
    except Exception as e:
        print("wikidata failed:", e)
        return {}


def ja_tsv():
    """scripts/us_ja.tsv: 手で用意した米国銘柄のカタカナ名（Wikidata より優先）。"""
    out = {}
    try:
        for ln in open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "us_ja.tsv"), encoding="utf-8"):
            v = ln.rstrip("\n").split("\t")
            if len(v) == 2 and v[0] and v[1]:
                out[v[0].strip().upper()] = v[1].strip()
    except OSError as e:
        print("us_ja.tsv missing:", e)
    return out


def us():
    raw = get("https://en.wikipedia.org/w/index.php?title=List_of_S%26P_500_companies&action=raw")
    tab = raw[raw.find('id="constituents"'):]
    tab = tab[: tab.find("|}")]
    ja = {**ja_names(), **ja_tsv()}
    out = []
    for blk in tab.split("\n|-")[1:]:
        cells = [c.strip() for c in re.split(r"\n\|\|?", blk) if c.strip()]
        if len(cells) < 3:
            continue
        m = re.search(r"\{\{\s*(?:Nyse|Nasdaq|NYSE|NASDAQ|Cboe|BATS)\w*\s*\|\s*([A-Z.\-]+)", cells[0], re.I)
        if not m:
            continue
        t = m.group(1).upper()
        en = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", r"\1", cells[1]).strip()
        EN[t] = en
        out.append([t, JA_FIX.get(t) or ja.get(t) or ja.get(t.replace(".", "-")) or en, "U", GICS.get(cells[2].strip(), "")])
    have = {x[0] for x in out}
    for t, n in US_EXTRA:
        if t not in have:
            out.append([t, n, "U", "ETF" if "ETF" in n or t in ("GLD", "SLV", "TQQQ", "SPY", "XLK", "XLF", "XLE") else ""])
    try:
        more = us_more({x[0] for x in out}, ja)
        print("US beyond S&P 500:", len(more))
        out += more
    except Exception as e:
        print("US full list failed (S&P 500 only):", e)
    return out


# 米国の全上場銘柄（Nasdaq Trader の公式シンボル一覧）から、S&P 500 以外の大きめの銘柄とよく売買されるETFを足す。
# サイトの容量（GitHub Pages は 1GB まで）に収めるため、これらは 1分足・5分足を持たない軽い銘柄にする（5列目が 1）。
US_MIN_CAP = 3e9      # 時価総額 30億ドル以上の株
US_MIN_ETF_TV = 3e7   # 1日の売買代金 3000万ドル以上のETF
BAD = re.compile(r"warrant|\bright|\bunits?\b|preferred|depositary shares? representing|% notes|notes due|debentures|acquisition corp", re.I)


def us_more(have, ja):
    syms = {}
    for url, col in (("https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt", "Symbol"),
                     ("https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt", "ACT Symbol")):
        lines = get(url).splitlines()
        head = lines[0].split("|"); i_s, i_n, i_t = head.index(col), head.index("Security Name"), head.index("Test Issue")
        i_e = head.index("ETF")
        for ln in lines[1:]:
            v = ln.split("|")
            if len(v) < len(head) or v[i_t] != "N":
                continue
            t = v[i_s].strip().upper()
            if not re.fullmatch(r"[A-Z]{1,5}(\.[A-Z])?", t) or t in have or BAD.search(v[i_n]):
                continue
            syms[t] = (v[i_n].strip(), v[i_e] == "Y")
    print("US listed candidates:", len(syms))
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from live import session
    from etf_ja import etf_ja
    op, crumb = session()
    out = []; ts = sorted(syms)
    for i in range(0, len(ts), 150):
        part = ts[i:i + 150]
        q = ",".join(t.replace(".", "-") for t in part)
        url = (f"https://query1.finance.yahoo.com/v7/finance/quote?fields=marketCap,averageDailyVolume3Month,regularMarketPrice,quoteType,shortName,longName"
               f"&symbols={q}&crumb={urllib.parse.quote(crumb)}")
        for attempt in range(3):
            try:
                res = json.load(op.open(url, timeout=30))["quoteResponse"]["result"]
                break
            except Exception as e:
                print("  quote retry", i, e); res = []; import time; time.sleep(3 * (attempt + 1))
        for x in res:
            t = x["symbol"].replace("-", "."); nm, etf = syms.get(t, ("", False))
            EN[t] = x.get("longName") or x.get("shortName") or nm
            cap = x.get("marketCap") or 0
            tv = (x.get("averageDailyVolume3Month") or 0) * (x.get("regularMarketPrice") or 0)
            qt = x.get("quoteType")
            if qt == "ETF" or etf:
                if tv >= US_MIN_ETF_TV:
                    out.append([t, etf_ja(x.get("longName") or x.get("shortName") or nm), "U", "ETF", 1])
            elif qt == "EQUITY" and cap >= US_MIN_CAP:
                out.append([t, ja.get(t) or x.get("longName") or x.get("shortName") or nm, "U", "", 1])
        import time; time.sleep(0.4)
    return out


if __name__ == "__main__":
    if sys.argv[1:] == ["--en"]:  # 英語名だけ作り直す
        write_en(json.load(open(os.path.join(ROOT, "site", "stocks.json"), encoding="utf-8")))
    else:
        main()
