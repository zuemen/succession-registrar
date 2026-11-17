// M1／M2「用你的 ME ID 參加」與「ME ID 參與計數」測試：node --test test/try-meid.test.mjs
// 第一組不連網：和 engine/src/relay.ts 交叉比對（bech32、公鑰推位址、規則 2b）、計數排除 meHeight＝1、碰鏈之前的拒絕路徑。
// 第二組本機 anvil（鏈編號 400；沒有 anvil 或沒有合約建置產物就略過）：部署整組合約、ME REST 用假回應，
//   跑完 POST /api/try/meid → meid-case → meid-sign：KYC 二級直接撥到錢包、KYC 一級（Keccak 主帳戶）進託管；計數只算不同 ME ID。
// 第三組連 ME 測試網唯讀讀計數（沒有金鑰檔或連不上就略過）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createPublicClient, createWalletClient, http, defineChain, bytesToHex, toBytes } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { handleTry } from "../server/try.js";
import * as M from "../server/try-meid.js";
import * as E from "../../engine/src/relay.ts";
import { didRef, heirshipClaimHash } from "../../engine/src/succession.ts";

const url = (p) => new URL(`../${p}`, import.meta.url);
const realPool = JSON.parse(readFileSync(url("server/try-pool.json"), "utf8"));
const realMeid = JSON.parse(readFileSync(url("server/try-meid.json"), "utf8"));

// ---------- bech32 編碼（測試用，造假 ME 位址） ----------
const CS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(v) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let c = 1;
  for (const x of v) {
    const b = c >> 25;
    c = ((c & 0x1ffffff) << 5) ^ x;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i];
  }
  return c;
}
function bech32(hrp, bytes) {
  const d = [];
  let acc = 0, bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) d.push((acc >> (bits -= 5)) & 31);
  }
  if (bits) d.push((acc << (5 - bits)) & 31);
  const he = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const pm = polymod(he.concat(d, [0, 0, 0, 0, 0, 0])) ^ 1;
  const ck = [0, 1, 2, 3, 4, 5].map((i) => (pm >> (5 * (5 - i))) & 31);
  return hrp + "1" + d.concat(ck).map((x) => CS[x]).join("");
}
const meAddr = (hex) => bech32("me", toBytes(hex));
const b64 = (u8) => Buffer.from(u8).toString("base64");
const compressed = (pubHex) => {
  const u = toBytes(pubHex);
  const c = new Uint8Array(33);
  c[0] = u[64] & 1 ? 3 : 2;
  c.set(u.subarray(1, 33), 1);
  return c;
};

test("和 engine 一致：bech32、公鑰推位址（兩種型別、壓縮與未壓縮）、ME ID 雜湊、繼承系統表內容雜湊", () => {
  const SUB = "me1ya7xmdc765w9nwaqw3fvmr2tn73xh2d5f3vyrc";
  assert.equal(M.meToEvm(SUB), E.meToEvm(SUB));
  assert.throws(() => M.meToEvm(SUB.slice(0, -1) + "q"), /檢查碼/);
  for (let i = 0; i < 5; i++) {
    const acc = privateKeyToAccount(generatePrivateKey());
    for (const key of [b64(toBytes(acc.publicKey)), b64(compressed(acc.publicKey))]) {
      for (const t of Object.values(M.PUBKEY_TYPE_URL)) assert.equal(M.addressFromPubKey(t, key), E.addressFromPubKey(t, key));
      assert.equal(M.addressFromPubKey(M.PUBKEY_TYPE_URL.eth, key), acc.address.toLowerCase());
    }
  }
  assert.equal(M.didHashOf("1788228745701"), didRef("did:me:1788228745701"));
  assert.equal(M.heirshipOf(realMeid.module, 1, didRef("did:me:1788228745701")).claimHash, heirshipClaimHash(["did:me:1788228745701"]));
});

