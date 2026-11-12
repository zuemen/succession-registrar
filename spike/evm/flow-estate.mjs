// 圍爐 Hearthround W-C：整份遺產金庫（EstateVault）上鏈展示。「一份遺產、所有資產，少一人簽，一樣都不動。」
// 所有身分都是模擬身分（示範註冊表、模擬戶政／國稅局憑證）；示範代幣、示範 NFT 都不是真資產。
//
// 用法（先在 contracts/succession-evm 跑 `forge build`）：
//   本機演練（不算證據）：anvil --chain-id 400 --port 8647 後
//     LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8647 OUT=out-local-estate.json node flow-estate.mjs
//     （本機會自己部署錨點、示範註冊表、模組）
//   測試網：OUT=out-testnet-estate.json timeout 900 node flow-estate.mjs （可續跑：同名步驟成功過就跳過）
//     沿用第 5b 輪的錨點、示範註冊表、模組（位址讀 BASE_FILE，預設 out-testnet-evm-v5b-standing.json），模組不改。
// 金鑰：.secrets/evm-keys.json＋evm-keys-r5.json（本輪新角色存進 r5）；heirF3 的私鑰只在記憶體裡產生一次、只記位址 → 案件 F 永遠湊不齊。
//   只印位址與 tx，不印私鑰。只連 chain id 400。
//
// 兩件案件：
//   E（完整一輪）：被繼承人生前 setupPlan，存入 0.02 MEC＋1,000 dUSD（多 1 wei，刻意除不盡）＋NFT #1、#2；股份 9,000 股在模組。
//     死亡錨定 → lockOnDeath → 受理、綁定、送件、完稅、共有、提案 [2,1,1]、NFT 歸屬（#1→繼承人2、#2→繼承人3）
//     → 繼承人 1、2 簽（模組＋金庫）→ 讀餘額：金庫一樣都不動、模擬分割／撥付都被擋
//     → 繼承人 3 簽 → 覆核分割（股份）→ 任何人一筆 distribute（MEC＋dUSD＋NFT）→ 繼承人 3（KYC 1，資格不足）份額進託管
//     → 取得資格後由本人錢包領回（金庫＋模組）。
//   F（常駐）：同結構，停在 2/3 簽（模組與金庫都是），給評審查。
import { hashTypedData, parseEventLogs } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { didRef } from "../../engine/src/succession.ts";
import { setup, EVM_DIR, ABI, art, MEC, ZERO32, J, CONSENT_TYPES, consentDomain, consentDigestArgs } from "./lib/common.mjs";
import { makeVcs } from "./lib/case.mjs";

for (const n of ["EstateVault", "DemoERC20", "DemoERC721"]) ABI[n] = art(n).abi;
const ctx = setup({ outFile: process.env.OUT ?? "out-testnet-estate.json" });
const { out, save, send, deploy, read, fund, expectRevert, simulate, ensureKeys, pub, A, acct, chain, done, log } = ctx;
out.kind = "estate";
out.round = "W-C";

const cid = await pub.getChainId();
if (cid !== 400) throw new Error(`chain id ${cid} 不是 400，停止`);
const OWNER_ADDR = "0xAc26159ac2f7Af1cA4b24C45b205c94C92816673".toLowerCase();

const SHARES = 9_000n;
const DUSD = 10n ** 18n;
const E_MEC = (2n * MEC) / 100n; // 0.02 MEC
const E_USD = 1_000n * DUSD + 1n; // 刻意除不盡
const F_MEC = MEC / 100n;
const F_USD = 300n * DUSD;
const BPS = [2, 1, 1];
const ESTATE_TYPES = {
  EstateConsent: [
    { name: "planId", type: "uint256" }, { name: "caseId", type: "uint256" }, { name: "heirDid", type: "bytes32" }, { name: "allocationHash", type: "bytes32" },
  ],
};

// ---------- 0. 角色與基礎合約 ----------
const ROLES = ["issuerE", "opE", "apE", "deceasedE", "heirE1", "heirE2", "heirE3", "issuerF", "opF", "apF", "deceasedF", "heirF1", "heirF2"];
ensureKeys(ROLES);
for (const r of Object.keys(A)) if (A[r].toLowerCase() === OWNER_ADDR) throw new Error("角色不可用本人位址");
if (ctx.local) for (const a of Object.values(A)) await pub.request({ method: "anvil_setBalance", params: [a, "0x56BC75E2D63100000"] }); // 本機演練用

