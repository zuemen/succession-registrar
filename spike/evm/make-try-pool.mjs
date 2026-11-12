// 圍爐 Hearthround「自己簽一次（真交易）」：事先在 ME 測試網備好體驗案件（每件停在「已受理」），網站伺服器再接著做完。
// 用法：cd spike/evm && timeout 900 node make-try-pool.mjs [要補到幾件，預設 12]   （可續跑；補到 N 件後匯出 web/server/try-pool.json）
//
// 金鑰（全部新產生、拋棄式，存 heirscan/.secrets/try-keys.json，不進版控、不印出）：
//   tryRelay（中繼／出資；示範註冊表的登記員與 KYC 模擬發證者）、tryOp（經辦）、tryAp（覆核）、tryIssuer（體驗代幣的發行公司，只在本機用）、
//   heirSeed（推導每件案件的被繼承人與前兩位繼承人的測試鑰，見 web/server/try-derive.js）。
// 這支程式本機用到既有角色：deployer（出資 0.5 MEC、授權 tryRelay 為示範註冊表登記員）、household／taxOffice（模擬戶政、模擬國稅局錨定憑證）。
// 網站伺服器只拿 tryRelay、tryOp、tryAp、heirSeed，不拿 deployer 與任何既有角色的鑰。
// 只用「示範身分註冊表」（manualIdentityAllowed）；所有身分都是模擬。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { encodeFunctionData } from "viem";
import { setup, ABI, MEC, ROOT, EVM_DIR, art } from "./lib/common.mjs";
import { makeMockIssuer, issue, present, memoryStatusList, verifyPresentation } from "../../engine/src/vc.ts";
import { toEvmAnchor, didRef } from "../../engine/src/succession.ts";
import { tryKey, TRY_SHARES } from "../../web/server/try-derive.js";

const TARGET = Number(process.argv[2] ?? 12);
const OUT_FILE = process.env.OUT ?? "out-testnet-evm-try.json";
const BASE_FILE = "out-testnet-evm-v5b-standing.json";
const KEYS = resolve(ROOT, ".secrets/try-keys.json");
const POOL_OUT = resolve(ROOT, "web/server/try-pool.json");
const FUND = { tryRelay: (MEC * 3n) / 10n, tryOp: MEC / 20n, tryAp: MEC / 20n, tryIssuer: MEC / 10n }; // 合計 0.5 MEC

// ---------- 金鑰 ----------
if (!existsSync(KEYS)) {
  const k = {};
  for (const r of ["tryRelay", "tryOp", "tryAp", "tryIssuer"]) {
    const pk = generatePrivateKey();
    k[r] = { address: privateKeyToAccount(pk).address, privateKey: pk };
  }
  k.heirSeed = { privateKey: generatePrivateKey(), note: "推導體驗案件被繼承人與前兩位繼承人的測試鑰（web/server/try-derive.js）" };
  writeFileSync(KEYS, JSON.stringify(k, null, 2) + "\n");
  console.log("已產生體驗用拋棄式測試鑰（存 .secrets/try-keys.json，不印私鑰）：", ["tryRelay", "tryOp", "tryAp", "tryIssuer"].map((r) => `${r}=${k[r].address}`).join("、"));
}
const keys = JSON.parse(readFileSync(KEYS, "utf8"));
const seed = keys.heirSeed.privateKey;

