// 本人真 ME ID（第 5b 輪 R 案丙公司繼承人）在 ME 測試網 EVM 自證主帳戶並領回託管。
// 規則：只連 chain id 400；私鑰只從 .secrets/本人主帳戶.env 讀進記憶體，絕不印出、不寫檔；
//       推得位址不等於 EXPECT_MAIN 立即停止；每筆交易先 eth_call 模擬，成功才送。
// 輸出：spike/evm/out-testnet-real-me-claim.json（不含私鑰）。
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, defineChain, BaseError, ContractFunctionRevertedError } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const ART = resolve(ROOT, "contracts/succession-evm/out");
const abi = (n) => JSON.parse(readFileSync(resolve(ART, `${n}.sol/${n}.json`), "utf8")).abi;
const J = (x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);

const RPC = "http://118.175.0.249:8545";
const ME_REST = "http://118.175.0.249:1317";
const CHAIN_ID = 400;
const EXPECT_MAIN = "0xAc26159ac2f7Af1cA4b24C45b205c94C92816673";
const MAIN_ME = "me14snptxkz77h3ef9jf3zmypwffjfgzenn7tvy83";
const MEC = 10n ** 16n; // ME EVM：1 MEC = 1e16 wei

const v5b = JSON.parse(readFileSync(resolve(here, "out-testnet-evm-v5b.json"), "utf8"));
const MEMBER_DID = v5b.memberSlot.did;
const DID_HASH = v5b.relay[MEMBER_DID].didHash;
const CASE_R = BigInt(v5b.summary.R.caseId);
const C = v5b.contracts; // module / regMe / tokenR / compR

const OUT = resolve(here, "out-testnet-real-me-claim.json");
const out = { round: "5b-real-me-claim", kind: "實測", chainId: CHAIN_ID, rpc: RPC, meRest: ME_REST, startedAt: new Date().toISOString(),
  contracts: { module: C.module, registry: C.regMe, tokenR: C.tokenR, compR: C.compR }, caseId: CASE_R, didHash: DID_HASH,
  mainAccount: EXPECT_MAIN, mainAccountMe: MAIN_ME, steps: [], snapshots: {} };
const save = () => writeFileSync(OUT, J(out) + "\n");
const log = (step, ok, extra = {}) => { out.steps.push({ step, ok, at: new Date().toISOString(), ...extra }); save(); console.log(ok ? "OK  " : "FAIL", step, J(extra).replace(/\s+/g, " ")); };

// ---- 金鑰（不印出） ----
const envTxt = readFileSync(resolve(ROOT, ".secrets/本人主帳戶.env"), "utf8");
const m = envTxt.match(/^ME_MAIN_PRIVKEY=\s*(0x)?([0-9a-fA-F]{64})\s*$/m);
if (!m) throw new Error("本人主帳戶.env 沒有合法的 ME_MAIN_PRIVKEY");
const me = privateKeyToAccount(("0x" + m[2]));
if (me.address.toLowerCase() !== EXPECT_MAIN.toLowerCase()) { console.error("推得位址與預期主帳戶不符，停止"); process.exit(2); }
console.log("本人主帳戶位址核對一致：", me.address);
const keys0 = JSON.parse(readFileSync(resolve(ROOT, ".secrets/evm-keys.json"), "utf8"));
const deployer = privateKeyToAccount(keys0.deployer.privateKey);