if (!out.contracts.module) {
  if (ctx.local && !process.env.BASE_FILE) {
    out.base = { from: "本機新部署（演練）" };
    for (const [k, n] of [["anchors", "CredentialAnchor"], ["regDemo", "IdentityRegistry"], ["module", "SuccessionModule"]]) out.contractTypes[k] = n;
    save();
  } else {
    const baseFile = process.env.BASE_FILE ?? "out-testnet-evm-v5b-standing.json";
    const b = JSON.parse(readFileSync(resolve(EVM_DIR, baseFile), "utf8"));
    out.base = { from: `${baseFile}（第 ${b.round} 輪）`, anchors: b.contracts.anchors, regDemo: b.contracts.regDemo, module: b.contracts.module };
    Object.assign(out.contracts, { anchors: b.contracts.anchors, regDemo: b.contracts.regDemo, module: b.contracts.module });
    Object.assign(out.contractTypes, { anchors: "CredentialAnchor", regDemo: "IdentityRegistry", module: "SuccessionModule" });
    save();
  }
}
if (!out.contracts.module) {
  const anchors = await deploy("deployer", "CredentialAnchor", [], "anchors");
  await deploy("deployer", "IdentityRegistry", [true], "regDemo");
  const m = await deploy("deployer", "SuccessionModule", [anchors], "module");
  await send("deployer", "anchors", "setIssuer", [A.household, (1n << 1n) | (1n << 2n)], "anchors.setIssuer household");
  await send("deployer", "anchors", "setIssuer", [A.taxOffice, 1n << 3n], "anchors.setIssuer taxOffice");
  await send("deployer", "regDemo", "setAgent", [A.idAgent, true], "regDemo.setAgent idAgent");
  await send("deployer", "regDemo", "setTrustedIssuer", [1n, A.oracle, true], "regDemo.trust oracle topic1");
  await send("deployer", "regDemo", "setCustodian", [m, true], "regDemo.setCustodian module");
}
if (!out.deployerBalanceBefore) {
  out.deployerBalanceBefore = (await pub.getBalance({ address: A.deployer })).toString();
  save();
}

// ---------- 1. 金庫與示範資產（deployer 部署） ----------
const vault = await deploy("deployer", "EstateVault", [out.contracts.module], "vault");
const dusd = await deploy("deployer", "DemoERC20", ["示範美元（測試，不是真錢）", "dUSD"], "dusd");
const dart = await deploy("deployer", "DemoERC721", ["示範收藏品（測試）", "dART"], "dart");
if (!out.bytecode) {
  const sz = async (a) => ((await pub.getCode({ address: a })).length - 2) / 2;
  out.bytecode = { EstateVault: await sz(vault), SuccessionModule: await sz(out.contracts.module), limit: 24576 };
  save();
}

// ---------- 資金 ----------
await fund("deceasedE", E_MEC + MEC / 200n);
await fund("deceasedF", F_MEC + MEC / 200n);
for (const r of ["issuerE", "opE", "apE", "issuerF", "opF", "apF", "heirE3"]) await fund(r, MEC / 500n);
for (const r of ["idAgent", "oracle", "household", "taxOffice"]) await fund(r, MEC / 300n);

// ---------- 共用：建案件到「已提案、NFT 已登記歸屬」 ----------
const vRead = (fn, args = []) => read("vault", fn, args);
async function snapshot(tag) {
  const c = out.cases[tag];
  const s = {
    vaultMec: await pub.getBalance({ address: vault }),
    vaultMecHeld: await vRead("mecHeld"),
    vaultDusd: await read("dusd", "balanceOf", [vault]),
    nftOwners: Object.fromEntries(await Promise.all(c.nftIds.map(async (id) => [`#${id}`, await read("dart", "ownerOf", [BigInt(id)])]))),
    sharesInModule: await read(c.tokenKey, "balanceOf", [out.contracts.module]),
    plan: await vRead("planInfo", [BigInt(c.planId)]),
  };
  s.plan = { status: Number(s.plan[3]), caseId: s.plan[4].toString(), mec: s.plan[6].toString() };
  return s;
}

