# v17 補錄（全部唯讀，不開體驗案件）：同一個版面用 2 倍像素錄（3840×1824），合成時裁切放大仍清楚。
# 用法：python record2.py home2|estate2|meid2|cases2|txm|kyc
# 輸出：原始片段/take_<名稱>.mp4（3840×1824）與 marks_<名稱>.json；marks 裡的座標一律換回 1920×912 的版面座標。
# 橘色游標圓點是錄影時加的指示；kyc 那段是 ME 測試網 REST 的原始回覆，只加了自動換行與放大字級的樣式，內容沒有改。
import base64, json, shutil, sys, time
from playwright.sync_api import sync_playwright
from common import *

NAME = sys.argv[1]
S = 2
FR = WORK / f"frames_{NAME}"
if FR.exists():
    shutil.rmtree(FR)
FR.mkdir(parents=True)
MEMBER_TX = "0xac5fb4543100aa8dae972449a5660b151a9f2c939aaaeba21bee980f01953d1f"   # 隊員真實 ME ID 領回託管（網站原理頁公開的雜湊）
KYC_TX = "0BC761E92341B3501AFD024530B8D0F2714052D4EAE0C7F13F4CD8302B1865E0"            # heir-consent v0.2 KYC 不足被拒（網站原理頁連到的那一筆）
ME_REST = "http://118.175.0.249:1317"

INIT = """
(() => { const Z = %s;
  const go = () => { document.documentElement.style.zoom = String(Z);
    const c = document.createElement('div'); c.id = '__cur';
    c.style.cssText = 'position:fixed;left:-99px;top:-99px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%%;background:rgba(245,158,11,.55);border:2px solid #b45309;z-index:2147483647;pointer-events:none';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', e => { const k = window.__curK || 1; c.style.left = (e.clientX / k) + 'px'; c.style.top = (e.clientY / k) + 'px'; }, true);
    addEventListener('mousedown', () => { c.style.transform = 'scale(1.9)'; }, true);
    addEventListener('mouseup', () => { setTimeout(() => c.style.transform = '', 160); }, true);
  };
  document.documentElement && document.body ? go() : addEventListener('DOMContentLoaded', go);
})();
""" % (ZOOM * S)


