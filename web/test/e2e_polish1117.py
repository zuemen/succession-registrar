# 11/17 網站檢修後的正式站回歸：首頁 Hero（題目句、大按鈕、三格即時數字）→ 按大按鈕到「自己簽一次」→ 注入拋棄鑰錢包走完開案、簽名、3,000 股進錢包。
# 另拍修後截圖（桌機 1280、手機 390）。會用掉 1 件體驗池。
# 用法：python test/e2e_polish1117.py https://succession-registrar.pages.dev
# 輸出：spike/evm/out-testnet-e2e-polish1117-live.json（只有位址、交易雜湊、鏈上讀回）、docs/screenshots/live/polish1117_after_*.png
import json, sys, time, urllib.request
from pathlib import Path
from eth_account import Account
from eth_account.messages import encode_typed_data
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).resolve().parent))
import selftest_addrs  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
# 11/18：預設改本機（會開案、送交易），要打正式站須明確傳網址
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8788"
RPC = "http://118.175.0.249:8545"
OUT = ROOT / "spike/evm/out-testnet-e2e-polish1117-live.json"
SHOTS = ROOT / "docs/screenshots/live"
INJECT = (Path(__file__).with_name("e2e_try_wallet.py").read_text(encoding="utf-8").split('INJECT = r"""', 1)[1].split('"""', 1)[0])


def rpc(method, params):
    req = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers={"content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=20))["result"]


def shot(pg, name, full=False):
    pg.screenshot(path=str(SHOTS / f"polish1117_after_{name}.png"), full_page=full)


rec = {"base": BASE, "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
judge = Account.create()
rec["judgeAddress"] = judge.address
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 1280, "height": 800})
        pg = ctx.new_page()
        pg.expose_function("__pwAddr", lambda: judge.address)
        pg.expose_function("__pwSign", lambda addr, td: "0x" + judge.sign_message(encode_typed_data(full_message=json.loads(td))).signature.hex().removeprefix("0x"))
        pg.add_init_script(INJECT)
        errs = []
        pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        pg.on("pageerror", lambda e: errs.append(str(e)))

        pg.goto(f"{BASE}/#demo")
        pg.get_by_test_id("hero-standing").wait_for(timeout=60_000)
        pg.get_by_test_id("hero-external").wait_for(timeout=60_000)
        rec["hero"] = {k: pg.get_by_test_id(k).inner_text() for k in ("problem", "hero-standing", "hero-external", "hero-pool", "hero-cta")}
        shot(pg, "1280_首頁首屏")
        pg.get_by_test_id("hero-cta").click()
        pg.get_by_test_id("pool-left").wait_for(timeout=60_000)
        assert pg.evaluate("location.hash") == "#try"
        shot(pg, "1280_自己簽一次_首屏")
        sec = pg.get_by_test_id("try-sign")
        sec.get_by_role("button", name="用 MetaMask（Playwright 測試注入）").click()
        sec.get_by_text("已連上").wait_for(timeout=30_000)
        t0 = time.time()
        sec.get_by_role("button", name="開案（伺服器代送交易）").click()
        sec.get_by_text("就差你").wait_for(timeout=180_000)
        rec["startSeconds"] = round(time.time() - t0, 1)
        t0 = time.time()
        sec.get_by_role("button", name="用錢包簽名並送出").click()
        sec.get_by_text("完成：").wait_for(timeout=180_000)
        rec["signSeconds"] = round(time.time() - t0, 1)
        time.sleep(3)
        txs = pg.evaluate("[...document.querySelectorAll('[data-testid=try-sign] .txlist code')].map(x => x.textContent)")
        rec["txs"] = txs
        for h in txs:
            r = rpc("eth_getTransactionReceipt", [h])
            assert r and r["status"] == "0x1", ("交易失敗或查無", h)
        info = pg.evaluate("fetch('/api/try/info').then(r => r.json())")
        bal = int(rpc("eth_call", [{"to": info["token"], "data": "0x70a08231" + judge.address[2:].lower().rjust(64, "0")}, "latest"]), 16)
        rec["sharesOnChain"] = bal
        rec["poolAfter"] = {k: info.get(k) for k in ("poolLeft", "poolSize", "usedToday", "dailyLimit")}
        assert bal == 3000, bal
        shot(pg, "1280_自己簽一次_完成3000股", full=True)

        # 手機 390：首頁與自己簽一次（沒錢包的瀏覽器，看金色一次性錢包鈕）
        m = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mp = m.new_page()
        mp.goto(f"{BASE}/#demo")
        mp.get_by_test_id("hero-external").wait_for(timeout=60_000)
        rec["mobileOverflowDemo"] = mp.evaluate("document.documentElement.scrollWidth - innerWidth")
        shot(mp, "390_首頁首屏")
        mp.get_by_test_id("hero-cta").click()
        mp.get_by_role("button", name="用一次性測試錢包體驗").wait_for(timeout=30_000)
        time.sleep(3)
        rec["mobileOverflowTry"] = mp.evaluate("document.documentElement.scrollWidth - innerWidth")
        rec["mobileNavScroll"] = mp.evaluate("document.querySelector('nav').scrollLeft")
        shot(mp, "390_自己簽一次_首屏")
        rec["consoleErrors"] = errs
        b.close()
    rec["ok"] = True
finally:
    OUT.write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(rec, ensure_ascii=False, indent=1))
    print("本站自測位址清單：", selftest_addrs.update(), "個")
