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

// ---------------- 11/18 SEC-2／SEC-4：me-consent 接續補簽、只認自家案件、序號撞號重試（假 client，不連鏈）
const OPENER = "me1opener", SIM_A = "me1sima", SIM_B = "me1simb", OTHER = "me1someoneelse";
const FAKE_ENV = { TRY_ME_MNEMONIC: "fake words only for tests", TRY_ME_REST: "http://rest.invalid" };

/** 記憶體裡的 heir-consent：只做 open_case／consent／case／cases_by_heir；fail 可注入每次 execute 前的錯誤 */
function fakeChain() {
  const cases = new Map();
  const st = { cases, sent: [], failNext: [] };
  const mk = (opener, id, heirs) => {
    cases.set(id, { case_id: id, opener, status: "open", plan_hash: "ph-" + id, heirs: heirs.map((a) => ({ address: a, consented: false })), consent_count: 0, needed: heirs.length });
  };
  st.openForeign = (id, heirs) => mk(OTHER, id, heirs);
  const consent = (sender, { case_id, plan_hash }) => {
    const v = cases.get(case_id);
    if (!v || v.plan_hash !== plan_hash) throw new Error("bad plan");
    const h = v.heirs.find((x) => x.address === sender);
    if (!h || h.consented) throw new Error("AlreadyConsented");
    h.consented = true;
    v.consent_count++;
  };
  const maybeFail = (step) => {
    const i = st.failNext.findIndex((f) => f.step === step);
    if (i >= 0) throw new Error(st.failNext.splice(i, 1)[0].msg);
  };
  const q = {
    queryContractSmart: async (_c, m) => {
      if (m.case) {
        const v = cases.get(m.case.case_id);
        if (!v) throw new Error("not found");
        return structuredClone(v);
      }
      if (m.cases_by_heir) return [...cases.values()].filter((v) => v.heirs.some((h) => h.address === m.cases_by_heir.heir)).map((v) => v.case_id);
      throw new Error("bad query");
    },
    getBalance: async () => ({ amount: "999999999" }),
  };
  const signer = {
    signAndBroadcast: async (from, msgs) => {
      maybeFail("open");
      const ex = msgs.find((m) => m.typeUrl.endsWith("MsgExecuteContract"));
      const o = JSON.parse(new TextDecoder().decode(ex.value.msg)).open_case;
      mk(from, o.case_id, o.heirs);
      st.sent.push(["open", from]);
      return { transactionHash: "OPEN" };
    },
    execute: async (sender, _c, msg) => {
      maybeFail(sender === SIM_A ? "simA" : "simB");
      consent(sender, msg.consent);
      st.sent.push(["consent", sender]);
      return { transactionHash: "C-" + sender };
    },
  };
  st.deps = {
    connectQuery: async () => q,
    accounts: async () => ({ wallet: {}, opener: OPENER, simA: SIM_A, simB: SIM_B }),
    connectSigner: async () => signer,
    fetch: async () => ({ ok: true, json: async () => ({ tx_responses: [] }) }),
    sleep: async () => {},
  };
  return st;
}
const post = (address) => new Request("http://x/api/try/me-consent", { method: "POST", body: JSON.stringify({ address }) });

test("SEC-2 純函式：missingSimConsents 列出還沒同意的模擬繼承人；案件不是 open 就不補", () => {
  const v = (status, a, b) => ({ status, heirs: [{ address: SIM_A, consented: a }, { address: SIM_B, consented: b }, { address: ADDR, consented: false }] });
  assert.deepEqual(core.missingSimConsents(v("open", false, false), SIM_A, SIM_B), [SIM_A, SIM_B]);
  assert.deepEqual(core.missingSimConsents(v("open", true, false), SIM_A, SIM_B), [SIM_B]);
  assert.deepEqual(core.missingSimConsents(v("open", true, true), SIM_A, SIM_B), []);
  assert.deepEqual(core.missingSimConsents(v("released", false, false), SIM_A, SIM_B), []);
  assert.deepEqual(core.missingSimConsents(null, SIM_A, SIM_B), []);
});

