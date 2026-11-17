# 「自己簽一次（真交易）」端到端：Playwright 注入一個以拋棄鑰實作的 EIP-1193 錢包（仿 MetaMask：先不在 chain 400 → 4902 → addEthereumChain），
# 打本機 wrangler pages dev（http://127.0.0.1:8788），走完整流程，交易真的上 ME 測試網。
# 也測：別的錢包簽同一份 → 伺服器 403；沒有錢包 → 用一次性測試錢包；手機 390 寬沒有橫捲。
# 用法：先在 web/ 跑 `npx wrangler pages dev dist --port 8788 --ip 127.0.0.1`（.dev.vars 放體驗用金鑰），再 `python test/e2e_try_wallet.py`
# 輸出：spike/evm/out-testnet-evm-try-e2e.json（只有位址、交易雜湊、鏈上餘額；評審拋棄鑰只在記憶體，不存）
import json, sys, time, urllib.request
from pathlib import Path
from eth_account import Account
from eth_account.messages import encode_typed_data
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).resolve().parent))
import selftest_addrs  # noqa: E402  跑完把本次自測錢包追加進 self-test-addresses.json

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8788"
RPC = "http://118.175.0.249:8545"
OUT = Path(__file__).resolve().parents[2] / "spike/evm/out-testnet-evm-try-e2e.json"
SHOTS = Path(__file__).resolve().parents[2] / "docs/screenshots/try"
SHOTS.mkdir(parents=True, exist_ok=True)


def rpc(method, params):
    req = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers={"content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=20))["result"]


def shares(token, addr):
    return int(rpc("eth_call", [{"to": token, "data": "0x70a08231" + addr[2:].lower().rjust(64, "0")}, "latest"]), 16)


def sign_td(acct, td):
    return "0x" + acct.sign_message(encode_typed_data(full_message=td)).signature.hex().removeprefix("0x")


INJECT = r"""
(() => {
  let chainId = "0x1"; const added = new Set();
  const listeners = {};
  const emit = (e, v) => (listeners[e] || []).forEach((f) => f(v));
  const provider = {
    isMetaMask: true,
    on: (e, f) => ((listeners[e] ||= []).push(f)),
    removeListener: () => {},
    async request({ method, params }) {
      window.__pwLog = (window.__pwLog || []).concat(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [await window.__pwAddr()];
      if (method === "eth_chainId") return chainId;
      if (method === "wallet_switchEthereumChain") {
        const id = params[0].chainId.toLowerCase();
        if (!added.has(id)) throw Object.assign(new Error("Unrecognized chain ID"), { code: 4902 });
        chainId = id; emit("chainChanged", id); return null;
      }
      if (method === "wallet_addEthereumChain") {
        const p = params[0];
        // 跟 MetaMask 一樣：先打 RPC 確認鏈編號（這裡打的是本站 /api/evm 唯讀代理）
        const r = await fetch(p.rpcUrls[0], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) }).then((x) => x.json());
        if (r.result.toLowerCase() !== p.chainId.toLowerCase()) throw Object.assign(new Error("chainId mismatch"), { code: -32602 });
        window.__pwAdded = p;
        added.add(p.chainId.toLowerCase()); chainId = p.chainId.toLowerCase(); emit("chainChanged", chainId); return null;
      }
      if (method === "eth_signTypedData_v4") return await window.__pwSign(params[0], params[1]);
      if (method === "wallet_watchAsset") { window.__pwWatch = params; return true; }
      throw Object.assign(new Error("unsupported " + method), { code: 4200 });
    },
  };
  window.ethereum = provider;
  const info = { uuid: "pw-test-wallet", name: "MetaMask（Playwright 測試注入）", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "io.metamask.pwtest" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
})();
"""


def flow_injected(p, rec):
    judge = Account.create()
    rec["judgeAddress"] = judge.address
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1280, "height": 900})
    pg.expose_function("__pwAddr", lambda: judge.address)

    def _sign(addr, td_json):
        assert addr.lower() == judge.address.lower()
        return sign_td(judge, json.loads(td_json))

    pg.expose_function("__pwSign", _sign)
    pg.add_init_script(INJECT)
    pg.goto(f"{BASE}/#try")
    pg.get_by_role("button", name="用 MetaMask（Playwright 測試注入）").click()
    pg.get_by_text("已連上").wait_for(timeout=30_000)
    rec["addedChain"] = pg.evaluate("window.__pwAdded")
    t0 = time.time()
    pg.get_by_role("button", name="開案（伺服器代送交易）").click()
    pg.get_by_text("就差你").wait_for(timeout=180_000)
    rec["startSeconds"] = round(time.time() - t0, 1)
    pg.screenshot(path=str(SHOTS / "1_等你簽_2of3.png"), full_page=True)
    st = pg.evaluate("""async () => { const r = await fetch('/api/try/start', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({address: await window.__pwAddr(), chainId: 400})}); return r.json(); }""")
    rec["start"] = {k: st.get(k) for k in ("caseId", "token", "consentCount", "heirs", "wallets", "digest", "formal", "resumed")}
    # 反例：別的錢包簽同一份 → 伺服器拒絕（只模擬，不送交易）
    other = Account.create()
    bad = pg.evaluate("async (b) => { const r = await fetch('/api/try/sign', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(b)}); return [r.status, await r.json()]; }", {"caseId": st["caseId"], "signature": sign_td(other, st["typedData"])})
    rec["wrongSigner"] = {"signer": other.address, "status": bad[0], "code": bad[1].get("code"), "error": bad[1].get("error")}
    assert bad[0] == 403 and bad[1]["code"] == "NOT_HEIR", bad
    before = shares(st["token"], judge.address)
    t0 = time.time()
    pg.get_by_role("button", name="用錢包簽名並送出").click()
    pg.get_by_text("完成：").wait_for(timeout=180_000)
    rec["signSeconds"] = round(time.time() - t0, 1)
    pg.get_by_text("股", exact=False).last.wait_for()
    time.sleep(2)
    pg.get_by_role("button", name="把代幣 TRY-HEIR 加到錢包").click()
    time.sleep(1)
    rec["watchAsset"] = pg.evaluate("window.__pwWatch")
    rec["page"] = pg.locator("ol.trysteps > li").nth(3).inner_text()
    pg.screenshot(path=str(SHOTS / "2_完成_3of3.png"), full_page=True)
    txs = pg.evaluate("[...document.querySelectorAll('.txlist code')].map(x => x.textContent)")
    rec["txHashes"] = txs
    rec["sharesBefore"] = before
    rec["sharesAfterOnChain"] = shares(st["token"], judge.address)
    for h in txs:
        r = rpc("eth_getTransactionReceipt", [h])
        assert r and r["status"] == "0x1", h
    rec["allReceiptsSuccess"] = True
    # 手機 390：沒有橫捲
    pg.set_viewport_size({"width": 390, "height": 844})
    time.sleep(0.5)
    rec["mobile390_overflow"] = pg.evaluate("document.documentElement.scrollWidth > window.innerWidth")
    pg.screenshot(path=str(SHOTS / "3_手機390.png"), full_page=True)
    # 同一位址再開一次 → 拒絕
    again = pg.evaluate("async () => { const r = await fetch('/api/try/start', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({address: await window.__pwAddr(), chainId: 400})}); return [r.status, await r.json()]; }")
    rec["sameAddressAgain"] = {"status": again[0], "code": again[1].get("code")}
    rec["stats"] = pg.evaluate("fetch('/api/try/stats').then(r => r.json())")
    b.close()


