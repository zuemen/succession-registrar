// 圍爐 Hearthround 第 5 輪：ME 測試網 EVM（chain id 400）上的「未分割遺產狀態機」＋ME 原生閘門（規則 2b、繼承鎖、整數 umec 股利）。
// 由 flow-v4.mjs 複製改寫（flow-v4 與舊紀錄檔不動）。
// 用法：先在 contracts/succession-evm 跑 `forge build`，再 `timeout 540 node flow-v5.mjs`（可續跑：已完成步驟會跳過；沒跑完就用同一指令再跑）。
//   本機演練（不算證據）：LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8645 OUT=out-local-v5.json node flow-v5.mjs
// 第 5b 輪（補 P1-1，合約 8a553f8）：ROUND=5b OUT=out-testnet-evm-v5b.json timeout 900 node flow-v5.mjs
//   多了：案件 S 受理後改派股務代理的攻擊（新經辦／新覆核 → NotOperator／NotApprover）、撤件兩段式小案 X（經辦申請 → 覆核核准）。
// 金鑰：heirscan/.secrets/evm-keys.json 的拋棄式測試鑰＋本輪新產生的 .secrets/evm-keys-r5.json（K1、K2，規則 2b 示範）。
//   只印位址與 tx，不印私鑰。.secrets 不進版控。
// 隊員 ME ID（真人）的 DID 不寫在腳本裡：讀 .secrets/r5-member.json（只有 DID），主帳戶位址由鏈上 DidInfo 讀出。
//   隊員帳號只做唯讀查詢：不簽、不代送、不用它送任何交易。
//
// 三段：
//   案件 R（ME 原生）：被繼承人與 4 位繼承人都是 ME 測試網上真實存在的 ME ID。中繼照 REST DidInfo＋主帳戶 auth 帳戶（同一高度）寫入；
//     收股錢包由合約依規則 2b 算。沒有任何繼承人的私鑰 → 分割走「法院裁判書錨點替代全體同意」，股利同筆撥付或進託管。
//   案件 S（狀態機全套，模擬身分）：與 v4 相同金額與順序，用來核對第 4 輪發現的 1e10 wei 精度修正。
//   規則 2b 示範（示範註冊表、模擬 DidInfo）：K1 以 ethsecp256k1 中繼 → 來源 2；K2 公鑰未登記 → 無錢包 → 自己送 proveMainAccount → 來源 3。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient, createWalletClient, http, defineChain, BaseError, ContractFunctionRevertedError, keccak256, toHex, hashTypedData, getAddress,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { makeMockIssuer, issue, present, memoryStatusList, verifyPresentation } from "../../engine/src/vc.ts";
import { toEvmAnchor, didRef, partitionClaimHash } from "../../engine/src/succession.ts";
import { readDidInfoForRelay, KYC_LEVEL } from "../../engine/src/relay.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const ART = resolve(ROOT, "contracts/succession-evm/out");
const OUT = resolve(here, process.env.OUT ?? "out-testnet-evm-v5.json");
const EVM_RPC = process.env.EVM_RPC ?? "http://118.175.0.249:8545";
const ME_REST = process.env.ME_REST ?? "http://118.175.0.249:1317";
const LOCAL = !!process.env.LOCAL_ANVIL;
const chain = defineChain({ id: Number(process.env.CHAIN_ID ?? 400), name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } });
const J = (x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v));
const ZERO = "0x" + "0".repeat(40);
const ZERO32 = "0x" + "0".repeat(64);
const RECEIPT_TIMEOUT = 120_000;

const out = existsSync(OUT)
  ? JSON.parse(readFileSync(OUT, "utf8"))
  : { round: process.env.ROUND ?? 5, local: LOCAL, chainId: chain.id, rpc: EVM_RPC, meRest: ME_REST, steps: [], contracts: {}, relay: {} };
const save = () => writeFileSync(OUT, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
const done = (name) => out.steps.find((s) => s.step === name && s.ok);
const log = (step, ok, extra = {}) => {
  out.steps.push({ step, ok, at: new Date().toISOString(), ...extra });
  save();
  console.log(ok ? "OK  " : "FAIL", step, J(extra));
};

// ---------- 金鑰 ----------
const keys = JSON.parse(readFileSync(resolve(ROOT, ".secrets/evm-keys.json"), "utf8"));
const K_FILE = resolve(ROOT, ".secrets/evm-keys-r5.json");
if (!existsSync(K_FILE)) {
  const mk = () => {
    const pk = generatePrivateKey();
    return { address: privateKeyToAccount(pk).address, privateKey: pk };
  };
  writeFileSync(K_FILE, JSON.stringify({ k1: mk(), k2: mk() }, null, 2) + "\n");
  console.log("已產生 K1、K2 拋棄式測試鑰（存 .secrets/evm-keys-r5.json，不印私鑰）");
}
const keysR5 = JSON.parse(readFileSync(K_FILE, "utf8"));
// 第 5b 輪（補 P1-1）新角色：改派後的新經辦／新覆核（只當模擬呼叫的寄件人，不送交易）、撤件小案的被繼承人。沒有就產生（只印位址）
{
  const fresh = ["opB2", "apB2", "deceasedX"].filter((r) => !keysR5[r] && !keys[r]);
  for (const r of fresh) {
    const pk = generatePrivateKey();
    keysR5[r] = { address: privateKeyToAccount(pk).address, privateKey: pk };
  }
  if (fresh.length) {
    writeFileSync(K_FILE, JSON.stringify(keysR5, null, 2) + "\n");
    console.log("已產生拋棄式測試鑰（存 .secrets/evm-keys-r5.json，不印私鑰）：", fresh.join("、"));
  }
}
const allKeys = { ...keys, ...keysR5 };
const acct = Object.fromEntries(Object.entries(allKeys).map(([r, k]) => [r, privateKeyToAccount(k.privateKey)]));
const A = Object.fromEntries(Object.entries(acct).map(([r, a]) => [r, a.address]));
const transport = http(EVM_RPC, { timeout: 20_000, retryCount: 2 });
const pub = createPublicClient({ chain, transport });
const wal = (role) => createWalletClient({ account: acct[role], chain, transport });
const waitR = (hash) => pub.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT });

// 隊員 ME ID：只讀 DID（主帳戶位址由鏈上讀出）
const MEMBER_DID = JSON.parse(readFileSync(resolve(ROOT, ".secrets/r5-member.json"), "utf8")).did;
if (!/^\d+$/.test(MEMBER_DID)) throw new Error("r5-member.json 的 did 格式不對");
const MEMBER_LABEL = "隊員 ME ID（真人，KYC 二級）";
const labelOf = (did) => (did === MEMBER_DID ? "隊員 ME ID" : did);

const art = (name) => JSON.parse(readFileSync(resolve(ART, `${name}.sol/${name}.json`), "utf8"));
const ABI = Object.fromEntries(["CredentialAnchor", "IdentityRegistry", "Compliance", "SecurityToken", "SuccessionModule"].map((n) => [n, art(n).abi]));
const TYPES = { anchors: "CredentialAnchor", regMe: "IdentityRegistry", regDemo: "IdentityRegistry", module: "SuccessionModule", compR: "Compliance", compS: "Compliance", tokenR: "SecurityToken", tokenS: "SecurityToken", compX: "Compliance", tokenX: "SecurityToken" };
const MEC = 10n ** 16n; // ME EVM：1 MEC = 1e16 wei（實測）

async function deploy(role, name, args, key) {
  if (out.contracts[key]) return out.contracts[key];
  const a = art(name);
  const hash = await wal(role).deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
  const r = await waitR(hash);
  if (r.status !== "success") throw new Error(`部署失敗 ${name}`);
  out.contracts[key] = r.contractAddress;
  log(`deploy ${key}`, true, { tx: hash, from: A[role], contract: name, address: r.contractAddress, gasUsed: r.gasUsed, block: r.blockNumber });
  return r.contractAddress;
}