const ctx = setup({ outFile: OUT_FILE });
const { out, save, log, acct, A, pub, wal, waitR, deploy, send, read } = ctx;
for (const r of ["tryRelay", "tryOp", "tryAp", "tryIssuer"]) {
  acct[r] = privateKeyToAccount(keys[r].privateKey);
  A[r] = acct[r].address;
}
// 合約沿用第 5b 輪（模組 0x56b0…、示範註冊表、錨點）
if (!out.base) {
  const base = JSON.parse(readFileSync(resolve(EVM_DIR, BASE_FILE), "utf8"));
  out.round = "5b-try";
  out.kind = "try-pool";
  out.base = { from: `${BASE_FILE}（第 5b 輪）`, anchors: base.contracts.anchors, regDemo: base.contracts.regDemo, module: base.contracts.module };
  for (const k of ["anchors", "regDemo", "module"]) {
    out.contracts[k] = base.contracts[k];
    out.contractTypes[k] = base.contractTypes[k];
  }
  out.note = "「自己簽一次（真交易）」體驗案件池：每件備到「已受理」，由網站伺服器接著送件、代送前兩位簽章、等評審自己簽。所有身分都是模擬（示範註冊表）。";
  save();
}

// ---------- 一次性設定 ----------
for (const [r, v] of Object.entries(FUND)) {
  const name = `出資 ${r}`;
  if (ctx.done(name)) continue;
  const value = (v / 10n ** 10n) * 10n ** 10n;
  const hash = await wal("deployer").sendTransaction({ to: A[r], value });
  const rc = await waitR(hash);
  log(name, rc.status === "success", { tx: hash, from: A.deployer, to: A[r], value, block: rc.blockNumber });
}
await send("deployer", "regDemo", "setAgent", [A.tryRelay, true], "示範註冊表授權 tryRelay 為登記員");
await send("deployer", "regDemo", "setTrustedIssuer", [1n, A.tryRelay, true], "示範註冊表授權 tryRelay 寫 KYC 等級（模擬）");
await deploy("tryIssuer", "Compliance", [out.contracts.regDemo, false], "compTry");
const token = await deploy("tryIssuer", "SecurityToken", ["體驗用示範公司普通股（測試，模擬身分）", "TRY-HEIR", out.contracts.regDemo, out.contracts.compTry], "tokenTry");
await send("tryIssuer", "compTry", "bindToken", [token], "bindToken");
await send("tryIssuer", "tokenTry", "setSuccessionModule", [out.contracts.module], "setSuccessionModule（模組成為 agent）");
await send("tryIssuer", "module", "appointRegistrar", [token, A.tryOp, A.tryAp], "委任體驗用股務代理（經辦 tryOp、覆核 tryAp）");

// ---------- 批次送（同一把鑰 nonce 連號，不等前一筆） ----------
async function batch(role, calls, chunk = 12) {
  const res = [];
  for (let s = 0; s < calls.length; s += chunk) {
    const part = calls.slice(s, s + chunk);
    let nonce = await pub.getTransactionCount({ address: A[role], blockTag: "pending" });
    const gasPrice = await pub.getGasPrice();
    const sent = [];
    for (const c of part) {
      const data = encodeFunctionData({ abi: ABI[ctx.out.contractTypes[c.contract]], functionName: c.fn, args: c.args });
      const hash = await wal(role).sendTransaction({ to: out.contracts[c.contract], data, gas: c.gas ?? 400_000n, gasPrice, nonce });
      sent.push({ ...c, hash });
      nonce++;
    }
    for (const c of sent) {
      const r = await waitR(c.hash);
      log(c.name, r.status === "success", { tx: c.hash, from: A[role], fn: c.fn, gasUsed: r.gasUsed, block: r.blockNumber });
      if (r.status !== "success") throw new Error(`交易失敗 ${c.name}`);
      res.push(c);
    }
  }
  return res;
}

