// ME 原生路線（Meta Earth Wallet 擴充＋heir-consent CosmWasm）的單元測試（不連網）：
// 用假的 window.meWallet 檢查偵測、連線、送出的參數格式（照擴充 v3.5.10 原始碼的欄位白名單）、錯誤白話，以及前後端常數一致。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ME_CONSENT, ME_WALLET_STORE_URL, getMeWallet, waitForMeWallet, addressesOf, meConnect, meSignConsent, contractExecutionParams, MeWalletError,
} from "../src/meWalletLib.ts";
import * as core from "../../proxy-vercel/lib/try-meconsent-core.js";

const ADDR = "me1ctjatt6zs59rgcwj2n49f95lkyr6f29x4pa0mq"; // spike 的拋棄式 heir3（測試網實測位址）
const ADDR2 = "me1nz76nycxk9tfffhw9qh8z3ce60eqtv0u6e6ujx";
const PH = "d2dd9b12cccb4b901b1e2a1148fb946f0fd10ee3093db88417c2b9cd3ab75f7e";

function fakeWallet(over = {}) {
  const calls = [];
  const w = {
    calls,
    connect: async (p) => (calls.push(["connect", p]), { status: "success", addressList: [ADDR2, ADDR] }),
    getAccount: async (p) => (calls.push(["getAccount", p]), { status: "success", addressList: [{ address: ADDR, accountName: "A", isActive: true, avatar: 1, accountIndex: 0, type: "mnemonic" }, { address: ADDR2, accountName: "B", isActive: false, avatar: 2, accountIndex: 1, type: "mnemonic" }] }),
    requestTransaction: async (p) => (calls.push(["requestTransaction", p]), { txHash: "089b06586aaaa64d680855ea7c8607ae65e4f289125b659236e6e71b9a42c617" }),
    on() {},
    ...over,
  };
  return w;
}

test("偵測：沒有 window.meWallet → null；介面不完整也算沒有；有就回傳", async () => {
  assert.equal(getMeWallet({}), null);
  assert.equal(getMeWallet({ meWallet: { connect() {} } }), null);
  const w = fakeWallet();
  assert.equal(getMeWallet({ meWallet: w }), w);
  // 注入腳本晚到：等待期間出現也抓得到
  const host = {};
  setTimeout(() => (host.meWallet = w), 30);
  assert.equal(await waitForMeWallet(500, host, 10), w);
  assert.equal(await waitForMeWallet(40, {}, 10), null);
});

test("連線：參數是 JSON 字串；使用中的位址排第一", async () => {
  const w = fakeWallet();
  const list = await meConnect(w);
  assert.deepEqual(list, [ADDR, ADDR2]);
  assert.equal(typeof w.calls[0][1], "string");
  assert.deepEqual(JSON.parse(w.calls[0][1]), { appName: "圍爐 Hearthround" });
  assert.deepEqual(JSON.parse(w.calls[1][1]), { address: ADDR2 });
  assert.deepEqual(addressesOf({ addressList: ["0xabc", "me1bad", ADDR] }), [ADDR]);
});

test("連線被拒 → MeWalletError，cancelled＝true，訊息是白話", async () => {
  const w = fakeWallet({ connect: async () => ({ status: "error", code: "AUTH_USER_REJECTED", message: "User rejected the authorization request." }) });
  await assert.rejects(meConnect(w), (e) => e instanceof MeWalletError && e.cancelled && /拒絕/.test(e.message));
  const w2 = fakeWallet({ connect: async () => ({ status: "error", message: "cancelled" }) });
  await assert.rejects(meConnect(w2), (e) => e.code === "CANCELLED" && e.cancelled);
});

test("簽同意：送 ContractExecution，msg 是 JSON 字串、欄位只用擴充白名單裡的", async () => {
  const w = fakeWallet();
  const h = await meSignConsent(w, { address: ADDR, caseId: "try-x", planHash: PH });
  assert.equal(h, "089B06586AAAA64D680855EA7C8607AE65E4F289125B659236E6E71B9A42C617");
  const [kind, p] = w.calls.at(-1);
  assert.equal(kind, "requestTransaction");
  assert.equal(typeof p, "string");
  const o = JSON.parse(p);
  const allowed = ["transactionType", "initiatingAddress", "contractAddress", "msg", "funds", "memo"]; // background.js 的 [ContractExecution] 欄位
  for (const k of Object.keys(o)) assert.ok(allowed.includes(k), `多出欄位 ${k}`);
  assert.equal(o.transactionType, "ContractExecution");
  assert.equal(o.initiatingAddress, ADDR);
  assert.equal(o.contractAddress, ME_CONSENT.contract);
  assert.equal(typeof o.msg, "string");
  assert.deepEqual(JSON.parse(o.msg), { consent: { case_id: "try-x", plan_hash: PH } });
  assert.equal(o.funds, undefined, "同意不附帶資產");
});

