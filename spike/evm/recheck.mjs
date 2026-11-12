// 圍爐 Hearthround：任何人都能跑的重查工具（不用金鑰、不讀 .secrets、不需要合約建置產物、不送交易）。
// 只讀紀錄檔裡的位址，向 ME 測試網 EVM 查：常駐案件 P 仍卡在 2/3、一股都沒分出去；對照組 C 那 1 筆 forcedTransfer 確實轉走 9,000 股。
// 用法：cd spike/evm && npm ci && timeout 300 node recheck.mjs [紀錄檔]   （預設 out-testnet-evm-v5b-standing.json＝第 5b 輪；查第 5 輪：node recheck.mjs out-testnet-evm-v5-standing.json；EVM_RPC 可覆寫節點）
// 結束碼：0＝全部符合｜1＝有不符｜2＝讀不到紀錄檔或節點。
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, defineChain, decodeErrorResult, encodeFunctionData } from "viem";
import { MODULE_ABI, TOKEN_ABI, SHARES, DIVIDEND, ZERO32 } from "./lib/shared.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(here, process.argv[2] ?? "out-testnet-evm-v5b-standing.json");
let o;
try {
  o = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error("讀不到紀錄檔：", file);
  process.exit(2);
}
const RPC = process.env.EVM_RPC ?? o.rpc;
const chain = defineChain({ id: o.chainId, name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 20_000, retryCount: 2 }) });

const P = o.cases.P;
const MODULE = o.contracts.module;
const caseP = BigInt(P.caseId);
const rows = [];
let fail = 0;
const row = (item, expected, actual, ok) => {
  rows.push({ 項目: item, 預期: String(expected), 實際: String(actual), 結果: ok ? "符合" : "不符" });
  if (!ok) fail++;
};
const m = (fn, args = []) => pub.readContract({ address: MODULE, abi: MODULE_ABI, functionName: fn, args });
const t = (token, fn, args = []) => pub.readContract({ address: token, abi: TOKEN_ABI, functionName: fn, args });

/** 原始 JSON-RPC eth_call（跟 curl 一樣），解 error.data 的選擇器與參數 */
async function rawCall(from, to, data) {
  const body = { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ from, to, data }, "latest"] };
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const j = await res.json();
  const d = j?.error?.data;
  if (typeof d !== "string" || !d.startsWith("0x")) return { text: j?.error ? `失敗但沒有錯誤資料：${j.error.message}` : "沒有被擋", raw: j };
  try {
    const e = decodeErrorResult({ abi: MODULE_ABI, data: d });
    return { text: e.args?.length ? `${e.errorName}(${e.args.join(",")})` : e.errorName, selector: d.slice(0, 10), raw: j };
  } catch {
    return { text: `無法解碼 ${d.slice(0, 10)}`, raw: j };
  }
}

