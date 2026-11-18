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

// ---------------- 11/18 SEC-1：轉送密鑰（Vercel 入口 proxy-vercel/api/try/[action].js ＋ Pages 轉送 web/functions/api/try/[[path]].js）
const FAKE_SECRET = "fake-forward-secret-for-tests";
const statusReq = (headers = {}) => new Request("https://v.example/api/try/me-consent?status=1", { headers });
async function withEnv(k, v, fn) {
  const old = process.env[k];
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  try {
    return await fn();
  } finally {
    if (old === undefined) delete process.env[k];
    else process.env[k] = old;
  }
}

test("轉送密鑰：設了密鑰、標頭錯或沒帶 → 403 JSON（不含密鑰值）；唯讀端點也擋", async () => {
  const { GET, POST } = await import("../../proxy-vercel/api/try/[action].js");
  await withEnv("TRY_FORWARD_SECRET", FAKE_SECRET, async () => {
    for (const r of [await GET(statusReq()), await GET(statusReq({ "x-hearthround-forward": "wrong" })), await GET(new Request("https://v.example/api/try/info")), await POST(new Request("https://v.example/api/try/start", { method: "POST", body: "{}" }))]) {
      assert.equal(r.status, 403);
      const t = await r.text();
      assert.equal(JSON.parse(t).code, "FORBIDDEN");
      assert.ok(!t.includes(FAKE_SECRET));
    }
  });
});

test("轉送密鑰：標頭正確放行；沒設密鑰時照舊（不帶標頭也放行）", async () => {
  const { GET } = await import("../../proxy-vercel/api/try/[action].js");
  await withEnv("TRY_FORWARD_SECRET", FAKE_SECRET, async () => {
    const r = await GET(statusReq({ "x-hearthround-forward": FAKE_SECRET }));
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
  });
  await withEnv("TRY_FORWARD_SECRET", undefined, async () => {
    const r = await GET(statusReq());
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
  });
});

test("Pages 轉送：設了 TRY_FORWARD_SECRET 才加密鑰與 client-ip 標頭；沒設時送出的請求與改前相同", async () => {
  const { onRequest, forwardHeaders } = await import("../functions/api/try/[[path]].js");
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (seen.push({ url, init }), new Response('{"ok":true}', { status: 200 }));
  try {
    const mk = () => new Request("https://s.pages.dev/api/try/me-consent?status=1", { headers: { "cf-connecting-ip": "203.0.113.9" } });
    await onRequest({ request: mk(), env: { TRY_API: "https://v.example/" } });
    assert.equal(seen[0].url, "https://v.example/api/try/me-consent?status=1");
    assert.deepEqual(seen[0].init.headers, {}, "沒設密鑰：GET 不帶任何標頭（與改前相同）");
    await onRequest({ request: new Request("https://s.pages.dev/api/try/start", { method: "POST", body: "{}" }), env: { TRY_API: "https://v.example" } });
    assert.deepEqual(seen[1].init.headers, { "content-type": "application/json" }, "沒設密鑰：POST 只帶 content-type（與改前相同）");
    await onRequest({ request: mk(), env: { TRY_API: "https://v.example", TRY_FORWARD_SECRET: FAKE_SECRET } });
    assert.deepEqual(seen[2].init.headers, { "x-hearthround-forward": FAKE_SECRET, "x-hearthround-client-ip": "203.0.113.9" });
    assert.deepEqual(forwardHeaders(new Request("https://s/"), { TRY_FORWARD_SECRET: FAKE_SECRET }, true), { "content-type": "application/json", "x-hearthround-forward": FAKE_SECRET });
  } finally {
    globalThis.fetch = realFetch;
  }
});