async function buildCase(tag, cfg) {
  out.cases ??= {};
  const c = (out.cases[tag] ??= { tag, label: cfg.label, simulated: true, nftIds: cfg.nftIds });
  c.dids ??= (() => {
    const t = Date.now();
    const low = tag.toLowerCase();
    return { deceased: `did:me:demo-estate-${low}-deceased-${t}`, heirs: [1, 2, 3].map((i) => `did:me:demo-estate-${low}-heir${i}-${t}`) };
  })();
  c.addresses ??= { issuer: A[cfg.issuer], operator: A[cfg.op], approver: A[cfg.ap], deceased: A[cfg.deceased], heirs: cfg.heirs };
  save();
  const T = (s) => `${tag} ${s}`;

  // 1. 示範註冊表（模擬身分）：繼承人 3 只有 KYC 1（資格不足 → 分割時託管）
  const people = [["被繼承人", A[cfg.deceased], c.dids.deceased, 2n], ...cfg.heirs.map((w, i) => [`繼承人 ${i + 1}`, w, c.dids.heirs[i], i === 2 ? 1n : 2n])];
  for (const [who, w, did, lvl] of people) {
    await send("idAgent", "regDemo", "registerIdentity", [w, didRef(did), 158], T(`示範註冊表登記 ${who}（模擬身分）`));
    await send("oracle", "regDemo", "setClaim", [w, 1n, lvl], T(`示範 KYC ${who}=${lvl}（模擬）`));
  }

  // 2. 證券型代幣（9,000 股）綁模組
  const compKey = `comp${tag}`;
  const tokenKey = `token${tag}`;
  await deploy(cfg.issuer, "Compliance", [out.contracts.regDemo, false], compKey);
  const token = await deploy(cfg.issuer, "SecurityToken", [cfg.tokenName, cfg.symbol, out.contracts.regDemo, out.contracts[compKey]], tokenKey);
  await send(cfg.issuer, compKey, "bindToken", [token], T("bindToken"));
  await send(cfg.issuer, tokenKey, "addAgent", [A[cfg.issuer]], T("發行公司 addAgent self（發股用）"));
  await send(cfg.issuer, tokenKey, "setSuccessionModule", [out.contracts.module], T("setSuccessionModule"));
  await send(cfg.issuer, tokenKey, "mint", [A[cfg.deceased], SHARES], T("發 9,000 股給被繼承人"));
  await send(cfg.issuer, tokenKey, "removeAgent", [A[cfg.issuer]], T("發行公司 removeAgent self"));
  await send(cfg.issuer, "module", "appointRegistrar", [token, A[cfg.op], A[cfg.ap]], T("委任股務代理（經辦、覆核）"));
  c.tokenKey = tokenKey;
  c.token = token;

  // 3. 示範資產給被繼承人（deployer 鑄造）
  await send("deployer", "dusd", "mint", [A[cfg.deceased], cfg.usd], T(`鑄 dUSD 給被繼承人（示範）`));
  for (const id of cfg.nftIds) await send("deployer", "dart", "mint", [A[cfg.deceased], BigInt(id)], T(`鑄 NFT #${id} 給被繼承人（示範）`));

  // 4. 生前設定（被繼承人自己的錢包）
  const r0 = await send(cfg.deceased, "vault", "setupPlan", [token, c.dids.heirs.map(didRef)], T("生前 setupPlan（本人錢包；繼承人 ME ID 雜湊提示）"));
  if (!c.planId) {
    c.planId = (await vRead("planOf", [A[cfg.deceased], token])).toString();
    c.setupTx = r0.tx;
    save();
  }
  const planId = BigInt(c.planId);
  await send(cfg.deceased, "vault", "depositMEC", [planId], T(`存入 MEC ${cfg.mec} wei`), cfg.mec);
  await send(cfg.deceased, "dusd", "approve", [vault, cfg.usd], T("approve dUSD 給金庫"));
  await send(cfg.deceased, "vault", "depositERC20", [planId, dusd, cfg.usd], T("存入 dUSD"));
  for (const id of cfg.nftIds) {
    await send(cfg.deceased, "dart", "approve", [vault, BigInt(id)], T(`approve NFT #${id}`));
    await send(cfg.deceased, "vault", "depositNFT", [planId, dart, BigInt(id)], T(`存入 NFT #${id}`));
  }
  c.afterDeposit ??= await snapshot(tag);
  save();

  // 5. 錨定死亡、繼承系統表、完稅（模擬）→ lockOnDeath
  const v = await makeVcs(ctx, `estate-${tag}`, c.dids.deceased, c.dids.heirs);
  const role = { Death: "household", Heirship: "household", TaxClearance: "taxOffice" };
  for (const k of ["Death", "Heirship", "TaxClearance"]) await send(role[k], "anchors", "anchor", [v[k].vcHash, v[k].kind, v[k].subject, v[k].claimHash], T(`錨定 ${k}（模擬）`));
  await send(cfg.op, "vault", "lockOnDeath", [planId, v.Death.vcHash], T("lockOnDeath（死亡錨點有效 → 金庫鎖定）"));
  await expectRevert(A[cfg.deceased], "vault", "withdraw", [planId, 0, "0x" + "0".repeat(40), 10n ** 10n], T("模擬：被繼承人私鑰持有人撤回 MEC → 擋"), "IsLocked");

  // 6. 受理 → 綁定 → 送件 → 完稅 → 共有 → 提案 → NFT 歸屬
  await send(cfg.op, "module", "openCase", [token, A[cfg.deceased], v.Death.vcHash], T("受理（凍結被繼承人）"));
  if (!c.caseId) {
    c.caseId = (await read("module", "activeCase", [token, A[cfg.deceased]])).toString();
    save();
  }
  const caseId = BigInt(c.caseId);
  await send(cfg.op, "vault", "bindCase", [planId], T("金庫綁定同一個案號"));
  await send(cfg.op, "module", "submitPlan", [caseId, v.Heirship.vcHash, c.dids.heirs.map(didRef), cfg.heirs], T("送件（繼承人 3 位）"));
  await send(cfg.op, "module", "attachTaxClearance", [caseId, v.TaxClearance.vcHash], T("補完稅證明"));
  await send(cfg.ap, "module", "holdInCommon", [caseId], T("覆核登記公同共有（9,000 股進共有帳）"));
  await send(cfg.op, "module", "proposePartition", [caseId, BPS], T("提出分割案（份數 [2,1,1]）"));
  await send(cfg.op, "vault", "setNftAllocation", [planId, cfg.alloc], T(`NFT 歸屬表 ${J(cfg.alloc)}（繼承人序號）`));
  const al = await vRead("allocationOf", [planId]);
  c.allocationHash = al[2];
  c.planHash = al[1];
  save();
  return { c, planId, caseId, token, v };
}