try {
  console.log(`圍爐 Hearthround 重查（節點 ${RPC}，chain id ${o.chainId}）`);
  console.log(`常駐案件 P：案號 ${P.caseId}、模組 ${MODULE}、代幣 DEMO-P ${P.token}`);
  console.log(`繼承人：${P.addresses.heirs.join("、")}（第 3 位的私鑰產生後即丟棄，沒有存檔）`);
  console.log(`區塊高度：${await pub.getBlockNumber()}\n`);

  // 1. 案件狀態
  const [status, consentCount, heirs, pool, div, nonce] = await m("caseStatus", [caseP]);
  row("案件狀態", "3 HeldInCommon（公同共有中）", `${status}${status === 3 ? " HeldInCommon" : ""}`, status === 3);
  row("已收簽章／繼承人數", "2/3", `${consentCount}/${heirs}`, consentCount === 2 && heirs === 3n);
  row("共有帳股數", SHARES, pool, pool === SHARES);
  row("共有帳股利（wei）", DIVIDEND, div, div === DIVIDEND);
  row("分割提案序號（沒換提案、簽章沒歸零）", P.proposalNonce, nonce, Number(nonce) === Number(P.proposalNonce));

  // 2. 三格簽章
  const cons = await Promise.all([0n, 1n, 2n].map((i) => m("consented", [caseP, nonce, i])));
  row("consented 三格", "真、真、假", cons.map((x) => (x ? "真" : "假")).join("、"), cons[0] && cons[1] && !cons[2]);

  // 3. 餘額：沒有任何一股分到繼承人名下
  const [h1, h2, h3] = P.addresses.heirs;
  const bal = await Promise.all([h1, h2, h3, MODULE, P.addresses.deceased].map((w) => t(P.token, "balanceOf", [w])));
  row("三位繼承人 DEMO-P 餘額", "0／0／0", bal.slice(0, 3).join("／"), bal[0] === 0n && bal[1] === 0n && bal[2] === 0n);
  row("模組（共有帳）DEMO-P 餘額", SHARES, bal[3], bal[3] === SHARES);
  row("被繼承人 DEMO-P 餘額", 0, bal[4], bal[4] === 0n);
  const issuerAgent = await t(P.token, "isAgent", [P.addresses.issuer]);
  row("發行公司是不是 agent", "是（已加回）", issuerAgent ? "是" : "否", issuerAgent === true);

  // 4. 三個模擬呼叫（eth_call，不送交易）
  const sims = [
    ["覆核在 2/3 時分割 executePartition(案號, 0x0)", P.addresses.approver, MODULE, encodeFunctionData({ abi: MODULE_ABI, functionName: "executePartition", args: [caseP, ZERO32] }), "ConsentsIncomplete(2,3)"],
    ["已是 agent 的發行公司 forcedTransfer(模組→繼承人 1, 9000)", P.addresses.issuer, P.token, encodeFunctionData({ abi: TOKEN_ABI, functionName: "forcedTransfer", args: [MODULE, h1, SHARES] }), "SuccessionLocked"],
    ["非繼承人簽章冒充繼承人 3 submitConsent", P.impostor.signer, MODULE, encodeFunctionData({ abi: MODULE_ABI, functionName: "submitConsent", args: [caseP, 2n, P.impostor.signature] }), "BadSignature"],
  ];
  for (const [name, from, to, data, want] of sims) {
    const r = await rawCall(from, to, data);
    row(`模擬：${name}`, want, r.text, r.text === want);
  }

  // 5. 對照組 C
  const C = o.control;
  const rc = await pub.getTransactionReceipt({ hash: C.tx });
  row("對照組 forcedTransfer 收據", `成功（區塊 ${C.block}）`, `${rc.status === "success" ? "成功" : rc.status}（區塊 ${rc.blockNumber}，gasUsed ${rc.gasUsed}）`, rc.status === "success" && String(rc.blockNumber) === String(C.block));
  const [c1, cd] = await Promise.all([t(C.token, "balanceOf", [C.heir1]), t(C.token, "balanceOf", [C.deceased])]);
  row("對照組 繼承人 1／被繼承人 DEMO-C 餘額", "9000／0", `${c1}／${cd}`, c1 === SHARES && cd === 0n);

  // 6. 模組帳實一致
  const [native, held] = await Promise.all([pub.getBalance({ address: MODULE }), m("dividendHeld")]);
  row("模組 MEC 餘額＝dividendHeld（wei）", held, native, native === held);

  // 7. 遊樂場（資訊，不影響結束碼）
  const info = [];
  for (const tag of o.playground ?? []) {
    const s = await m("caseStatus", [BigInt(o.cases[tag].caseId)]);
    info.push(`${tag}（案號 ${o.cases[tag].caseId}）：${s[0] === 4 ? "已結案" : s[0] === 3 ? `共有中、簽章 ${s[1]}/${s[2]}` : `狀態 ${s[0]}`}`);
  }

  console.table(rows);
  if (info.length) console.log("遊樂場：" + info.join("；"));
  console.log(fail ? `\n有 ${fail} 項不符` : `\n全部 ${rows.length} 項符合：常駐案件 P 少 1 人簽，0 股移動；對照組 1 筆交易轉走 9,000 股。`);
  process.exitCode = fail ? 1 : 0; // 不用 process.exit()：Windows 上 fetch 連線未關時會觸發 libuv 斷言
} catch (e) {
  console.error("查詢失敗：", e.shortMessage ?? e.message);
  process.exitCode = 2;
}
