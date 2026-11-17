// 「自己簽一次（真交易）」API 測試：node --test test/try.test.mjs
// 第一組不連網（驗證與拒絕路徑在碰鏈之前就擋下）；第二組對照第 5b 輪鏈上紀錄驗算 planHash 與 EIP-712 摘要；
// 第三組連 ME 測試網讀計數（需要 heirscan/.secrets/try-keys.json，沒有或連不上就略過；只讀，不送交易）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { hashTypedData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { handleTry, dayKey, statsTry } from "../server/try.js";
import { planHashOf, walletTypedData, tryKey, TRY_BPS } from "../server/try-derive.js";

const url = (p) => new URL(`../${p}`, import.meta.url);
const realPool = JSON.parse(readFileSync(url("server/try-pool.json"), "utf8"));

// 假設定：隨機鑰＋對應的假案件清單，RPC 指向不存在的位址（任何碰鏈的請求都會失敗，所以測得出「碰鏈之前就擋」）
const k = { relay: generatePrivateKey(), op: generatePrivateKey(), ap: generatePrivateKey(), seed: generatePrivateKey() };
const fakePool = {
  ...realPool,
  relay: privateKeyToAccount(k.relay).address,
  operator: privateKeyToAccount(k.op).address,
  approver: privateKeyToAccount(k.ap).address,
};
const env = { TRY_RELAY_KEY: k.relay, TRY_OP_KEY: k.op, TRY_AP_KEY: k.ap, TRY_HEIR_SEED: k.seed, TRY_RPC: "http://127.0.0.1:9", TRY_DEADLINE_MS: "3000" };
const memStore = () => {
  const m = new Map();
  return { get: async (x) => m.get(x) ?? null, put: async (x, v) => void m.set(x, String(v)), kind: "memory" };
};
const call = async (path, body, e = env, pool = fakePool, method) => {
  const r = await handleTry(
    new Request(`https://x.example/api/try/${path}`, { method: method ?? (body === undefined ? "GET" : "POST"), body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }),
    e,
    { pool, store: memStore() },
  );
  return { status: r.status, body: await r.json() };
};

test("沒設金鑰就關閉（503，只說缺哪個名稱，不洩漏值）", async () => {
  const r = await call("start", { address: "0x" + "1".repeat(40) }, {});
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "NOT_CONFIGURED");
  assert.match(r.body.error, /TRY_RELAY_KEY/);
});
test("金鑰和案件清單對不上就關閉", async () => {
  const r = await call("start", { address: "0x" + "1".repeat(40) }, env, realPool);
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "KEY_MISMATCH");
  assert.ok(!JSON.stringify(r.body).includes(k.relay.slice(2)), "回應不含金鑰");
});
test("碰鏈之前就擋：位址格式、伺服器自己的位址、錯的鏈、簽章格式、非體驗案號、方法與路徑", async () => {
  assert.equal((await call("start", { address: "0x1234" })).body.code, "BAD_ADDRESS");
  assert.equal((await call("start", { address: fakePool.relay })).body.code, "BAD_ADDRESS");
  assert.equal((await call("start", { address: "0x" + "1".repeat(40), chainId: 1 })).body.code, "WRONG_CHAIN");
  assert.equal((await call("sign", { caseId: realPool.cases[0].caseId, signature: "0x12" })).body.code, "BAD_SIGNATURE");
  assert.equal((await call("sign", { caseId: "1", signature: "0x" + "a".repeat(130) })).body.code, "BAD_CASE");
  assert.equal((await call("start", "not json")).body.code, "BAD_JSON");
  assert.equal((await call("start", [1, 2])).body.code, "BAD_JSON");
  assert.equal((await call("start", { address: "x".repeat(3000) })).status, 413);
  assert.equal((await call("nope", {})).status, 404);
  assert.equal((await call("start", undefined)).status, 405);
});
test("碰得到鏈的請求在節點連不上時回 502（不給假結果）", async () => {
  const r = await call("start", { address: "0x" + "1".repeat(40), chainId: 400 });
  assert.equal(r.status, 502);
  assert.equal(r.body.ok, false);
});
test("每日計數用台灣日期", () => {
  assert.equal(dayKey(Date.UTC(2026, 10, 12, 16, 30)), "day:2026-11-13");
  assert.equal(dayKey(Date.UTC(2026, 10, 12, 15, 59)), "day:2026-11-12");
});
test("體驗案件清單只有公開資料（沒有私鑰欄位）", () => {
  const s = JSON.stringify(realPool);
  assert.ok(!/privateKey|heirSeed|mnemonic/i.test(s));
  for (const c of realPool.cases) assert.equal(c.heirRefs.length, 3);
});