async function consent(tag, cfg, i, signer, relayer) {
  const c = out.cases[tag];
  const planId = BigInt(c.planId);
  const caseId = BigInt(c.caseId);
  c.consents ??= {};
  const key = `heir${i + 1}`;
  c.consents[key] ??= {};
  // 模組：PartitionConsent
  const n1 = `${tag} 繼承人 ${i + 1} 簽模組分割同意（EIP-712 PartitionConsent）`;
  if (!done(n1)) {
    const cs = await read("module", "getCase", [caseId]);
    const domain = consentDomain(chain.id, out.contracts.module);
    const message = consentDigestArgs(caseId, c.token, cs, i);
    const sig = await signer.signTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message });
    if (hashTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message }) !== (await read("module", "consentDigest", [caseId, BigInt(i)]))) throw new Error("模組摘要不一致");
    const r = await send(relayer, "module", "submitConsent", [caseId, BigInt(i), sig], n1);
    c.consents[key].module = r.tx;
  }
  // 金庫：EstateConsent（NFT 歸屬）
  const n2 = `${tag} 繼承人 ${i + 1} 簽金庫 NFT 歸屬同意（EIP-712 EstateConsent）`;
  if (!done(n2)) {
    const domain = { name: "HeirScanEstateVault", version: "1", chainId: chain.id, verifyingContract: vault };
    const message = { planId, caseId, heirDid: didRef(c.dids.heirs[i]), allocationHash: c.allocationHash };
    const sig = await signer.signTypedData({ domain, types: ESTATE_TYPES, primaryType: "EstateConsent", message });
    if (hashTypedData({ domain, types: ESTATE_TYPES, primaryType: "EstateConsent", message }) !== (await vRead("estateConsentDigest", [planId, BigInt(i)]))) throw new Error("金庫摘要不一致");
    const r = await send(relayer, "vault", "submitEstateConsent", [planId, BigInt(i), sig], n2);
    c.consents[key].vault = r.tx;
  }
  save();
}

