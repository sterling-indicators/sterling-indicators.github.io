// リンク・ボタン・画像を長押ししても、プレビュー・メニュー・文字選択・持ち上げが出ないようにする（アプリと静的ページで共通）
// 銘柄やメニューの長押しの並び替え、文章のコピー、入力欄の貼り付け、PCの右クリックはそのまま
(() => {
  const st = document.createElement("style");
  st.textContent = `html{-webkit-touch-callout:none}input,textarea,.iv-u{-webkit-touch-callout:default}
@media (pointer:coarse){a,button,summary,[role=button],[role=link]{-webkit-user-select:none;user-select:none}a,img{-webkit-user-drag:none}}`;
  document.head.appendChild(st);
  // iPhoneの版によっては上の指定だけでは止まらないので、押し続けている間だけリンクの行き先を外し、指を離したら戻す。
  // 外すのは0.2秒たってから（普通に押したときは何も変えない）。見た目が変わらないよう、色と下線は固定しておく
  let t = 0, held = null, touch = false;
  const back = () => {
    clearTimeout(t); if (!held) return;
    const { a, href, style } = held; held = null;
    if (!a.hasAttribute("href")) a.setAttribute("href", href);
    if (style === null) a.removeAttribute("style"); else a.setAttribute("style", style);
  };
  addEventListener("touchstart", e => {
    back();
    const a = e.target.closest && e.target.closest("a[href]"); if (!a || e.touches.length > 1) return;
    t = setTimeout(() => {
      const c = getComputedStyle(a), color = c.color, line = c.textDecorationLine;
      held = { a, href: a.getAttribute("href"), style: a.getAttribute("style") };
      a.style.color = color; a.style.textDecorationLine = line; a.removeAttribute("href");
    }, 200);
  }, { capture: true, passive: true });
  for (const k of ["touchend", "touchcancel", "pagehide", "blur"]) addEventListener(k, back, true);
  // Android は長押しのメニューをここで止める。マウスの右クリックは止めない
  addEventListener("pointerdown", e => { touch = e.pointerType === "touch"; }, true);
  addEventListener("contextmenu", e => { if (touch && e.target.closest && e.target.closest("a,button,img,summary,[role=button],[role=link]")) e.preventDefault(); }, true);
})();
