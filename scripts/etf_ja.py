"""米国ETFの英語名を、日本の証券会社の表記に近い日本語名にする（運用会社はカタカナ、よく出る語は日本語）。"""
import re

ISSUER = [("State Street SPDR", "SPDR"), ("State Street", "ステート・ストリート"), ("iShares", "iシェアーズ"), ("Vanguard", "バンガード"),
          ("Direxion", "ディレクシオン"), ("ProShares", "プロシェアーズ"), ("Proshares", "プロシェアーズ"), ("Schwab", "シュワブ"),
          ("Invesco", "インベスコ"), ("First Trust", "ファースト・トラスト"), ("JPMorgan", "JPモルガン"), ("Jpmorgan", "JPモルガン"),
          ("J.P. Morgan", "JPモルガン"), ("VanEck", "ヴァンエック"), ("Fidelity", "フィデリティ"), ("Capital Group", "キャピタル・グループ"),
          ("Tradr", "トレーダー"), ("GraniteShares", "グラナイトシェアーズ"), ("Graniteshares", "グラナイトシェアーズ"),
          ("Dimensional", "ディメンショナル"), ("DFA", "ディメンショナル"), ("Global X", "グローバルX"), ("Defiance", "ディファイアンス"),
          ("Leverage Shares", "レバレッジ・シェアーズ"), ("Avantis", "アバンティス"), ("PIMCO", "ピムコ"), ("Goldman Sachs", "ゴールドマン・サックス"),
          ("T-Rex", "T-REX"), ("Franklin", "フランクリン"), ("Grayscale", "グレースケール"), ("FT", "ファースト・トラスト"), ("ARK", "アーク"),
          ("Xtrackers", "Xトラッカーズ"), ("abrdn", "アバディーン"), ("WisdomTree", "ウィズダムツリー"), ("Amplify", "アンプリファイ"),
          ("Roundhill", "ラウンドヒル"), ("MicroSectors", "マイクロセクターズ"), ("Sprott", "スプロット"), ("Pacer", "ペイサー"),
          ("NEOS", "ネオス"), ("Neos", "ネオス"), ("SPDR", "SPDR"), ("Janus Henderson", "ジャナス・ヘンダーソン"), ("PGIM", "PGIM"),
          ("Simplify", "シンプリファイ"), ("Bitwise", "ビットワイズ"), ("BNY", "BNYメロン"), ("YieldMax", "イールドマックス"),
          ("Eaton Vance", "イートン・バンス"), ("Harbor", "ハーバー"), ("Alerian", "アレリアン"), ("Breakwave", "ブレイクウェーブ"),
          ("VistaShares", "ビスタシェアーズ"), ("United States", "ユナイテッド・ステーツ"), ("Fundstrat", "ファンドストラット"),
          ("21Shares", "21シェアーズ"), ("Valkyrie", "ヴァルキリー"), ("Columbia", "コロンビア"), ("Nuveen", "ヌビーン"), ("Morgan Stanley", "モルガン・スタンレー"),
          ("Hartford", "ハートフォード"), ("American Century", "アメリカン・センチュリー"), ("Calamos", "カラモス"), ("Innovator", "イノベーター"),
          ("Volatility Shares", "ボラティリティ・シェアーズ"), ("Kraneshares", "クレーンシェアーズ"), ("KraneShares", "クレーンシェアーズ"),
          ("Strive", "ストライブ"), ("Texas Capital", "テキサス・キャピタル"), ("Rex", "REX"), ("REX", "REX"), ("Teucrium", "トゥクリウム"),
          ("Cambria", "カンブリア"), ("Main", "メイン"), ("Matthews", "マシューズ"), ("Putnam", "パトナム"),
          ("T. Rowe Price", "T.ロウ・プライス"), ("BlackRock", "ブラックロック"), ("Nomura", "野村"), ("Mairs & Power", "メアーズ＆パワー")]