// ---------- 2. 案件 E：完整一輪 ----------
const E = { label: "整份遺產金庫完整一輪（模擬身分）", issuer: "issuerE", op: "opE", ap: "apE", deceased: "deceasedE", heirs: [A.heirE1, A.heirE2, A.heirE3],
  tokenName: "示範戊公司普通股（測試，整份遺產金庫）", symbol: "DEMO-E", usd: E_USD, mec: E_MEC, nftIds: [1, 2], alloc: [1, 2] };
const e = await buildCase("E", E);
await consent("E", E, 0, acct.heirE1, "opE");
await consent("E", E, 1, acct.heirE2, "opE");

// 少一人簽：讀餘額、模擬分割與撥付
const cE = out.cases.E;
cE.at2of3 ??= await snapshot("E");
save();
await expectRevert(A.apE, "module", "executePartition", [e.caseId, ZERO32], "E 2/3 模擬：覆核分割 → 擋", "ConsentsIncomplete", [2n, 3n]);
await expectRevert(A.opE, "vault", "distribute", [e.planId, ZERO32], "E 2/3 模擬：任何人撥付金庫 → 擋", "WrongCaseStatus");
for (const r of ["deployer", "opE", "apE", "issuerE"]) {
  await expectRevert(A[r], "vault", "withdraw", [e.planId, 0, "0x" + "0".repeat(40), 10n ** 10n], `E 2/3 模擬：${r} 提領金庫 MEC → 擋`, "NotOwner");
}
await expectRevert(A.opE, "vault", "refund", [e.planId], "E 2/3 模擬：退回 → 擋（案件沒撤）", "WrongCaseStatus");

// 最後一人簽 → 分割 → 一筆撥付
await consent("E", E, 2, acct.heirE3, "opE");
const before = {};
for (const [k, w] of Object.entries({ heir1: A.heirE1, heir2: A.heirE2, heir3: A.heirE3 })) before[k] = { mec: await pub.getBalance({ address: w }), dusd: await read("dusd", "balanceOf", [w]) };
cE.beforeDistribute ??= before;
save();
const ex = await send("apE", "module", "executePartition", [e.caseId, ZERO32], "E 覆核分割（模組：9,000 股依 [2,1,1]）");
const di = await send("opE", "vault", "distribute", [e.planId, ZERO32], "E 金庫一筆撥付（MEC＋dUSD＋NFT，依同一份 [2,1,1] 與歸屬表）");
if (!cE.afterDistribute) {
  const after = {};
  for (const [k, w] of Object.entries({ heir1: A.heirE1, heir2: A.heirE2, heir3: A.heirE3 })) {
    after[k] = {
      mecDelta: (await pub.getBalance({ address: w })) - BigInt(cE.beforeDistribute[k].mec),
      dusd: (await read("dusd", "balanceOf", [w])) - BigInt(cE.beforeDistribute[k].dusd),
      shares: await read("tokenE", "balanceOf", [w]),
    };
  }
  const d3 = didRef(cE.dids.heirs[2]);
  cE.afterDistribute = {
    heirs: after,
    escrowHeir3: { mec: await vRead("escrowMec", [e.planId, d3]), dusd: await vRead("escrowErc20", [e.planId, d3, dusd]), nfts: await vRead("escrowedNftCount", [e.planId, d3]),
      moduleShares: await read("module", "escrowed", [e.caseId, d3]) },
    vault: await snapshot("E"),
    executeTx: ex.tx, distributeTx: di.tx, distributeGas: di.gasUsed,
  };
  save();
}

