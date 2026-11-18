# Demo 影片 v15 無旁白畫面片段：Playwright 在正式站實際操作錄影（1280×720），每段對應腳本時間碼。
# 錢包一律用網站自己的「一次性測試錢包」（瀏覽器當場產生的拋棄鑰，真簽名、真上鏈）；不注入假的 MetaMask，畫面上不會出現冒充的錢包名稱。
# 「自己簽一次」會用掉 1 件體驗池；那個一次性錢包位址會寫進 spike/evm/out-testnet-try-video1117.json（burner.burnerAddress）並追加到自測清單。
# 用法：python test/record_video_1117.py [網址] [只錄的段號,逗號分隔]
# 輸出：docs/video_raw_1117/segNN_<腳本時間碼>_<內容>.mp4（H.264、30fps、無聲）
import json, os, re, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).resolve().parent))
import selftest_addrs  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BASE = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].startswith("http") else "https://succession-registrar.pages.dev"
ONLY = set(sys.argv[2].split(",")) if len(sys.argv) > 2 else None
OUT = ROOT / "docs/video_raw_1117"
RAW = OUT / "_webm"
OUT.mkdir(parents=True, exist_ok=True)
RAW.mkdir(exist_ok=True)
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
REC = ROOT / "spike/evm/out-testnet-try-video1117.json"
rec = json.loads(REC.read_text(encoding="utf-8")) if REC.exists() else {}
VW, VH = 1280, 720


def cut(webm, name, start, dur):
    dst = OUT / f"{name}.mp4"
    subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-ss", f"{max(0, start):.2f}", "-i", str(webm), "-t", f"{dur:.2f}",
                    "-vf", f"scale={VW}:{VH}:force_original_aspect_ratio=decrease,pad={VW}:{VH}:(ow-iw)/2:(oh-ih)/2,fps=30",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "20", "-an", str(dst)], check=True, timeout=300)
    print("  ->", dst.name)


class Take:
    """一個錄影 context；mark() 記下距離錄影開始的秒數，結束後依標記剪段。"""

    def __init__(self, b, tag):
        self.ctx = b.new_context(viewport={"width": VW, "height": VH}, record_video_dir=str(RAW), record_video_size={"width": VW, "height": VH})
        self.t0 = time.time()
        self.pg = self.ctx.new_page()
        self.tag = tag
        self.marks = {}

    def mark(self, k):
        self.marks[k] = time.time() - self.t0

    def close(self):
        v = self.pg.video
        self.ctx.close()
        src = Path(v.path())
        dst = RAW / f"{self.tag}.webm"
        if dst.exists():
            dst.unlink()
        src.rename(dst)
        return dst


def want(k):
    return ONLY is None or k in ONLY


def smooth_scroll(pg, y, ms=1500):
    pg.evaluate("([y, ms]) => { const s = scrollY, t0 = performance.now(); return new Promise(r => { const f = t => { const k = Math.min(1, (t - t0) / ms); scrollTo(0, s + (y - s) * (1 - Math.pow(1 - k, 3))); k < 1 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); }); }", [y, ms])


def to_text(pg, text, offset=165, ms=1200):
    """把含某段文字的最內層元素捲到頁首（sticky 導覽列約 142px）下方"""
    y = pg.evaluate("""([t, o]) => { const els = [...document.querySelectorAll('[data-testid=try-sign] *')].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.includes(t)));
      const e = els[0]; return e ? e.getBoundingClientRect().top + scrollY - o : scrollY; }""", [text, offset])
    smooth_scroll(pg, y, ms)


def to(pg, sel, offset=160, ms=1500):
    y = pg.evaluate("([s, o]) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().top + scrollY - o : scrollY; }", [sel, offset])
    smooth_scroll(pg, y, ms)


