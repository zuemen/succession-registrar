// v4 第 3 輪：ME 測試網 EVM（chain id 400）上的「未分割遺產狀態機」＋ME 原生閘門。
// 用法：先在 contracts/succession-evm 跑 `forge build`，再 `node flow-v4.mjs`（可重跑：已完成步驟會跳過）。
// 金鑰：沿用 heirscan/.secrets/evm-keys.json 的拋棄式測試鑰（.gitignore 擋）；絕不使用本人錢包；只印位址與 tx，不印私鑰。
//
// 兩個案件，誠實分工：
//   案件 R（ME 原生）：被繼承人與 3 位繼承人都是「ME 測試網上真實存在的 ME ID」（唯讀樣本，不是真人遺產）。
//     中繼照 REST /metaearth/did/didInfo 寫入 kycLevel、狀態、sub_account 與查詢高度；受領錢包＝sub_account。
//     我們沒有這些 ME ID 的私鑰，所以分割走「法院裁判書錨點替代全體同意」，共有期間股利用 MEC 存入並同筆撥付到 sub_account。
//   案件 S（狀態機全套）：繼承人是我們的拋棄式錢包（模擬身分，放在另一份允許手動登記的示範註冊表，結果標「模擬」），
//     走推派代表 → 代表表決 → 完稅前後各存一次 MEC 股利 → 逐人 EIP-712 簽分割同意 → 同筆撥付 → 次子取得資格後自己領回股份＋股利。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient, createWalletClient, http, defineChain, BaseError, ContractFunctionRevertedError, keccak256, toHex, hashTypedData,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { makeMockIssuer, issue, present, memoryStatusList, verifyPresentation } from "../../engine/src/vc.ts";
import { toEvmAnchor, didRef, partitionClaimHash, statutoryWeights } from "../../engine/src/succession.ts";
import { readDidInfoForRelay } from "../../engine/src/relay.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const ART = resolve(ROOT, "contracts/succession-evm/out");
const OUT = resolve(here, process.env.OUT ?? "out-testnet-evm-v4.json");
const EVM_RPC = process.env.EVM_RPC ?? "http://118.175.0.249:8545";
const ME_REST = process.env.ME_REST ?? "http://118.175.0.249:1317";
const chain = defineChain({ id: Number(process.env.CHAIN_ID ?? 400), name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } });
const J = (x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v));

const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { round: 3, chainId: chain.id, rpc: EVM_RPC, meRest: ME_REST, steps: [], contracts: {}, relay: {} };
const save = () => writeFileSync(OUT, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
const done = (name) => out.steps.find((s) => s.step === name && s.ok);
const log = (step, ok, extra = {}) => {
  out.steps.push({ step, ok, at: new Date().toISOString(), ...extra });
  save();
  console.log(ok ? "OK  " : "FAIL", step, J(extra));
};

const keys = JSON.parse(readFileSync(resolve(ROOT, ".secrets/evm-keys.json"), "utf8"));
const acct = Object.fromEntries(Object.entries(keys).map(([r, k]) => [r, privateKeyToAccount(k.privateKey)]));
const A = Object.fromEntries(Object.entries(acct).map(([r, a]) => [r, a.address]));
const pub = createPublicClient({ chain, transport: http() });
const wal = (role) => createWalletClient({ account: acct[role], chain, transport: http() });
const art = (name) => JSON.parse(readFileSync(resolve(ART, `${name}.sol/${name}.json`), "utf8"));
const ABI = Object.fromEntries(["CredentialAnchor", "IdentityRegistry", "Compliance", "SecurityToken", "SuccessionModule"].map((n) => [n, art(n).abi]));
const TYPES = { anchors: "CredentialAnchor", regMe: "IdentityRegistry", regDemo: "IdentityRegistry", module: "SuccessionModule", compR: "Compliance", compS: "Compliance", tokenR: "SecurityToken", tokenS: "SecurityToken" };
const MEC = 10n ** 16n; // ME EVM：1 MEC = 1e16 wei（實測）
const ZERO32 = "0x" + "0".repeat(64);

async function deploy(role, name, args, key) {
  if (out.contracts[key]) return out.contracts[key];
  const a = art(name);
  const hash = await wal(role).deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`部署失敗 ${name}`);
  out.contracts[key] = r.contractAddress;
  log(`deploy ${key}`, true, { tx: hash, address: r.contractAddress, gasUsed: r.gasUsed, block: r.blockNumber });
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
  const r = await pub.waitForTransactionReceipt({ hash });
  log(name, r.status === "success", { tx: hash, from: A[role], gasUsed: r.gasUsed, block: r.blockNumber });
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
    log(name, ok, { simulated: true, by: A[role], reverted: errName, args: rev?.data?.args, expected: want });
    if (!ok) throw new Error(`${name}：預期 ${want}，實際 ${errName}`);
  }
}

