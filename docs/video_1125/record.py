# 正式站真實操作錄影（Playwright headless，不開視窗）。用 CDP screencast 逐幀存 JPEG 再編成 30fps mp4，
# 畫質比 Playwright 內建錄影清楚。輸出：原始片段/take_<名稱>.mp4 與 marks_<名稱>.json（時間標記與元素位置）。
# 用法：python record.py home|estate|meid|how|cases|try   （一次錄一段；try 會開 1 件體驗案件，其餘唯讀）
# 畫面上的橘色游標圓點是錄影時加的指示（headless 沒有系統游標），網站以 150% 縮放；其餘頁面內容未改動。
import base64, json, shutil, sys, time
from playwright.sync_api import sync_playwright
from common import *

NAME = sys.argv[1]
FR = WORK / f"frames_{NAME}"
if FR.exists():
    shutil.rmtree(FR)
FR.mkdir(parents=True)

INIT = """
(() => { const Z = %s;
  const go = () => { document.documentElement.style.zoom = String(Z);
    const c = document.createElement('div'); c.id = '__cur';
    c.style.cssText = 'position:fixed;left:-99px;top:-99px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%%;background:rgba(245,158,11,.55);border:2px solid #b45309;z-index:2147483647;pointer-events:none;transition:transform .12s';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', e => { const k = window.__curK || 1; c.style.left = (e.clientX / k) + 'px'; c.style.top = (e.clientY / k) + 'px'; }, true);
    addEventListener('mousedown', () => { c.style.transform = 'scale(1.9)'; }, true);
    addEventListener('mouseup', () => { setTimeout(() => c.style.transform = '', 160); }, true);
  };
  document.documentElement && document.body ? go() : addEventListener('DOMContentLoaded', go);
})();
""" % ZOOM