class Take:
    def __init__(self, b, init=True):
        self.ctx = b.new_context(viewport={"width": W * S, "height": CH * S}, locale="zh-TW")
        if init:
            self.ctx.add_init_script(INIT)
        self.pg = self.ctx.new_page()
        self.frames, self.marks, self.boxes, self.extra = [], {}, {}, {}

    def start(self):
        self.pg.evaluate("() => { const c = document.getElementById('__cur'); if (!c) return; c.style.left = '100px'; c.style.top = '100px'; const r = c.getBoundingClientRect(); window.__curK = (r.left + r.width / 2) / 100 || 1; c.style.left = '-99px'; c.style.top = '-99px'; }")
        self.cdp = self.ctx.new_cdp_session(self.pg)

        def on(ev):
            fn = f"{len(self.frames):06d}.jpg"
            (FR / fn).write_bytes(base64.b64decode(ev["data"]))
            self.frames.append((ev["metadata"]["timestamp"], fn))
            try:
                self.cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})
            except Exception:
                pass
        self.cdp.on("Page.screencastFrame", on)
        self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 92, "everyNthFrame": 1})
        self.wait(0.6)

    def wait(self, s):
        self.pg.wait_for_timeout(int(s * 1000))

    def mark(self, k):
        self.marks[k] = time.time()

    def box(self, k, sel=None, loc=None):
        try:
            l = loc if loc is not None else self.pg.locator(sel).first
            bb = l.bounding_box(timeout=5000)
            if bb:
                self.boxes[k] = [round(bb["x"] / S), round(bb["y"] / S), round(bb["width"] / S), round(bb["height"] / S)]
        except Exception as e:
            print("box fail", k, str(e)[:120])

    def scroll_to(self, sel=None, offset=120, ms=1500, loc=None):
        l = loc if loc is not None else self.pg.locator(sel).first
        y = l.evaluate("(e, o) => Math.max(0, e.getBoundingClientRect().top + scrollY - o)", offset * S)
        self.pg.evaluate("([y, ms]) => { const s = scrollY, t0 = performance.now(); return new Promise(r => { const f = t => { const k = Math.min(1, (t - t0) / ms); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; scrollTo(0, s + (y - s) * e); k < 1 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); }); }", [y, ms])
        self.wait(0.3)

    def jump(self, sel, offset):
        self.pg.evaluate("([s, o]) => { const e = document.querySelector(s); scrollTo(0, Math.max(0, e.getBoundingClientRect().top + scrollY - o)); }", [sel, offset * S])
        self.wait(1)

    def click(self, loc, move_ms=700):
        bb = loc.bounding_box()
        self.pg.mouse.move(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2, steps=max(2, move_ms // 30))
        self.wait(0.35)
        self.pg.mouse.down()
        self.wait(0.12)
        self.pg.mouse.up()

    def finish(self):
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
        ff(["-f", "concat", "-safe", "0", "-i", str(lst), "-vf", f"fps={FPS},scale={W * S}:{CH * S}:flags=lanczos,format=yuv420p",
            "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-an", str(RAW / f"take_{NAME}.mp4")], timeout=480)
        meta = {"name": NAME, "scale": S, "recorded_at": time.strftime("%Y-%m-%d %H:%M:%S"), "frames": len(fr), "duration": round(t_end - t0, 3),
                "marks": {k: round(v - t0, 3) for k, v in self.marks.items()}, "boxes": self.boxes, **self.extra}
        (RAW / f"marks_{NAME}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
        shutil.rmtree(FR, ignore_errors=True)
        lst.unlink(missing_ok=True)
        print(json.dumps(meta, ensure_ascii=False))


def t_home2(t):
    pg = t.pg
    pg.goto(f"{BASE}/#demo")
    pg.get_by_test_id("hero-standing").wait_for(timeout=60_000)
    pg.get_by_test_id("hero-external").wait_for(timeout=60_000)
    t.wait(2.5)
    t.start()
    t.mark("a")
    t.box("problem", "[data-testid=problem]")
    t.box("standing", "[data-testid=hero-standing]")
    t.wait(9)
    t.jump("[data-testid=vault-duel]", 170)
    t.mark("b")
    t.box("duel", "[data-testid=vault-duel]")
    t.wait(8)


def t_estate2(t):
    pg = t.pg
    pg.goto(f"{BASE}/#estate")
    pg.get_by_test_id("estate-block").wait_for(timeout=60_000)
    pg.get_by_test_id("estate-e-status").wait_for(timeout=60_000)
    t.wait(2.5)
    t.jump("[data-testid=estate-block]", 125)
    t.start()
    t.mark("a")
    for k in ("estate-stamp", "row-mec", "row-dusd", "row-nft", "row-shares", "module-consents", "vault-consents", "estate-line", "estate-block"):
        t.box(k, f"[data-testid={k}]")
    t.wait(14)


def t_cases2(t):
    pg = t.pg
    pg.goto(f"{BASE}/#cases")
    pg.get_by_test_id("standing-block").wait_for(timeout=60_000)
    t.wait(2.5)
    t.jump("[data-testid=standing-stamp]", 125)
    t.start()
    t.mark("a")
    t.wait(5.5)
    b1 = pg.get_by_role("button", name="按分割")
    t.box("btn1", loc=b1)
    t.click(b1)
    t.mark("c1")
    t.wait(7.5)


def t_meid2(t):
    pg = t.pg
    pg.goto(f"{BASE}/#try/meid")
    sec = pg.get_by_test_id("meid-join")
    sec.wait_for(timeout=60_000)
    t.wait(4)
    inp = sec.get_by_label("ME ID 號碼")
    pg.evaluate("s => { const e = document.querySelector('[data-testid=meid-join] input'); scrollTo(0, Math.max(0, e.getBoundingClientRect().top + scrollY - 420 * s)); }", S)
    t.wait(1)
    t.start()
    t.mark("a")
    t.box("input", loc=inp)
    t.wait(1.5)
    t.click(inp)
    pg.keyboard.type("1788228745704", delay=110)
    t.wait(0.5)
    btn = sec.get_by_role("button", name="讀取並寫進合約")
    t.box("btn", loc=btn)
    t.click(btn)
    t.mark("read")
    tb = sec.locator("table.kv").first
    tb.wait_for(timeout=90_000)
    t.mark("got")
    t.wait(0.6)
    card = tb.locator("xpath=..")
    t.scroll_to(loc=card, offset=150, ms=1000)
    t.mark("r")
    t.box("table", loc=tb)
    t.box("row1", loc=tb.locator("tr").first)
    t.box("row5", loc=tb.locator("tr").nth(4))
    t.extra["write"] = card.locator("p").first.inner_text()[:120]
    t.wait(10)


MASK_JS = """S => { const keep = ["0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b", "0xd0f1e98b2dd081b7c5b1f8875b8106ae73f6d38d", "%s"];   // 模組、代幣合約、交易雜湊可以露出；其餘位址與 ME ID 雜湊一律遮
  const re = /0x[0-9a-f]{64}|0x[0-9a-f]{40}/gi; const out = [];
  const w = document.createTreeWalker(document.querySelector('[data-testid=txresult]'), NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) { let m; re.lastIndex = 0; while ((m = re.exec(n.textContent))) { if (keep.includes(m[0].toLowerCase())) continue; const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
    for (const b of r.getClientRects()) if (b.bottom > 0 && b.top < innerHeight) out.push([Math.round(b.x / S) - 3, Math.round(b.y / S) - 3, Math.round(b.width / S) + 6, Math.round(b.height / S) + 6]); } }
  return out; }""" % MEMBER_TX


def t_txm(t):
    # 隊員本人真實 ME ID 領回託管的那筆交易：貼進網站的交易查詢頁，拍從鏈上讀回的收據與事件。
    # 隱私：隊員的位址與 ME ID 雜湊在畫面上的座標記進 masks_*，合成時一律用不透明色塊蓋掉；marks 檔不存位址文字。
    pg = t.pg
    pg.goto(f"{BASE}/#tx")
    pg.get_by_test_id("txlookup").wait_for(timeout=60_000)
    t.wait(2)
    t.start()
    t.mark("a")
    inp = pg.get_by_test_id("txlookup").locator("input").first
    t.click(inp)
    pg.keyboard.insert_text(MEMBER_TX)
    t.wait(1.2)
    t.box("input", loc=inp)
    t.click(pg.get_by_test_id("txlookup").get_by_role("button", name="查詢"))
    t.mark("q")
    pg.get_by_test_id("txresult").wait_for(timeout=60_000)
    t.mark("got")
    t.wait(1)
    t.box("txstatus", "[data-testid=txstatus]")
    t.extra["masks_top"] = pg.evaluate(MASK_JS, S)
    t.wait(4)
    ev = pg.get_by_test_id("txresult").get_by_text("EscrowReleased").first
    t.scroll_to(loc=ev, offset=330, ms=1200)
    t.mark("ev")
    t.box("ev", loc=ev.locator("xpath=.."))
    t.box("div", loc=pg.get_by_test_id("txresult").get_by_text("DividendPaid").first.locator("xpath=.."))
    t.extra["masks_ev"] = pg.evaluate(MASK_JS, S)
    t.extra["ev_lines"] = pg.evaluate("""S => [...document.querySelectorAll('[data-testid=txresult] *')].filter(e => /amount=|value=/.test(e.textContent) && ![...e.children].some(c => /amount=|value=/.test(c.textContent))).map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.x / S), Math.round(r.y / S), Math.round(r.width / S), Math.round(r.height / S)]; })""", S)
    t.wait(9)


def t_kyc(t):
    pg = t.pg
    pg.goto(f"{ME_REST}/cosmos/tx/v1beta1/txs/{KYC_TX}")
    pg.wait_for_selector("pre", timeout=60_000)
    pg.add_style_tag(content=f"pre{{white-space:pre-wrap;word-break:break-all;font:{24 * ZOOM * S}px/1.6 Consolas,monospace;margin:{40 * S}px {60 * S}px;color:#101828}}body{{background:#fff}}")
    t.wait(1)
    info = pg.evaluate("""() => { const n = document.querySelector('pre').firstChild; const s = n.textContent; const i = s.indexOf('"raw_log"'); const j = s.indexOf('"logs"', i);
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, j > i ? j - 1 : i + 200); const b = r.getBoundingClientRect();
      const k = s.indexOf('"code":', s.indexOf('"tx_response"')); const r2 = document.createRange(); r2.setStart(n, k); r2.setEnd(n, k + 9); const c = r2.getBoundingClientRect();
      const h = s.indexOf('"height"', s.indexOf('"tx_response"')); const r3 = document.createRange(); r3.setStart(n, h); r3.setEnd(n, h + 19); const hb = r3.getBoundingClientRect();
      return { top: b.top + scrollY, raw: s.slice(i, j > i ? j - 1 : i + 200), b: [b.x, b.top + scrollY, b.width, b.height], c: [c.x, c.top + scrollY, c.width, c.height], h: [hb.x, hb.top + scrollY, hb.width, hb.height] }; }""")
    y0 = max(0, min(info["h"][1], info["b"][1]) - 260 * S)
    pg.evaluate("y => scrollTo(0, y)", y0)
    t.wait(0.8)
    y0 = pg.evaluate("scrollY")
    for k, key in (("raw", "b"), ("code", "c"), ("height", "h")):
        x, y, w, h = info[key]
        t.boxes[k] = [round(x / S), round((y - y0) / S), round(w / S), round(h / S)]
    t.extra["raw_log"] = info["raw"]
    t.extra["url"] = f"{ME_REST}/cosmos/tx/v1beta1/txs/{KYC_TX}"
    t.start()
    t.mark("a")
    t.wait(10)


with sync_playwright() as p:
    b = p.chromium.launch()
    t = Take(b, init=NAME != "kyc")
    try:
        {"home2": t_home2, "estate2": t_estate2, "cases2": t_cases2, "meid2": t_meid2, "txm": t_txm, "kyc": t_kyc}[NAME](t)
    except Exception as e:
        t.extra["error"] = str(e)[:400]
    t.mark("end")
    t.finish()
    b.close()