with sync_playwright() as p:
    b = p.chromium.launch()

    # ---- 01～03（0:00–0:45）自己簽一次：一次性測試錢包 → 開案 → 等你簽（2/3）→ 簽 → 3,000 股 ----
    if want("01"):
        t = Take(b, "take_try")
        pg = t.pg
        pg.goto(f"{BASE}/#try")
        sec = pg.get_by_test_id("try-sign")
        pg.get_by_test_id("pool-left").wait_for(timeout=60_000)
        sec.get_by_role("button", name="用一次性測試錢包體驗").click()
        sec.get_by_text("已連上").wait_for(timeout=30_000)
        rec["at"] = time.strftime("%Y-%m-%d")
        rec["burner"] = {"burnerAddress": None}
        rec["burner"]["burnerAddress"] = sec.locator("ol.trysteps > li").first.locator("code").inner_text()
        sec.get_by_role("button", name="開案（伺服器代送交易）").click()
        sec.get_by_text("就差你").wait_for(timeout=180_000)
        to_text(pg, "就差你", 175, 600)
        time.sleep(0.8)
        t.mark("ready")
        time.sleep(9.5)
        t.mark("sign")
        sec.get_by_role("button", name="用錢包簽名並送出").click()
        sec.get_by_text("完成：").wait_for(timeout=180_000)
        t.mark("done")
        time.sleep(1)
        to_text(pg, "完成：", 175, 1500)
        time.sleep(20)
        t.mark("end")
        rec["tryTxs"] = pg.evaluate("[...document.querySelectorAll('[data-testid=try-sign] .txlist code')].map(x => x.textContent)")
        rec["tryMarks"] = t.marks
        webm = t.close()
        m = t.marks
        cut(webm, "seg01_0000-0010_等你簽_2of3", m["ready"], 10.5)
        cut(webm, "seg02_0010-0025_按簽名_等上鏈", m["sign"] - 0.5, min(m["done"] - m["sign"] + 1.5, 30))
        cut(webm, "seg03_0025-0045_完成_3000股進錢包", m["done"] - 0.3, m["end"] - m["done"] + 0.3)

    # ---- 04（0:45–1:00）首頁首屏：題目句（片名卡另做，這段當片名卡背景或備用）----
    if want("04"):
        t = Take(b, "take_home")
        pg = t.pg
        pg.goto(f"{BASE}/#demo")
        pg.get_by_test_id("hero-standing").wait_for(timeout=60_000)
        pg.get_by_test_id("hero-external").wait_for(timeout=60_000)
        time.sleep(1)
        t.mark("a")
        time.sleep(16)
        webm = t.close()
        cut(webm, "seg04_0045-0100_首頁題目句_片名卡背景", t.marks["a"], 16)

    # ---- 05～06（1:00–2:10）整份遺產頁：常駐案件 F（2/3，四種資產都沒動）→ 案件 E 全體簽完後的分配 ----
    if want("05"):
        t = Take(b, "take_estate")
        pg = t.pg
        pg.goto(f"{BASE}/#estate")
        pg.get_by_test_id("estate-block").wait_for(timeout=60_000)
        pg.get_by_test_id("estate-e-status").wait_for(timeout=60_000)
        time.sleep(1)
        t.mark("a")
        time.sleep(6)
        to(pg, "[data-testid=estate-block]", 80, 2500)
        time.sleep(12)
        to(pg, "[data-testid=module-consents]", 120, 2500)
        time.sleep(18)
        t.mark("b")
        to(pg, "[data-testid=estate-e]", 80, 2500)
        time.sleep(10)
        to(pg, "[data-testid=estate-e-status]", 80, 2500)
        time.sleep(8)
        to(pg, "[data-testid=estate-e-events]", 80, 2500)
        time.sleep(10)
        t.mark("c")
        webm = t.close()
        cut(webm, "seg05_0100-0140_整份遺產_常駐案件F_2of3", t.marks["a"], t.marks["b"] - t.marks["a"])
        cut(webm, "seg06_0140-0210_整份遺產_案件E_全體簽完分配", t.marks["b"], t.marks["c"] - t.marks["b"])

    # ---- 07（2:10–2:35）首頁常駐案件：一般證券型代幣 vs 圍爐，按「按分割」→ 紅字被擋 ----
    if want("07"):
        t = Take(b, "take_standing")
        pg = t.pg
        pg.goto(f"{BASE}/#cases")  # 11/17 晚起常駐案件在「案例」頁
        pg.get_by_test_id("standing-block").wait_for(timeout=60_000)
        to(pg, "#standing", 150, 10)
        time.sleep(1.5)
        t.mark("a")
        time.sleep(9)
        pg.get_by_role("button", name="按分割").click()
        time.sleep(7)
        pg.get_by_role("button", name="發行公司硬轉 9,000 股").click()
        time.sleep(8)
        t.mark("b")
        webm = t.close()
        cut(webm, "seg07_0210-0235_常駐案件_按分割被擋", t.marks["a"], t.marks["b"] - t.marks["a"])

    # ---- 08（2:35–3:05）股務代理工作台丁公司案：稅閘 → 推派代表 → 共有（股利）----
    if want("08"):
        t = Take(b, "take_reg_s")
        pg = t.pg
        pg.goto(f"{BASE}/#registrar")
        pg.get_by_role("button", name=re.compile("^稅閘")).wait_for(timeout=60_000)
        time.sleep(1)
        t.mark("a")
        time.sleep(2)
        for st in ("稅閘", "推派代表", "共有"):
            pg.get_by_role("button", name=re.compile("^" + st)).click()
            time.sleep(1)
            smooth_scroll(pg, 300, 1200)
            time.sleep(7)
            smooth_scroll(pg, 0, 800)
            time.sleep(1)
        t.mark("b")
        webm = t.close()
        cut(webm, "seg08_0235-0305_工作台丁公司_稅閘代表股利", t.marks["a"], t.marks["b"] - t.marks["a"])

    # ---- 09（3:05–3:35）丙公司案受理：ME ID 資料表，按「即時讀鏈」----
    if want("09"):
        t = Take(b, "take_reg_r")
        pg = t.pg
        pg.goto(f"{BASE}/#registrar")
        pg.get_by_role("tab", name=re.compile("丙公司案")).wait_for(timeout=60_000)
        time.sleep(1)
        t.mark("a")
        pg.get_by_role("tab", name=re.compile("丙公司案")).click()
        time.sleep(3)
        pg.get_by_role("button", name="即時讀鏈").click()
        pg.get_by_text("已從 ME 測試網即時讀回").wait_for(timeout=90_000)
        time.sleep(2)
        smooth_scroll(pg, 420, 2500)
        time.sleep(14)
        smooth_scroll(pg, 820, 2500)
        time.sleep(8)
        t.mark("b")
        webm = t.close()
        cut(webm, "seg09_0305-0335_工作台丙公司_ME_ID即時讀鏈", t.marks["a"], t.marks["b"] - t.marks["a"])

    # ---- 10（3:35–3:50）實測統計（README 證據表要本人另錄；這段是網站上同一組數字的替代畫面）----
    # 11/18 起頁尾不再放實測統計，改拍「原理」頁（#how）最下面的實測那一行（data-testid=how-measured）
    if want("10"):
        t = Take(b, "take_how_measured")
        pg = t.pg
        pg.goto(f"{BASE}/#how")
        pg.get_by_test_id("how-measured").wait_for(timeout=60_000)
        time.sleep(2)
        t.mark("a")
        y = pg.evaluate("(() => { const r = document.querySelector('[data-testid=how-measured]').getBoundingClientRect(); return Math.max(0, scrollY + r.top - innerHeight / 2); })()")
        smooth_scroll(pg, y, 2500)
        time.sleep(12)
        t.mark("b")
        webm = t.close()
        cut(webm, "seg10_0335-0350_原理頁實測統計_替代README", t.marks["a"], t.marks["b"] - t.marks["a"])

    # ---- 11（3:50–4:00）收尾：首頁大按鈕（網址列不在畫面上，收尾卡上的網址要剪輯時加字）----
    if want("11"):
        t = Take(b, "take_end")
        pg = t.pg
        pg.goto(f"{BASE}/#demo")
        pg.get_by_test_id("hero-external").wait_for(timeout=60_000)
        time.sleep(1)
        t.mark("a")
        time.sleep(3)
        pg.get_by_test_id("hero-cta").hover()
        time.sleep(8)
        t.mark("b")
        webm = t.close()
        cut(webm, "seg11_0350-0400_收尾_首頁大按鈕", t.marks["a"], t.marks["b"] - t.marks["a"])

    b.close()

REC.write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
print(json.dumps({k: v for k, v in rec.items() if k != "tryTxs"}, ensure_ascii=False))
if rec.get("burner"):
    print("自測清單：", selftest_addrs.update())
