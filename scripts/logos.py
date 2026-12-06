#!/usr/bin/env python3
"""Build site/logo/<code>.png from each company's website favicon.
Company websites come from Wikidata (TSE / NYSE / NASDAQ ticker -> official website), then Yahoo company profiles.
Codes without a logo get an initial-letter circle on the page."""
import json, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "site", "logo")
UA = {"User-Agent": "t16-logo-builder/1.0 (GitHub Actions)"}
# 東証・NYSE・NASDAQ のティッカー -> 公式サイト（日本のコードは数字始まりなので米国のティッカーと重ならない）
Q = """SELECT ?t ?w WHERE { VALUES ?ex { wd:Q217475 wd:Q13677 wd:Q82059 } ?c p:P414 ?s . ?s ps:P414 ?ex ; pq:P249 ?t . ?c wdt:P856 ?w . }"""


# ETF は会社のサイトが無いので、運用会社のサイトのアイコンを使う（名前の頭で判定。日本語名は NFKC にしてから見る）
ISSUER = [("NEXT FUNDS", "nextfunds.jp"), ("NEXT NOTES", "nextfunds.jp"), ("グローバルX", "globalxetfs.co.jp"), ("iシェアーズ", "ishares.com"),
          ("iFree", "daiwa-am.co.jp"), ("ダイワ", "daiwa-am.co.jp"), ("上場インデックスファンド", "nikkoam.com"), ("上場Tracers", "nikkoam.com"),
          ("NZAM", "nzam.co.jp"), ("WisdomTree", "wisdomtree.com"), ("One ETF", "am-one.co.jp"), ("MAXIS", "am.mufg.jp"),
          ("純金上場信託", "tr.mufg.jp"), ("純銀上場信託", "tr.mufg.jp"), ("純プラチナ上場信託", "tr.mufg.jp"), ("純パラジウム上場信託", "tr.mufg.jp"),
          ("ステート・ストリート", "ssga.com"), ("SPDR", "ssga.com"), ("State Street", "ssga.com"), ("ABF汎アジア", "ssga.com"),
          ("SMT", "smtam.jp"), ("SMBC", "smd-am.co.jp"), ("SMDAM", "smd-am.co.jp"), ("ニッセイ", "nam.co.jp"), ("楽天", "rakuten-toushin.co.jp"),
          ("SBI", "sbiam.co.jp"), ("野村", "nomura-am.co.jp"), ("インベスコ", "invesco.com"), ("Simple-X", "simplexasset.com"),
          ("iShares", "ishares.com"), ("Vanguard", "vanguard.com"), ("Direxion", "direxion.com"), ("ProShares", "proshares.com"),
          ("Proshares", "proshares.com"), ("Schwab", "schwab.com"), ("Invesco", "invesco.com"), ("First Trust", "ftportfolios.com"),
          ("FT ", "ftportfolios.com"), ("JPMorgan", "jpmorgan.com"), ("Jpmorgan", "jpmorgan.com"), ("J.P. Morgan", "jpmorgan.com"),
          ("VanEck", "vaneck.com"), ("Fidelity", "fidelity.com"), ("Capital Group", "capitalgroup.com"), ("Tradr", "tradretfs.com"),
          ("GraniteShares", "graniteshares.com"), ("Graniteshares", "graniteshares.com"), ("Dimensional", "dimensional.com"), ("DFA", "dimensional.com"),
          ("Global X", "globalxetfs.com"), ("Defiance", "defianceetfs.com"), ("Leverage Shares", "leverageshares.com"), ("Avantis", "avantisinvestors.com"),
          ("PIMCO", "pimco.com"), ("Goldman Sachs", "gsam.com"), ("T-Rex", "rexshares.com"), ("T-REX", "rexshares.com"), ("REX", "rexshares.com"),
          ("Franklin", "franklintempleton.com"), ("Grayscale", "grayscale.com"), ("ARK", "ark-funds.com"), ("Xtrackers", "dws.com"),
          ("abrdn", "abrdn.com"), ("Amplify", "amplifyetfs.com"), ("Roundhill", "roundhillinvestments.com"), ("MicroSectors", "microsectors.com"),
          ("Sprott", "sprott.com"), ("Pacer", "paceretfs.com"), ("NEOS", "neosfunds.com"), ("Neos", "neosfunds.com"), ("Janus Henderson", "janushenderson.com"),
          ("PGIM", "pgim.com"), ("Simplify", "simplify.us"), ("Bitwise", "bitwiseinvestments.com"), ("BNY", "bny.com"), ("YieldMax", "yieldmaxetfs.com"),
          ("Eaton Vance", "eatonvance.com"), ("Harbor", "harborcapital.com"), ("Alerian", "alerian.com"), ("United States", "uscfinvestments.com"),
          ("VistaShares", "vistashares.com"), ("Victoryshares", "vcm.com"), ("VictoryShares", "vcm.com"), ("Alpha Architect", "alphaarchitect.com"),
          ("iMGP", "imgpfunds.com"), ("TCW", "tcw.com"), ("21Shares", "21shares.com"), ("KraneShares", "kraneshares.com"), ("Kraneshares", "kraneshares.com"),
          ("Innovator", "innovatoretfs.com"), ("Volatility Shares", "volatilityshares.com"), ("Columbia", "columbiathreadneedleus.com"),
          ("Nuveen", "nuveen.com"), ("Morgan Stanley", "morganstanley.com"), ("Hartford", "hartfordfunds.com"), ("American Century", "americancentury.com"),
          ("Calamos", "calamos.com"), ("Strive", "strive.com"), ("Cambria", "cambriafunds.com"), ("T. Rowe Price", "troweprice.com"),
          ("BlackRock", "blackrock.com"), ("バンガード", "vanguard.com"), ("シュワブ", "schwab.com"), ("ヴァンエック", "vaneck.com"),
          ("ディレクシオン", "direxion.com"), ("プロシェアーズ", "proshares.com"), ("ブレイクウェーブ", "etfmg.com"), ("ファンドストラット", "fundstrat.com"),
          ("パトナム", "franklintempleton.com"), ("GMO", "gmo.com"), ("Tema", "temaetfs.com"), ("iPath", "ipathetn.com"), ("J P Morgan", "jpmorgan.com"),
          ("TOPIXベア", "simplexasset.com"), ("TOPIXブル", "simplexasset.com"), ("日経平均ベア", "simplexasset.com"), ("日経平均ブル", "simplexasset.com"),
          ("中国H株", "simplexasset.com"), ("WTI原油", "simplexasset.com"), ("VIX短期先物", "am.mufg.jp"), ("Matthews", "matthewsasia.com"), ("Valkyrie", "coinshares.com"), ("Teucrium", "teucrium.com")]
