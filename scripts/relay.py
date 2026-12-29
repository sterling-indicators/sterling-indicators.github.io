#!/usr/bin/env python3
"""株価の見張り番。GitHub の定時実行は何時間も遅れたり飛ばされたりするので、
定時実行に頼らず、1つの実行が約5時間40分ずっと起きていて、時刻を見て自分で動く。
終わったら次の回を自分で起動して引き継ぐ（live.yml の最後のステップ）。

  日本株  平日 8:55〜11:35 / 12:25〜15:55 JST   … live.py を動かす（1分ごとに live ブランチへ）
  朝      平日 7:00〜9:00 JST のどこかで1回      … push.mjs morning（「朝のレポート」の知らせ）
  米国株  平日 9:25〜16:05 ニューヨーク時間        … live.py us を動かす
  引け後  平日 16:15 JST 以降                     … update.yml を kind=引け後 で起動（全銘柄の日足・通知）
          平日 18:00 JST 以降                     … update.yml を kind=18時 で起動（念のための再作成）
  いつも  10分ごと                             … adfree.yml を起動（プレミアムの支払いの確認）
update.yml の起動は、その日すでに同じ種類の実行があれば何もしない（GitHub の実行一覧で確かめる）。
usage: python3 scripts/relay.py MINUTES"""
import datetime, json, os, subprocess, sys, threading, time
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
JST = ZoneInfo("Asia/Tokyo")
NY = ZoneInfo("America/New_York")
REPO = os.environ.get("GITHUB_REPOSITORY", "")


def log(*a):
    print(datetime.datetime.now(JST).strftime("%m-%d %H:%M:%S"), *a, flush=True)


def jp_session(now):
    """いま日本株の取引時間なら、その回の終了時刻 HHMM を返す"""
    if now.weekday() >= 5:
        return None
    hm = now.strftime("%H%M")
    if "0855" <= hm < "1135":
        return "1135"
    # Yahoo の株価は約15分遅れなので、15:30 の終値が届く 15:55 まで続ける
    if "1225" <= hm < "1555":
        return "1555"
    return None


def us_session(now):
    if now.weekday() >= 5:
        return None
    hm = now.strftime("%H%M")
    return "1605" if "0925" <= hm < "1605" else None


def clip(end, tz, deadline):
    """終了時刻 end（tz の HHMM）を、この実行の締め切りより前に切り詰める"""
    d = deadline.astimezone(tz)
    if d.date() == datetime.datetime.now(tz).date() and d.strftime("%H%M") < end:
        return d.strftime("%H%M")
    return end


def gh(*a):
    return subprocess.run(["gh", *a], capture_output=True, text=True, timeout=60)


def update_done(kind, now):
    """今日（JST）すでに update.yml を kind で起動していれば True"""
    since = now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    r = gh("api", f"repos/{REPO}/actions/workflows/update.yml/runs?event=workflow_dispatch&per_page=50&created=%3E%3D{since}",
           "--jq", "[.workflow_runs[].display_title]")
    if r.returncode != 0:
        log("実行一覧を取れなかった:", r.stderr.strip()[:200])
        return True  # 分からないときは起動しない（二重に通知を送らないため）
    return any(kind in t for t in json.loads(r.stdout or "[]"))


def kick_update(kind):
    r = gh("workflow", "run", "update.yml", "--ref", "main", "-f", f"kind={kind}")
    log("update.yml を起動:", kind, r.returncode, (r.stdout + r.stderr).strip()[:200])


def morning():
    """朝のレポートの知らせ。同じ日に2回動いても、送った記録があるので二重には届かない"""
    try:
        r = subprocess.run(["node", os.path.join(HERE, "push.mjs"), "morning"], timeout=600)
        log("朝のレポートの知らせ", r.returncode)
    except Exception as e:
        log("朝のレポートの知らせに失敗", e)


def adfree_loop(every=600):
    """支払いの確認を10分ごとに起動する。GitHub の定時実行では数時間あくので、申し込んだ人を待たせないため。
    live.py が動いている間も止まらないよう、別のスレッドで回す"""
    while True:
        try:
            r = gh("workflow", "run", "adfree.yml", "--ref", "main")
            if r.returncode:
                log("adfree.yml を起動できなかった:", r.stderr.strip()[:200])
        except Exception as e:
            log("adfree.yml の起動に失敗", e)
        time.sleep(every)


def main():
    minutes = int(sys.argv[1]) if len(sys.argv) > 1 else 340
    deadline = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=minutes)
    log("見張り開始。締め切り", deadline.astimezone(JST).strftime("%H:%M"), "JST")
    if REPO:
        threading.Thread(target=adfree_loop, daemon=True).start()
    checked = {}
    while datetime.datetime.now(datetime.timezone.utc) < deadline - datetime.timedelta(minutes=2):
        jp, us = datetime.datetime.now(JST), datetime.datetime.now(NY)
        end = jp_session(jp)
        if end:
            end = clip(end, JST, deadline)
            log("日本株", end, "まで")
            r = subprocess.run([sys.executable, os.path.join(HERE, "live.py"), end])
            if r.returncode:
                log("live.py が失敗したので1分待つ", r.returncode)
                time.sleep(60)
            continue
        end = us_session(us)
        if end:
            end = clip(end, NY, deadline)
            log("米国株", end, "(NY) まで")
            r = subprocess.run([sys.executable, os.path.join(HERE, "live.py"), end, "us", "0-24"])
            if r.returncode:
                log("live.py が失敗したので1分待つ", r.returncode)
                time.sleep(60)
            continue
        if REPO and jp.weekday() < 5:
            hm, day = jp.strftime("%H%M"), jp.strftime("%Y-%m-%d")
            if "0700" <= hm < "0900" and checked.get("朝") != day:
                checked["朝"] = day
                morning()
            for kind, at in (("引け後", "1615"), ("18時", "1800")):
                if hm >= at and checked.get(kind) != day:
                    checked[kind] = day
                    if not update_done(kind, jp):
                        kick_update(kind)
        time.sleep(60)
    log("見張り終了")


if __name__ == "__main__":
    main()