const read = (contract, fn, args = []) => pub.readContract({ address: out.contracts[contract], abi: ABI[TYPES[contract]], functionName: fn, args });

if (process.env.LOCAL_ANVIL) for (const a of Object.values(A)) await pub.request({ method: "anvil_setBalance", params: [a, "0x56BC75E2D63100000"] }); // 本機演練用，不算證據
// ---------- 0. 資金（拋棄式 deployer → 角色）；gas price 實測 7 wei，手續費可忽略，主要是股利用的 MEC ----------
for (const [r, need] of [["issuerA", MEC / 5n], ["issuerB", MEC / 5n], ["spouse", MEC / 20n], ["child1", MEC / 20n], ["child2", MEC / 20n]]) {
  const bal = await pub.getBalance({ address: A[r] });
  if (bal < need && !done(`fund ${r}`)) {
    const hash = await wal("deployer").sendTransaction({ to: A[r], value: need - bal + MEC / 100n });
    await pub.waitForTransactionReceipt({ hash });
    log(`fund ${r}`, true, { tx: hash, to: A[r] });
  }
}

// ---------- 1. 部署 ----------
const anchors = await deploy("deployer", "CredentialAnchor", [], "anchors");
const regMe = await deploy("deployer", "IdentityRegistry", [false], "regMe"); // 正式：只收 ME DidInfo 中繼
const regDemo = await deploy("deployer", "IdentityRegistry", [true], "regDemo"); // 示範：模擬身分（案件 S）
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
const R = { deceased: "1788228745701", heirs: ["1788228745702", "1788228745703", "2602273538161"] };
for (const did of [R.deceased, ...R.heirs]) {
  if (out.relay[did]?.tx) continue;
  const a = await readDidInfoForRelay(did, ME_REST);
  const r = await send("oracle", "regMe", "relayDidInfo", [a.didHash, a.kycLevel, a.active, a.subAccount, BigInt(a.meHeight)], `ME 中繼 DidInfo ${did}`);
  out.relay[did] = { ...a, tx: r.tx };
  save();
}
const subOf = (did) => out.relay[did].subAccount;
await expectRevert("idAgent", "regMe", "registerIdentity", [A.spouse, didRef(`did:me:${R.heirs[0]}`), 158], "正式註冊表不收手動綁定（不能把別的錢包綁到 ME ID）", "ManualIdentityDisabled");
await expectRevert("oracle", "regMe", "setClaim", [subOf(R.heirs[0]), 1n, 2n], "正式註冊表 KYC 等級不能手填", "ManualIdentityDisabled");
{
  const a = out.relay[R.heirs[0]];
  await expectRevert("oracle", "regMe", "relayDidInfo", [a.didHash, a.kycLevel, a.active, a.subAccount, BigInt(a.meHeight)], "舊高度的 DidInfo 不能覆蓋", "StaleMeHeight");
}

await send("issuerA", "compR", "bindToken", [tokenR], "丙公司 bindToken");
await send("issuerA", "tokenR", "addAgent", [A.issuerA], "丙公司 addAgent self");
await send("issuerA", "tokenR", "addAgent", [module_], "丙公司 addAgent module");
await send("issuerA", "tokenR", "mint", [subOf(R.deceased), 10_000n], "丙公司 發 10,000 股給被繼承人 sub_account");
await send("issuerA", "tokenR", "removeAgent", [A.issuerA], "丙公司 removeAgent self（發行公司不能繞過閘門）");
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
const walletsR = R.heirs.map(subOf); // 受領錢包＝sub_account；KYC 一級的那位沒有子帳戶 → 零位址
// 份數 [1,1,1]（應繼分各 1/3，分母＝全部相加）。第 3 輪（2026-11-11）用的是萬分比 [3334,3333,3333]，9,000 股分成 3000／2999／3001；
// 獨立審查 v4 後合約改成份數，下一輪起三人均分就是各 3,000 股。第 3 輪的紀錄不重寫。
const BPS3 = statutoryWeights({ spouse: true, descendants: 2, parents: 0, siblings: 0, grandparents: 0 });
const caseIdOf = async (tok, deceased) => await read("module", "activeCase", [out.contracts[tok], deceased]);