async function send(role, contract, fn, args, name, value) {
  if (done(name)) return done(name);
  let hash;
  for (let i = 0; ; i++) {
    try {
      hash = await wal(role).writeContract({ address: out.contracts[contract], abi: ABI[TYPES[contract]], functionName: fn, args, ...(value ? { value } : {}) });
      break;
    } catch (e) {
      if (i >= 3 || !/invalid nonce|sequence/i.test(String(e?.details ?? e?.message))) throw e;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  const r = await waitR(hash);
  log(name, r.status === "success", { tx: hash, from: A[role], to: out.contracts[contract], fn, gasUsed: r.gasUsed, block: r.blockNumber, ...(value ? { value } : {}) });
  if (r.status !== "success") throw new Error(`交易失敗 ${name}`);
  return { tx: hash, receipt: r };
}

/** 預期會被擋：eth_call 模擬，記下合約回的錯誤名稱（不送交易） */
async function expectRevert(role, contract, fn, args, name, want, value) {
  if (done(name)) return;
  try {
    await pub.simulateContract({ account: acct[role], address: out.contracts[contract], abi: ABI[TYPES[contract]], functionName: fn, args, ...(value ? { value } : {}) });
    log(name, false, { error: "沒有被擋（不符預期）" });
    throw new Error(`${name} 應該被擋`);
  } catch (e) {
    const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    const errName = rev?.data?.errorName ?? rev?.reason ?? String(e.shortMessage ?? e.message).slice(0, 120);
    const ok = errName === want;
    log(name, ok, { simulated: true, by: A[role], fn, reverted: errName, args: rev?.data?.args, expected: want });
    if (!ok) throw new Error(`${name}：預期 ${want}，實際 ${errName}`);
  }
}

const read = (contract, fn, args = []) => pub.readContract({ address: out.contracts[contract], abi: ABI[TYPES[contract]], functionName: fn, args });
const relayArgs = (a) => [a.didHash, a.kycLevel, a.active, a.subAccount, a.mainAccount, a.mainKeyType, BigInt(a.meHeight)];

if (LOCAL) for (const a of Object.values(A)) await pub.request({ method: "anvil_setBalance", params: [a, "0x56BC75E2D63100000"] }); // 本機演練用，不算證據

// ---------- 0. 資金（拋棄式 deployer → 角色）；gas price 實測 7 wei，主要是股利用的 MEC ----------
if (!out.deployerBalanceBefore) {
  out.deployerBalanceBefore = (await pub.getBalance({ address: A.deployer })).toString();
  save();
}
for (const [r, need] of [["issuerA", MEC / 5n], ["issuerB", MEC / 5n], ["spouse", MEC / 20n], ["child1", MEC / 20n], ["child2", MEC / 20n], ["k2", MEC / 1000n]]) {
  const bal = await pub.getBalance({ address: A[r] });
  if (bal < need && !done(`fund ${r}`)) {
    const value = need - bal + MEC / 100n;
    const hash = await wal("deployer").sendTransaction({ to: A[r], value });
    const rc = await waitR(hash);
    log(`fund ${r}`, rc.status === "success", { tx: hash, from: A.deployer, to: A[r], value, block: rc.blockNumber });
    if (rc.status !== "success") throw new Error(`fund ${r} 失敗`);
  }
}

// ---------- 1. 部署 ----------
const anchors = await deploy("deployer", "CredentialAnchor", [], "anchors");
const regMe = await deploy("deployer", "IdentityRegistry", [false], "regMe"); // 正式：只收 ME DidInfo 中繼
const regDemo = await deploy("deployer", "IdentityRegistry", [true], "regDemo"); // 示範：模擬身分（案件 S、規則 2b 示範）
const module_ = await deploy("deployer", "SuccessionModule", [anchors], "module");
const compR = await deploy("issuerA", "Compliance", [regMe, false], "compR");
const tokenR = await deploy("issuerA", "SecurityToken", ["示範丙公司普通股（測試，ME 原生身分）", "DEMO-R", regMe, compR], "tokenR");
const compS = await deploy("issuerB", "Compliance", [regDemo, false], "compS");
const tokenS = await deploy("issuerB", "SecurityToken", ["示範丁公司普通股（測試，狀態機全套）", "DEMO-S", regDemo, compS], "tokenS");

// ---------- 2. 信任清單 ----------
await send("deployer", "anchors", "setIssuer", [A.household, (1n << 1n) | (1n << 2n)], "anchors.setIssuer household（死亡、繼承系統表）");
await send("deployer", "anchors", "setIssuer", [A.taxOffice, 1n << 3n], "anchors.setIssuer taxOffice（完稅）");
await send("deployer", "anchors", "setIssuer", [A.notary, 1n << 5n], "anchors.setIssuer 模擬法院（裁判書）");
await send("deployer", "regMe", "setTrustedIssuer", [1n, A.oracle, true], "regMe.trust ME 中繼 topic1");
await send("deployer", "regMe", "setCustodian", [module_, true], "regMe.setCustodian module");
await send("deployer", "regDemo", "setAgent", [A.idAgent, true], "regDemo.setAgent idAgent");
await send("deployer", "regDemo", "setTrustedIssuer", [1n, A.oracle, true], "regDemo.trust oracle topic1");
await send("deployer", "regDemo", "setCustodian", [module_, true], "regDemo.setCustodian module");

// ---------- 3. 案件 R：ME 原生閘門 ----------
const R = { deceased: "1788228745701", heirs: ["1788228745702", "1788228745703", MEMBER_DID, "2602273538161"] };
for (const did of [R.deceased, ...R.heirs]) {
  if (out.relay[did]?.tx) continue;
  const a = await readDidInfoForRelay(did, ME_REST);
  const r = await send("oracle", "regMe", "relayDidInfo", relayArgs(a), `ME 中繼 DidInfo ${labelOf(did)}`);
  out.relay[did] = { ...a, sameHeight: a.authHeight === a.meHeight, tx: r.tx, block: r.receipt.blockNumber };
  save();
}
const relayOf = (did) => out.relay[did];
const subOf = (did) => relayOf(did).subAccount;

// 隊員那一格：執行當下唯讀判斷（不等待、不請本人做任何事）
if (!out.memberSlot) {
  const m = relayOf(MEMBER_DID);
  const [w, src] = await read("regMe", "walletOf", [m.didHash]);
  const kind = m.mainKeyType === 2 ? "甲" : m.mainKeyType === 0 ? "乙" : "丙";
  out.memberSlot = {
    label: MEMBER_LABEL,
    did: MEMBER_DID,
    mainAccount: m.mainAccount,
    kind,
    kindText: {
      甲: "鏈上公鑰已是 ethsecp256k1 → 錢包來源 2，分割時直接撥付",
      乙: "主帳戶 pub_key 為 null（公鑰未上鏈）→ submitPlan 填主帳戶 0x，分割時股份＋股利進託管，只有主帳戶自證後能領",
      丙: "主帳戶是 Cosmos secp256k1 且沒有子帳戶 → 沒有錢包，分割時進託管（規劃時未預期）",
    }[kind],
    basis: { authPubKeyType: m.authPubKeyType || null, mainKeyType: m.mainKeyType, meHeight: m.meHeight, authHeight: m.authHeight, authUrl: m.authUrl, didInfoUrl: m.url },
    registryWallet: w, registryWalletSource: Number(src),
    planWallet: m.planWallet,
    relayTx: m.tx,
    kycLevel: m.kycLevel,
  };
  save();
}

await expectRevert("idAgent", "regMe", "registerIdentity", [A.spouse, didRef(`did:me:${R.heirs[0]}`), 158], "正式註冊表不收手動綁定（不能把別的錢包綁到 ME ID）", "ManualIdentityDisabled");
await expectRevert("oracle", "regMe", "setClaim", [subOf(R.heirs[0]), 1n, 2n], "正式註冊表 KYC 等級不能手填", "ManualIdentityDisabled");
await expectRevert("oracle", "regMe", "relayDidInfo", relayArgs(relayOf(R.heirs[0])), "舊高度的 DidInfo 不能覆蓋", "StaleMeHeight");
await expectRevert("opA", "regMe", "proveMainAccount", [relayOf(MEMBER_DID).didHash], "R 陌生位址替隊員 ME ID 自證主帳戶被擋", "NotMainAccount");

await send("issuerA", "compR", "bindToken", [tokenR], "丙公司 bindToken");
await send("issuerA", "tokenR", "addAgent", [A.issuerA], "丙公司 addAgent self");
await send("issuerA", "tokenR", "setSuccessionModule", [module_], "丙公司 setSuccessionModule（模組成為 agent，之後不能移除）");
await send("issuerA", "tokenR", "mint", [subOf(R.deceased), 10_000n], "丙公司 發 10,000 股給被繼承人 sub_account");
await send("issuerA", "tokenR", "removeAgent", [A.issuerA], "丙公司 removeAgent self（發行公司不能繞過閘門）");
await expectRevert("issuerA", "tokenR", "forcedTransfer", [subOf(R.deceased), A.issuerA, 1n], "R 發行公司（已不是 agent）不能強制過戶", "NotAgent");
await send("issuerA", "module", "appointRegistrar", [tokenR, A.opA, A.apA], "丙公司 委任股務代理 A");

// 憑證（模擬戶政／國稅局，SD-JWT VC → 驗證 → 錨點）
const st = memoryStatusList();
const iss = { household: makeMockIssuer("模擬戶政事務所（測試）"), tax: makeMockIssuer("模擬國稅局（測試）") };
const trusted = [{ did: iss.household.did, kinds: ["Death", "Heirship"] }, { did: iss.tax.did, kinds: ["TaxClearance"] }];
async function makeVcs(tag, D, HEIRS) {
  out.vc ??= {};
  if (out.vc[tag]) return out.vc[tag];
  const pkg = {
    Death: present(issue(iss.household, { kind: "Death", subjectDid: D, visible: { deathAfterNewReserveLaw: false }, hidden: { deathDate: "（模擬）" }, statusIdx: 1 }), []),
    Heirship: present(issue(iss.household, { kind: "Heirship", subjectDid: D, visible: { heirs: HEIRS }, hidden: { names: ["（模擬）"] }, statusIdx: 2 }), []),
    TaxClearance: present(issue(iss.tax, { kind: "TaxClearance", subjectDid: D, visible: { certType: "cleared" }, hidden: { caseNo: "（模擬）" }, statusIdx: 3 }), []),
  };
  const res = {};
  for (const k of Object.keys(pkg)) res[k] = toEvmAnchor(await verifyPresentation(pkg[k], { trusted, status: st.check, expectSubjectDid: D }));
  out.vc[tag] = res;
  save();
  return res;
}
const role = { Death: "household", Heirship: "household", TaxClearance: "taxOffice" };
const anchorVc = (tag, k, a) => send(role[k], "anchors", "anchor", [a.vcHash, a.kind, a.subject, a.claimHash], `${tag} 錨定 ${k}`);

const DR = `did:me:${R.deceased}`;
const HR = R.heirs.map((d) => `did:me:${d}`);
const vR = await makeVcs("R", DR, HR);
await anchorVc("R", "Death", vR.Death);
await anchorVc("R", "Heirship", vR.Heirship);
// 受領錢包＝中繼算出的 planWallet：有錢包填錢包；主帳戶公鑰未登記填主帳戶（進託管，自證後領）；Cosmos 型且無子帳戶填零位址（進託管）
const walletsR = R.heirs.map((d) => relayOf(d).planWallet);
const W4 = [1, 1, 1, 1]; // 份數：四人各 1/4
const caseIdOf = async (tok, deceased) => await read("module", "activeCase", [out.contracts[tok], deceased]);

await send("opA", "module", "openCase", [tokenR, subOf(R.deceased), vR.Death.vcHash], "R 受理（凍結被繼承人 sub_account）");
const caseR = await caseIdOf("tokenR", subOf(R.deceased));
await send("opA", "module", "submitPlan", [caseR, vR.Heirship.vcHash, HR.map(didRef), walletsR], "R 送件（繼承人＝4 個 ME ID，受領錢包＝中繼依規則 2b 算出）");
await expectRevert("apA", "module", "holdInCommon", [caseR], "R 未完稅不能登記共有（稅沒繳清一股不動）", "TaxClearanceMissing");
await anchorVc("R", "TaxClearance", vR.TaxClearance);
await send("opA", "module", "attachTaxClearance", [caseR, vR.TaxClearance.vcHash], "R 補完稅證明");
await send("apA", "module", "holdInCommon", [caseR], "R 覆核登記公同共有");
await send("issuerA", "module", "depositDividend", [caseR], "R 丙公司存入共有期間股利 0.03 MEC", (3n * MEC) / 100n);
await send("opA", "module", "proposePartition", [caseR, W4], "R 提出分割案（份數 [1,1,1,1]）");
await expectRevert("apA", "module", "executePartition", [caseR, ZERO32], "R 沒有全體簽章不能分割", "ConsentsIncomplete");
const courtR = keccak256(toHex(`模擬法院裁判書（測試）R ${out.contracts.module}`));
await send("notary", "anchors", "anchor", [courtR, 5, didRef(DR), partitionClaimHash(HR, W4, walletsR)], "R 模擬法院錨定裁判書（替代全體同意）");
const nativeSnap = async (ws) => Object.fromEntries(await Promise.all(ws.filter((w) => w !== ZERO).map(async (w) => [w, (await pub.getBalance({ address: w })).toString()])));
if (!out.nativeBeforePartitionR) {
  out.nativeBeforePartitionR = await nativeSnap(walletsR);
  save();
}
const pR = await send("apA", "module", "executePartition", [caseR, courtR], "R 覆核分割（法院裁判書）：股份＋MEC 股利同一筆撥付；沒有可驗證錢包者託管");
if (!out.nativeAfterPartitionR) {
  out.nativeAfterPartitionR = await nativeSnap(walletsR);
  out.partitionBlockR = (pR.receipt?.blockNumber ?? pR.block)?.toString();
  save();
}
await expectRevert("apA", "module", "claimEscrow", [caseR], "R 覆核不能替隊員 ME ID 領託管", "NothingEscrowed");

// ---------- 4. 案件 S：狀態機全套（模擬身分；金額與順序同 v4） ----------
out.didsS ??= (() => {
  const t = Date.now();
  return { deceased: `did:me:demo-v5-deceased-${t}`, spouse: `did:me:demo-v5-spouse-${t}`, child1: `did:me:demo-v5-child1-${t}`, child2: `did:me:demo-v5-child2-${t}` };
})();
save();
for (const [who, lvl] of [["deceased", 2], ["spouse", 2], ["child1", 2], ["child2", 1]]) {
  await send("idAgent", "regDemo", "registerIdentity", [A[who], didRef(out.didsS[who]), 158], `S 示範註冊表登記 ${who}（模擬身分）`);
  await send("oracle", "regDemo", "setClaim", [A[who], 1n, BigInt(lvl)], `S 示範 KYC ${who}=${lvl}（模擬）`);
}
await send("issuerB", "compS", "bindToken", [tokenS], "丁公司 bindToken");
await send("issuerB", "tokenS", "addAgent", [A.issuerB], "丁公司 addAgent self");
await send("issuerB", "tokenS", "setSuccessionModule", [module_], "丁公司 setSuccessionModule（模組成為 agent，之後不能移除）");
await send("issuerB", "tokenS", "mint", [A.deceased, 9_000n], "丁公司 發 9,000 股給被繼承人");
await send("issuerB", "tokenS", "removeAgent", [A.issuerB], "丁公司 removeAgent self");
await send("issuerB", "module", "appointRegistrar", [tokenS, A.opB, A.apB], "丁公司 委任股務代理 B");

const DS = out.didsS.deceased;
const HS = [out.didsS.spouse, out.didsS.child1, out.didsS.child2];
const walletsS = [A.spouse, A.child1, A.child2];
const W3 = [1, 1, 1];
const vS = await makeVcs("S", DS, HS);
await anchorVc("S", "Death", vS.Death);
await anchorVc("S", "Heirship", vS.Heirship);
await send("opB", "module", "openCase", [tokenS, A.deceased, vS.Death.vcHash], "S 受理（凍結）");
const caseS = await caseIdOf("tokenS", A.deceased);
await send("opB", "module", "submitPlan", [caseS, vS.Heirship.vcHash, HS.map(didRef), walletsS], "S 送件（共有期間開始）");

// (b) 推派代表：預設全體同意
await send("spouse", "module", "nominateRepresentative", [caseS, 0n], "S 配偶推派配偶");
await send("child1", "module", "nominateRepresentative", [caseS, 0n], "S 長子推派配偶");
await expectRevert("spouse", "module", "castVote", [caseS, keccak256(toHex("2027 股東常會 第 1 案")), 1], "S 只有 2/3 同意時配偶還不是代表、不能表決", "NotRepresentative");
await send("child2", "module", "nominateRepresentative", [caseS, 0n], "S 次子推派配偶（全體到齊，代表成立）");
const P1 = keccak256(toHex("2027 股東常會 第 1 案（承認決算）"));
await send("spouse", "module", "castVote", [caseS, P1, 1], "S 代表就 9,000 股表決贊成（代表行使股東權）");
await expectRevert("child1", "module", "castVote", [caseS, keccak256(toHex("2027 股東常會 第 2 案")), 0], "S 非代表不能表決", "NotRepresentative");
await expectRevert("spouse", "module", "proposePartition", [caseS, W3], "S 代表不能提分割", "NotOperator");

// (c) 股利：完稅前存一次
await send("issuerB", "module", "depositDividend", [caseS], "S 丁公司存入股利 0.03 MEC（完稅前，進共有帳）", (3n * MEC) / 100n);
await expectRevert("apB", "module", "holdInCommon", [caseS], "S 未完稅不能登記共有", "TaxClearanceMissing");
await anchorVc("S", "TaxClearance", vS.TaxClearance);
await send("opB", "module", "attachTaxClearance", [caseS, vS.TaxClearance.vcHash], "S 補完稅證明");
await send("apB", "module", "holdInCommon", [caseS], "S 覆核登記公同共有");
await expectRevert("spouse", "module", "executePartition", [caseS, ZERO32], "S 代表不能分割或動股份", "NotApprover");

// (P1-1) 受理後發行公司改派股務代理：新經辦／新覆核動不了進行中的案件（案件綁定受理當時的經辦 opB、覆核 apB）
await send("issuerB", "module", "appointRegistrar", [tokenS, A.opB2, A.apB2], "S 丁公司受理後改派股務代理（新經辦 opB2、新覆核 apB2）");
await expectRevert("apB2", "module", "executePartition", [caseS, ZERO32], "S 攻擊：改派後的新覆核想分割共有帳被擋", "NotApprover");
await expectRevert("opB2", "module", "proposePartition", [caseS, W3], "S 攻擊：改派後的新經辦想提自己的分割案被擋", "NotOperator");
await expectRevert("opB2", "module", "requestCancel", [caseS], "S 攻擊：改派後的新經辦想提出撤件被擋", "NotOperator");
await expectRevert("apB2", "module", "cancelCase", [caseS], "S 攻擊：改派後的新覆核想撤件被擋", "NotApprover");
if (!out.registrarSwapS) {
  const cs0 = await read("module", "getCase", [caseS]);
  const reg = await read("module", "registrarOf", [tokenS]);
  out.registrarSwapS = { caseOperator: cs0.operator, caseApprover: cs0.approver, tokenRegistrarNow: { operator: reg[0], approver: reg[1] }, newOperator: A.opB2, newApprover: A.apB2 };
  save();
}
await send("issuerB", "module", "depositDividend", [caseS], "S 丁公司再存股利 0.02 MEC（共有期間第 2 次）", (2n * MEC) / 100n);

// (a) 分割：逐人 EIP-712
await send("opB", "module", "proposePartition", [caseS, W3], "S 提出分割案（應繼分）");
const cs = await read("module", "getCase", [caseS]);
const domain = { name: "SuccessionRegistrar", version: "4", chainId: chain.id, verifyingContract: module_ };
const types = { PartitionConsent: [
  { name: "caseId", type: "uint256" }, { name: "token", type: "address" }, { name: "deceasedDid", type: "bytes32" },
  { name: "heirDid", type: "bytes32" }, { name: "planHash", type: "bytes32" }, { name: "proposalNonce", type: "uint32" },
] };
const msgOf = (i) => ({ caseId: caseS, token: tokenS, deceasedDid: cs.deceasedDid, heirDid: cs.heirDids[i], planHash: cs.planHash, proposalNonce: cs.proposalNonce });
out.eip712 ??= {};
const sigs = [];
for (const [i, who] of [[0, "spouse"], [1, "child1"], [2, "child2"]]) {
  const sig = await acct[who].signTypedData({ domain, types, primaryType: "PartitionConsent", message: msgOf(i) });
  const local = hashTypedData({ domain, types, primaryType: "PartitionConsent", message: msgOf(i) });
  const onchain = await read("module", "consentDigest", [caseS, BigInt(i)]);
  out.eip712[who] = { signer: A[who], digest: onchain, digestMatchesWallet: local === onchain };
  sigs.push(sig);
}
save();
if (!Object.values(out.eip712).every((x) => x.digestMatchesWallet)) throw new Error("錢包端 EIP-712 摘要與合約不一致");
await send("opB", "module", "submitConsent", [caseS, 0n, sigs[0]], "S 送出配偶的 EIP-712 簽章（簽章由本人錢包產生，誰送都可以）");
await send("opB", "module", "submitConsent", [caseS, 1n, sigs[1]], "S 送出長子的 EIP-712 簽章");
await expectRevert("apB", "module", "executePartition", [caseS, ZERO32], "S 缺次子簽章不能分割（留在共有）", "ConsentsIncomplete");
await expectRevert("opB", "module", "submitConsent", [caseS, 0n, sigs[0]], "S 同一張簽章重送被擋", "AlreadyConsented");
await expectRevert("opB", "module", "submitConsent", [caseS, 2n, sigs[0]], "S 拿配偶的簽章冒充次子被擋", "BadSignature");
await expectRevert("opB", "module", "submitConsent", [caseR, 0n, sigs[0]], "S 的簽章拿去 R 案被擋（R 已分割）", "WrongStatus");
await send("opB", "module", "submitConsent", [caseS, 2n, sigs[2]], "S 送出次子的 EIP-712 簽章（全體到齊）");
if (!out.nativeBeforePartitionS) {
  out.nativeBeforePartitionS = await nativeSnap(walletsS);
  save();
}
const pS = await send("apB", "module", "executePartition", [caseS, ZERO32], "S 覆核分割：9,000 股＋0.05 MEC 股利同一筆撥付，次子（KYC 1）兩者一起託管");
if (!out.nativeAfterPartitionS) {
  out.nativeAfterPartitionS = await nativeSnap(walletsS);
  out.partitionBlockS = (pS.receipt?.blockNumber ?? pS.block)?.toString();
  save();
}

// 託管領回
await expectRevert("apB", "module", "claimEscrow", [caseS], "S 股務代理不能替次子領", "NothingEscrowed");
await expectRevert("child2", "module", "claimEscrow", [caseS], "S 次子未取得資格不能領", "NotEligible");
await send("oracle", "regDemo", "setClaim", [A.child2, 1n, 2n], "S 次子 KYC 升到 2（模擬）");
await send("child2", "module", "claimEscrow", [caseS], "S 次子用自己的錢包領回託管股份＋股利（同一筆）");

// ---------- 4b. 撤件兩段式（P1-1）：獨立小案 X（模擬身分；不碰常駐案件與案件 S 的狀態） ----------
out.didsX ??= { deceased: `did:me:demo-r5b-x-deceased-${Date.now()}` };
save();
await send("idAgent", "regDemo", "registerIdentity", [A.deceasedX, didRef(out.didsX.deceased), 158], "X 示範註冊表登記 被繼承人（模擬身分）");
await send("oracle", "regDemo", "setClaim", [A.deceasedX, 1n, 2n], "X 示範 KYC 被繼承人=2（模擬）");
const compX = await deploy("issuerB", "Compliance", [regDemo, false], "compX");
const tokenX = await deploy("issuerB", "SecurityToken", ["示範庚公司普通股（測試，撤件兩段式小案，模擬身分）", "DEMO-X", regDemo, compX], "tokenX");
await send("issuerB", "compX", "bindToken", [tokenX], "X 庚公司 bindToken");
await send("issuerB", "tokenX", "addAgent", [A.issuerB], "X 庚公司 addAgent self");
await send("issuerB", "tokenX", "setSuccessionModule", [module_], "X 庚公司 setSuccessionModule");
await send("issuerB", "tokenX", "mint", [A.deceasedX, 1_000n], "X 庚公司 發 1,000 股給被繼承人");
await send("issuerB", "tokenX", "removeAgent", [A.issuerB], "X 庚公司 removeAgent self");
await send("issuerB", "module", "appointRegistrar", [tokenX, A.opB, A.apB], "X 庚公司 委任股務代理（經辦 opB、覆核 apB）");
const vX = await makeVcs("X", out.didsX.deceased, [`did:me:demo-r5b-x-heir-${out.didsX.deceased.split("-").pop()}`]);
await anchorVc("X", "Death", vX.Death);
await send("opB", "module", "openCase", [tokenX, A.deceasedX, vX.Death.vcHash], "X 受理（凍結被繼承人）");
const caseX = await caseIdOf("tokenX", A.deceasedX);
await expectRevert("apB", "module", "cancelCase", [caseX], "X 覆核不能自己撤件（經辦還沒申請）", "CancelNotRequested");
await expectRevert("opB", "module", "cancelCase", [caseX], "X 經辦不能自己核准撤件", "NotApprover");
await expectRevert("apB", "module", "requestCancel", [caseX], "X 覆核不能代經辦提出撤件", "NotOperator");
await send("opB", "module", "requestCancel", [caseX], "X 經辦提出撤件申請（第一段）");
if (!out.cancelX?.afterRequest) {
  const s0 = await read("module", "caseStatus", [caseX]);
  const g0 = await read("module", "getCase", [caseX]);
  out.cancelX = { caseId: caseX.toString(), afterRequest: { status: Number(s0[0]), cancelRequested: g0.cancelRequested, deceasedFrozen: await read("tokenX", "isFrozen", [A.deceasedX]) } };
  save();
}
if (out.cancelX.afterRequest.status !== 1 || !out.cancelX.afterRequest.deceasedFrozen) throw new Error("X 經辦申請後案件應仍是已受理且凍結");
await send("issuerB", "module", "appointRegistrar", [tokenX, A.opB2, A.apB2], "X 庚公司申請撤件後改派股務代理（新經辦 opB2、新覆核 apB2）");
await expectRevert("apB2", "module", "cancelCase", [caseX], "X 攻擊：改派後的新覆核想核准撤件被擋", "NotApprover");
await send("apB", "module", "cancelCase", [caseX], "X 受理當時的覆核核准撤件（第二段：解除凍結）");
if (!out.cancelX.afterCancel) {
  const s1 = await read("module", "caseStatus", [caseX]);
  out.cancelX.afterCancel = {
    status: Number(s1[0]), deceasedFrozen: await read("tokenX", "isFrozen", [A.deceasedX]),
    activeCase: (await read("module", "activeCase", [tokenX, A.deceasedX])).toString(), deceasedShares: (await read("tokenX", "balanceOf", [A.deceasedX])).toString(),
  };
  save();
}

// ---------- 5. 規則 2b 示範（示範註冊表、模擬 DidInfo；結果一律標「模擬」） ----------
out.dids2b ??= (() => {
  const t = Date.now();
  return { k1: `did:me:demo-r5-k1-${t}`, k2: `did:me:demo-r5-k2-${t}` };
})();
save();
const d1 = didRef(out.dids2b.k1);
const d2 = didRef(out.dids2b.k2);
// 模擬 DidInfo：KYC 2、ACTIVE、沒有子帳戶、主帳戶＝K1／K2、meHeight 1（模擬值，不是 ME 鏈高度）
await send("oracle", "regDemo", "relayDidInfo", [d1, 2, true, ZERO, A.k1, 2, 1n], "2b 模擬 DidInfo K1（主帳戶公鑰 ethsecp256k1 → 來源 2）");
await send("oracle", "regDemo", "relayDidInfo", [d2, 2, true, ZERO, A.k2, 0, 1n], "2b 模擬 DidInfo K2（主帳戶公鑰未登記 → 沒有錢包）");
if (!out.rule2b?.before) {
  const [w1, s1] = await read("regDemo", "walletOf", [d1]);
  const [w2, s2] = await read("regDemo", "walletOf", [d2]);
  out.rule2b = {
    simulated: true,
    k1: { address: A.k1, walletOf: { wallet: w1, source: Number(s1) }, isVerified: await read("regDemo", "isVerified", [A.k1]) },
    k2: { address: A.k2, before: { wallet: w2, source: Number(s2), isVerified: await read("regDemo", "isVerified", [A.k2]) } },
    before: true,
  };
  save();
}
await expectRevert("idAgent", "regDemo", "proveMainAccount", [d2], "2b 陌生位址替 K2 自證主帳戶被擋（模擬）", "NotMainAccount");
await send("k2", "regDemo", "proveMainAccount", [d2], "2b K2 自己送 EVM 交易自證主帳戶 → 來源 3（模擬身分）");
{
  const [w2, s2] = await read("regDemo", "walletOf", [d2]);
  out.rule2b.k2.after = { wallet: w2, source: Number(s2), isVerified: await read("regDemo", "isVerified", [A.k2]) };
  save();
}

// ---------- 6. 讀回鏈上狀態 ----------
const bal = (tok, w) => read(tok, "balanceOf", [w]);
const summary = { R: { caseId: caseR, holders: {} }, S: { caseId: caseS, holders: {} } };
out.violations = out.steps.filter((s) => s.simulated).map((s) => ({ step: s.step, fn: s.fn, reverted: s.reverted }));
for (const [i, d] of R.heirs.entries()) {
  const w = walletsR[i];
  const before = out.nativeBeforePartitionR[w];
  const after = out.nativeAfterPartitionR[w];
  summary.R.holders[d] = {
    label: d === MEMBER_DID ? MEMBER_LABEL : d,
    kycLevel: relayOf(d).kycLevel, mainKeyType: relayOf(d).mainKeyType, walletSource: relayOf(d).walletSource, planWallet: w,
    shares: w === ZERO ? "0（沒有可驗證錢包）" : (await bal("tokenR", w)).toString(),
    nativeDeltaAtPartitionWei: w === ZERO || before === undefined ? null : (BigInt(after) - BigInt(before)).toString(),
    escrowedShares: (await read("module", "escrowed", [caseR, didRef(HR[i])])).toString(),
    escrowedDividendWei: (await read("module", "escrowedDividend", [caseR, didRef(HR[i])])).toString(),
  };
}
summary.R.deceasedShares = (await bal("tokenR", subOf(R.deceased))).toString();
for (const [i, w] of ["spouse", "child1", "child2"].entries()) {
  summary.S.holders[w] = {
    address: A[w], shares: (await bal("tokenS", A[w])).toString(), nativeWei: (await pub.getBalance({ address: A[w] })).toString(),
    nativeDeltaAtPartitionWei: (BigInt(out.nativeAfterPartitionS[A[w]]) - BigInt(out.nativeBeforePartitionS[A[w]])).toString(),
    escrowedShares: (await read("module", "escrowed", [caseS, didRef(HS[i])])).toString(),
    escrowedDividendWei: (await read("module", "escrowedDividend", [caseS, didRef(HS[i])])).toString(),
  };
}
summary.moduleShares = { R: (await bal("tokenR", module_)).toString(), S: (await bal("tokenS", module_)).toString() };
summary.moduleNativeWei = (await pub.getBalance({ address: module_ })).toString();
summary.dividendHeldWei = (await read("module", "dividendHeld")).toString();
summary.moduleEqualsHeld = summary.moduleNativeWei === summary.dividendHeldWei;
summary.heldIsGranular = BigInt(summary.dividendHeldWei) % 10n ** 10n === 0n;
summary.voteP1 = (await read("module", "voteOf", [caseS, P1])).toString();
summary.statusR = Number((await read("module", "caseStatus", [caseR]))[0]);
summary.statusS = Number((await read("module", "caseStatus", [caseS]))[0]);
summary.X = { caseId: caseX.toString(), status: Number((await read("module", "caseStatus", [caseX]))[0]), deceasedShares: (await bal("tokenX", A.deceasedX)).toString(), deceasedFrozen: await read("tokenX", "isFrozen", [A.deceasedX]) };
summary.memberMainNonce = await pub.getTransactionCount({ address: relayOf(MEMBER_DID).mainAccount });
summary.memberMainTokenR = (await bal("tokenR", relayOf(MEMBER_DID).mainAccount)).toString();
summary.deployerBalanceAfter = (await pub.getBalance({ address: A.deployer })).toString();
out.summary = summary;
const blocks = out.steps.filter((s) => s.block).map((s) => Number(s.block));
out.stats = {
  steps: out.steps.length, ok: out.steps.filter((s) => s.ok).length, failed: out.steps.filter((s) => !s.ok).length,
  tx: out.steps.filter((s) => s.tx).length, simulated: out.steps.filter((s) => s.simulated).length,
  fromBlock: Math.min(...blocks), toBlock: Math.max(...blocks), startedAt: out.steps[0]?.at, finishedAt: out.steps.at(-1)?.at,
};
out.finished = true;
save();
console.log("完成：", J({ contracts: out.contracts, stats: out.stats, memberSlot: { kind: out.memberSlot.kind, src: out.memberSlot.registryWalletSource }, moduleNativeWei: summary.moduleNativeWei, dividendHeldWei: summary.dividendHeldWei }));
