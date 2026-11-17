# 本站自測位址清單：web/public/self-test-addresses.json（前端動態牆、「自己簽一次」計數用）與 proxy-vercel/lib/self-test-addresses.json（Vercel 後端 /api/try/stats 用，內容相同）。
# 這些是我們自己端到端測試用的拋棄式錢包（Playwright 注入的評審錢包、一次性錢包、生前設定測試錢包、換人簽測試錢包），
# 不是外部使用者。外部錢包真簽計數一律排除這些位址。只放公開位址，不放金鑰。
# 用法：
#   python web/test/selftest_addrs.py            從 spike/evm/out-testnet-*.json 自測紀錄重新蒐集並合併（既有條目保留，只追加）
#   e2e 腳本跑完呼叫 update()（e2e_try_wallet.py、e2e_full1117.py 已接上）
# 只取明確是「本站自測錢包」的欄位（judgeAddress、burnerAddress、plan.address、wrongSigner.signer），
# 不取 stats.recent 之類「當時鏈上看到的簽名人」欄位，以免把真正的外部使用者誤列成自測。
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EVM = ROOT / "spike/evm"
OUTS = [ROOT / "web/public/self-test-addresses.json", ROOT / "proxy-vercel/lib/self-test-addresses.json"]
NOTE = "本站自己端到端測試用的拋棄式錢包位址（不是外部使用者）。網站的「外部錢包」標記與真簽計數一律排除這些位址。只有公開位址，沒有金鑰。由 web/test/selftest_addrs.py 從 spike/evm/ 的自測紀錄產生，e2e 腳本每次跑完自動追加。"

# 沒有留在現行紀錄檔裡的自測位址（來源寫清楚，basis 分「實測」與「推論」）
EXTRA = [
    {"address": "0xc91786e6095a5d189047fe818e22afedf2ef99c2", "role": "評審錢包（Playwright 注入）", "date": "2026-11-12",
     "source": "spike/evm/out-testnet-evm-try-e2e.json 舊版（commit 78120ef，11/12 23:19 本機端到端）judgeAddress", "basis": "實測紀錄"},
    {"address": "0x0d3486228c886b58b666ffe6c60216ce51d26111", "role": "一次性錢包（站上產生）", "date": "2026-11-12",
     "source": "spike/evm/out-testnet-evm-try-e2e.json 舊版（commit 78120ef，11/12 23:19 本機端到端）burner.burnerAddress", "basis": "實測紀錄"},
    {"address": "0x76d6a044d43ec0868ef843fcf63c70b472e20f17", "role": "評審錢包（Playwright 注入）", "date": "2026-11-13",
     "source": "11/13 09:51（區塊 5,291,009）改由 Vercel 執行前的自測執行，該次腳本未存紀錄；之後 10:10 那次 out-testnet-evm-try-e2e.json 的 stats.recent 有記到它。網站 11/13 10:12 才公開這個功能",
     "basis": "推論"},
]


def _date(at):
    return str(at or "")[:10]


def collect():
    found = []

    def add(addr, role, date, source):
        if isinstance(addr, str) and addr.startswith("0x") and len(addr) == 42 and int(addr, 16) > 0xFFFF:
            found.append({"address": addr.lower(), "role": role, "date": date, "source": source, "basis": "實測紀錄"})

    for f in sorted(EVM.glob("out-testnet-*.json")):
        if not ("e2e" in f.name or "try" in f.name):
            continue
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(d, dict):
            continue
        name = f"spike/evm/{f.name}"
        at = _date(d.get("at"))
        add(d.get("judgeAddress"), "評審錢包（Playwright 注入）", at, f"{name} judgeAddress")
        add((d.get("burner") or {}).get("burnerAddress"), "一次性錢包（站上產生）", at, f"{name} burner.burnerAddress")
        add((d.get("plan") or {}).get("address"), "生前設定一次性測試錢包", at, f"{name} plan.address")
        add((d.get("wrongSigner") or {}).get("signer"), "換人簽測試錢包（應被拒）", at, f"{name} wrongSigner.signer")
    return found + EXTRA


def update(new=()):
    """合併既有清單＋重新蒐集＋new（[{address, role, date, source}]），只追加不刪；寫回兩份。回傳位址數。"""
    cur = []
    if OUTS[0].exists():
        cur = json.loads(OUTS[0].read_text(encoding="utf-8")).get("addresses", [])
    seen = {x["address"].lower() for x in cur}
    for x in [*collect(), *new]:
        a = x["address"].lower()
        if a not in seen:
            seen.add(a)
            cur.append({**x, "address": a, "basis": x.get("basis", "實測紀錄")})
    body = {"note": NOTE, "count": len(cur), "addresses": cur}
    text = json.dumps(body, ensure_ascii=False, indent=1) + "\n"
    for o in OUTS:
        o.write_text(text, encoding="utf-8", newline="\n")
    return len(cur)


if __name__ == "__main__":
    n = update()
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"self-test-addresses.json：{n} 個位址（寫入 {', '.join(str(o.relative_to(ROOT)) for o in OUTS)}）")