await send("opA", "module", "openCase", [tokenR, subOf(R.deceased), vR.Death.vcHash], "R 受理（凍結被繼承人 sub_account）");
const caseR = await caseIdOf("tokenR", subOf(R.deceased));
await send("opA", "module", "submitPlan", [caseR, vR.Heirship.vcHash, HR.map(didRef), walletsR], "R 送件（繼承人＝3 個真 ME ID，受領錢包＝各自 sub_account）");
await expectRevert("apA", "module", "holdInCommon", [caseR], "R 未完稅不能登記共有（稅沒繳清一股不動）", "TaxClearanceMissing");
await anchorVc("R", "TaxClearance", vR.TaxClearance);
await send("opA", "module", "attachTaxClearance", [caseR, vR.TaxClearance.vcHash], "R 補完稅證明");
await send("apA", "module", "holdInCommon", [caseR], "R 覆核登記公同共有");
await send("issuerA", "module", "depositDividend", [caseR], "R 丙公司存入共有期間股利 0.03 MEC", (3n * MEC) / 100n);
await send("opA", "module", "proposePartition", [caseR, BPS3], "R 提出分割案（應繼分 1/3）");
await expectRevert("apA", "module", "executePartition", [caseR, ZERO32], "R 沒有全體簽章不能分割", "ConsentsIncomplete");
const courtR = keccak256(toHex(`模擬法院裁判書（測試）R ${out.contracts.module}`));
if (!done("R 模擬法院錨定裁判書（替代全體同意）")) {
  await send("notary", "anchors", "anchor", [courtR, 5, didRef(DR), partitionClaimHash(HR, BPS3, walletsR)], "R 模擬法院錨定裁判書（替代全體同意）");
}
if (!out.nativeBeforePartitionR) {
  out.nativeBeforePartitionR = {};
  for (const w of walletsR) if (!/^0x0{40}$/.test(w)) out.nativeBeforePartitionR[w] = (await pub.getBalance({ address: w })).toString();
  save();
}
await send("apA", "module", "executePartition", [caseR, courtR], "R 覆核分割：股份＋MEC 股利同一筆撥到 sub_account；KYC 一級者託管");

// ---------- 4. 案件 S：狀態機全套（模擬身分） ----------
out.didsS ??= (() => {
  const t = Date.now();
  return { deceased: `did:me:demo-v4-deceased-${t}`, spouse: `did:me:demo-v4-spouse-${t}`, child1: `did:me:demo-v4-child1-${t}`, child2: `did:me:demo-v4-child2-${t}` };
})();
save();
for (const [who, lvl] of [["deceased", 2], ["spouse", 2], ["child1", 2], ["child2", 1]]) {
  await send("idAgent", "regDemo", "registerIdentity", [A[who], didRef(out.didsS[who]), 158], `S 示範註冊表登記 ${who}（模擬身分）`);
  await send("oracle", "regDemo", "setClaim", [A[who], 1n, BigInt(lvl)], `S 示範 KYC ${who}=${lvl}（模擬）`);
}
await send("issuerB", "compS", "bindToken", [tokenS], "丁公司 bindToken");
await send("issuerB", "tokenS", "addAgent", [A.issuerB], "丁公司 addAgent self");
await send("issuerB", "tokenS", "addAgent", [module_], "丁公司 addAgent module");
await send("issuerB", "tokenS", "mint", [A.deceased, 9_000n], "丁公司 發 9,000 股給被繼承人");
await send("issuerB", "tokenS", "removeAgent", [A.issuerB], "丁公司 removeAgent self");
await send("issuerB", "module", "appointRegistrar", [tokenS, A.opB, A.apB], "丁公司 委任股務代理 B");