test("和 engine 一致：DidInfo → 中繼參數與規則 2b（子帳戶、Keccak 主帳戶、公鑰未上鏈、Cosmos 主帳戶）", () => {
  const k = privateKeyToAccount(generatePrivateKey());
  const sub = meAddr(privateKeyToAccount(generatePrivateKey()).address);
  const main = meAddr(k.address);
  const ethAuth = { account: { pub_key: { "@type": M.PUBKEY_TYPE_URL.eth, key: b64(compressed(k.publicKey)) } }, height: 9 };
  const cases = [
    [{ did: "1000000001", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: sub, address: main }, { account: null, height: 9 }, 1, "evm"],
    [{ did: "1000000002", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_ONE", sub_account: "", address: main }, ethAuth, 2, "evm"],
    [{ did: "1000000003", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: "", address: main }, { account: null, height: 9 }, 0, "prove"],
  ];
  for (const [info, auth, src, next] of cases) {
    const a = M.toRelayArgs(info, 9, auth);
    const b = E.toRelayArgs(info, 9, auth);
    for (const f of ["didHash", "kycLevel", "active", "subAccount", "mainAccount", "mainKeyType", "wallet", "walletSource", "meHeight"]) assert.equal(String(a[f]).toLowerCase(), String(b[f]).toLowerCase(), f);
    assert.equal(a.walletSource, src);
    assert.equal(M.nextStepOf(a.wallet, a), next);
  }
  // 公鑰推不出主帳戶 → 丟錯（不中繼）
  const other = privateKeyToAccount(generatePrivateKey());
  assert.throws(() => M.toRelayArgs({ did: "1000000004", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: "", address: meAddr(other.address) }, 9, ethAuth), /推不出/);
  // Keccak 主帳戶又有子帳戶 → 鏈規則 108，丟錯
  assert.throws(() => M.toRelayArgs({ did: "1000000005", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: sub, address: main }, 9, ethAuth), /不一致/);
});

test("M2 計數：不同 ME ID、排除 meHeight＝1 的模擬資料、本站中繼另計", () => {
  const R = "0x" + "a".repeat(40);
  const L = (did, h, relayer = "0x" + "b".repeat(40)) => ({ args: { did, meHeight: BigInt(h), relayer } });
  const c = M.countMeIds([L("0x01", 5), L("0x01", 6), L("0x02", 7, R), L("0x03", 1), L("0x04", 1, R)], R);
  assert.deepEqual(c, { meIds: 2, viaSite: 1, relays: 3, simulatedExcluded: 2 });
  assert.deepEqual(M.countMeIds([], R), { meIds: 0, viaSite: 0, relays: 0, simulatedExcluded: 0 });
  const logs = [L("0x01", 5), L("0x02", 1), L("0x03", 9, R)];
  assert.deepEqual(M.countMeIds(logs, R), E.countMeIds(logs, R), "和 engine 同一規則");
});

// ---------- 碰鏈之前的拒絕路徑 ----------
const k = { relay: generatePrivateKey(), op: generatePrivateKey(), ap: generatePrivateKey(), seed: generatePrivateKey() };
const fakePool = { ...realPool, relay: privateKeyToAccount(k.relay).address, operator: privateKeyToAccount(k.op).address, approver: privateKeyToAccount(k.ap).address };
const env0 = { TRY_RELAY_KEY: k.relay, TRY_OP_KEY: k.op, TRY_AP_KEY: k.ap, TRY_HEIR_SEED: k.seed, TRY_RPC: "http://127.0.0.1:9", TRY_DEADLINE_MS: "3000" };
const memStore = () => {
  const m = new Map();
  return { get: async (x) => m.get(x) ?? null, put: async (x, v) => void m.set(x, String(v)), kind: "memory", m };
};
const call = async (path, body, { env = env0, pool = fakePool, meid = realMeid, store = memStore(), fetchImpl } = {}) => {
  const r = await handleTry(new Request(`https://x.example/api/try/${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body) }), env, { pool, meid, store, fetchImpl });
  return { status: r.status, body: await r.json() };
};

test("M1 碰鏈之前就擋：號碼格式、沒有案件清單、錢包位址、鏈編號、簽章格式、非真 ME ID 案號", async () => {
  for (const did of ["", "12", "0123456789", "12345678901234567", "1788228745701; drop", 12345]) {
    assert.equal((await call("meid", { did })).body.code, "BAD_DID", String(did));
  }
  assert.equal((await call("meid", { did: "1788228745701" }, { meid: null })).body.code, "NO_MEID_POOL");
  assert.equal((await call("meid-case", { did: "1788228745701", address: "0x12" })).body.code, "BAD_ADDRESS");
  assert.equal((await call("meid-case", { did: "1788228745701", address: "0x" + "1".repeat(40), chainId: 1 })).body.code, "WRONG_CHAIN");
  assert.equal((await call("meid-sign", { caseId: realMeid.cases[0].caseId, signature: "0x12" })).body.code, "BAD_SIGNATURE");
  assert.equal((await call("meid-sign", { caseId: "1", signature: "0x" + "a".repeat(130) })).body.code, "BAD_CASE");
});

test("M1：ME 測試網查不到號碼回 404；REST 連不上回 502（不給假結果）", async () => {
  const nf = async () => new Response(JSON.stringify({ code: 2, message: "codespace did code 111: DID not found" }), { status: 500 });
  assert.equal((await call("meid", { did: "1788228745799" }, { fetchImpl: nf })).body.code, "ME_ID_NOT_FOUND");
  const down = async () => {
    throw new TypeError("fetch failed");
  };
  const r = await call("meid", { did: "1788228745799" }, { fetchImpl: down });
  assert.equal(r.status, 502);
  assert.equal(r.body.code, "ME_REST");
});

test("真 ME ID 案件清單只有公開資料（沒有私鑰欄位）、每件有代幣與完稅錨點", () => {
  const s = JSON.stringify(realMeid);
  assert.ok(!/privateKey|heirSeed|mnemonic/i.test(s));
  assert.ok(realMeid.cases.length > 0);
  for (const c of realMeid.cases) assert.match(c.token + c.taxVc + c.deceasedRef, /^0x[0-9a-f]{40}0x[0-9a-f]{64}0x[0-9a-f]{64}$/i);
});

// ---------- 本機 anvil 全流程 ----------
const ART = new URL("../../contracts/succession-evm/out/", import.meta.url);
const art = (n) => JSON.parse(readFileSync(new URL(`${n}.sol/${n}.json`, ART), "utf8"));
const ANVIL = process.platform === "win32" ? "anvil.exe" : "anvil";
const hasAnvil = spawnSync(ANVIL, ["--version"], { stdio: "ignore" }).status === 0;

test("本機 anvil：讀 ME ID → 寫進正式註冊表 → 開真 ME ID 案件 → 自己簽 → 二級直接撥、一級進託管；計數", { timeout: 240_000 }, async (t) => {
  if (!hasAnvil || !existsSync(new URL("SuccessionModule.sol/SuccessionModule.json", ART))) return t.skip("沒有 anvil 或合約建置產物");
  const port = 18600 + Math.floor(Math.random() * 300);
  const proc = spawn(ANVIL, ["--chain-id", "400", "--port", String(port), "--silent"], { stdio: "ignore" });
  t.after(() => {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    else proc.kill();
  });
  const rpc = `http://127.0.0.1:${port}`;
  const chain = defineChain({ id: 400, name: "anvil400", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
  const pub = createPublicClient({ chain, transport: http(rpc) });
  for (let i = 0; ; i++) {
    try {
      await pub.getChainId();
      break;
    } catch {
      if (i > 60) throw new Error("anvil 沒起來");
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const keys = Object.fromEntries(["deployer", "household", "issuer", "relay", "op", "ap", "deceased", "heirA", "heirB"].map((r) => [r, generatePrivateKey()]));
  const acc = Object.fromEntries(Object.entries(keys).map(([r, p]) => [r, privateKeyToAccount(p)]));
  for (const a of Object.values(acc)) await pub.request({ method: "anvil_setBalance", params: [a.address, "0x56BC75E2D63100000"] });
  const wal = (r) => createWalletClient({ account: acc[r], chain, transport: http(rpc) });
  const deploy = async (r, n, args) => {
    const a = art(n);
    const h = await wal(r).deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
    return (await pub.waitForTransactionReceipt({ hash: h })).contractAddress;
  };
  const send = async (r, address, n, fn, args) => {
    const h = await wal(r).writeContract({ address, abi: art(n).abi, functionName: fn, args });
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    assert.equal(rc.status, "success", fn);
  };
  const anchors = await deploy("deployer", "CredentialAnchor", []);
  const regMe = await deploy("deployer", "IdentityRegistry", [false]);
  const module_ = await deploy("deployer", "SuccessionModule", [anchors]);
  const comp = await deploy("issuer", "Compliance", [regMe, false]);
  const token = await deploy("issuer", "SecurityToken", ["測試股", "T", regMe, comp]);
  await send("issuer", comp, "Compliance", "bindToken", [token]);
  await send("issuer", token, "SecurityToken", "setSuccessionModule", [module_]);
  await send("issuer", module_, "SuccessionModule", "appointRegistrar", [token, acc.op.address, acc.ap.address]);
  await send("deployer", regMe, "IdentityRegistry", "setTrustedIssuer", [1n, acc.relay.address, true]);
  await send("deployer", regMe, "IdentityRegistry", "setCustodian", [module_, true]);
  await send("deployer", anchors, "CredentialAnchor", "setIssuer", [acc.household.address, (1n << 1n) | (1n << 3n)]);
  await send("deployer", anchors, "CredentialAnchor", "setIssuer", [acc.relay.address, 1n << 2n]);
  // 被繼承人：先中繼一個 ME ID（子帳戶＝deceased）
  const decRef = didRef("did:me:2000000000001");
  await send("relay", regMe, "IdentityRegistry", "relayDidInfo", [decRef, 2, true, acc.deceased.address, "0x" + "9".repeat(40), 1, 5n]);
  await send("issuer", token, "SecurityToken", "addAgent", [acc.issuer.address]);
  await send("issuer", token, "SecurityToken", "mint", [acc.deceased.address, 1000n]);
  const cases = [];
  for (let i = 0; i < 2; i++) {
    // 同一位被繼承人在同一枚代幣只能有一件進行中的案件，第二件用第二枚代幣
    const tk = i === 0 ? token : await deploy("issuer", "SecurityToken", ["測試股2", "T2", regMe, comp]);
    if (i === 1) {
      await send("issuer", tk, "SecurityToken", "setSuccessionModule", [module_]);
      await send("issuer", module_, "SuccessionModule", "appointRegistrar", [tk, acc.op.address, acc.ap.address]);
      await send("issuer", tk, "SecurityToken", "addAgent", [acc.issuer.address]);
      await send("issuer", tk, "SecurityToken", "mint", [acc.deceased.address, 1000n]);
    }
    const death = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    const tax = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    await send("household", anchors, "CredentialAnchor", "anchor", [death, 1, decRef, "0x" + "0".repeat(64)]);
    await send("household", anchors, "CredentialAnchor", "anchor", [tax, 3, decRef, "0x" + "0".repeat(64)]);
    await send("op", module_, "SuccessionModule", "openCase", [tk, acc.deceased.address, death]);
    const id = await pub.readContract({ address: module_, abi: art("SuccessionModule").abi, functionName: "activeCase", args: [tk, acc.deceased.address] });
    cases.push({ caseId: String(id), token: tk, deceased: acc.deceased.address, deceasedRef: decRef, taxVc: tax });
  }
  const pick = (n, fns, evs = []) => art(n).abi.filter((x) => (x.type === "function" && fns.includes(x.name)) || (x.type === "event" && evs.includes(x.name)) || x.type === "error");
  const meid = {
    module: module_, regMe, anchors, regMeFromBlock: 0, logRange: 10000, symbol: "T", cases,
    abi: {
      module: pick("SuccessionModule", ["getCase", "caseStatus", "consentDigest", "consented", "submitPlan", "attachTaxClearance", "proposePartition", "submitConsent", "holdInCommon", "executePartition", "escrowed"], ["ConsentGiven"]),
      registry: pick("IdentityRegistry", ["identity", "isVerified", "meDid", "walletOf", "relayDidInfo", "isTrustedIssuer"], ["MeDidInfoRelayed"]),
      anchors: pick("CredentialAnchor", ["anchor", "get", "isValid"]),
      token: pick("SecurityToken", ["balanceOf"]),
    },
  };
  const pool = { ...realPool, relay: acc.relay.address, operator: acc.op.address, approver: acc.ap.address };
  const env = { TRY_RELAY_KEY: keys.relay, TRY_OP_KEY: keys.op, TRY_AP_KEY: keys.ap, TRY_HEIR_SEED: k.seed, TRY_RPC: rpc, TRY_DEADLINE_MS: "60000", TRY_MEID_DAILY: "3" }; // 鏈上已有 1 筆 tryRelay 中繼（上面 setup 的被繼承人），再寫 2 筆就滿
  // 假 ME REST：A＝KYC 二級、子帳戶＝heirA；B＝KYC 一級、沒有子帳戶、主帳戶是 Keccak 型（公鑰上鏈）＝heirB
  let height = 100;
  const ME = {
    "3000000000001": { did: "3000000000001", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: meAddr(acc.heirA.address), address: meAddr("0x" + "7".repeat(40)) },
    "3000000000002": { did: "3000000000002", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_ONE", sub_account: "", address: meAddr(acc.heirB.address) },
    "3000000000003": { did: "3000000000003", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: meAddr("0x" + "5".repeat(40)), address: meAddr("0x" + "6".repeat(40)) },
  };
  const fetchImpl = async (u) => {
    const s = String(u);
    const hdr = { "x-cosmos-block-height": String(++height) };
    const m = s.match(/did=(\d+)/);
    if (m) return ME[m[1]] ? new Response(JSON.stringify({ info: ME[m[1]] }), { headers: hdr }) : new Response(JSON.stringify({ message: "DID not found" }), { status: 500 });
    if (s.includes(meAddr(acc.heirB.address))) return new Response(JSON.stringify({ account: { pub_key: { "@type": M.PUBKEY_TYPE_URL.eth, key: b64(compressed(acc.heirB.publicKey)) } } }), { headers: hdr });
    return new Response(JSON.stringify({ code: 5, message: "not found" }), { status: 404, headers: hdr });
  };
  const store = memStore();
  const c = (p, b) => call(p, b, { env, pool, meid, store, fetchImpl });

  const a1 = await c("meid", { did: "3000000000001" });
  assert.equal(a1.status, 200, JSON.stringify(a1.body));
  assert.equal(a1.body.write.needed, true);
  assert.match(a1.body.write.tx, /^0x[0-9a-f]{64}$/);
  assert.equal(a1.body.onchain.walletSource, 1);
  assert.equal(a1.body.onchain.kycLevel, 2);
  assert.equal(a1.body.next, "evm");
  const a2 = await c("meid", { did: "3000000000001" });
  assert.equal(a2.body.write.needed, false, "資料沒變就不寫");
  ME["3000000000001"].kycLevel = "KYC_LEVEL_ONE";
  const a3 = await c("meid", { did: "3000000000001" });
  assert.equal(a3.body.write.skipped, "PER_DID", "同一個 ME ID 一天只寫 1 次");
  ME["3000000000001"].kycLevel = "KYC_LEVEL_TWO";
  const b1 = await c("meid", { did: "3000000000002" });
  assert.equal(b1.body.onchain.walletSource, 2, JSON.stringify(b1.body));
  assert.equal(b1.body.onchain.kycLevel, 1);
  assert.equal(b1.body.onchain.verified, false);

  // 額度跨執行個體：換一個全新的記憶體計數（模擬另一台 Vercel 執行個體），仍以鏈上 MeDidInfoRelayed 事件數判斷
  const fresh = (p, b) => call(p, b, { env, pool, meid, store: memStore(), fetchImpl });
  const d1 = await fresh("meid", { did: "3000000000003" });
  assert.equal(d1.body.write.skipped, "DAILY", "鏈上 24 小時內已 3 筆 → 新執行個體也不寫：" + JSON.stringify(d1.body.write));
  ME["3000000000001"].kycLevel = "KYC_LEVEL_ONE";
  const d2 = await fresh("meid", { did: "3000000000001" });
  assert.equal(d2.body.write.skipped, "PER_DID", "同一個 ME ID 24 小時內寫過 → 新執行個體也不寫：" + JSON.stringify(d2.body));
  ME["3000000000001"].kycLevel = "KYC_LEVEL_TWO";

  // 錢包不是註冊表綁定的 → 拒絕
  assert.equal((await c("meid-case", { did: "3000000000001", address: acc.heirB.address })).body.code, "WRONG_WALLET");
  for (const [did, who, expectDirect] of [["3000000000001", "heirA", true], ["3000000000002", "heirB", false]]) {
    const s = await c("meid-case", { did, address: acc[who].address, chainId: 400 });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.txs.length, 5);
    const again = await c("meid-case", { did, address: acc[who].address });
    assert.equal(again.body.resumed, true);
    assert.equal(again.body.caseId, s.body.caseId);
    const td = s.body.typedData;
    const { EIP712Domain: _d, ...types } = td.types;
    // 別人簽 → 拒絕
    const bad = await privateKeyToAccount(generatePrivateKey()).signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message });
    assert.equal((await c("meid-sign", { caseId: s.body.caseId, signature: bad })).body.code, "NOT_HEIR");
    const sig = await acc[who].signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message });
    const g = await c("meid-sign", { caseId: s.body.caseId, signature: sig });
    assert.equal(g.status, 200, JSON.stringify(g.body));
    assert.equal(g.body.status, 4);
    if (expectDirect) {
      assert.equal(g.body.shares, "1000");
      assert.equal(g.body.escrowed, "0");
    } else {
      assert.equal(g.body.shares, "0");
      assert.equal(g.body.escrowed, "1000");
    }
    assert.equal((await c("meid-case", { did, address: acc[who].address })).body.code, "ALREADY_DONE");
  }
  M._resetMeidStats();
  const st = await c("meid-stats");
  assert.equal(st.status, 200, JSON.stringify(st.body));
  assert.equal(st.body.meIds, 3); // 被繼承人＋A＋B
  assert.equal(st.body.viaSite, 3);
  assert.equal(st.body.realCasesDone, 2);
});

test("連測試網：ME ID 參與計數從正式註冊表事件讀回（沒有金鑰檔或連不上就略過；只讀）", async (t) => {
  const KEYS = url("../.secrets/try-keys.json");
  if (!existsSync(KEYS)) return t.skip("沒有 .secrets/try-keys.json");
  const kk = JSON.parse(readFileSync(KEYS, "utf8"));
  const e = { TRY_RELAY_KEY: kk.tryRelay.privateKey, TRY_OP_KEY: kk.tryOp.privateKey, TRY_AP_KEY: kk.tryAp.privateKey, TRY_HEIR_SEED: kk.heirSeed.privateKey, TRY_RPC: "http://118.175.0.249:8545" };
  M._resetMeidStats();
  const r = await call("meid-stats", undefined, { env: e, pool: realPool });
  if (r.status === 502) return t.skip("測試網連不上");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.meIds >= 5, "第 5b 輪已中繼 5 個 ME ID");
  assert.ok(r.body.viaSite <= r.body.meIds);
});
