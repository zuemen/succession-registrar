# 並發實測（11/18 穩定度檢查）：N 個新的拋棄式錢包「同時」打 /api/try/start，看會不會撞同一件案件或撞 nonce；
# 成功開到的案件接著各自簽名（/api/try/sign）走完，不留下卡在 2/3 的案件。
# 會用掉體驗案件池 N 件。拋棄鑰只在記憶體；輸出只有公開位址、案號、交易雜湊，跑完把位址追加進自測清單（外部計數排除）。
# 用法：python web/test/concurrency_try.py <BASE> <N> <tag> [faucet 並發數 K]
#   K>0：同時再打 K 個 /api/try/faucet（新位址；與開案共用出資鑰 tryRelay，用來實測跨執行個體 nonce 撞號；不用體驗池）
import json, sys, time, threading, urllib.request, urllib.error
from pathlib import Path
from eth_account import Account
from eth_account.messages import encode_typed_data
sys.path.insert(0, str(Path(__file__).resolve().parent))
import selftest_addrs  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BASE, N, TAG = sys.argv[1].rstrip("/"), int(sys.argv[2]), sys.argv[3]
K = int(sys.argv[4]) if len(sys.argv) > 4 else 0
assert 1 <= N <= 3, "最多 3 件"
OUT = ROOT / f"spike/evm/out-testnet-concurrency-{TAG}.json"


def post(path, body, timeout=120):
    req = urllib.request.Request(f"{BASE}/api/try/{path}", data=json.dumps(body).encode(), headers={"content-type": "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) hearthround-selftest"}, method="POST")
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.load(r), round(time.time() - t0, 1)
    except urllib.error.HTTPError as e:
        try:
            j = json.load(e)
        except Exception:
            j = {"raw": "non-json"}
        return e.code, j, round(time.time() - t0, 1)
    except Exception as e:
        return 0, {"error": str(e)[:200]}, round(time.time() - t0, 1)


accts = [Account.create() for _ in range(N)]
faucets = [Account.create() for _ in range(K)]
res = [None] * N
fres = [None] * K
barrier = threading.Barrier(N + K)


def run(i):
    barrier.wait()
    res[i] = post("start", {"address": accts[i].address, "chainId": 400})


def runf(i):
    barrier.wait()
    fres[i] = post("faucet", {"address": faucets[i].address, "chainId": 400})


ts = [threading.Thread(target=run, args=(i,)) for i in range(N)] + [threading.Thread(target=runf, args=(i,)) for i in range(K)]
t0 = time.time()
[t.start() for t in ts]
[t.join() for t in ts]
out = {"base": BASE, "tag": TAG, "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "n": N, "start": [], "sign": []}
for i, (st, j, dt) in enumerate(res):
    row = {"address": accts[i].address.lower(), "status": st, "ok": j.get("ok"), "code": j.get("code"), "error": j.get("error"), "caseId": j.get("caseId"), "resumed": j.get("resumed"), "sec": dt,
           "txs": [t.get("hash") for t in (j.get("txs") or [])]}
    out["start"].append(row)
    print("start", json.dumps(row, ensure_ascii=False), flush=True)
out["faucet"] = []
for i, (st, j, dt) in enumerate(fres):
    row = {"address": faucets[i].address.lower(), "status": st, "ok": j.get("ok"), "code": j.get("code"), "error": j.get("error"), "sec": dt, "txs": [t.get("hash") for t in (j.get("txs") or [])]}
    out["faucet"].append(row)
    print("faucet", json.dumps(row, ensure_ascii=False), flush=True)
cases = [r["caseId"] for r in out["start"] if r["ok"]]
out["sameCase"] = len(cases) != len(set(cases))
# 簽名走完（依序）
for i, (st, j, dt) in enumerate(res):
    if not j.get("ok"):
        continue
    td = j.get("typedData")
    sig = "0x" + accts[i].sign_message(encode_typed_data(full_message=td)).signature.hex().removeprefix("0x")
    s2, j2, d2 = post("sign", {"caseId": j["caseId"], "signature": sig})
    row = {"address": accts[i].address.lower(), "caseId": j["caseId"], "status": s2, "ok": j2.get("ok"), "code": j2.get("code"), "error": j2.get("error"), "sec": d2, "shares": j2.get("shares") or j2.get("balance")}
    out["sign"].append(row)
    print("sign", json.dumps(row, ensure_ascii=False), flush=True)
OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
n = selftest_addrs.update([{"address": a.address, "role": "並發測試錢包（11/18 穩定度檢查）", "date": time.strftime("%Y-%m-%d"), "source": f"spike/evm/{OUT.name}"} for a in accts] + [{"address": a.address, "role": "並發測試錢包 faucet（11/18 穩定度檢查）", "date": time.strftime("%Y-%m-%d"), "source": f"spike/evm/{OUT.name}"} for a in faucets])
print("自測清單位址數", n, "輸出", OUT)
