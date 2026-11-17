// 11/17 完整版：每日額度改用鏈上事件數（跨執行個體）、整份遺產／動態／交易查詢的讀鏈邏輯、getLogs 範圍上限。
// 第一組不連網（假 pub／假 rpc）；最後一組連 ME 測試網，連不上就略過（只讀）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { sha256, toHex, encodeAbiParameters, pad, keccak256, toBytes } from "viem";
import { windowRange, logsIn, chainUsed, usedOf, clearQuotaCache, LOG_SPAN } from "../server/try-quota.js";
import { logsAllowed, LOG_RANGE_MAX } from "../server/proxy.js";
import { readFeed, lookupTx, didHint, decodeLog, describe, FEED_SPAN, readEstateF } from "../src/estateLib.ts";

const estate = JSON.parse(readFileSync(new URL("../public/estate.json", import.meta.url), "utf8"));
const ZERO = "0x0000000000000000000000000000000000000000";

/** 假 pub：區塊 0～latest，每塊 5 秒；getLogs 回傳預先放好的事件（依區塊篩選），並記錄每次查的範圍 */
function fakePub({ latest = 100_000n, logs = [], fail = false } = {}) {
  const calls = [];
  return {
    calls,
    getBlockNumber: async () => {
      if (fail) throw new Error("node down");
      return latest;
    },
    getBlock: async ({ blockNumber }) => ({ timestamp: blockNumber * 5n }),
    getLogs: async ({ address, args, fromBlock, toBlock }) => {
      calls.push({ address, fromBlock, toBlock });
      return logs.filter((l) => l.blockNumber >= fromBlock && l.blockNumber <= toBlock && (!l.address || l.address === address) && (!args?.from || l.args.from === args.from));
    },
  };
}

test("24 小時視窗：每塊 5 秒 → 約 18,144 塊（多算 5%），getLogs 每段 ≤ 9,999 塊、不重疊、不漏", async () => {
  clearQuotaCache();
  const pub = fakePub();
  const w = await windowRange(pub);
  assert.equal(w.to, 100_000n);
  assert.equal(w.to - w.from, 18_144n);
  await logsIn(pub, { address: "0x1" }, w.from, w.to);
  assert.ok(pub.calls.length >= 2);
  for (const c of pub.calls) assert.ok(c.toBlock - c.fromBlock <= BigInt(LOG_SPAN), "每段不超過節點上限");
  for (let i = 1; i < pub.calls.length; i++) assert.equal(pub.calls[i].fromBlock, pub.calls[i - 1].toBlock + 1n, "相鄰不重疊不漏");
  assert.equal(pub.calls.at(-1).toBlock, w.to);
});

test("自己簽一次：只數體驗案件池的 PlanSubmitted；24 小時前的不算", async () => {
  clearQuotaCache();
  const logs = [
    { blockNumber: 99_000n, args: { caseId: 19n } },
    { blockNumber: 99_500n, args: { caseId: 56n } },
    { blockNumber: 99_600n, args: { caseId: 4n } }, // 不是體驗案件（常駐案件）
    { blockNumber: 10n, args: { caseId: 20n } }, // 太舊
  ];
  const r = await chainUsed(fakePub({ logs }), "start", { module: "0xm", caseIds: ["19", "20", "56"] });
  assert.equal(r.used, 2);
});

test("ME ID 寫入：只數 relayer＝tryRelay 的事件；同一個 ME ID 24 小時內寫過＝didUsed", async () => {
  clearQuotaCache();
  const relay = "0xA9e655F12EB14bF3c116DE05cec04c1E13280399";
  const logs = [
    { blockNumber: 99_000n, args: { did: "0xaa", relayer: relay.toLowerCase() } },
    { blockNumber: 99_100n, args: { did: "0xbb", relayer: "0x00000000000000000000000000000000000000or" } }, // oracle 寫的不算
  ];
  const a = await chainUsed(fakePub({ logs }), "meid", { registry: "0xr", relayer: relay, didHash: "0xAA" });
  assert.equal(a.used, 1);
  assert.equal(a.didUsed, true);
  const b = await chainUsed(fakePub({ logs }), "meid", { registry: "0xr", relayer: relay, didHash: "0xbb" });
  assert.equal(b.didUsed, false, "oracle 寫的不算本站寫過");
});