def flow_burner(p, rec):
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 390, "height": 844})
    pg.goto(f"{BASE}/#try")
    pg.get_by_text("這個瀏覽器沒有偵測到錢包").wait_for(timeout=15_000)
    pg.get_by_role("button", name="用一次性測試錢包體驗").click()
    pg.get_by_text("已連上").wait_for(timeout=30_000)
    addr = pg.locator("ol.trysteps > li").first.locator("code").inner_text()
    rec["burnerAddress"] = addr
    pg.get_by_role("button", name="開案（伺服器代送交易）").click()
    pg.get_by_text("就差你").wait_for(timeout=180_000)
    pg.get_by_role("button", name="用錢包簽名並送出").click()
    pg.get_by_text("完成：").wait_for(timeout=180_000)
    time.sleep(3)
    rec["burnerPage"] = pg.locator("ol.trysteps > li").nth(3).inner_text()
    rec["burnerTxHashes"] = pg.evaluate("[...document.querySelectorAll('.txlist code')].map(x => x.textContent)")
    rec["burnerMobileOverflow"] = pg.evaluate("document.documentElement.scrollWidth > window.innerWidth")
    pg.screenshot(path=str(SHOTS / "4_一次性測試錢包_手機.png"), full_page=True)
    b.close()


if __name__ == "__main__":
    rec = {"base": BASE, "at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "note": "Playwright 注入的拋棄鑰錢包（仿 MetaMask）走「自己簽一次（真交易）」；交易打 ME 測試網 EVM（chain 400）。"}
    with sync_playwright() as p:
        try:
            flow_injected(p, rec)
            rec["injectedOk"] = True
            rec["burner"] = {}
            flow_burner(p, rec["burner"])
            rec["burnerOk"] = True
        finally:
            OUT.write_text(json.dumps(rec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print("本站自測位址清單：", selftest_addrs.update(), "個（web/public/self-test-addresses.json）")
    print(json.dumps({k: rec.get(k) for k in ("judgeAddress", "startSeconds", "signSeconds", "sharesAfterOnChain", "txHashes", "wrongSigner", "sameAddressAgain", "mobile390_overflow", "stats")}, ensure_ascii=False, indent=1))
    print("burner", rec.get("burner", {}).get("burnerAddress"), rec.get("burner", {}).get("burnerMobileOverflow"))
