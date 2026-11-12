// 圍爐 Hearthround 第 5 輪：鏈上常駐「卡在 2/3 簽名」案件 P、一般 ERC-3643 forcedTransfer 對照組 C、遊樂場案件 Q1～Q3。
// 沿用第 5 輪（tag testnet-r5）的憑證錨點、示範註冊表、繼承模組（位址讀 out-testnet-evm-v5.json），合約不改。
// 所有身分都是模擬身分（示範註冊表、模擬戶政／國稅局憑證）；示範代幣不是真股票。
//
// 用法（先在 contracts/succession-evm 跑 `forge build`）：
//   測試網：cd spike/evm && timeout 540 node standing-v5.mjs      （可續跑：沒跑完就用同一指令再跑）
//   本機演練（不算證據）：anvil --fork-url <ME 測試網> --chain-id 400 --port 8646 後
//     LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8646 OUT=out-local-v5-standing.json node standing-v5.mjs
//   第 5b 輪（補 P1-1）：ROUND=5b BASE_FILE=out-testnet-evm-v5b.json BASE_TAG=testnet-r5b OUT=out-testnet-evm-v5b-standing.json timeout 900 node standing-v5.mjs
// 金鑰：.secrets/evm-keys.json（deployer、oracle、household、taxOffice、idAgent）＋本輪新角色存進 .secrets/evm-keys-r5.json。
//   heirP3 的私鑰只在記憶體裡產生一次、只記位址，從不寫檔也不印出 → 案件 P 永遠湊不齊 3/3。
//   只印位址與 tx，不印私鑰。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { encodeFunctionData, hashTypedData } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { didRef } from "../../engine/src/succession.ts";
import { setup, EVM_DIR, ABI, MEC, SHARES, DIVIDEND, ZERO32, J, CONSENT_TYPES, consentDomain, consentDigestArgs, errorSelectorTable } from "./lib/common.mjs";
import { buildStuckCase } from "./lib/case.mjs";
import { makePlayground, qRoles } from "./lib/playground.mjs";

const ctx = setup();
const { out, save, send, deploy, read, fund, expectRevert, ensureKeys, pub, A, acct, chain, done, log } = ctx;

// ---------- 0. 第 5 輪基礎合約 ----------
if (!out.base) {
  const baseFile = process.env.BASE_FILE ?? "out-testnet-evm-v5.json";
  const r5 = JSON.parse(readFileSync(resolve(EVM_DIR, baseFile), "utf8"));
  out.base = { from: `${baseFile}（第 ${r5.round} 輪${process.env.BASE_TAG ? `，tag ${process.env.BASE_TAG}` : ""}）`, anchors: r5.contracts.anchors, regDemo: r5.contracts.regDemo, module: r5.contracts.module };
  Object.assign(out.contracts, { anchors: r5.contracts.anchors, regDemo: r5.contracts.regDemo, module: r5.contracts.module });
  Object.assign(out.contractTypes, { anchors: "CredentialAnchor", regDemo: "IdentityRegistry", module: "SuccessionModule" });
  out.note = "所有身分都是模擬身分（標「模擬」）；第三位繼承人（heirP3）的私鑰產生後即丟棄，沒有存檔；示範代幣不是真股票。";
  save();
}
const MODULE = out.contracts.module;

const P_ROLES = ["issuerP", "opP", "apP", "deceasedP", "heirP1", "heirP2"];
const C_ROLES = ["issuerC", "agentC", "deceasedC", "heirC1"];
ensureKeys([...P_ROLES, ...C_ROLES, "issuerQ", "opQ", "apQ", ...[1, 2, 3].flatMap(qRoles)]);
if (ctx.local) for (const a of Object.values(A)) await pub.request({ method: "anvil_setBalance", params: [a, "0x56BC75E2D63100000"] }); // 本機演練用，不算證據
if (!out.deployerBalanceBefore) {
  out.deployerBalanceBefore = (await pub.getBalance({ address: A.deployer })).toString();
  save();
}

// ---------- 1. 資金（deployer → 角色） ----------
if (!out.cases?.P?.addAgentTx) {
  await fund("issuerP", DIVIDEND + MEC / 200n);
  await fund("opP", MEC / 500n);
  await fund("apP", MEC / 500n);
}
if (!out.control?.tx) {
  await fund("issuerC", MEC / 500n);
  await fund("agentC", MEC / 500n);
}
for (const r of ["idAgent", "oracle", "household", "taxOffice"]) await fund(r, MEC / 300n);