test("領示範資產：數 dART 從零位址鑄出的 Transfer", async () => {
  clearQuotaCache();
  const logs = [
    { blockNumber: 99_000n, args: { from: ZERO, to: "0x1", id: 1n } },
    { blockNumber: 99_001n, args: { from: "0x1", to: "0x2", id: 1n } }, // 轉手不算（假 pub 以 args.from 篩）
  ];
  assert.equal((await chainUsed(fakePub({ logs }), "faucet", { dart: "0xd" })).used, 1);
});

test("已用量＝max(鏈上, 本機記憶體)；讀不到鏈退回記憶體並標 memory（換執行個體＝記憶體歸零，仍以鏈上為準）", async () => {
  clearQuotaCache();
  const store = { m: new Map(), get: async (k) => store.m.get(k) ?? null, put: async (k, v) => void store.m.set(k, String(v)) };
  const logs = [1, 2, 3].map((i) => ({ blockNumber: 99_000n + BigInt(i), args: { caseId: 19n } }));
  const fresh = await usedOf({ pub: fakePub({ logs }), store, key: "day:x" }, "start", { module: "0xm", caseIds: ["19"] });
  assert.deepEqual([fresh.used, fresh.chain, fresh.mem, fresh.source], [3, 3, 0, "chain"]);
  await store.put("day:x", 5);
  clearQuotaCache();
  const more = await usedOf({ pub: fakePub({ logs }), store, key: "day:x" }, "start", { module: "0xm", caseIds: ["19"] });
  assert.equal(more.used, 5, "剛送出、還沒上鏈的那幾筆用記憶體補");
  const down = await usedOf({ pub: fakePub({ fail: true }), store, key: "day:x" }, "start", { module: "0xm", caseIds: ["19"] });
  assert.deepEqual([down.used, down.source], [5, "memory"]);
});

test("代理的 eth_getLogs 範圍上限＝節點上限 10,000；動態牆每段 ≤ 9,999", () => {
  const f = (from, to) => ({ method: "eth_getLogs", params: [{ address: "0x" + "1".repeat(40), fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) }] });
  assert.equal(LOG_RANGE_MAX, 10_000);
  assert.equal(logsAllowed(f(100, 100 + 10_000)), true);
  assert.equal(logsAllowed(f(100, 100 + 10_001)), false);
  assert.ok(FEED_SPAN < 10_000);
});

test("動態牆：每次 eth_getLogs 只查模組＋金庫、範圍 ≤ 9,999；不夠 10 筆往前一段、最多 4 次；沒參數錢包的事件讀交易送件人", async () => {
  const seen = [];
  const topic = keccak256(toBytes("PlanSubmitted(uint256,bytes32,uint256)"));
  const rpc = async (m, p) => {
    if (m === "eth_blockNumber") return "0x" + (5_400_000).toString(16);
    if (m === "eth_getLogs") {
      seen.push(p[0]);
      return [{ address: estate.module, topics: [topic, pad(toHex(56))], data: encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [pad("0x01"), 3n]), blockNumber: p[0].toBlock, transactionHash: "0x" + "ab".repeat(32), logIndex: "0x0" }];
    }
    if (m === "eth_getTransactionByHash") return { from: "0x83D99Ed1CBD5522FCB7692210ed20A2c98AFD745" };
    throw new Error("unexpected " + m);
  };
  const f = await readFeed(rpc, estate, 10, 4);
  assert.equal(seen.length, 4);
  for (const q of seen) {
    assert.deepEqual(q.address, [estate.module, estate.vault]);
    assert.ok(Number(q.toBlock) - Number(q.fromBlock) <= 9_999);
  }
  assert.equal(f.events[0].name, "PlanSubmitted");
  assert.equal(describe(f.events[0], estate), "經辦送件（案號 56）");
  assert.equal(f.events[0].sender, "0x83D99Ed1CBD5522FCB7692210ed20A2c98AFD745");
});