const DS = out.didsS.deceased;
const HS = [out.didsS.spouse, out.didsS.child1, out.didsS.child2];
const walletsS = [A.spouse, A.child1, A.child2];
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
await expectRevert("spouse", "module", "proposePartition", [caseS, BPS3], "S 代表不能提分割", "NotOperator");

// (c) 股利：完稅前存一次
await send("issuerB", "module", "depositDividend", [caseS], "S 丁公司存入股利 0.03 MEC（完稅前，進共有帳）", (3n * MEC) / 100n);
await expectRevert("apB", "module", "holdInCommon", [caseS], "S 未完稅不能登記共有", "TaxClearanceMissing");
await anchorVc("S", "TaxClearance", vS.TaxClearance);
await send("opB", "module", "attachTaxClearance", [caseS, vS.TaxClearance.vcHash], "S 補完稅證明");
await send("apB", "module", "holdInCommon", [caseS], "S 覆核登記公同共有");
await expectRevert("spouse", "module", "executePartition", [caseS, ZERO32], "S 代表不能分割或動股份", "NotApprover");
await send("issuerB", "module", "depositDividend", [caseS], "S 丁公司再存股利 0.02 MEC（共有期間第 2 次）", (2n * MEC) / 100n);

// (a) 分割：逐人 EIP-712
await send("opB", "module", "proposePartition", [caseS, BPS3], "S 提出分割案（應繼分）");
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
const balBefore = {};
for (const w of ["spouse", "child1", "child2"]) balBefore[w] = (await pub.getBalance({ address: A[w] })).toString();
out.nativeBeforePartitionS = balBefore;
save();
await send("apB", "module", "executePartition", [caseS, ZERO32], "S 覆核分割：9,000 股＋0.05 MEC 股利同一筆撥付，次子（KYC 1）兩者一起託管");

// 託管領回
await expectRevert("apB", "module", "claimEscrow", [caseS], "S 股務代理不能替次子領", "NothingEscrowed");
await expectRevert("child2", "module", "claimEscrow", [caseS], "S 次子未取得資格不能領", "NotEligible");
await send("oracle", "regDemo", "setClaim", [A.child2, 1n, 2n], "S 次子 KYC 升到 2（模擬）");
await send("child2", "module", "claimEscrow", [caseS], "S 次子用自己的錢包領回託管股份＋股利（同一筆）");

// ---------- 5. 讀回鏈上狀態 ----------
const bal = (tok, w) => read(tok, "balanceOf", [w]);
const summary = { R: { caseId: caseR, holders: {} }, S: { caseId: caseS, holders: {} } };
for (const [i, d] of R.heirs.entries()) {
  const w = walletsR[i];
  summary.R.holders[d] = {
    kycLevel: out.relay[d].kycLevel, subAccount: w,
    shares: w === "0x" + "0".repeat(40) ? "0（沒有子帳戶）" : (await bal("tokenR", w)).toString(),
    nativeWei: w === "0x" + "0".repeat(40) ? "0" : (await pub.getBalance({ address: w })).toString(),
    escrowedShares: (await read("module", "escrowed", [caseR, didRef(HR[i])])).toString(),
    escrowedDividendWei: (await read("module", "escrowedDividend", [caseR, didRef(HR[i])])).toString(),
  };
}
summary.R.deceasedShares = (await bal("tokenR", subOf(R.deceased))).toString();
for (const [i, w] of ["spouse", "child1", "child2"].entries()) {
  summary.S.holders[w] = {
    address: A[w], shares: (await bal("tokenS", A[w])).toString(), nativeWei: (await pub.getBalance({ address: A[w] })).toString(),
    escrowedShares: (await read("module", "escrowed", [caseS, didRef(HS[i])])).toString(),
  };
}
summary.moduleShares = { R: (await bal("tokenR", module_)).toString(), S: (await bal("tokenS", module_)).toString() };
summary.moduleNativeWei = (await pub.getBalance({ address: module_ })).toString();
summary.dividendHeldWei = (await read("module", "dividendHeld")).toString();
summary.voteP1 = (await read("module", "voteOf", [caseS, P1])).toString();
summary.statusR = (await read("module", "getCase", [caseR])).status;
summary.statusS = (await read("module", "getCase", [caseS])).status;
out.summary = summary;
save();
console.log("完成：", J({ contracts: out.contracts, summary }));