// ---------- 2. 常駐案件 P ----------
// heirP3：只在這裡產生一次私鑰、取位址，私鑰不存檔、不印出
if (!out.heirP3) {
  const thrownAway = generatePrivateKey();
  out.heirP3 = { address: privateKeyToAccount(thrownAway).address, note: "第三位繼承人的私鑰產生後即丟棄，沒有存檔（只記位址）。案件 P 因此永遠湊不齊 3/3。" };
  save();
}
const P = await buildStuckCase(ctx, {
  tag: "P",
  label: "常駐案件 P：卡在 2/3 簽名（模擬身分；永遠不執行分割）",
  tokenName: "示範戊公司普通股（測試，常駐案件，模擬身分）",
  symbol: "DEMO-P",
  issuer: "issuerP", op: "opP", ap: "apP",
  deceased: A.deceasedP, heirs: [A.heirP1, A.heirP2, out.heirP3.address],
  signers: [acct.heirP1, acct.heirP2],
});
const caseP = BigInt(P.caseId);
// 發行公司把自己加回 agent：讓任何人都查得到「發行公司明明是 agent 也轉不動」
const aa = await send("issuerP", "tokenP", "addAgent", [A.issuerP], "P 發行公司 addAgent self（加回 agent，仍轉不動共有帳）");
P.addAgentTx = aa.tx;
P.addAgentBlock = (aa.block ?? done("P 發行公司 addAgent self（加回 agent，仍轉不動共有帳）").block)?.toString();
save();

// 冒充簽章：用「不是繼承人」的拋棄鑰簽 heirP3 那一格（私鑰只在記憶體，簽完即丟；只記位址與簽章）
if (!P.impostor) {
  const fake = privateKeyToAccount(generatePrivateKey());
  const cs = await read("module", "getCase", [caseP]);
  const domain = consentDomain(chain.id, MODULE);
  const message = consentDigestArgs(caseP, P.token, cs, 2);
  const sig = await fake.signTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message });
  P.impostor = {
    signer: fake.address, heirIdx: 2, digest: hashTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message }), signature: sig,
    note: "非繼承人的拋棄鑰簽 heirP3 那一格的 EIP-712 摘要（私鑰簽完即丟）；任何人拿這張簽章送 submitConsent 都會被擋 BadSignature。",
  };
  save();
}

// 三個模擬呼叫（eth_call，不送交易）＋可直接貼到 cast／curl 的 to／from／calldata
const sims = [
  { key: "executePartition", from: A.apP, contract: "module", fn: "executePartition", args: [caseP, ZERO32], want: "ConsentsIncomplete", wantArgs: [2n, 3n], name: "P 覆核在 2/3 時分割被擋（ConsentsIncomplete(2,3)）" },
  { key: "forcedTransferByIssuer", from: A.issuerP, contract: "tokenP", fn: "forcedTransfer", args: [MODULE, A.heirP1, SHARES], want: "SuccessionLocked", name: "P 已是 agent 的發行公司 forcedTransfer 共有帳 9,000 股被擋（SuccessionLocked）" },
  { key: "impostorConsent", from: P.impostor.signer, contract: "module", fn: "submitConsent", args: [caseP, 2n, P.impostor.signature], want: "BadSignature", name: "P 非繼承人簽章冒充 heirP3 被擋（BadSignature）" },
];
P.simulations ??= {};
for (const s of sims) {
  const r = await expectRevert(s.from, s.contract, s.fn, s.args, s.name, s.want, s.wantArgs);
  P.simulations[s.key] = {
    to: ctx.addr(s.contract), from: s.from, fn: s.fn,
    calldata: encodeFunctionData({ abi: ABI[out.contractTypes[s.contract]], functionName: s.fn, args: s.args }),
    expected: s.wantArgs ? `${s.want}(${s.wantArgs.join(",")})` : s.want,
    reverted: r.reverted ?? r.errorName,
  };
}
save();

// ME 測試網 eth_call 失敗回應的實際格式（原樣記下，給前端 P4）
if (!out.ethCallErrorFormat) {
  const s = P.simulations.executePartition;
  const body = { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ from: s.from, to: s.to, data: s.calldata }, "latest"] };
  const res = await fetch(ctx.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const raw = await res.json();
  const data = raw?.error?.data;
  out.ethCallErrorFormat = {
    request: body, httpStatus: res.status, response: raw,
    hasErrorData: typeof data === "string" && data.startsWith("0x"),
    selector: typeof data === "string" ? data.slice(0, 10) : null,
    note: "error.data 是 0x 開頭的 revert 資料：前 4 bytes（10 字元）是錯誤選擇器，後面是 ABI 編碼的參數。",
  };
  save();
}
out.errorSelectors = errorSelectorTable();
save();