# Yahoo の fundProfile.family（運用会社名）からの予備
FAMILY = [("ishares", "ishares.com"), ("blackrock", "blackrock.com"), ("vanguard", "vanguard.com"), ("ssga", "ssga.com"), ("state street", "ssga.com"),
          ("spdr", "ssga.com"), ("nomura", "nextfunds.jp"), ("daiwa", "daiwa-am.co.jp"), ("nikko", "nikkoam.com"), ("amova", "nikkoam.com"),
          ("mitsubishi ufj", "am.mufg.jp"), ("mufg", "am.mufg.jp"), ("asset management one", "am-one.co.jp"), ("sumitomo mitsui trust", "smtam.jp"),
          ("sumitomo mitsui ds", "smd-am.co.jp"), ("nissay", "nam.co.jp"), ("rakuten", "rakuten-toushin.co.jp"), ("simplex", "simplexasset.com"),
          ("global x", "globalxetfs.com"), ("invesco", "invesco.com"), ("wisdomtree", "wisdomtree.com"), ("norinchukin", "nzam.co.jp"),
          ("direxion", "direxion.com"), ("proshares", "proshares.com"), ("schwab", "schwab.com"), ("first trust", "ftportfolios.com"),
          ("jpmorgan", "jpmorgan.com"), ("vaneck", "vaneck.com"), ("fidelity", "fidelity.com"), ("dimensional", "dimensional.com"),
          ("pimco", "pimco.com"), ("goldman", "gsam.com"), ("franklin", "franklintempleton.com"), ("dws", "dws.com"), ("xtrackers", "dws.com"),
          ("sbi", "sbiam.co.jp"), ("fubon", "fubon.com"), ("mirae", "globalxetfs.co.jp"), ("kodex", "samsungfund.com"), ("samsung", "samsungfund.com")]


def etf_site(names):
    import unicodedata
    for n in names:
        n = unicodedata.normalize("NFKC", n or "").strip()
        for k, host in ISSUER:
            if n.startswith(k):
                return host
        if "セレクト・セクターSPDR" in n:
            return "ssga.com"
    return ""