# 長い語から順に置き換える
WORDS = [("Ultra Short-Term", "超短期"), ("Short-Term", "短期"), ("Intermediate-Term", "中期"), ("Long-Term", "長期"), ("Ultra-Short", "超短期"),
         ("20+ Year Treasury", "米国債20年超"), ("7-10 Year Treasury", "米国債7-10年"), ("1-3 Year Treasury", "米国債1-3年"), ("0-3 Month Treasury", "米国債0-3カ月"),
         ("Treasury Bond", "米国債"), ("Treasury Bill", "米国短期国債"), ("Treasury", "米国債"), ("Government", "国債"), ("Corporate", "社債"),
         ("High Yield", "ハイイールド"), ("Investment Grade", "投資適格"), ("Municipal", "地方債"), ("Mortgage-Backed Securities", "MBS"),
         ("Bond", "債券"), ("Bonds", "債券"), ("Total Stock Market", "トータル・ストック・マーケット"), ("Total Bond Market", "トータル債券市場"),
         ("Total World Stock", "トータル・ワールド・ストック"), ("Total International Stock", "トータル・インターナショナル・ストック"),
         ("High Dividend Yield", "高配当利回り"), ("High Dividend", "高配当"), ("Dividend Appreciation", "増配"), ("Dividend Growth", "連続増配"),
         ("Dividend", "配当"), ("Dividends", "配当"), ("Emerging Markets", "新興国"), ("Emerging Market", "新興国"), ("Developed Markets", "先進国"),
         ("Developed World", "先進国"), ("Developed", "先進国"), ("International", "国際"), ("World", "世界"), ("Global", "グローバル"),
         ("Semiconductors", "半導体"), ("Semiconductor", "半導体"), ("Technology", "テクノロジー"), ("Information Technology", "情報技術"),
         ("Health Care", "ヘルスケア"), ("Healthcare", "ヘルスケア"), ("Financials", "金融"), ("Financial", "金融"), ("Energy", "エネルギー"),
         ("Utilities", "公益"), ("Real Estate", "不動産"), ("Materials", "素材"), ("Industrials", "資本財"), ("Consumer Staples", "生活必需品"),
         ("Consumer Discretionary", "一般消費財"), ("Communication Services", "通信サービス"), ("Aerospace & Defense", "航空宇宙・防衛"),
         ("Biotechnology", "バイオテクノロジー"), ("Biotech", "バイオ"), ("Regional Banks", "地方銀行"), ("Banks", "銀行"), ("Bank", "銀行"),
         ("Oil & Gas", "石油・ガス"), ("Crude Oil", "原油"), ("Natural Gas", "天然ガス"), ("Gold Miners", "金鉱株"), ("Junior Gold Miners", "中小型金鉱株"),
         ("Silver Miners", "銀鉱株"), ("Gold", "ゴールド"), ("Silver", "シルバー"), ("Copper", "銅"), ("Uranium", "ウラン"), ("Commodity", "コモディティ"),
         ("Bitcoin", "ビットコイン"), ("Ethereum", "イーサリアム"), ("Ether", "イーサ"), ("China", "中国"), ("Japan", "日本"), ("India", "インド"),
         ("Brazil", "ブラジル"), ("Taiwan", "台湾"), ("South Korea", "韓国"), ("Mexico", "メキシコ"), ("Europe", "欧州"), ("European", "欧州"),
         ("Small-Cap", "小型株"), ("Small Cap", "小型株"), ("Mid-Cap", "中型株"), ("Mid Cap", "中型株"), ("Large-Cap", "大型株"), ("Large Cap", "大型株"),
         ("Micro-Cap", "超小型株"), ("Growth", "グロース"), ("Value", "バリュー"), ("Equal Weight", "均等加重"), ("Momentum", "モメンタム"),
         ("Quality", "クオリティ"), ("Minimum Volatility", "最小分散"), ("Min Vol", "最小分散"), ("Covered Call", "カバードコール"),
         ("Premium Income", "プレミアム・インカム"), ("High Income", "ハイインカム"), ("Income", "インカム"), ("Equity", "株式"), ("Stock", "株式"),
         ("Daily Target", "デイリー"), ("Daily", "デイリー"), ("Bull", "ブル"), ("Bear", "ベア"), ("Long", "ロング"), ("Short", "ショート"),
         ("UltraPro Short", "ウルトラプロ・ショート"), ("UltraPro", "ウルトラプロ"), ("UltraShort", "ウルトラショート"), ("Ultra", "ウルトラ"),
         ("Artificial Intelligence", "AI"), ("Robotics", "ロボティクス"), ("Cybersecurity", "サイバーセキュリティ"), ("Clean Energy", "クリーンエネルギー"),
         ("Infrastructure", "インフラ"), ("Homebuilders", "住宅建設"), ("Retail", "小売"), ("Transportation", "運輸"), ("Software", "ソフトウェア"),
         ("Innovation", "イノベーション"), ("Core", "コア"), ("Aggregate", "総合"), ("Inflation-Protected", "物価連動"), ("TIPS", "物価連動国債"),
         ("Physical", "現物"), ("Short Term", "短期"), ("Oil", "原油"), ("Low Volatility", "低ボラティリティ"), ("Insurance", "保険"), ("Regional Banking", "地方銀行"), ("Metals & Mining", "金属・鉱業"), ("Inverse", "インバース"), ("Active", "アクティブ"), ("Balanced", "バランス"), ("Convertible Securities", "転換社債"), ("Free Cash Flow", "フリーキャッシュフロー"), ("Select Sector", "セレクト・セクター"), ("Sector", "セクター"), ("Industrial", "資本財"), ("Futures", "先物"), ("Year", "年"), ("Month", "カ月"), ("United Kingdom", "英国"), ("Germany", "ドイツ"), ("Canada", "カナダ"), ("Australia", "オーストラリア"), ("Russell", "ラッセル"), ("Mini", "ミニ"), ("Total", "トータル"), ("Tech", "テック"), ("Defense", "防衛"), ("Senior Loan", "シニアローン"), ("Preferred", "優先証券"), ("Buffer", "バッファー"), ("Water", "水資源"), ("Nuclear", "原子力"), ("Space", "宇宙"), ("Trust", "トラスト"), ("Index", "インデックス"), ("Portfolio", "ポートフォリオ"), ("U.S.", "米国"), ("US", "米国")]