class Take:
    def __init__(self, b):
        self.ctx = b.new_context(viewport={"width": W, "height": CH}, locale="zh-TW")
        self.ctx.add_init_script(INIT)
        self.pg = self.ctx.new_page()
        self.frames = []          # (timestamp, 檔名)
        self.marks = {}
        self.boxes = {}
        self.cdp = None
        self.extra = {}

    def start(self):
        self.calib()
        self.cdp = self.ctx.new_cdp_session(self.pg)

        def on(ev):
            n = len(self.frames)
            fn = f"{n:06d}.jpg"
            (FR / fn).write_bytes(base64.b64decode(ev["data"]))
            self.frames.append((ev["metadata"]["timestamp"], fn))
            try:
                self.cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})
            except Exception:
                pass
        self.cdp.on("Page.screencastFrame", on)
        self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 93, "everyNthFrame": 1})
        self.wait(0.5)

    def calib(self):
        # 游標圓點座標校正：量 zoom 之後 fixed 元素的座標比例
        self.pg.evaluate("() => { const c = document.getElementById('__cur'); if (!c) return; c.style.left = '100px'; c.style.top = '100px'; const r = c.getBoundingClientRect(); window.__curK = (r.left + r.width / 2) / 100 || 1; c.style.left = '-99px'; c.style.top = '-99px'; }")

    def wait(self, s):
        self.pg.wait_for_timeout(int(s * 1000))

    def mark(self, k):
        self.marks[k] = time.time()

    def box(self, k, sel=None, loc=None):
        try:
            l = loc if loc is not None else self.pg.locator(sel).first
            bb = l.bounding_box(timeout=5000)
            if bb:
                self.boxes[k] = [round(bb["x"]), round(bb["y"]), round(bb["width"]), round(bb["height"])]
        except Exception as e:
            print("box fail", k, str(e)[:120])

    def scroll_to(self, sel=None, offset=120, ms=1500, loc=None):
        l = loc if loc is not None else self.pg.locator(sel).first
        y = l.evaluate("(e, o) => Math.max(0, e.getBoundingClientRect().top + scrollY - o)", offset)
        self.pg.evaluate("([y, ms]) => { const s = scrollY, t0 = performance.now(); return new Promise(r => { const f = t => { const k = Math.min(1, (t - t0) / ms); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; scrollTo(0, s + (y - s) * e); k < 1 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); }); }", [y, ms])
        self.wait(0.25)

    def click(self, loc, move_ms=700):
        bb = loc.bounding_box()
        if bb["y"] < 100 or bb["y"] + bb["height"] > CH - 10:
            self.scroll_to(loc=loc, offset=500, ms=900)
            bb = loc.bounding_box()
        x, y = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
        self.pg.mouse.move(x, y, steps=max(2, move_ms // 30))
        self.wait(0.35)
        self.pg.mouse.down()
        self.wait(0.12)
        self.pg.mouse.up()

    def finish(self, extra=None):
        self.wait(0.3)
        t_end = time.time()
        self.cdp.send("Page.stopScreencast")
        self.ctx.close()
        fr = self.frames
        t0 = fr[0][0]
        lst = WORK / f"frames_{NAME}.ffconcat"
        with open(lst, "w", encoding="utf-8") as f:
            f.write("ffconcat version 1.0\n")
            for i, (ts, fn) in enumerate(fr):
                nxt = fr[i + 1][0] if i + 1 < len(fr) else t_end
                f.write(f"file 'frames_{NAME}/{fn}'\nduration {max(0.001, nxt - ts):.4f}\n")
            f.write(f"file 'frames_{NAME}/{fr[-1][1]}'\n")
        dst = RAW / f"take_{NAME}.mp4"
        ff(["-f", "concat", "-safe", "0", "-i", str(lst), "-vf", f"fps={FPS},scale={W}:{CH}:flags=lanczos,format=yuv420p",
            "-c:v", "libx264", "-preset", "medium", "-crf", "15", "-an", str(dst)], timeout=480)
        meta = {"name": NAME, "recorded_at": time.strftime("%Y-%m-%d %H:%M:%S"), "base": BASE, "frames": len(fr), "duration": round(t_end - t0, 3),
                "marks": {k: round(v - t0, 3) for k, v in self.marks.items()}, "boxes": self.boxes}
        meta.update(self.extra)
        if extra:
            meta.update(extra)
        (RAW / f"marks_{NAME}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
        shutil.rmtree(FR, ignore_errors=True)
        lst.unlink(missing_ok=True)
        print(json.dumps(meta, ensure_ascii=False))


def t_home(t):
    pg = t.pg
    pg.goto(f"{BASE}/#demo")
    pg.get_by_test_id("hero-standing").wait_for(timeout=60_000)
    pg.get_by_test_id("hero-external").wait_for(timeout=60_000)
    t.wait(2.5)
    t.start()
    t.mark("a")
    t.box("problem", "[data-testid=problem]")
    t.box("standing", "[data-testid=hero-standing]")
    t.box("pill", "[data-testid=chain-status]")
    t.wait(9.5)
    t.scroll_to("[data-testid=vault-duel]", 170, 1500)
    t.mark("b")
    t.box("duel", "[data-testid=vault-duel]")
    t.wait(7.5)
    t.mark("end")


def t_estate(t):
    pg = t.pg
    pg.goto(f"{BASE}/#estate")
    pg.get_by_test_id("estate-block").wait_for(timeout=60_000)
    pg.get_by_test_id("estate-e-status").wait_for(timeout=60_000)
    t.wait(2.5)
    t.start()
    t.mark("a")
    t.box("stamp", "[data-testid=estate-stamp]")
    t.wait(5.5)
    t.scroll_to("[data-testid=estate-block]", 125, 1500)
    t.mark("b")
    for k in ("row-mec", "row-dusd", "row-nft", "row-shares", "module-consents", "vault-consents", "estate-line", "estate-block"):
        t.box(k, f"[data-testid={k}]")
    t.wait(15)
    t.scroll_to("[data-testid=estate-e]", 125, 1500)
    t.mark("c")
    t.box("estate-e-status", "[data-testid=estate-e-status]")
    t.wait(6)
    t.scroll_to("[data-testid=estate-e-events]", 300, 2500)
    t.mark("d")
    t.wait(6)
    t.mark("end")


def t_cases(t):
    pg = t.pg
    pg.goto(f"{BASE}/#cases")
    pg.get_by_test_id("standing-block").wait_for(timeout=60_000)
    t.wait(2.5)
    pg.evaluate("() => { const e = document.querySelector('[data-testid=standing-stamp]'); scrollTo(0, e.getBoundingClientRect().top + scrollY - 125); }")
    t.wait(1)
    t.start()
    t.mark("a")
    t.box("block", "[data-testid=standing-block]")
    t.box("stamp", "[data-testid=standing-stamp]")
    t.wait(8)
    b1 = pg.get_by_role("button", name="按分割")
    t.box("btn1", loc=b1)
    t.click(b1)
    t.mark("c1")
    t.wait(6.5)
    b2 = pg.get_by_role("button", name="發行公司硬轉 9,000 股")
    t.box("btn2", loc=b2)
    t.click(b2)
    t.mark("c2")
    t.wait(1.6)
    t.scroll_to(loc=b1, offset=140, ms=1200)
    t.mark("c3")
    t.wait(6.5)
    t.mark("end")


def t_how(t):
    pg = t.pg
    pg.goto(f"{BASE}/#how")
    pg.get_by_test_id("how-measured").wait_for(timeout=60_000)
    t.wait(2)
    h = pg.get_by_role("heading", name="三條路接上 ME Network")
    t.start()
    t.mark("a")
    t.wait(1.5)
    t.scroll_to(loc=h, offset=130, ms=1500)
    t.mark("b")
    t.box("h", loc=h)
    t.box("kyc", "[data-testid=how-kyc-reject]")
    t.wait(11)
    m = pg.get_by_test_id("how-measured")
    t.scroll_to(loc=m, offset=640, ms=1500)
    t.mark("c")
    t.box("measured", "[data-testid=how-measured]")
    t.wait(9)
    t.mark("end")


def t_meid(t):
    # 讀測試網測試帳號的 ME ID（資料與合約一致時不會寫鏈）
    pg = t.pg
    pg.goto(f"{BASE}/#try/meid")
    sec = pg.get_by_test_id("meid-join")
    sec.wait_for(timeout=60_000)
    t.wait(4)
    pg.evaluate("() => { const e = document.querySelector('[data-testid=meid-join]'); scrollTo(0, e.getBoundingClientRect().top + scrollY - 125); }")
    t.wait(1)
    t.start()
    t.mark("a")
    t.wait(3)
    inp = sec.get_by_label("ME ID 號碼")
    t.box("input", loc=inp)
    t.click(inp)
    pg.keyboard.type("1788228745704", delay=110)
    t.wait(0.6)
    btn = sec.get_by_role("button", name="讀取並寫進合約")
    t.box("btn", loc=btn)
    t.click(btn)
    t.mark("read")
    tb = sec.locator("table.kv").first
    tb.wait_for(timeout=90_000)
    t.mark("got")
    t.wait(0.8)
    card = tb.locator("xpath=..")
    t.scroll_to(loc=card, offset=150, ms=1200)
    t.mark("r")
    t.box("table", loc=tb)
    t.box("card", loc=card)
    t.box("row1", loc=tb.locator("tr").first)
    t.box("row5", loc=tb.locator("tr").nth(4))
    extra = {"result_text": card.inner_text()[:900]}
    t.wait(12)
    t.mark("end")
    return extra


def t_try(t):
    # 會開 1 件體驗案件（正式站每日上限 20）。錢包＝網站自己的「一次性測試錢包」。
    pg = t.pg
    pg.goto(f"{BASE}/#try")
    sec = pg.get_by_test_id("try-sign")
    pg.get_by_test_id("pool-left").wait_for(timeout=60_000)
    t.wait(3)
    extra = t.extra
    t.start()
    t.mark("a")
    t.wait(4)
    card = pg.get_by_test_id("wallet-card-me")
    t.scroll_to(loc=sec.locator("ol.trysteps"), offset=120, ms=1400)
    t.mark("b")
    t.box("me", loc=card)
    bbtn = sec.get_by_role("button", name="用一次性測試錢包體驗")
    t.box("burner", loc=bbtn.locator("xpath=.."))
    t.box("bbtn", loc=bbtn)
    t.wait(9.5)
    t.click(bbtn)
    sec.get_by_text("已連上").wait_for(timeout=30_000)
    t.mark("conn")
    extra["burnerAddress"] = sec.locator("ol.trysteps > li").first.locator("code").inner_text()
    t.wait(3)
    ob = sec.get_by_role("button", name="開案（伺服器代送交易）")
    t.click(ob)
    t.mark("open")
    t0 = time.time()
    sec.get_by_text("就差你").wait_for(timeout=180_000)
    t.mark("ready")
    extra["open_seconds"] = round(time.time() - t0, 1)
    t.wait(0.6)
    t.scroll_to(loc=sec.get_by_text("就差你"), offset=200, ms=900)
    t.mark("ready2")
    t.box("ready", loc=sec.get_by_text("就差你"))
    sb = sec.get_by_role("button", name="用錢包簽名並送出")
    t.wait(4.2)
    t.scroll_to(loc=sb, offset=560, ms=1300)      # 簽名鈕在一長串交易下面，要先捲到看得到才按得到
    t.mark("ready3")
    t.box("signbtn", loc=sb)
    t.box("signhint", loc=sec.locator("ol.trysteps > li").nth(2))
    t.wait(3.6)
    t.click(sb)
    t.mark("sign")
    t0 = time.time()
    sec.get_by_text("完成：").wait_for(timeout=120_000)
    t.mark("done")
    extra["sign_seconds"] = round(time.time() - t0, 1)
    t.wait(1.2)
    t.scroll_to(loc=sec.get_by_text("完成："), offset=200, ms=1000)
    t.mark("done2")
    t.box("done", loc=sec.get_by_text("完成："))
    t.box("chain", loc=sec.get_by_text("鏈上讀回（剛剛從"))
    t.wait(12)
    last = sec.locator("ol.trysteps > li").last
    extra["txs"] = pg.evaluate("[...document.querySelectorAll('[data-testid=try-sign] .txlist code')].map(x => x.textContent)")
    extra["result_text"] = last.inner_text()[:600]
    links = last.locator(".txlist a")
    n = links.count()
    extra["txlinks"] = n
    if n:
        lk = links.nth(n - 1)
        t.scroll_to(loc=lk, offset=450, ms=1300)
        t.mark("txlink")
        t.box("txlink", loc=lk)
        t.wait(1.0)
        t.click(lk)
        try:
            pg.get_by_test_id("txresult").wait_for(timeout=60_000)
        except Exception as e:
            print("txresult wait fail", str(e)[:100])
        t.mark("tx")
        t.wait(1)
        t.box("txresult", "[data-testid=txresult]")
        t.box("txstatus", "[data-testid=txstatus]")
        t.wait(8)
    t.mark("end")
    return extra


with sync_playwright() as p:
    b = p.chromium.launch()
    t = Take(b)
    try:
        extra = {"home": t_home, "estate": t_estate, "cases": t_cases, "how": t_how, "meid": t_meid, "try": t_try}[NAME](t)
    except Exception as e:      # 出錯也把已錄到的片段存下來（try 每天名額有限，不能白跑）
        extra = {"error": str(e)[:400]}
        t.mark("error")
    t.finish(extra)
    b.close()
