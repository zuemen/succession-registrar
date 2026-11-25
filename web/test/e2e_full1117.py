# 11/17 完整版端到端（真 ME 測試網）：Playwright 注入拋棄鑰錢包（仿 MetaMask），走完
#   首頁（題目句、常駐案件、鏈上即時動態）→ 自己簽一次（體驗名額、開案、簽名、3,000 股進錢包）→ 用你的 ME ID 參加（測試帳號 1788228745704）
#   → 生前設定（一次性測試錢包：領示範資產 → setupPlan（以 ME ID 指定繼承人）→ 存入 dUSD／NFT／MEC → 撤回三樣）
#   → 整份遺產（案件 F 即時 2/3）→ 交易查詢（點全站雜湊連結）；最後各頁手機 390 無橫捲、字 ≥ 15px、console 0 錯誤。
# 用法：
#   本機：python test/e2e_full1117.py --serve            （在 web/ 下自動起 wrangler pages dev dist :8788，跑完關掉；.dev.vars 放體驗用金鑰）
#   正式站：python test/e2e_full1117.py https://succession-registrar.pages.dev --tag live
#   選項：--prefix arch1117（截圖檔名前綴，預設 full1117）、--desk 1440（桌機寬，預設 1280）、--part A|B（分兩段跑）
# 輸出：spike/evm/out-testnet-e2e-full1117-<tag>.json（只有位址、交易雜湊、鏈上讀回；拋棄鑰只在記憶體）、docs/screenshots/<tag>/full1117_*.png
import json, os, subprocess, sys, time, urllib.request
from pathlib import Path
from eth_account import Account
from eth_account.messages import encode_typed_data
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).resolve().parent))
import selftest_addrs  # noqa: E402  跑完把本次自測錢包追加進 self-test-addresses.json

ROOT = Path(__file__).resolve().parents[2]
args = [a for a in sys.argv[1:] if not a.startswith("--")]
SERVE = "--serve" in sys.argv
TAG = sys.argv[sys.argv.index("--tag") + 1] if "--tag" in sys.argv else "local"
PREFIX = sys.argv[sys.argv.index("--prefix") + 1] if "--prefix" in sys.argv else "full1117"
DESK = int(sys.argv[sys.argv.index("--desk") + 1]) if "--desk" in sys.argv else 1280
# --part A：首頁到交易查詢（含一次性錢包真簽）；--part B：各頁巡檢＋ME 錢包卡（分兩段跑，單段不超過 9 分鐘）
PART = sys.argv[sys.argv.index("--part") + 1] if "--part" in sys.argv else "all"
for v in (TAG, PREFIX, str(DESK), PART):
    if v in args:
        args.remove(v)
BASE = args[0] if args else "http://127.0.0.1:8788"
RPC = "http://118.175.0.249:8545"
TEST_MEID = "1788228745704"  # ME 測試網既有的測試帳號（不是真人）
OUT = ROOT / f"spike/evm/out-testnet-e2e-full1117-{TAG}{'' if PART == 'all' else '-' + PART}.json"
SHOTS = ROOT / f"docs/screenshots/{TAG}"
SHOTS.mkdir(parents=True, exist_ok=True)
TABS = ["demo", "estate", "plan", "registrar", "heir", "try", "tx", "cases", "how"]