test("SEC-2：開案成功、模擬乙同意失敗 → 再按一次會補送模擬乙，同意數 2、評審未同意、不重開案", async () => {
  const { handleMeConsent } = await import("../../proxy-vercel/lib/try-meconsent.js");
  const ch = fakeChain();
  ch.failNext.push({ step: "simB", msg: "out of gas in location: wasm contract" }); // 非撞號錯誤 → 不重試
  const r1 = await handleMeConsent(post(ADDR), FAKE_ENV, () => 1763366400000, ch.deps);
  assert.equal(r1.status, 502);
  const b1 = await r1.json();
  assert.equal(b1.txs.open, "OPEN");
  assert.equal(b1.txs.simB, undefined);
  const r2 = await handleMeConsent(post(ADDR), FAKE_ENV, () => 1763366460000, ch.deps);
  assert.equal(r2.status, 200);
  const b2 = await r2.json();
  assert.equal(b2.resumed, true);
  assert.equal(b2.case.caseId, b1.caseId);
  assert.equal(b2.case.consentCount, 2);
  assert.ok(b2.case.heirs.find((h) => h.address === ADDR).consented === false, "評審那一票留給評審");
  assert.equal(ch.sent.filter(([k]) => k === "open").length, 1, "不重開案");
  assert.deepEqual(JSON.parse(JSON.parse(b2.walletParams).msg), { consent: { case_id: b1.caseId, plan_hash: "ph-" + b1.caseId } });
});

test("SEC-2：序號撞號（account sequence mismatch）會重試同一筆；非撞號錯誤不重試", async () => {
  const mc = await import("../../proxy-vercel/lib/try-meconsent.js");
  assert.ok(mc.isSeqError(new Error("account sequence mismatch, expected 12, got 11: incorrect account sequence")));
  assert.ok(!mc.isSeqError(new Error("out of gas")));
  const ch = fakeChain();
  ch.failNext.push({ step: "open", msg: "account sequence mismatch, expected 7, got 6: incorrect account sequence" });
  ch.failNext.push({ step: "simA", msg: "account sequence mismatch, expected 3, got 2" });
  const r = await mc.handleMeConsent(post(ADDR), FAKE_ENV, () => 1763366400000, ch.deps);
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.case.consentCount, 2);
  assert.deepEqual(ch.sent.map(([k]) => k), ["open", "consent", "consent"]);
  let n = 0;
  await assert.rejects(mc.withSeqRetry(async () => { n++; throw new Error("incorrect account sequence"); }, { sleep: async () => {}, retries: 2 }), /sequence/);
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(mc.withSeqRetry(async () => { n++; throw new Error("execution reverted"); }, { sleep: async () => {} }), /reverted/);
  assert.equal(n, 1);
});

test("SEC-4：別人開的 try- 案件（把評審列為繼承人）不接續、也不計入每位址 2 件", async () => {
  const { handleMeConsent } = await import("../../proxy-vercel/lib/try-meconsent.js");
  const ch = fakeChain();
  ch.openForeign("try-evil-1", [OTHER, ADDR]);
  ch.openForeign("try-evil-2", [OTHER, ADDR]);
  const r = await handleMeConsent(post(ADDR), FAKE_ENV, () => 1763366400000, ch.deps);
  assert.equal(r.status, 200, "不被別人的案件占掉額度");
  const b = await r.json();
  assert.equal(b.resumed, false);
  assert.ok(!b.case.caseId.startsWith("try-evil"), "不導去簽別人的案件");
  assert.equal(b.case.consentCount, 2);
  const own = core.ownTryCases([{ case_id: "try-a", opener: OPENER }, { case_id: "try-b", opener: OTHER }, { case_id: "x", opener: OPENER }], OPENER);
  assert.deepEqual(own.map((v) => v.case_id), ["try-a"]);
});

test("SEC-4：沒設金鑰仍回 503 NOT_CONFIGURED，而且不推導錢包、不查案件", async () => {
  const { handleMeConsent } = await import("../../proxy-vercel/lib/try-meconsent.js");
  const ch = fakeChain();
  let derived = 0;
  const r = await handleMeConsent(post(ADDR), {}, Date.now, { ...ch.deps, accounts: async () => (derived++, {}) });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).code, "NOT_CONFIGURED");
  assert.equal(derived, 0);
});