test("簽署被拒、手續費試算失敗、沒有 txHash → 各自白話錯誤", async () => {
  const rej = fakeWallet({ requestTransaction: async () => ({ status: "error", code: "TX_USER_REJECTED", message: "x" }) });
  await assert.rejects(meSignConsent(rej, { address: ADDR, caseId: "c", planHash: PH }), (e) => e.cancelled && /沒有送出/.test(e.message));
  const gas = fakeWallet({ requestTransaction: async () => ({ status: "error", code: "TX_GAS_ESTIMATE_FAILED", message: "x" }) });
  await assert.rejects(meSignConsent(gas, { address: ADDR, caseId: "c", planHash: PH }), (e) => !e.cancelled && /Testnet/.test(e.message));
  const empty = fakeWallet({ requestTransaction: async () => ({}) });
  await assert.rejects(meSignConsent(empty, { address: ADDR, caseId: "c", planHash: PH }), (e) => e.code === "TX_RESULT_INVALID");
});

test("funds 也要是 JSON 字串（擴充用 typeof === 'string' 檢查）", () => {
  const o = JSON.parse(contractExecutionParams({ initiatingAddress: ADDR, contractAddress: ME_CONSENT.contract, msg: { a: 1 }, funds: [{ denom: "umec", amount: 5 }] }));
  assert.equal(typeof o.funds, "string");
  assert.deepEqual(JSON.parse(o.funds), [{ denom: "umec", amount: "5" }]);
});

test("前端與後端（proxy-vercel/lib/try-meconsent-core.js）的合約常數與參數組法一致", () => {
  assert.deepEqual({ ...ME_CONSENT }, { ...core.ME_CONSENT });
  const a = contractExecutionParams({ initiatingAddress: ADDR, contractAddress: ME_CONSENT.contract, msg: core.consentMsg("c", PH), memo: "Hearthround consent" });
  const b = core.contractExecutionParams({ initiatingAddress: ADDR, contractAddress: ME_CONSENT.contract, msg: core.consentMsg("c", PH), memo: "Hearthround consent" });
  assert.equal(a, b);
  assert.match(ME_WALLET_STORE_URL, /^https:\/\/chromewebstore\.google\.com\/detail\/meta-earth-wallet\/baokghoddjopfpobfonciijjedpfbnfc$/);
});

test("後端純函式：me1 位址 bech32 驗證、案號、方案、可接續案件", () => {
  assert.ok(core.isMeAddress(ADDR));
  assert.ok(core.isMeAddress(ME_CONSENT.contract, { bytes: 32 }));
  assert.ok(!core.isMeAddress(ME_CONSENT.contract), "合約位址不是帳戶位址");
  assert.ok(!core.isMeAddress(ADDR.slice(0, -1) + (ADDR.endsWith("q") ? "p" : "q")), "校驗碼錯");
  assert.ok(!core.isMeAddress(ADDR.toUpperCase()));
  assert.ok(!core.isMeAddress("0x7F1003bC0000000000000000000000000000000"));
  assert.equal(core.tryCaseId(ADDR, 1763366400000), `try-${ADDR.slice(-8)}-${(1763366400).toString(36)}`);
  assert.match(core.tryCaseId(ADDR, Date.now()), /^try-[0-9a-z]{8}-[0-9a-z]+$/);
  const plan = core.tryPlan(ADDR, "me1a", "me1b");
  assert.deepEqual(plan.heirs, ["me1a", "me1b", ADDR]);
  assert.equal(plan.shares_bps.reduce((s, x) => s + x, 0), 10000);
  const v = (id, status, consented) => ({ case_id: id, status, heirs: [{ address: ADDR, consented }] });
  assert.equal(core.pickResumable([v("try-a", "released", true), v("other", "open", false), v("try-b", "open", false)], ADDR).case_id, "try-b");
  assert.equal(core.pickResumable([v("try-a", "open", true)], ADDR), null);
});

test("me-consent GET ?status=1：沒設金鑰回 configured:false（前端據此顯示「體驗服務尚未開放」），不連鏈、不回任何金鑰", async () => {
  const { handleMeConsent } = await import("../../proxy-vercel/lib/try-meconsent.js");
  const off = await (await handleMeConsent(new Request("http://x/api/try/me-consent?status=1"), {})).json();
  assert.equal(off.ok, true);
  assert.equal(off.configured, false);
  const fake = "test test test test test test test test test test test junk";
  const onRes = await handleMeConsent(new Request("http://x/api/try/me-consent?status=1"), { TRY_ME_MNEMONIC: fake });
  const text = await onRes.text();
  assert.equal(JSON.parse(text).configured, true);
  assert.ok(!text.includes("junk"), "回應不可含助記詞");
});