// 資格不足者取得資格 → 本人錢包領回（金庫＋模組）
await send("oracle", "regDemo", "setClaim", [A.heirE3, 1n, 2n], "E 繼承人 3 取得資格（KYC 1→2，模擬）");
const d3 = didRef(cE.dids.heirs[2]);
await expectRevert(A.heirE2, "vault", "claimEscrow", [e.planId, d3], "E 模擬：繼承人 2 冒領繼承人 3 的託管 → 擋", "NotHeirWallet");
const h3b = cE.claimBefore ?? { mec: (await pub.getBalance({ address: A.heirE3 })).toString(), dusd: (await read("dusd", "balanceOf", [A.heirE3])).toString() };
cE.claimBefore = h3b;
save();
const cl = await send("heirE3", "vault", "claimEscrow", [e.planId, d3], "E 繼承人 3 自己錢包領回金庫託管（MEC＋dUSD＋NFT #2）");
const cl2 = await send("heirE3", "module", "claimEscrow", [e.caseId], "E 繼承人 3 自己錢包領回模組託管（股份）");
if (!cE.afterClaim) {
  cE.afterClaim = {
    // 錢包餘額差含兩筆領回交易的手續費；實際領到的數量看金庫 Claimed 事件
    heir3MecDeltaInclFees: (await pub.getBalance({ address: A.heirE3 })) - BigInt(h3b.mec),
    claimedEvents: parseEventLogs({ abi: ABI.EstateVault, eventName: "Claimed", logs: (await pub.getTransactionReceipt({ hash: cl.tx })).logs })
      .map((l) => ({ kind: Number(l.args.kind), asset: l.args.asset, amountOrId: l.args.amountOrId, wallet: l.args.wallet })),
    heir3DusdDelta: (await read("dusd", "balanceOf", [A.heirE3])) - BigInt(h3b.dusd),
    nft2Owner: await read("dart", "ownerOf", [2n]),
    heir3Shares: await read("tokenE", "balanceOf", [A.heirE3]),
    vault: await snapshot("E"),
    claimTx: cl.tx, claimGas: cl.gasUsed, moduleClaimTx: cl2.tx,
  };
  save();
}

// ---------- 3. 案件 F：常駐 2/3 ----------
if (!out.heirF3) {
  const pk = generatePrivateKey(); // 只在記憶體裡，不存檔、不印
  out.heirF3 = privateKeyToAccount(pk).address;
  out.note = "所有身分都是模擬身分；heirF3 的私鑰產生後即丟棄（沒有存檔），常駐案件 F 永遠湊不齊 3/3；示範代幣、NFT 不是真資產。";
  save();
}
const F = { label: "常駐整份遺產案件（停在 2/3 簽）", issuer: "issuerF", op: "opF", ap: "apF", deceased: "deceasedF", heirs: [A.heirF1, A.heirF2, out.heirF3],
  tokenName: "示範己公司普通股（測試，常駐整份遺產）", symbol: "DEMO-F", usd: F_USD, mec: F_MEC, nftIds: [3, 4], alloc: [0, 1] };
const f = await buildCase("F", F);
await consent("F", F, 0, acct.heirF1, "opF");
await consent("F", F, 1, acct.heirF2, "opF");
out.cases.F.at2of3 = await snapshot("F");
save();
await expectRevert(A.apF, "module", "executePartition", [f.caseId, ZERO32], "F 2/3 模擬：覆核分割 → 擋", "ConsentsIncomplete", [2n, 3n]);
await expectRevert(A.opF, "vault", "distribute", [f.planId, ZERO32], "F 2/3 模擬：撥付金庫 → 擋", "WrongCaseStatus");

// ---------- 4. 總結 ----------
out.deployerBalanceAfter = (await pub.getBalance({ address: A.deployer })).toString();
out.summary = {
  steps: out.steps.length,
  txs: out.steps.filter((s) => s.tx).length,
  simulated: out.steps.filter((s) => s.simulated).length,
  failed: out.steps.filter((s) => !s.ok).length,
  invariant: { vaultMec: (await pub.getBalance({ address: vault })).toString(), mecHeld: (await vRead("mecHeld")).toString(),
    vaultDusd: (await read("dusd", "balanceOf", [vault])).toString(), dusdHeld: (await vRead("erc20Held", [dusd])).toString() },
};
save();
console.log("完成", J(out.summary), J(out.bytecode));