test("planHash 與 EIP-712 摘要和第 5b 輪鏈上紀錄一致（常駐案件 P）", () => {
  const out = JSON.parse(readFileSync(url("../spike/evm/out-testnet-evm-v5b-standing.json"), "utf8"));
  const P = out.cases.P;
  const ref = (d) => "0x" + createHash("sha256").update(d, "utf8").digest("hex");
  const heirRefs = P.dids.heirs.map(ref);
  const ph = planHashOf(heirRefs, TRY_BPS, P.addresses.heirs);
  assert.equal(ph, P.planHash);
  const td = walletTypedData(out.contracts.module, { caseId: BigInt(P.caseId), token: P.token, deceasedDid: ref(P.dids.deceased), heirDid: heirRefs[0], planHash: ph, proposalNonce: P.proposalNonce });
  const { EIP712Domain: _d, ...types } = td.types;
  assert.equal(hashTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message }), P.consents.heir1.digest);
});
test("繼承人測試鑰由種子推導、固定可重現；種子格式錯就拒絕", () => {
  const s = "0x" + "ab".repeat(32);
  assert.equal(tryKey(s, 3, 1), tryKey(s, 3, 1));
  assert.notEqual(tryKey(s, 3, 1), tryKey(s, 3, 2));
  assert.throws(() => tryKey("0x12", 0, 1));
});

test("外部錢包真簽計數排除本站自測錢包（self-test-addresses.json），另計在 selfTest", async () => {
  const selfList = JSON.parse(readFileSync(url("public/self-test-addresses.json"), "utf8"));
  assert.ok(selfList.addresses.length > 0 && selfList.addresses.every((x) => /^0x[0-9a-f]{40}$/.test(x.address) && x.source && x.date));
  assert.ok(!JSON.stringify(selfList).match(/0x[0-9a-fA-F]{64}/), "清單不可含金鑰");
  const mineAddr = selfList.addresses[0].address;
  const outsider = "0x" + "ab".repeat(20);
  const caseId = BigInt(realPool.cases[0].caseId);
  const logs = [mineAddr, mineAddr, outsider, realPool.relay].map((signer, i) => ({ args: { caseId, signer }, transactionHash: "0x" + String(i).repeat(64), blockNumber: BigInt(realPool.fromBlock) + 1n }));
  const pub = { getBlockNumber: async () => BigInt(realPool.fromBlock) + 5n, getLogs: async () => logs };
  const ctx = { pool: realPool, pub, selfTest: new Set(selfList.addresses.map((x) => x.address)) };
  const r = await statsTry(ctx, 1); // now=1：快取時間戳很舊，後面連網測試會重讀
  assert.equal(r.signatures, 1);
  assert.equal(r.addresses, 1);
  assert.deepEqual(r.selfTest, { signatures: 2, addresses: 1, listed: selfList.addresses.length });
  assert.ok(r.recent.every((x) => x.signer === outsider));
});

const KEYS = url("../.secrets/try-keys.json");
test("連測試網：外部錢包真簽計數從鏈上事件讀回（沒有金鑰檔或連不上就略過）", async (t) => {
  if (!existsSync(KEYS)) return t.skip("沒有 .secrets/try-keys.json");
  const kk = JSON.parse(readFileSync(KEYS, "utf8"));
  const e = { TRY_RELAY_KEY: kk.tryRelay.privateKey, TRY_OP_KEY: kk.tryOp.privateKey, TRY_AP_KEY: kk.tryAp.privateKey, TRY_HEIR_SEED: kk.heirSeed.privateKey, TRY_RPC: "http://118.175.0.249:8545" };
  const r = await call("stats", undefined, e, realPool);
  if (r.status === 502) return t.skip("測試網連不上");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(Number.isInteger(r.body.signatures) && Number.isInteger(r.body.addresses));
  assert.ok(r.body.addresses <= r.body.signatures);
  const info = await call("info", undefined, e, realPool);
  assert.equal(info.body.chainId, 400);
  assert.equal(info.body.token, realPool.token);
  assert.equal(info.body.ok, true, "前端 api() 要 ok:true 才收（11/17 修：原本少了，體驗名額與 readBack 讀不到）");
  assert.ok(Number.isInteger(info.body.poolLeft) && info.body.poolLeft <= info.body.poolSize, "體驗名額：剩餘件數由鏈上 caseStatus 讀回");
  assert.equal(info.body.counter, "chain", "每日額度以鏈上事件數計");
});