test("交易查詢：雜湊格式錯直接拒絕；查無回 null；成功時解碼事件", async () => {
  await assert.rejects(lookupTx(async () => null, "0x1234"), /格式/);
  assert.equal(await lookupTx(async () => null, "0x" + "0".repeat(64)), null);
  const topic = keccak256(toBytes("PlanSubmitted(uint256,bytes32,uint256)"));
  const rpc = async (m) => {
    if (m === "eth_getTransactionReceipt") return { blockNumber: "0x10", status: "0x1", gasUsed: "0x5208", logs: [{ address: estate.module, topics: [topic, pad(toHex(7))], data: encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [pad("0x01"), 3n]), blockNumber: "0x10", transactionHash: "0x" + "cd".repeat(32), logIndex: "0x0" }] };
    if (m === "eth_getTransactionByHash") return { from: "0x1111111111111111111111111111111111111111", to: estate.module, value: "0x0", blockNumber: "0x10" };
    if (m === "eth_getBlockByNumber") return { timestamp: "0x6afbd075" };
  };
  const r = await lookupTx(rpc, "0x" + "cd".repeat(32), estate);
  assert.equal(r.ok, true);
  assert.equal(r.block, 16);
  assert.equal(r.events[0].name, "PlanSubmitted");
  assert.equal(String(r.events[0].args.caseId), "7");
});

test("M3：繼承人 ME ID 雜湊＝sha256(\"did:me:<號碼>\")（和正式註冊表、引擎 didRef 同一個算法）", () => {
  assert.equal(didHint("1788228745704"), sha256(toHex("did:me:1788228745704")));
  assert.equal(didHint(" 1788228745704 "), didHint("1788228745704"));
});

test("estate.json 不含金鑰、不含隊員本人位址；整份遺產常駐案件 F 是模組案號 49", () => {
  const raw = readFileSync(new URL("../public/estate.json", import.meta.url), "utf8");
  assert.doesNotMatch(raw, /privateKey|mnemonic|"(key|secret|seed)"\s*:/i);
  // 隊員本人位址不寫在程式碼裡：有 .secrets/owner-address.txt（不進版控）才檢查
  const ownerFile = new URL("../../.secrets/owner-address.txt", import.meta.url);
  if (existsSync(ownerFile)) for (const a of readFileSync(ownerFile, "utf8").split(/\s+/).filter((x) => /^0x[0-9a-fA-F]{40}$/.test(x))) assert.ok(!raw.toLowerCase().includes(a.toLowerCase()), "estate.json 不能有隊員本人位址");
  assert.equal(estate.F.caseId, "49");
});

test("連測試網：整份遺產案件 F 即時讀回停在 2/3、金庫鎖定（連不上就略過；只讀）", { timeout: 60_000 }, async (t) => {
  const url = process.env.EVM_RPC || "http://118.175.0.249:8545";
  const rpc = async (method, params) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  try {
    await rpc("eth_chainId", []);
  } catch {
    t.skip("連不上 ME 測試網");
    return;
  }
  const v = await readEstateF(rpc, estate);
  assert.equal(v.live, true);
  assert.equal(v.moduleConsents, 2);
  assert.equal(v.heirs, 3);
  assert.equal(v.locked, true);
  assert.equal(v.sharesInModule, 9000n);
  const f = await readFeed(rpc, estate, 5, 2);
  assert.ok(f.scanned[1] - f.scanned[0] <= 9_999 * 2 + 1);
  for (const e of f.events) assert.ok(e.name && e.tx.startsWith("0x"));
  void decodeLog;
});