DROP = re.compile(r"\s*(?:–|-|,)?\s*(?:LP|L\.P\.|ETF Class Shares|ETF Shares|Index Fund ETF Shares|Fund ETF Shares|Shares ETF|Index Fund|Fund|Shares|Ltd\.?|Inc\.?)\s*$")
LEV = re.compile(r"\b(\d(?:\.\d+)?)[Xx]\b")


def etf_ja(name):
    s = name.strip()
    for _ in range(2):
        s = DROP.sub("", s).strip()
    head = ""
    for en, ja in ISSUER:
        if s == en or s.startswith(en + " "):
            head, s = ja, s[len(en):].strip(); break
    for en, ja in sorted(WORDS, key=lambda x: -len(x[0])):
        s = re.sub(r"(?<![\w.])" + re.escape(en) + r"(?![\w])", ja, s)
    s = LEV.sub(lambda m: m.group(1) + "倍", s)
    s = re.sub(r"\s*\(R\)|®|™", "", s)
    # 日本語の語どうしの間の空白は詰める
    jp = r"[ぁ-んァ-ヶー一-龯・]"
    s = re.sub(rf"(?<={jp})\s+(?={jp})", "", s).strip()
    out = (head + " " + s).strip() if head else s
    if not re.search(r"ETF|ETN|トラスト", out) and re.search(r"\bETF\b", name):
        out += " ETF"
    out = re.sub(r"\s+", " ", out)
    return re.sub(r"(?<=[ぁ-んァ-ヶー一-龯])\s+(?=ETF$)", "", out)
