// 11/18 穩定度檢查補的保護：nonce 撞號重試、隨機起點認領、並行掃 log（封存段快取）、ME 錢包體驗每日上限計數。
import { test } from "node:test";
import assert from "node:assert/strict";
import { sendSeq, isNonceError, pickOrder, CLAIM_TRIES, loadConfig } from "../server/try.js";
import { scanLogs, clearScanCache } from "../server/try-quota.js";
import { countRecent, TRY_ME } from "../../proxy-vercel/lib/try-meconsent-core.js";
import { privateKeyToAccount } from "viem/accounts";

const noSleep = { sleep: async () => {} };

test("isNonceError：認得節點拒收撞號的訊息，一般 revert 不算", () => {
  assert.ok(isNonceError(new Error("invalid nonce; got 156, expected 157: invalid sequence")));
  assert.ok(isNonceError({ details: "tx already in mempool" }));
  assert.ok(isNonceError({ shortMessage: "replacement transaction underpriced" }));
  assert.ok(!isNonceError(new Error("execution reverted: WrongStatus()")));
  assert.ok(!isNonceError(new Error("fetch failed")));
});

test("sendSeq：撞號就重讀 pending nonce 重送同一筆，其餘照連號送", async () => {
  let pending = 10;
  const sent = [];
  let collided = false;
  const send = async (c, nonce) => {
    if (c.step === "b" && !collided) {
      collided = true;
      pending = 12; // 別的執行個體剛好也用了 11
      throw new Error("invalid nonce; got 11, expected 12");
    }
    sent.push([c.step, nonce]);
    return `0x${c.step}`;
  };
  const out = await sendSeq(async () => pending, [{ step: "a" }, { step: "b" }, { step: "c" }], send, "0xme", noSleep);
  assert.deepEqual(sent, [["a", 10], ["b", 12], ["c", 13]]);
  assert.deepEqual(out.map((x) => x.hash), ["0xa", "0xb", "0xc"]);
});

test("sendSeq：非撞號錯誤直接丟出；撞號超過重試次數也丟出", async () => {
  await assert.rejects(sendSeq(async () => 0, [{ step: "x" }], async () => { throw new Error("execution reverted"); }, "0x", noSleep), /reverted/);
  let n = 0;
  await assert.rejects(sendSeq(async () => 0, [{ step: "x" }], async () => { n++; throw new Error("invalid nonce"); }, "0x", { ...noSleep, retries: 2 }), /nonce/);
  assert.equal(n, 3);
});

test("pickOrder：從隨機位置開始的輪轉，每件剛好一次", () => {
  assert.deepEqual(pickOrder(5, () => 0.5), [2, 3, 4, 0, 1]);
  assert.deepEqual(pickOrder(3, () => 0.999999), [2, 0, 1]);
  assert.deepEqual(pickOrder(0), []);
  const o = pickOrder(52);
  assert.equal(new Set(o).size, 52);
  assert.ok(CLAIM_TRIES >= 2);
});

test("scanLogs：並行掃描、結果順序與依序掃描相同；封存段第二次不再查", async () => {
  clearScanCache();
  let calls = 0;
  let inflight = 0;
  let peak = 0;
  const pub = {
    getLogs: async ({ fromBlock, toBlock }) => {
      calls++;
      inflight++;
      peak = Math.max(peak, inflight);
      await new Promise((ok) => setTimeout(ok, 5));
      inflight--;
      return [{ from: fromBlock, to: toBlock }];
    },
  };
  const q = { address: "0xabc", event: { name: "E" } };
  const a = await scanLogs(pub, q, 0n, 99_999n, 10_000n);
  assert.equal(a.length, 10);
  assert.deepEqual(a.map((x) => x.from), [0n, 10_000n, 20_000n, 30_000n, 40_000n, 50_000n, 60_000n, 70_000n, 80_000n, 90_000n]);
  assert.ok(peak > 1 && peak <= 6, `並行數 ${peak}`);
  calls = 0;
  const b = await scanLogs(pub, q, 0n, 105_000n, 10_000n);
  // 第一次掃描時前 9 段已封存（終點比當時最新早 64 塊以上）；第 10 段當時還沒封存、第 11 段是新的 → 只查 2 段
  assert.equal(calls, 2);
  assert.equal(b.length, 11);
  clearScanCache();
});

test("ME 錢包體驗：24 小時內開案數只算視窗內；補手續費降到 0.002 MEC、每日上限有設", () => {
  const now = Date.parse("2026-11-18T12:00:00Z");
  const txs = [{ timestamp: "2026-11-18T11:00:00Z" }, { timestamp: "2026-11-17T12:30:00Z" }, { timestamp: "2026-11-17T11:59:00Z" }, { timestamp: "bad" }, {}];
  assert.equal(countRecent(txs, now), 2);
  assert.equal(countRecent(undefined, now), 0);
  assert.equal(TRY_ME.gasGrant, "200000");
  assert.ok(TRY_ME.dailyOpens > 0 && TRY_ME.dailyOpens <= 20);
});

test("預設額度：開案每日 20、faucet 每日 40、faucet 停止線 0.1 MEC 高於開案停止線", () => {
  const k = "0x" + "11".repeat(32);
  // 只看設定值：用假的案件池讓 loadConfig 過金鑰比對
  const a = privateKeyToAccount(k).address;
  const cfg = loadConfig({ TRY_RELAY_KEY: k, TRY_OP_KEY: k, TRY_AP_KEY: k, TRY_HEIR_SEED: k }, { cases: [{}], relay: a, operator: a, approver: a });
  assert.equal(cfg.dailyLimit, 20);
  assert.equal(cfg.faucetDaily, 40);
  assert.ok(cfg.faucetFloor > cfg.minRelay);
});