// ---------- 備案件 ----------
out.pool ??= [];
const have = out.pool.length;
const fresh = [];
for (let i = have; i < TARGET; i++) {
  const t = Date.now();
  const [dk, h1, h2] = [0, 1, 2].map((j) => privateKeyToAccount(tryKey(seed, i, j)).address);
  const dids = { deceased: `did:me:demo-try${i}-deceased-${t}`, heirs: [1, 2, 3].map((j) => `did:me:demo-try${i}-heir${j}-${t}`) };
  // 模擬戶政、模擬國稅局發 SD-JWT VC → 驗證 → 錨點
  const st = memoryStatusList();
  const iss = { household: makeMockIssuer("模擬戶政事務所（測試）"), tax: makeMockIssuer("模擬國稅局（測試）") };
  const trusted = [{ did: iss.household.did, kinds: ["Death", "Heirship"] }, { did: iss.tax.did, kinds: ["TaxClearance"] }];
  const D = dids.deceased;
  const pkg = {
    Death: present(issue(iss.household, { kind: "Death", subjectDid: D, visible: { deathAfterNewReserveLaw: false }, hidden: { deathDate: "（模擬）" }, statusIdx: 1 }), []),
    Heirship: present(issue(iss.household, { kind: "Heirship", subjectDid: D, visible: { heirs: dids.heirs }, hidden: { names: ["（模擬）"] }, statusIdx: 2 }), []),
    TaxClearance: present(issue(iss.tax, { kind: "TaxClearance", subjectDid: D, visible: { certType: "cleared" }, hidden: { caseNo: "（模擬）" }, statusIdx: 3 }), []),
  };
  const v = {};
  for (const k of Object.keys(pkg)) v[k] = toEvmAnchor(await verifyPresentation(pkg[k], { trusted, status: st.check, expectSubjectDid: D }));
  const p = { i, deceased: dk, heirs: [h1, h2], dids, deceasedRef: didRef(D), heirRefs: dids.heirs.map(didRef), deathVc: v.Death.vcHash, heirshipVc: v.Heirship.vcHash, taxVc: v.TaxClearance.vcHash, vc: v };
  out.pool.push(p);
  fresh.push(p);
}
save();

const pending = out.pool.filter((p) => !p.caseId);
if (pending.length) {
  const T = (p, s) => `體驗 ${p.i} ${s}`;
  // 第 1 批：示範註冊表登記被繼承人與前兩位繼承人（KYC 2 模擬）；模擬戶政、國稅局錨定
  const regCalls = [];
  for (const p of pending) {
    for (const [who, w, ref] of [["被繼承人", p.deceased, p.deceasedRef], ["繼承人 1", p.heirs[0], p.heirRefs[0]], ["繼承人 2", p.heirs[1], p.heirRefs[1]]]) {
      if (!ctx.done(T(p, `登記 ${who}`))) regCalls.push({ contract: "regDemo", fn: "registerIdentity", args: [w, ref, 158], name: T(p, `登記 ${who}`), gas: 150_000n });
      if (!ctx.done(T(p, `KYC ${who}`))) regCalls.push({ contract: "regDemo", fn: "setClaim", args: [w, 1n, 2n], name: T(p, `KYC ${who}`), gas: 120_000n });
    }
  }
  const hhCalls = [];
  const taxCalls = [];
  for (const p of pending) {
    for (const k of ["Death", "Heirship"]) if (!ctx.done(T(p, `錨定 ${k}`))) hhCalls.push({ contract: "anchors", fn: "anchor", args: [p.vc[k].vcHash, p.vc[k].kind, p.vc[k].subject, p.vc[k].claimHash], name: T(p, `錨定 ${k}`), gas: 250_000n });
    if (!ctx.done(T(p, "錨定 TaxClearance"))) taxCalls.push({ contract: "anchors", fn: "anchor", args: [p.vc.TaxClearance.vcHash, p.vc.TaxClearance.kind, p.vc.TaxClearance.subject, p.vc.TaxClearance.claimHash], name: T(p, "錨定 TaxClearance"), gas: 250_000n });
  }
  await Promise.all([batch("tryRelay", regCalls), batch("household", hhCalls), batch("taxOffice", taxCalls)]);
  // 第 2 批：發股（發行公司暫時當 agent）
  await send("tryIssuer", "tokenTry", "addAgent", [A.tryIssuer], `發行公司 addAgent self（發股用，第 ${have}～${TARGET - 1} 件）`);
  await batch("tryIssuer", pending.filter((p) => !ctx.done(T(p, "發 9,000 股給被繼承人"))).map((p) => ({ contract: "tokenTry", fn: "mint", args: [p.deceased, TRY_SHARES], name: T(p, "發 9,000 股給被繼承人"), gas: 200_000n })));
  await send("tryIssuer", "tokenTry", "removeAgent", [A.tryIssuer], `發行公司 removeAgent self（第 ${have}～${TARGET - 1} 件）`);
  // 第 3 批：經辦受理（凍結被繼承人）
  await batch("tryOp", pending.filter((p) => !ctx.done(T(p, "受理"))).map((p) => ({ contract: "module", fn: "openCase", args: [token, p.deceased, p.deathVc], name: T(p, "受理"), gas: 500_000n })));
  for (const p of pending) {
    p.caseId = (await read("module", "activeCase", [token, p.deceased])).toString();
    if (p.caseId === "0") throw new Error(`體驗 ${p.i} 沒有受理成功`);
  }
  save();
}