// ---------- 3. 對照組 C：一般 ERC-3643 forcedTransfer（不設繼承模組） ----------
out.didsC ??= (() => {
  const t = Date.now();
  return { deceased: `did:me:demo-c-deceased-${t}`, heir1: `did:me:demo-c-heir1-${t}` };
})();
save();
for (const [who, w, did] of [["被繼承人", A.deceasedC, out.didsC.deceased], ["繼承人 1", A.heirC1, out.didsC.heir1]]) {
  await send("idAgent", "regDemo", "registerIdentity", [w, didRef(did), 158], `C 示範註冊表登記 ${who}（模擬身分）`);
  await send("oracle", "regDemo", "setClaim", [w, 1n, 2n], `C 示範 KYC ${who}=2（模擬）`);
}
await deploy("issuerC", "Compliance", [out.contracts.regDemo, false], "compC");
const tokenC = await deploy("issuerC", "SecurityToken", ["示範己公司普通股（測試，對照組：一般 ERC-3643，模擬身分）", "DEMO-C", out.contracts.regDemo, out.contracts.compC], "tokenC");
await send("issuerC", "compC", "bindToken", [tokenC], "C bindToken");
await send("issuerC", "tokenC", "addAgent", [A.agentC], "C 發行公司委任一般 agent（agentC）");
await send("agentC", "tokenC", "mint", [A.deceasedC, SHARES], "C agent 發 9,000 股給被繼承人");
const ft = await send("agentC", "tokenC", "forcedTransfer", [A.deceasedC, A.heirC1, SHARES], "C agent forcedTransfer(被繼承人 → 繼承人 1, 9,000)：1 筆交易");
if (!out.control?.tx) {
  const rc = await pub.getTransactionReceipt({ hash: ft.tx });
  const [codeP, codeC] = await Promise.all([pub.getCode({ address: P.token }), pub.getCode({ address: tokenC })]);
  out.control = {
    label: "對照組 C：一般 ERC-3643 forcedTransfer（模擬身分；不設繼承模組）",
    token: tokenC, compliance: out.contracts.compC, issuer: A.issuerC, agent: A.agentC, deceased: A.deceasedC, heir1: A.heirC1,
    tx: ft.tx, block: rc.blockNumber.toString(), gasUsed: rc.gasUsed.toString(), status: rc.status,
    measures: { transactions: 1, sharesMoved: 9000, recipients: 1, otherHeirSignaturesRequired: 0, credentialsChecked: 0 },
    balancesAfter: { heir1: (await read("tokenC", "balanceOf", [A.heirC1])).toString(), deceased: (await read("tokenC", "balanceOf", [A.deceasedC])).toString() },
    successionModule: await read("tokenC", "successionModule"),
    sameRuntimeBytecodeAsTokenP: codeP === codeC,
    positioning: "對照組用的是本 repo 的 ERC-3643 最小實作（forcedTransfer 語意對齊 EIP-3643 原文：只限 agent、不跑合規、只要求收款方已驗證），不是 T-REX 官方部署；這是標準介面允許的行為，不是哪個產品的缺陷。",
  };
  save();
}

// ---------- 4. 遊樂場 Q1～Q3 ----------
for (const n of [1, 2, 3]) await makePlayground(ctx, n);

// ---------- 5. 讀回 ----------
const st = async (id) => {
  const s = await read("module", "caseStatus", [BigInt(id)]);
  return { status: Number(s[0]), consentCount: Number(s[1]), heirs: s[2].toString(), commonPool: s[3].toString(), commonDividend: s[4].toString(), proposalNonce: Number(s[5]) };
};
const summary = { P: await st(P.caseId) };
summary.P.consented = await Promise.all([0n, 1n, 2n].map((i) => read("module", "consented", [caseP, P.proposalNonce, i])));
summary.P.balances = {
  heirP1: (await read("tokenP", "balanceOf", [A.heirP1])).toString(), heirP2: (await read("tokenP", "balanceOf", [A.heirP2])).toString(),
  heirP3: (await read("tokenP", "balanceOf", [out.heirP3.address])).toString(), module: (await read("tokenP", "balanceOf", [MODULE])).toString(),
  deceased: (await read("tokenP", "balanceOf", [A.deceasedP])).toString(),
};
summary.P.issuerIsAgent = await read("tokenP", "isAgent", [A.issuerP]);
for (const tag of out.playground) summary[tag] = await st(out.cases[tag].caseId);
summary.moduleNativeWei = (await pub.getBalance({ address: MODULE })).toString();
summary.dividendHeldWei = (await read("module", "dividendHeld")).toString();
summary.moduleEqualsHeld = summary.moduleNativeWei === summary.dividendHeldWei;
summary.deployerBalanceAfter = (await pub.getBalance({ address: A.deployer })).toString();
out.summary = summary;
out.cases.P.completedBlock ??= Math.max(...out.steps.filter((s) => s.block && s.step.startsWith("P ")).map((s) => Number(s.block))).toString();
const blocks = out.steps.filter((s) => s.block).map((s) => Number(s.block));
out.stats = {
  steps: out.steps.length, ok: out.steps.filter((s) => s.ok).length, failed: out.steps.filter((s) => !s.ok).length,
  tx: out.steps.filter((s) => s.tx).length, simulated: out.steps.filter((s) => s.simulated).length,
  fromBlock: Math.min(...blocks), toBlock: Math.max(...blocks), startedAt: out.steps[0]?.at, finishedAt: out.steps.at(-1)?.at,
};
out.finished = true;
save();
console.log("完成：", J({ P: { caseId: P.caseId, token: P.token }, C: { token: tokenC, tx: out.control.tx }, Q: out.playground.map((t) => [t, out.cases[t].caseId]), stats: out.stats, summary }));
