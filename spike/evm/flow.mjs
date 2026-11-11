// v3 繼承過戶所：在 ME 測試網 EVM（chain id 400）部署並跑一輪完整繼承過戶。
// 注意：本檔對應 v3 合約（commit c4fecc9，第 2 輪）；v4 合約介面已改，第 3 輪請用 flow-v4.mjs。
// 用法：先在 contracts/succession-evm 跑 `forge build`，再 `node flow.mjs`（可重跑：已完成的步驟會跳過）。
// 金鑰：EVM 拋棄式測試鑰在 heirscan/.secrets/evm-keys.json（.gitignore 擋），Cosmos 拋棄式 deployer 在 .secrets/demo-keys.json。
// 絕不使用本人錢包；畫面只印位址與 tx，不印私鑰。結果寫 out-testnet-evm.json，前端資料寫 web/public/demo-case.json。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, defineChain, BaseError, ContractFunctionRevertedError } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { SigningStargateClient, GasPrice } from "@cosmjs/stargate";
import { toBech32, fromHex } from "@cosmjs/encoding";
import { loadWallets } from "../testnet/keys.mjs";
import { makeMockIssuer, issue, present, memoryStatusList } from "../../engine/src/vc.ts";
import { checkPackage, toEvmAnchor, didRef, statutoryBps, previewSplit } from "../../engine/src/succession.ts";
import { verifyPresentation } from "../../engine/src/vc.ts";
import { exportWeb } from "./export-web.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const ART = resolve(ROOT, "contracts/succession-evm/out");
const OUT = resolve(here, process.env.OUT ?? "out-testnet-evm.json");
const EVM_RPC = process.env.EVM_RPC ?? "http://118.175.0.249:8545";
const COSMOS_RPC = process.env.COSMOS_RPC ?? "http://118.175.0.249:26657";
const chain = defineChain({ id: Number(process.env.CHAIN_ID ?? 400), name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } });

const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: chain.id, rpc: EVM_RPC, steps: [], contracts: {}, cases: {} };
const save = () => writeFileSync(OUT, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
const done = (name) => out.steps.find((s) => s.step === name && s.ok);
const log = (step, ok, extra = {}) => {
  out.steps.push({ step, ok, at: new Date().toISOString(), ...extra });
  save();
  console.log(ok ? "OK  " : "FAIL", step, JSON.stringify(extra, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
};

const keys = JSON.parse(readFileSync(resolve(ROOT, ".secrets/evm-keys.json"), "utf8"));
const acct = Object.fromEntries(Object.entries(keys).map(([r, k]) => [r, privateKeyToAccount(k.privateKey)]));
const pub = createPublicClient({ chain, transport: http() });
const wal = (role) => createWalletClient({ account: acct[role], chain, transport: http() });
const art = (name) => JSON.parse(readFileSync(resolve(ART, `${name}.sol/${name}.json`), "utf8"));
const ABI = Object.fromEntries(["CredentialAnchor", "IdentityRegistry", "Compliance", "SecurityToken", "SuccessionModule"].map((n) => [n, art(n).abi]));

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

async function send(role, contract, fn, args, name = `${role}.${fn}`) {
  if (done(name)) return done(name);
  let hash;
  for (let i = 0; ; i++) {
    try {
      hash = await wal(role).writeContract({ address: out.contracts[contract], abi: ABI[contractType(contract)], functionName: fn, args });
      break;
    } catch (e) {
      // 測試網節點偶爾回舊的 nonce（invalid nonce / sequence），等幾秒重試，最多 3 次
      if (i >= 3 || !/invalid nonce|sequence/i.test(String(e?.details ?? e?.message))) throw e;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash });
  log(name, r.status === "success", { tx: hash, gasUsed: r.gasUsed, block: r.blockNumber });
  if (r.status !== "success") throw new Error(`交易失敗 ${name}`);
  return { tx: hash, receipt: r };
}

/** 預期會被擋的動作：用 eth_call 模擬，記下合約回的錯誤名稱（不送交易、不花手續費） */
async function expectRevert(role, contract, fn, args, name, want) {
  if (done(name)) return;
  try {
    await pub.simulateContract({ account: acct[role], address: out.contracts[contract], abi: ABI[contractType(contract)], functionName: fn, args });
    log(name, false, { error: "沒有被擋（不符預期）" });
    throw new Error(`${name} 應該被擋`);
  } catch (e) {
    const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    const errName = rev?.data?.errorName ?? rev?.reason ?? String(e.shortMessage ?? e.message).slice(0, 120);
    const ok = errName === want;
    log(name, ok, { simulated: true, reverted: errName, expected: want });
    if (!ok) throw new Error(`${name}：預期 ${want}，實際 ${errName}`);
  }
}

const TYPES = { anchors: "CredentialAnchor", registry: "IdentityRegistry", module: "SuccessionModule", compA: "Compliance", compB: "Compliance", tokenA: "SecurityToken", tokenB: "SecurityToken" };
const contractType = (k) => TYPES[k];
const A = Object.fromEntries(Object.entries(acct).map(([r, a]) => [r, a.address]));

// 單位注意（實測）：ME EVM 的 evm_denom 是 umec，EVM 端 1 umec = 1e10 wei → 1 MEC = 1e16 wei（不是 1e18）。
const MEC = 10n ** 16n;
const fmtMec = (w) => `${Number(w) / 1e16} MEC`;
// ---------- 0. 資金：Cosmos 拋棄式 deployer → EVM 拋棄式 deployer → 各角色 ----------
{
  const bal = await pub.getBalance({ address: A.deployer });
  console.log("EVM deployer", A.deployer, "餘額", fmtMec(bal));
  if (bal < MEC && process.env.LOCAL_ANVIL) {
    for (const a of Object.values(A)) await pub.request({ method: "anvil_setBalance", params: [a, "0x56BC75E2D63100000"] }); // 本機演練用（anvil gas 價較高），不算證據
  } else if (bal < MEC) {
    const W = await loadWallets("me");
    const cli = await SigningStargateClient.connectWithSigner(COSMOS_RPC, W.deployer.wallet, { gasPrice: GasPrice.fromString("0.1umec") });
    const to = toBech32("me", fromHex(A.deployer.slice(2)));
    const r = await cli.sendTokens(W.deployer.address, to, [{ denom: "umec", amount: "2000000" }], 1.6, "succession-registrar evm funding");
    log("fund evm deployer (cosmos bank send 2 MEC)", r.code === 0, { tx: r.transactionHash, from: W.deployer.address, to });
    for (let i = 0; i < 20 && (await pub.getBalance({ address: A.deployer })) < MEC; i++) await new Promise((s) => setTimeout(s, 1500));
  }
  for (const r of ["idAgent", "child2", "oracle", "household", "taxOffice", "notary", "issuerA", "issuerB", "opA", "apA", "opB", "apB"]) {
    if ((await pub.getBalance({ address: A[r] })) < MEC / 20n) {
      const hash = await wal("deployer").sendTransaction({ to: A[r], value: MEC / 10n }); // 每個角色 0.1 MEC
      await pub.waitForTransactionReceipt({ hash });
      log(`fund ${r}`, true, { tx: hash });
    }
  }
}

// ---------- 1. 部署 ----------
const anchors = await deploy("deployer", "CredentialAnchor", [], "anchors");
const registry = await deploy("deployer", "IdentityRegistry", [], "registry");
const module_ = await deploy("deployer", "SuccessionModule", [anchors], "module");
const compA = await deploy("issuerA", "Compliance", [registry, false], "compA");
const tokenA = await deploy("issuerA", "SecurityToken", ["示範甲公司普通股（測試）", "DEMO-A", registry, compA], "tokenA");
const compB = await deploy("issuerB", "Compliance", [registry, true], "compB");
const tokenB = await deploy("issuerB", "SecurityToken", ["示範乙公司特別股（測試，限專業投資人）", "DEMO-B", registry, compB], "tokenB");

// ---------- 2. 信任清單、身分：身分登記（idAgent）與 KYC 等級聲明（oracle）拆成兩把鑰（審查 v3 P1-2）。
// 示範角色的 ME ID 與等級是模擬值，oracle 直接寫入；正式版由 oracle 讀 ME 鏈上 didInfo 後寫入。 ----------
await send("deployer", "anchors", "setIssuer", [A.household, (1n << 1n) | (1n << 2n)], "anchors.setIssuer household");
await send("deployer", "anchors", "setIssuer", [A.taxOffice, 1n << 3n], "anchors.setIssuer taxOffice");
await send("deployer", "anchors", "setIssuer", [A.notary, 1n << 4n], "anchors.setIssuer notary");
await send("deployer", "registry", "setAgent", [A.idAgent, true], "registry.setAgent idAgent");
await send("deployer", "registry", "setTrustedIssuer", [1n, A.oracle, true], "registry.trust oracle topic1");
await send("deployer", "registry", "setTrustedIssuer", [2n, A.oracle, true], "registry.trust oracle topic2");

out.dids ??= (() => {
  const t = Date.now();
  return { deceased: `did:me:demo-deceased-${t}`, spouse: `did:me:demo-spouse-${t}`, child1: `did:me:demo-child1-${t}`, child2: `did:me:demo-child2-${t}`, escrow: `escrow:succession-registrar-${t}` };
})();
save();
const people = [
  ["deceased", A.deceased, 2, 1],
  ["spouse", A.spouse, 2, 1],
  ["child1", A.child1, 2, 0],
  ["child2", A.child2, 1, 0], // KYC 只有 1 級 → 不合格
  ["escrow", module_, 2, 1],
];
for (const [who, w, lvl, pro] of people) {
  await send("idAgent", "registry", "registerIdentity", [w, didRef(out.dids[who]), 158], `idAgent.registerIdentity ${who}`);
  await send("oracle", "registry", "setClaim", [w, 1n, BigInt(lvl)], `oracle.kycLevel ${who}=${lvl}`);
  await send("oracle", "registry", "setClaim", [w, 2n, BigInt(pro)], `oracle.professional ${who}=${pro}`);
}

// ---------- 3. 發行公司：綁合規、加 agent、發股給被繼承人、委任股務代理（經辦／覆核） ----------
for (const [iss, comp, tok, op, ap, amt] of [["issuerA", "compA", "tokenA", "opA", "apA", 10_000n], ["issuerB", "compB", "tokenB", "opB", "apB", 3_001n]]) {
  await send(iss, comp, "bindToken", [out.contracts[tok]], `${iss}.bindToken`);
  await send(iss, tok, "addAgent", [A[iss]], `${iss}.addAgent self`);
  await send(iss, tok, "addAgent", [module_], `${iss}.addAgent module`);
  await send(iss, tok, "mint", [A.deceased, amt], `${iss}.mint deceased ${amt}`);
  await send(iss, tok, "removeAgent", [A[iss]], `${iss}.removeAgent self（只留模組當 agent，發行公司不能繞過閘門）`);
  await send(iss, "module", "appointRegistrar", [out.contracts[tok], A[op], A[ap]], `${iss}.appointRegistrar`);
}

// ---------- 4. 憑證：模擬戶政／國稅局／公證人發 SD-JWT VC → 驗證 → 各發行方自己送錨點 ----------
const issuers = { household: makeMockIssuer("模擬戶政事務所（測試）"), tax: makeMockIssuer("模擬國稅局（測試）"), notary: makeMockIssuer("模擬公證人（測試）") };
const trusted = [
  { did: issuers.household.did, kinds: ["Death", "Heirship"] },
  { did: issuers.tax.did, kinds: ["TaxClearance"] },
  { did: issuers.notary.did, kinds: ["Partition"] },
];
const st = memoryStatusList();
const D = out.dids.deceased;
const HEIRS = [out.dids.spouse, out.dids.child1, out.dids.child2];
const BPSX = statutoryBps({ spouse: true, descendants: 2, parents: 0, siblings: 0, grandparents: 0 }); // 依應繼分，全體同意
const pkg = {
  Death: present(issue(issuers.household, { kind: "Death", subjectDid: D, visible: { deathAfterNewReserveLaw: false }, hidden: { deathDate: "（模擬）" }, statusIdx: 1 }), []),
  Heirship: present(issue(issuers.household, { kind: "Heirship", subjectDid: D, visible: { heirs: HEIRS }, hidden: { names: ["（模擬）"] }, statusIdx: 2 }), []),
  TaxClearance: present(issue(issuers.tax, { kind: "TaxClearance", subjectDid: D, visible: { certType: "cleared" }, hidden: { caseNo: "（模擬）" }, statusIdx: 3 }), []),
  Partition: present(issue(issuers.notary, { kind: "Partition", subjectDid: D, visible: { heirs: HEIRS, bps: BPSX, wallets: [A.spouse, A.child1, A.child2] }, hidden: {}, statusIdx: 4 }), []),
};
const check = await checkPackage(pkg, { trusted, status: st.check, deceasedDid: D });
log("offchain checkPackage", check.canExecute, { lamps: check.lamps.map((l) => `${l.label}:${l.lamp}`), route: check.route });
const anc = {};
for (const k of Object.keys(pkg)) anc[k] = toEvmAnchor(await verifyPresentation(pkg[k], { trusted, status: st.check, expectSubjectDid: D }));
out.vc ??= Object.fromEntries(Object.entries(anc).map(([k, a]) => [k, a.vcHash]));
save();
// 重跑時沿用第一次的錨點雜湊（憑證每次重發雜湊會變）
const VC = out.vc;
const heirRefs = HEIRS.map(didRef);
const wallets = [A.spouse, A.child1, A.child2];
const role = { Death: "household", Heirship: "household", TaxClearance: "taxOffice", Partition: "notary" };
for (const k of ["Death", "Heirship", "Partition"]) {
  const a = anc[k];
  if (!done(`anchor ${k}`)) await send(role[k], "anchors", "anchor", [VC[k], a.kind, a.subject, a.claimHash], `anchor ${k}`);
}
await expectRevert("opA", "anchors", "anchor", [VC.TaxClearance, 3, didRef(D), anc.TaxClearance.claimHash], "股務代理不能代發完稅證明錨點", "NotTrustedIssuer");

// ---------- 5. 甲公司（股務代理 A）：受理 → 送件（未附完稅）→ 撥轉被擋 → 補完稅 → 覆核撥轉 ----------
const caseIdOf = async (tok) => await pub.readContract({ address: module_, abi: ABI.SuccessionModule, functionName: "activeCase", args: [out.contracts[tok], A.deceased] });
await send("opA", "module", "openCase", [tokenA, A.deceased, VC.Death], "A 受理（凍結被繼承人地址）");
const caseA = await caseIdOf("tokenA");
await expectRevert("opA", "module", "openCase", [tokenA, A.deceased, VC.Death], "A 重複申請被擋", "CaseAlreadyOpen");
await send("opA", "module", "submitPlan", [caseA, VC.Heirship, "0x" + "0".repeat(64), VC.Partition, heirRefs, BPSX, wallets], "A 送件（尚未附完稅證明）");
await expectRevert("apA", "module", "execute", [caseA], "A 未完稅撥轉被擋（遺贈稅法 §8、§42）", "TaxClearanceMissing");
if (!done("anchor TaxClearance")) {
  const a = anc.TaxClearance;
  await send("taxOffice", "anchors", "anchor", [VC.TaxClearance, a.kind, a.subject, a.claimHash], "anchor TaxClearance");
}
await send("opA", "module", "submitPlan", [caseA, VC.Heirship, VC.TaxClearance, VC.Partition, heirRefs, BPSX, wallets], "A 補件（附完稅證明）");
await expectRevert("opA", "module", "execute", [caseA], "A 經辦不能自己撥轉（四眼原則）", "NotApprover");
await send("apA", "module", "execute", [caseA], "A 覆核撥轉（依分配書過戶，不合格者進託管）");

// ---------- 6. 乙公司（股務代理 B，限專業投資人）：同一包憑證、停止過戶期間只受理不撥轉 ----------
// 發行公司乙先設定停止過戶期間（§41 的主體是公司；設定後不能清除，期間到了自然結束）
if (!done("乙公司設停止過戶期間（股務準則 §41）")) {
  const blk = await pub.getBlock();
  out.closureB = { start: (blk.timestamp - 10n).toString(), end: (blk.timestamp + 240n).toString() };
  await send("issuerB", "module", "setClosurePeriod", [tokenB, BigInt(out.closureB.start), BigInt(out.closureB.end)], "乙公司設停止過戶期間（股務準則 §41）");
}
await send("opB", "module", "openCase", [tokenB, A.deceased, VC.Death], "B 停止過戶期間內受理（同一張死亡證明）");
const caseB = await caseIdOf("tokenB");
await send("opB", "module", "submitPlan", [caseB, VC.Heirship, VC.TaxClearance, VC.Partition, heirRefs, BPSX, wallets], "B 送件（同一包憑證）");
if (!done("B 期間結束後撥轉成功")) {
  await expectRevert("apB", "module", "execute", [caseB], "B 停止過戶期間撥轉被擋", "InClosurePeriod");
  await expectRevert("opB", "module", "setClosurePeriod", [tokenB, 0n, 1n], "股務代理不能自己設或解除停止過戶期間", "NotIssuerOwner");
  for (;;) {
    const blk = await pub.getBlock();
    if (blk.timestamp >= BigInt(out.closureB.end)) break;
    if (process.env.LOCAL_ANVIL) { await pub.request({ method: "evm_increaseTime", params: [300] }); await pub.request({ method: "evm_mine", params: [] }); continue; }
    console.log("等停止過戶期間結束，剩", (BigInt(out.closureB.end) - blk.timestamp).toString(), "秒");
    await new Promise((r) => setTimeout(r, 15000));
  }
  await send("apB", "module", "execute", [caseB], "B 期間結束後撥轉成功");
}

// ---------- 7. 託管領回：child2 取得 KYC 2 級後，用自己的錢包領回 A 檔託管份額 ----------
await expectRevert("apA", "module", "claimEscrow", [caseA], "股務代理不能替繼承人領託管", "NothingEscrowed");
await send("oracle", "registry", "setClaim", [A.child2, 1n, 2n], "oracle.kycLevel child2=2（取得資格）");
await send("child2", "module", "claimEscrow", [caseA], "A 次子自己領回託管份額");

// ---------- 8. 讀回鏈上狀態，寫前端資料 ----------
const bal = async (tok, w) => await pub.readContract({ address: out.contracts[tok], abi: ABI.SecurityToken, functionName: "balanceOf", args: [w] });
const who = { deceased: A.deceased, spouse: A.spouse, child1: A.child1, child2: A.child2, escrow: module_ };
const balances = {};
for (const tok of ["tokenA", "tokenB"]) {
  balances[tok] = {};
  for (const [k, w] of Object.entries(who)) balances[tok][k] = (await bal(tok, w)).toString();
  balances[tok].frozenDeceased = await pub.readContract({ address: out.contracts[tok], abi: ABI.SecurityToken, functionName: "isFrozen", args: [A.deceased] });
}
const escrowLeft = {};
for (const [tok, id] of [["tokenA", caseA], ["tokenB", caseB]]) {
  escrowLeft[tok] = {};
  for (const [i, h] of HEIRS.entries()) escrowLeft[tok][["spouse", "child1", "child2"][i]] = (await pub.readContract({ address: module_, abi: ABI.SuccessionModule, functionName: "escrowed", args: [id, didRef(h)] })).toString();
}
const logs = await pub.getContractEvents({ address: module_, abi: ABI.SuccessionModule, fromBlock: BigInt(out.steps.find((s) => s.step === "deploy module")?.block ?? 0) || "earliest" }).catch(() => []);
out.cases = { A: caseA.toString(), B: caseB.toString() };
out.balances = balances;
out.escrowLeft = escrowLeft;
out.preview = { A: previewSplit(10_000n, ["配偶", "長子", "次子"], BPSX, [true, true, "KYC 未達 2 級"]), B: previewSplit(3_001n, ["配偶", "長子", "次子"], BPSX, [true, "乙檔限專業投資人", "KYC 未達 2 級"]) };
out.events = logs.map((l) => ({ event: l.eventName, tx: l.transactionHash, block: l.blockNumber, args: l.args }));
save();

if (!process.env.LOCAL_ANVIL) exportWeb(OUT); // 本機演練不覆寫前端資料
console.log("完成：", JSON.stringify({ contracts: out.contracts, balances, escrowLeft }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