// ---------- 匯出給網站伺服器（只有公開位址、雜湊與 ABI 片段，沒有金鑰） ----------
const pick = (name, fns, evs = []) => art(name).abi.filter((x) => (x.type === "function" && fns.includes(x.name)) || (x.type === "event" && evs.includes(x.name)) || x.type === "error");
const regMe = JSON.parse(readFileSync(resolve(EVM_DIR, "out-testnet-evm-v5b.json"), "utf8")).contracts.regMe; // 正式身分註冊表（只收 ME DidInfo 中繼），只讀
const fromBlock = Math.min(...out.steps.filter((s) => s.block).map((s) => Number(s.block)));
const pool = {
  note: "圍爐 Hearthround 體驗案件池（make-try-pool.mjs 產生）。所有身分都是模擬（示範註冊表）。不含金鑰。",
  chainId: 400,
  module: out.contracts.module,
  regDemo: out.contracts.regDemo,
  anchors: out.contracts.anchors,
  regMe,
  fromBlock,
  logRange: 10000,
  token,
  symbol: "TRY-HEIR",
  relay: A.tryRelay,
  operator: A.tryOp,
  approver: A.tryAp,
  issuer: A.tryIssuer,
  generatedAt: new Date().toISOString(),
  cases: out.pool.map((p) => ({ i: p.i, caseId: p.caseId, deceased: p.deceased, heirs: p.heirs, deceasedRef: p.deceasedRef, heirRefs: p.heirRefs, heirshipVc: p.heirshipVc, taxVc: p.taxVc })),
  abi: {
    module: pick("SuccessionModule", ["getCase", "caseStatus", "consentDigest", "consented", "submitPlan", "attachTaxClearance", "proposePartition", "submitConsent", "holdInCommon", "executePartition"], ["ConsentGiven"]),
    registry: pick("IdentityRegistry", ["identity", "isVerified", "registerIdentity", "setClaim", "meDid"]),
    token: pick("SecurityToken", ["balanceOf", "symbol", "decimals"]),
  },
};
writeFileSync(POOL_OUT, JSON.stringify(pool, null, 1) + "\n");
out.summary = { token, cases: out.pool.length, relay: A.tryRelay, operator: A.tryOp, approver: A.tryAp, issuer: A.tryIssuer, exportedTo: "web/server/try-pool.json", at: new Date().toISOString() };
save();
const bals = await Promise.all(["tryRelay", "tryOp", "tryAp", "tryIssuer"].map(async (r) => `${r} ${A[r]} ${Number(await pub.getBalance({ address: A[r] })) / 1e16} MEC`));
console.log(`體驗案件池：${out.pool.length} 件（案號 ${out.pool.map((p) => p.caseId).join("、")}），代幣 ${token}`);
console.log(bals.join("\n"));