def rpc(method, params):
    req = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers={"content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=20))["result"]


def shares(token, addr):
    return int(rpc("eth_call", [{"to": token, "data": "0x70a08231" + addr[2:].lower().rjust(64, "0")}, "latest"]), 16)


def sign_td(acct, td):
    return "0x" + acct.sign_message(encode_typed_data(full_message=td)).signature.hex().removeprefix("0x")


INJECT = (Path(__file__).with_name("e2e_try_wallet.py").read_text(encoding="utf-8").split('INJECT = r"""', 1)[1].split('"""', 1)[0])

# 頁面上所有看得到的文字的最小字級（排除 svg 內文字與隱藏元素）
MIN_FONT = """() => {
  const bad = []; let min = 99;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const t = w.currentNode; if (!t.textContent.trim()) continue;
    const el = t.parentElement; if (!el || el.closest('svg')) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const fs = parseFloat(cs.fontSize); if (fs < min) min = fs;
    if (fs < 15 && bad.length < 8) bad.push(el.tagName + '.' + el.className + ' ' + fs + 'px: ' + t.textContent.trim().slice(0, 30));
  }
  return { min, bad };
}"""


def shot(pg, name):
    pg.screenshot(path=str(SHOTS / f"{PREFIX}_{name}.png"), full_page=True)


def wait_tx_ok(hashes):
    for h in hashes:
        r = rpc("eth_getTransactionReceipt", [h])
        assert r and r["status"] == "0x1", ("交易失敗或查無", h)


def flow(p, rec):
    judge = Account.create()
    rec["judgeAddress"] = judge.address
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": DESK, "height": 900})
    pg = ctx.new_page()
    pg.expose_function("__pwAddr", lambda: judge.address)

    def _sign(addr, td_json):
        assert addr.lower() == judge.address.lower()
        return sign_td(judge, json.loads(td_json))

    pg.expose_function("__pwSign", _sign)
    pg.add_init_script(INJECT)
    errs = []
    pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.on("pageerror", lambda e: errs.append(str(e)))

    if PART in ("all", "A"):
        # ---- 1. 首頁：題目句、常駐案件、鏈上即時動態 ----
        pg.goto(f"{BASE}/#demo")
        pg.get_by_test_id("problem").first.wait_for(timeout=30_000)
        problem = pg.get_by_test_id("problem").first.inner_text()
        shot(pg, "1_首頁_首屏")
        # 頁首膠囊：讀鏈成功才寫「即時・區塊 N」；頁尾照實；首頁第三段下方一行 ME ID／ME 錢包連結
        pg.wait_for_function("() => /區塊/.test(document.querySelector('[data-testid=chain-status]')?.textContent || '')", timeout=60_000)
        rec["chrome"] = {
            "chainStatus": pg.get_by_test_id("chain-status").inner_text(),
            "footNote": pg.get_by_test_id("foot-note").inner_text(),
            "meLinks": pg.get_by_test_id("me-links").inner_text(),
        }
        assert "即時" in rec["chrome"]["chainStatus"], rec["chrome"]
        assert "只做唯讀查詢" in rec["chrome"]["footNote"], rec["chrome"]
        pg.get_by_test_id("me-links").get_by_role("link", name="有 ME ID？用你的 ME ID 參加 →").click()
        pg.get_by_test_id("meid-join").wait_for(timeout=30_000)
        time.sleep(3)
        rec["chrome"]["meidLink"] = {"hash": pg.evaluate("location.hash"), "top": pg.evaluate("Math.round(document.getElementById('meid').getBoundingClientRect().top)")}
        assert rec["chrome"]["meidLink"]["hash"] == "#try/meid", rec["chrome"]
        pg.goto(f"{BASE}/#demo")
        pg.get_by_test_id("me-links").get_by_role("link", name="有 ME 錢包擴充：走 ME 鏈原生合約，三人簽齊當場撥 MEC →").click()
        time.sleep(3)
        rec["chrome"]["meWalletLink"] = {"hash": pg.evaluate("location.hash"), "top": pg.evaluate("Math.round(document.getElementById('me-wallet')?.getBoundingClientRect().top ?? -1)")}
        assert rec["chrome"]["meWalletLink"]["hash"] == "#try/me-wallet" and rec["chrome"]["meWalletLink"]["top"] >= 0, rec["chrome"]
        # 11/19 起：頁首「案例」預設進「整份遺產」（#estate，ME ID 持有人過世的金庫案件）；股份故事退到第二個分頁並標「延伸」（#cases）
        pg.goto(f"{BASE}/#demo")
        pg.locator("nav.main a", has_text="案例").click()
        time.sleep(2)
        sub = [x.strip() for x in pg.locator("nav.subnav a").all_inner_texts()]
        rec["chrome"]["casesNav"] = {"hash": pg.evaluate("location.hash"), "subnav": sub}
        assert rec["chrome"]["casesNav"]["hash"] == "#estate" and sub[:2] == ["整份遺產", "股份案例（延伸）"], rec["chrome"]["casesNav"]
        # 常駐案件與鏈上即時動態在「股份案例（延伸）」（#cases）
        pg.goto(f"{BASE}/#cases")
        pg.get_by_test_id("feed-list").wait_for(timeout=60_000)
        rec["home"] = {
            "problem": problem,
            "feedRows": pg.locator("[data-testid=feed-list] li").count(),
            "feedFirst": pg.locator("[data-testid=feed-list] li").first.inner_text(),
            "standingStamp": pg.get_by_test_id("standing-stamp").inner_text(),
        }
        shot(pg, "1_案例_常駐案件_動態")

        # ---- 2. 自己簽一次 ----
        pg.goto(f"{BASE}/#try")
        pg.get_by_test_id("pool-left").wait_for(timeout=60_000)
        rec["try"] = {"poolLine": pg.get_by_test_id("pool-line").inner_text()}
        pg.get_by_test_id("try-sign").get_by_role("button", name="用 MetaMask（Playwright 測試注入）").click()  # 「自己簽一次」的連線鈕（11/17 起在頁面上半）
        pg.get_by_text("已連上").first.wait_for(timeout=30_000)
        t0 = time.time()
        pg.get_by_role("button", name="開案（伺服器代送交易）").click()
        pg.get_by_text("就差你").wait_for(timeout=180_000)
        rec["try"]["startSeconds"] = round(time.time() - t0, 1)
        shot(pg, "2_自己簽一次_等你簽")
        t0 = time.time()
        pg.get_by_role("button", name="用錢包簽名並送出").last.click()
        pg.get_by_text("完成：").wait_for(timeout=180_000)
        rec["try"]["signSeconds"] = round(time.time() - t0, 1)
        time.sleep(3)
        txs = pg.evaluate("[...document.querySelectorAll('[data-testid=try-sign] .txlist code')].map(x => x.textContent)")
        wait_tx_ok(txs)
        tok = pg.evaluate("fetch('/api/try/info').then(r => r.json())")
        rec["try"]["txs"] = txs
        rec["try"]["sharesOnChain"] = shares(tok["token"], judge.address)
        rec["try"]["infoAfter"] = {k: tok.get(k) for k in ("poolLeft", "poolSize", "usedToday", "dailyLimit", "counter", "open")}
        assert rec["try"]["sharesOnChain"] == 3000, rec["try"]
        shot(pg, "3_自己簽一次_完成3000股")

        # ---- 3. 用你的 ME ID 參加（測試帳號） ----
        pg.get_by_label("ME ID 號碼").fill(TEST_MEID)
        with pg.expect_response(lambda r: r.url.endswith("/api/try/meid") and r.request.method == "POST", timeout=120_000) as resp:
            pg.get_by_role("button", name="讀取並寫進合約").click()
        body = resp.value.json()
        rec["meidRes"] = {"status": resp.value.status, "kyc": body.get("me", {}).get("kycLevel"), "walletLabel": body.get("walletLabel"), "next": body.get("next"), "write": body.get("write")}
        assert resp.value.status == 200, body
        time.sleep(3)
        meid = pg.evaluate(f"fetch('/api/try/meid-stats').then(r => r.json())")
        rec["meid"] = {"stats": {k: meid.get(k) for k in ("meIds", "viaSite", "realCasesDone", "realCasesTotal", "realCasesLeft")}, "card": pg.get_by_test_id("meid-join").inner_text()[:900]}
        shot(pg, "4_用你的ME_ID參加_測試帳號")

        # ---- 4. 生前設定（一次性測試錢包＝瀏覽器當場產生的拋棄鑰，自己簽、自己送） ----
        pg.goto(f"{BASE}/#plan")
        pg.get_by_role("button", name="用一次性測試錢包").click()
        pg.get_by_test_id("plan-addr").wait_for(timeout=30_000)
        rec["plan"] = {"address": pg.get_by_test_id("plan-addr").inner_text()}
        pg.get_by_role("button", name="領示範資產").click()
        pg.get_by_text("這個位址已經領過了").wait_for(timeout=150_000)
        pg.get_by_label("繼承人 1 的 ME ID（選填）").fill(TEST_MEID)
        pg.get_by_role("button", name="用我的錢包建立計畫").click()
        pg.get_by_test_id("plan-id").wait_for(timeout=150_000)
        rec["plan"]["planId"] = pg.get_by_test_id("plan-id").inner_text()
        for name in ["存入 50 dUSD（2 筆）", "存入 dART NFT（2 筆）", "存入 0.0001 MEC"]:
            pg.get_by_role("button", name=name).click()
            pg.wait_for_function("() => ![...document.querySelectorAll('button')].some(b => b.textContent.includes('處理中'))", timeout=240_000)
            time.sleep(4)
        pg.get_by_role("button", name="重讀").last.click()
        time.sleep(4)
        rec["plan"]["afterDeposit"] = {k: pg.get_by_test_id(k).inner_text() for k in ("plan-mec", "plan-dusd", "plan-nft")}
        shot(pg, "5_生前設定_存入後")
        for name in ["撤回 dUSD", "撤回 NFT", "撤回 MEC"]:
            pg.get_by_role("button", name=name).click()
            pg.wait_for_function("() => ![...document.querySelectorAll('button')].some(b => b.textContent.includes('處理中'))", timeout=240_000)
            time.sleep(4)
        pg.get_by_role("button", name="重讀").last.click()
        time.sleep(4)
        rec["plan"]["afterWithdraw"] = {k: pg.get_by_test_id(k).inner_text() for k in ("plan-mec", "plan-dusd", "plan-nft")}
        rec["plan"]["wallet"] = pg.get_by_test_id("plan-wallet").inner_text()
        ptx = pg.evaluate("[...document.querySelectorAll('[data-testid=plan-txs] li')].map(li => [li.querySelector('span').textContent, li.querySelector('code')?.getAttribute('title') || li.querySelector('code')?.textContent])")
        rec["plan"]["txs"] = ptx
        errtxt = pg.locator("section.plan .err").all_inner_texts()
        rec["plan"]["errors"] = errtxt
        assert not errtxt, errtxt
        wait_tx_ok([h for _, h in ptx if h])
        assert "0 dUSD" in rec["plan"]["afterWithdraw"]["plan-dusd"] and rec["plan"]["afterWithdraw"]["plan-nft"] == "無", rec["plan"]
        shot(pg, "6_生前設定_撤回後")

        # ---- 5. 整份遺產（案件 F 即時） ----
        pg.goto(f"{BASE}/#estate")
        pg.get_by_test_id("estate-block").wait_for(timeout=60_000)
        pg.get_by_test_id("estate-e-status").wait_for(timeout=60_000)
        rec["estate"] = {k: pg.get_by_test_id(k).inner_text() for k in ("estate-stamp", "module-consents", "vault-consents", "row-mec", "row-dusd", "row-nft", "row-shares", "estate-line", "estate-e-status")}
        assert "2/3" in rec["estate"]["module-consents"] and "2/3" in rec["estate"]["vault-consents"], rec["estate"]
        shot(pg, "7_整份遺產_案件F即時")

        # ---- 6. 交易查詢（點全站雜湊連結） ----
        pg.locator("[data-testid=estate-e-events] a.txlink").first.click()
        pg.get_by_test_id("txstatus").wait_for(timeout=60_000)
        rec["tx"] = {"hash": pg.evaluate("location.hash"), "result": pg.get_by_test_id("txresult").inner_text()[:700]}
        shot(pg, "8_交易查詢")

        # ---- 6b. 案例／原理：隊員 11/12 自證並領回的說法（工作台「領回」、繼承人頁隊員格、原理頁）一致 ----
        pg.goto(f"{BASE}/#registrar")
        pg.get_by_role("tab").nth(1).click()
        pg.get_by_role("button", name="領回").click()
        rec["memberClaim"] = {"registrar": pg.get_by_test_id("member-claim").inner_text()}
        shot(pg, "8b_工作台_丙公司_領回")
        pg.goto(f"{BASE}/#heir")
        sel = pg.locator("section.heir select")
        idx = [i for i, o in enumerate(sel.locator("option").all_inner_texts()) if "隊員" in o][0]
        sel.select_option(index=idx)
        rec["memberClaim"]["heir"] = pg.get_by_test_id("member-claim").inner_text()
        shot(pg, "8c_繼承人頁_隊員")
        pg.goto(f"{BASE}/#how")
        pg.get_by_test_id("how-measured").wait_for(timeout=30_000)
        rec["memberClaim"]["how"] = pg.locator("section[aria-labelledby=meid-h]").inner_text()
        rec["howMeasured"] = pg.get_by_test_id("how-measured").inner_text()
        for k, v in rec["memberClaim"].items():
            assert "11/12" in v and "5,283,343" in v, (k, v)
        pg.goto(f"{BASE}/#cases")
        pg.get_by_test_id("standing").wait_for(timeout=60_000)
        shot(pg, "8d_案例")

    if PART in ("all", "B"):
        # ---- 7. 乾淨巡一遍各頁：console 錯誤、手機 390、字級 ----
        errs.clear()
        rec["pages"] = {}
        for vw in (DESK, 390):
            pg.set_viewport_size({"width": vw, "height": 900 if vw > 400 else 844})
            for t in TABS:
                pg.goto(f"{BASE}/#{t}")
                pg.reload()
                time.sleep(6)
                fs = pg.evaluate(MIN_FONT)
                ov = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                rec["pages"][f"{t}@{vw}"] = {"overflowPx": ov, "minFont": fs["min"], "small": fs["bad"]}
                shot(pg, f"9_{'手機390' if vw == 390 else f'桌機{vw}'}_{t}")
        rec["consoleErrors"] = list(errs)

        # ---- 8. ME 錢包卡三狀態（沒有真的擴充）：① 無擴充 ② 偵測到 window.meWallet（測試替身，不簽任何東西）③ 展開後照實顯示服務狀態 ----
        rec["meWalletCard"] = {}
        for state, stub in (("1_無擴充", False), ("2_偵測到擴充", True)):
            c2 = b.new_context(viewport={"width": DESK, "height": 900})
            if stub:
                c2.add_init_script("const no = () => Promise.reject(new Error('測試替身不簽')); window.meWallet = { connect: no, requestTransaction: no, getAccount: no, on: () => {} };")
            p2 = c2.new_page()
            e2 = []
            p2.on("console", lambda m, e2=e2: m.type == "error" and e2.append(m.text))
            p2.on("pageerror", lambda e, e2=e2: e2.append(str(e)))
            p2.goto(f"{BASE}/#try")
            # 11/25：ME 卡（ME ID／ME 錢包）永遠排第一、完整顯示；有無擴充都保留 id="me-wallet"
            card = p2.locator("#me-wallet").filter(has_text="ME 錢包（Chrome 擴充")
            card.first.wait_for(timeout=60_000)
            time.sleep(2)
            card.first.scroll_into_view_if_needed()
            order = p2.evaluate("[...document.querySelectorAll('.wallets [data-card]')].map(e => e.dataset.card)")
            prim = p2.evaluate("[...document.querySelectorAll('.wallets button.primary')].map(b => b.closest('[data-card]').dataset.card)")
            assert order[0] == "me" and len(order) == 3 and "ME ID 優先" in card.first.inner_text(), (order, card.first.inner_text()[:80])
            assert prim == (["me"] if stub else [order[1]]), (state, order, prim)
            rec["meWalletCard"][state] = {"order": order, "primary": prim, "text": card.first.inner_text()[:400], "consoleErrors": list(e2)}
            p2.screenshot(path=str(SHOTS / f"{PREFIX}_10_ME錢包卡_{state}.png"), full_page=False)
            if stub:
                p2.get_by_role("button", name="用 ME 錢包簽（測試網）").click()
                note = p2.locator("[role=status]").filter(has_text="體驗服務").first
                note.wait_for(timeout=30_000)
                time.sleep(2)
                status = p2.evaluate("fetch('/api/try/me-consent?status=1').then(r => r.json())")
                note.scroll_into_view_if_needed()
                rec["meWalletCard"]["3_展開"] = {"status": {k: status.get(k) for k in ("ok", "configured", "chainId")}, "note": note.inner_text()[:300], "consoleErrors": list(e2)}
                assert ("已開放" if status.get("configured") else "尚未開放") in rec["meWalletCard"]["3_展開"]["note"], rec["meWalletCard"]
                p2.screenshot(path=str(SHOTS / f"{PREFIX}_10_ME錢包卡_3_展開.png"), full_page=False)
            c2.close()
    b.close()


def serve():
    web = ROOT / "web"
    log = open(ROOT.parent / "wrangler_e2e.log", "w", encoding="utf-8")
    # 和正式站同一條路：Cloudflare Function 把 /api/try/* 轉送給 Node 版 API（正式站是 Vercel）
    api = subprocess.Popen(["node", "test/try-node-server.mjs", "8790"], cwd=web, stdout=log, stderr=subprocess.STDOUT)
    proc = subprocess.Popen("npx --yes wrangler@4 pages dev dist --port 8788 --ip 127.0.0.1 --binding TRY_API=http://127.0.0.1:8790", cwd=web, shell=True, stdout=log, stderr=subprocess.STDOUT)
    for _ in range(90):
        try:
            urllib.request.urlopen("http://127.0.0.1:8788/", timeout=3)
            return [proc, api]
        except Exception:
            time.sleep(2)
    raise RuntimeError("wrangler 沒起來")


if __name__ == "__main__":
    rec = {"base": BASE, "tag": TAG, "at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "note": "11/17 完整版端到端；Playwright 注入拋棄鑰錢包；交易打 ME 測試網 EVM（chain 400）。ME ID 用測試網既有測試帳號。"}
    proc = serve() if SERVE else None
    try:
        with sync_playwright() as p:
            try:
                flow(p, rec)
                rec["ok"] = True
            except Exception as e:
                rec["ok"] = False
                rec["error"] = repr(e)[:800]
            finally:
                OUT.write_text(json.dumps(rec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                print("本站自測位址清單：", selftest_addrs.update(), "個（web/public/self-test-addresses.json）")
    finally:
        for x in proc or []:
            subprocess.run(f"taskkill /PID {x.pid} /T /F", shell=True, capture_output=True)
    summ = {k: rec.get(k) for k in ("ok", "error", "consoleErrors")}
    summ["try"] = {k: rec.get("try", {}).get(k) for k in ("poolLine", "startSeconds", "signSeconds", "sharesOnChain", "infoAfter")}
    summ["plan"] = {k: rec.get("plan", {}).get(k) for k in ("planId", "afterDeposit", "afterWithdraw")}
    summ["chrome"] = rec.get("chrome")
    summ["memberClaim"] = {k: v[:80] for k, v in rec.get("memberClaim", {}).items()}
    summ["meWallet3"] = rec.get("meWalletCard", {}).get("3_展開")
    summ["estate"] = {k: rec.get("estate", {}).get(k) for k in ("module-consents", "vault-consents")}
    summ["pages"] = {k: v for k, v in rec.get("pages", {}).items() if v["overflowPx"] > 0 or v["minFont"] < 15}
    print(json.dumps(summ, ensure_ascii=False, indent=1))