def get(url, timeout=30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.headers.get("Content-Type", ""), r.read()


def main():
    rows = json.load(open(os.path.join(ROOT, "site", "stocks.json"), encoding="utf-8"))
    codes = {x[0] for x in rows}
    try:
        en = json.load(open(os.path.join(ROOT, "site", "en_names.json"), encoding="utf-8"))
    except Exception:
        en = {}
    etf = {x[0] for x in rows if x[2] == "E" or len(x) > 3 and x[3] == "ETF"}
    _, _, body = get("https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(Q), 120)
    site = {}
    for b in json.loads(body)["results"]["bindings"]:
        t = b["t"]["value"].strip().upper()
        if t in codes and t not in site:
            host = urllib.parse.urlparse(b["w"]["value"]).hostname or ""
            if host:
                site[t] = host[4:] if host.startswith("www.") else host
    print("websites from Wikidata:", len(site))
    for x in rows:
        if x[0] in etf:
            h = etf_site([x[1], en.get(x[0], "")])
            if h:
                site[x[0]] = h
    print("websites after ETF issuers:", len(site), "ETFs:", len(etf))
    # fill the rest from Yahoo's company profile (needs a session crumb)
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from live import session
        op, crumb = session()
        miss = sorted(codes - set(site))

        def prof(code):
            for attempt in range(3):
                try:
                    url = f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{__import__("sym").sym(code)}?modules=assetProfile,fundProfile&crumb={urllib.parse.quote(crumb)}"
                    j = json.load(op.open(url, timeout=20))
                    r0 = ((j.get("quoteSummary") or {}).get("result") or [{}])[0]
                    w = (r0.get("assetProfile") or {}).get("website") or ""
                    if not w:
                        fam = ((r0.get("fundProfile") or {}).get("family") or "").lower()
                        w = next((h for k, h in FAMILY if k in fam), "")
                    host = urllib.parse.urlparse(w if "://" in w else "https://" + w).hostname or "" if w else ""
                    return code, host
                except Exception:
                    time.sleep(2 * (attempt + 1))
            return code, ""

        with ThreadPoolExecutor(6) as ex:
            for code, host in ex.map(prof, miss):
                if host:
                    site[code] = host[4:] if host.startswith("www.") else host
        print("websites after Yahoo profiles:", len(site))
    except Exception as e:
        print("yahoo profile step failed:", e)
    print("websites found:", len(site), "of", len(codes))
    for c in ("8058", "8001", "8031", "7203", "9104"):
        print("  sample", c, site.get(c))
    os.makedirs(OUT, exist_ok=True)
    ok = {}; errs = {}
    EXT = {"image/png": "png", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico", "image/jpeg": "jpg", "image/gif": "gif", "image/svg+xml": "svg", "image/webp": "webp"}

    import re
    from html.parser import HTMLParser

    class Icons(HTMLParser):
        def __init__(self):
            super().__init__(); self.found = []
        def handle_starttag(self, tag, a):
            if tag != "link":
                return
            a = dict(a); rel = (a.get("rel") or "").lower(); href = a.get("href")
            if href and "icon" in rel:
                m = re.match(r"(\d+)x(\d+)", a.get("sizes") or "")
                size = int(m.group(1)) if m else (180 if "apple" in rel else 32)
                self.found.append((size, href))

    def fetch_img(url):
        st, ct, data = get(url, 20)
        ext = EXT.get(ct.split(";")[0].strip())
        if not ext and url.lower().endswith(".ico") and data[:4] == b"\x00\x00\x01\x00":
            ext = "ico"
        if st == 200 and ext and len(data) > 200:
            return ext, data
        return None

    def job(item):
        code, host = item
        cands = []
        for base in (f"https://www.{host}", f"https://{host}"):
            try:
                st, ct, html = get(base + "/", 20)
                p = Icons(); p.feed(html[:300000].decode("utf-8", "ignore"))
                cands += [urllib.parse.urljoin(base + "/", h) for _, h in sorted(p.found, reverse=True)]
                cands += [base + "/apple-touch-icon.png", base + "/favicon.ico"]
                break
            except Exception as e:
                errs[code] = "site " + str(e)[:40]
        h = urllib.parse.quote(host)
        cands += [f"https://www.google.com/s2/favicons?domain=www.{h}&sz=128", f"https://www.google.com/s2/favicons?domain={h}&sz=128"]
        for url in cands:
            try:
                r = fetch_img(url)
                if r:
                    ext, data = r
                    if ext == "svg" and b"<script" in data.lower():
                        continue
                    with open(os.path.join(OUT, f"{code}.{ext}"), "wb") as f:
                        f.write(data)
                    ok[code] = ext
                    return
            except Exception as e:
                errs[code] = str(e)[:60]

    with ThreadPoolExecutor(16) as ex:
        list(ex.map(job, sorted(site.items())))
    # 今回取れなかった銘柄は前回のロゴを残す。一覧から消えた銘柄と、拡張子が変わった古いファイルだけ消す
    for fn in sorted(os.listdir(OUT)):
        c, _, e = fn.rpartition(".")
        if fn == "index.json":
            continue
        if c not in codes or (c in ok and ok[c] != e):
            os.remove(os.path.join(OUT, fn))
        elif c not in ok:
            ok[c] = e
    with open(os.path.join(OUT, "index.json"), "w") as f:
        json.dump(ok, f, separators=(",", ":"), sort_keys=True)
    import collections
    print("logos saved:", len(ok), "failed:", collections.Counter(v.split(" ")[0] + " " + v.split(" ")[1] if v.startswith("HTTP") else v[:30] for c, v in errs.items() if c not in ok).most_common(5))
    for c in ("8058", "8001", "8031", "7203", "9104", "AAPL", "NVDA", "1449", "1771"):
        print("  result", c, ok.get(c), errs.get(c))


if __name__ == "__main__":
    main()