const chain = defineChain({ id: CHAIN_ID, name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const transport = http(RPC, { timeout: 20_000, retryCount: 2 });
const pub = createPublicClient({ chain, transport });
const walMe = createWalletClient({ account: me, chain, transport });
const walDep = createWalletClient({ account: deployer, chain, transport });
const waitR = (hash) => pub.waitForTransactionReceipt({ hash, timeout: 180_000 });

const REG = abi("IdentityRegistry"), MOD = abi("SuccessionModule"), TOK = abi("SecurityToken");
const rd = (address, a, functionName, args = []) => pub.readContract({ address, abi: a, functionName, args });

async function fetchJson(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20_000);
  try { const r = await fetch(url, { signal: ctl.signal }); return { status: r.status, height: r.headers.get("x-cosmos-block-height"), body: await r.json().catch(() => null) }; }
  finally { clearTimeout(t); }
}
async function authInfo() {
  const r = await fetchJson(`${ME_REST}/cosmos/auth/v1beta1/accounts/${MAIN_ME}`);
  const acc = r.body?.account ?? null;
  return { url: `${ME_REST}/cosmos/auth/v1beta1/accounts/${MAIN_ME}`, httpStatus: r.status, meHeight: r.height, accountType: acc?.["@type"] ?? null,
    pubKeyType: acc?.pub_key?.["@type"] ?? (acc?.base_account?.pub_key?.["@type"] ?? null), pubKey: acc?.pub_key ?? acc?.base_account?.pub_key ?? null,
    sequence: acc?.sequence ?? acc?.base_account?.sequence ?? null };
}
async function snapshot(label) {
  const [bal, shares, esc, escDiv, meDid, wOf, ident, verified, held, divHeld, block, nonce] = await Promise.all([
    pub.getBalance({ address: me.address }), rd(C.tokenR, TOK, "balanceOf", [me.address]),
    rd(C.module, MOD, "escrowed", [CASE_R, DID_HASH]), rd(C.module, MOD, "escrowedDividend", [CASE_R, DID_HASH]),
    rd(C.regMe, REG, "meDid", [DID_HASH]), rd(C.regMe, REG, "walletOf", [DID_HASH]), rd(C.regMe, REG, "identity", [me.address]),
    rd(C.regMe, REG, "isVerified", [me.address]), rd(C.module, MOD, "heldFor", [C.tokenR]), rd(C.module, MOD, "dividendHeld"),
    pub.getBlockNumber(), pub.getTransactionCount({ address: me.address }),
  ]);
  const s = { block, mainNativeWei: bal, mainTokenRShares: shares, escrowedShares: esc, escrowedDividendWei: escDiv,
    registryMeDid: { kycLevel: meDid[0], active: meDid[1], subAccount: meDid[2], meHeight: meDid[3], mainAccount: meDid[4], mainKeyType: meDid[5], wallet: meDid[6], walletSource: meDid[7] },
    walletOf: { wallet: wOf[0], source: wOf[1] }, identityOfMain: ident, isVerifiedMain: verified, moduleHeldForTokenR: held, moduleDividendHeldWei: divHeld, mainNonce: nonce };
  out.snapshots[label] = s; save();
  console.log(`[${label}]`, J(s).replace(/\s+/g, " "));
  return s;
}
async function simulate(fn, args) {
  try { await pub.simulateContract({ account: me, address: fn === "proveMainAccount" ? C.regMe : C.module, abi: fn === "proveMainAccount" ? REG : MOD, functionName: fn, args }); return null; }
  catch (e) { const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null; return rev?.data?.errorName ?? String(e.shortMessage ?? e.message).slice(0, 200); }
}
async function sendMe(step, fn, args) {
  const err = await simulate(fn, args);
  if (err) { log(`${step}（eth_call 模擬）`, false, { fn, reverted: err }); throw new Error(`${step} 模擬失敗：${err}`); }
  log(`${step}（eth_call 模擬）`, true, { fn, simulated: true });
  const before = await pub.getBalance({ address: me.address });
  const hash = await walMe.writeContract({ address: fn === "proveMainAccount" ? C.regMe : C.module, abi: fn === "proveMainAccount" ? REG : MOD, functionName: fn, args });
  const r = await waitR(hash);
  const fee = r.gasUsed * r.effectiveGasPrice;
  log(step, r.status === "success", { tx: hash, from: me.address, to: r.to, fn, block: r.blockNumber, gasUsed: r.gasUsed, effectiveGasPrice: r.effectiveGasPrice, feeWei: fee, mainBalanceBeforeWei: before });
  if (r.status !== "success") throw new Error(`${step} 交易失敗`);
  return { hash, r, fee };
}

// ---- 0. 鏈 ID ----
const cid = await pub.getChainId();
if (cid !== CHAIN_ID) { console.error("chain id 不是 400，停止", cid); process.exit(3); }
log("eth_chainId＝400", true, { chainId: cid });

out.authBefore = await authInfo(); save();
console.log("auth（前）", J(out.authBefore).replace(/\s+/g, " "));
const s0 = await snapshot("before");
if (s0.registryMeDid.mainAccount.toLowerCase() !== EXPECT_MAIN.toLowerCase()) throw new Error("註冊表的主帳戶不是本人主帳戶，停止");
if (await rd(C.module, MOD, "inClosure", [C.tokenR])) throw new Error("丙公司在停止過戶期間，不能領");

// ---- 1. gas 費 ----
const gasPrice = await pub.getGasPrice();
const need = 600_000n * gasPrice; // 兩筆交易的保守上限
out.gasPriceWei = gasPrice;
if (s0.mainNativeWei < need) {
  const value = MEC / 100n; // 0.01 MEC
  const hash = await walDep.sendTransaction({ to: me.address, value });
  const r = await waitR(hash);
  log("deployer 轉 0.01 MEC 給本人主帳戶付 gas", r.status === "success", { tx: hash, from: deployer.address, to: me.address, value, block: r.blockNumber });
  if (r.status !== "success") throw new Error("fund 失敗");
} else {
  log("本人主帳戶 MEC 足夠付 gas，不需補", true, { balanceWei: s0.mainNativeWei, needWei: need });
}
const s1 = await snapshot("afterFund");

// ---- 2. proveMainAccount ----
if (s1.walletOf.wallet.toLowerCase() === EXPECT_MAIN.toLowerCase() && Number(s1.walletOf.source) === 3) {
  log("proveMainAccount 先前已完成，跳過", true, {});
} else {
  out.prove = await sendMe("本人主帳戶送 proveMainAccount 自證", "proveMainAccount", [DID_HASH]);
}
const s2 = await snapshot("afterProve");
const walletOk = s2.walletOf.wallet.toLowerCase() === EXPECT_MAIN.toLowerCase() && Number(s2.walletOf.source) === 3 && s2.identityOfMain === DID_HASH && s2.isVerifiedMain;
log("註冊表：本人 ME ID 收股錢包＝主帳戶（來源 3 主帳戶自證）、identity 對上、isVerified", walletOk, { walletOf: s2.walletOf, identityOfMain: s2.identityOfMain, isVerified: s2.isVerifiedMain });
if (!walletOk) throw new Error("註冊表綁定不符，停止");

// ---- 3. claimEscrow ----
if (s2.escrowedShares === 0n && s2.escrowedDividendWei === 0n) {
  log("託管已是 0，claimEscrow 先前已完成，跳過", true, {});
} else {
  out.claim = await sendMe("本人主帳戶送 claimEscrow（R 案）", "claimEscrow", [CASE_R]);
}
const s3 = await snapshot("afterClaim");

// ---- 4. 驗證 ----
const claimFee = out.claim?.fee ?? 0n;
const nativeDelta = s3.mainNativeWei - s2.mainNativeWei; // 扣 gas 後淨增
const v = {
  escrowSharesBefore: s0.escrowedShares, escrowSharesAfter: s3.escrowedShares,
  escrowDivBefore: s0.escrowedDividendWei, escrowDivAfter: s3.escrowedDividendWei,
  mainSharesBefore: s0.mainTokenRShares, mainSharesAfter: s3.mainTokenRShares,
  claimNativeDeltaNetWei: nativeDelta, claimFeeWei: claimFee, claimNativeDeltaGrossWei: nativeDelta + claimFee,
  moduleHeldForBefore: s0.moduleHeldForTokenR, moduleHeldForAfter: s3.moduleHeldForTokenR,
  moduleDividendHeldBefore: s0.moduleDividendHeldWei, moduleDividendHeldAfter: s3.moduleDividendHeldWei,
};
v.ok = s3.escrowedShares === 0n && s3.escrowedDividendWei === 0n && s3.mainTokenRShares - s0.mainTokenRShares === 2500n && v.claimNativeDeltaGrossWei === 75_000_000_000_000n;
out.verify = v; save();
log("驗證：託管 2,500→0、主帳戶持股＋2,500、MEC 股利＋0.0075（扣 gas 前）", v.ok, v);

// ---- 5. pub_key 型別 ----
out.authAfter = await authInfo(); save();
log("ME Cosmos REST 主帳戶 pub_key 型別（送過 EVM 交易後）", true, { before: out.authBefore.pubKeyType, after: out.authAfter.pubKeyType, sequenceAfter: out.authAfter.sequence, meHeight: out.authAfter.meHeight });

delete out.prove?.r; delete out.claim?.r;
out.finishedAt = new Date().toISOString(); save();
console.log("完成，紀錄寫入", OUT);
