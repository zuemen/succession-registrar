// 整份遺產頁、生前設定頁、鏈上即時動態用的資料：從 out-testnet-estate.json（W-C 測試網實測）＋ out-testnet-try-assets.json 匯出
//   web/public/estate.json（位址、案件 E 歷程、案件 F 快照、「我們自己的位址」清單）與 web/src/estateAbi.ts（前端要用的 ABI 子集）。
// 網站的數字一律即時讀鏈；estate.json 的快照只在讀不到鏈時顯示並標「快照」。
// 用法：node export-estate.mjs
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const rd = (f) => JSON.parse(readFileSync(resolve(here, f), "utf8"));
const art = (sol, n) => JSON.parse(readFileSync(resolve(ROOT, `contracts/succession-evm/out/${sol}/${n}.json`), "utf8")).abi;
const est = rd("out-testnet-estate.json");
const ta = rd("out-testnet-try-assets.json");
const pool = JSON.parse(readFileSync(resolve(ROOT, "web/server/try-pool.json"), "utf8"));
const C = est.contracts;
// 隊員本人的位址：不寫進任何清單，也不寫在程式碼裡。來源（取聯集，不印出）：環境變數 OWNER_ADDR（逗號分隔）、
// .secrets/owner-address.txt（每行一個）、.secrets/本人主帳戶.env 的私鑰推出的位址。
function ownerAddrs() {
  const out = new Set((process.env.OWNER_ADDR ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
  const txt = resolve(ROOT, ".secrets/owner-address.txt");
  if (existsSync(txt)) for (const l of readFileSync(txt, "utf8").split(/\r?\n/)) if (/^0x[0-9a-fA-F]{40}$/.test(l.trim())) out.add(l.trim().toLowerCase());
  const env = resolve(ROOT, ".secrets/本人主帳戶.env");
  const m = existsSync(env) ? readFileSync(env, "utf8").match(/^ME_MAIN_PRIVKEY=(0x[0-9a-fA-F]{64})\s*$/m) : null;
  if (m) out.add(privateKeyToAccount(m[1]).address.toLowerCase());
  if (!out.size) throw new Error("找不到隊員本人位址（OWNER_ADDR 或 .secrets/owner-address.txt），為避免把本人位址寫進清單，停止匯出。");
  return out;
}
const SELF = ownerAddrs();

// 我們自己的位址（伺服器拋棄鑰、deployer、各輪模擬角色）：動態牆據此標「外部錢包」
const ours = new Set();
for (const f of readdirSync(here).filter((x) => /^out-testnet.*\.json$/.test(x))) {
  const walk = (x, k) => {
    if (typeof x === "string" && /^0x[0-9a-fA-F]{40}$/.test(x)) {
      if (k === "from" || k === "signer" || k === "wallet" || /addresses|heirs|relay|operator|approver|issuer|deceased|minter|heir/i.test(k)) ours.add(x.toLowerCase());
    } else if (x && typeof x === "object") for (const [kk, v] of Object.entries(x)) walk(v, Array.isArray(x) ? k : kk);
  };
  walk(rd(f), "");
}
for (const a of [pool.relay, pool.operator, pool.approver, pool.issuer, ...pool.cases.flatMap((c) => [c.deceased, ...c.heirs])]) ours.add(a.toLowerCase());
for (const a of SELF) ours.delete(a);

const pick = (s) => ({ step: s.step.replace(/^[EF] /, ""), tx: s.tx, block: s.block, from: s.from, simulated: !!s.simulated, reverted: s.reverted });
const caseSteps = (tag) => est.steps.filter((s) => s.step.startsWith(tag + " ") && s.step.indexOf("示範註冊表") < 0 && s.step.indexOf("示範 KYC") < 0).map(pick);
const E = est.cases.E;
const F = est.cases.F;
const out = {
  note: "圍爐 Hearthround 整份遺產金庫（W-C／W-D）的位址與測試網實測快照。網站一律即時讀鏈，讀不到才顯示這裡的快照並標「快照」。所有身分都是模擬。不含金鑰。",
  chainId: 400,
  generatedFrom: ["spike/evm/out-testnet-estate.json", "spike/evm/out-testnet-try-assets.json"],
  vault: C.vault,
  module: C.module,
  dusd: C.dusd,
  dart: C.dart,
  fromBlock: Math.min(...est.steps.filter((s) => s.block).map((s) => Number(s.block))),
  logFromBlock: pool.fromBlock, // 動態牆往回找事件的最早區塊（體驗案件池開始）
  try: { token: pool.token, symbol: pool.symbol, dusd: ta.dusd, dart: ta.dart, minter: ta.minter, deployTxs: ta.steps },
  F: {
    caseId: F.caseId, planId: F.planId, token: F.token, nftIds: F.nftIds, shares: 9000, bps: [5000, 2500, 2500], nftAlloc: [0, 1],
    deceased: F.addresses.deceased, heirs: F.addresses.heirs, allocationHash: F.allocationHash, planHash: F.planHash,
    snapshot: { at: est.steps.find((s) => s.step.startsWith("F 2/3 模擬"))?.at, block: Math.max(...est.steps.filter((s) => s.step.startsWith("F ") && s.block).map((s) => Number(s.block))), ...F.at2of3, moduleConsents: 2, vaultConsents: 2, heirs: 3 },
    steps: caseSteps("F"),
  },
  E: {
    caseId: E.caseId, planId: E.planId, token: E.token, nftIds: E.nftIds, bps: [5000, 2500, 2500], nftAlloc: [1, 2],
    deceased: E.addresses.deceased, heirs: E.addresses.heirs,
    afterDeposit: E.afterDeposit, afterDistribute: E.afterDistribute, afterClaim: { claimedEvents: E.afterClaim.claimedEvents },
    steps: caseSteps("E"),
  },
  ours: [...ours].sort(),
};
writeFileSync(resolve(ROOT, "web/public/estate.json"), JSON.stringify(out, null, 1) + "\n");

// ---- ABI 子集 ----
const keep = (abi, fns) => abi.filter((x) => x.type === "event" || x.type === "error" || (x.type === "function" && fns.includes(x.name)));
const vault = keep(art("EstateVault.sol", "EstateVault"), ["setupPlan", "depositMEC", "depositERC20", "depositNFT", "withdraw", "planInfo", "planAssets", "planOf", "isLocked", "erc20Of", "estateConsentCount", "estateConsented", "allocationOf", "planCount", "mecHeld"]);
const moduleAbi = keep(art("SuccessionModule.sol", "SuccessionModule"), ["caseStatus", "consented"]);
const erc20 = keep(art("DemoAssets.sol", "DemoERC20"), ["approve", "balanceOf", "allowance", "symbol"]);
const erc721 = keep(art("DemoAssets.sol", "DemoERC721"), ["approve", "ownerOf", "getApproved", "balanceOf"]);
const ts = `// 由 spike/evm/export-estate.mjs 產生（合約 ABI 子集：函式只留前端用到的，事件與錯誤全留）。不要手改。
export const VAULT_ABI = ${JSON.stringify(vault)} as const;
export const MODULE_ABI = ${JSON.stringify(moduleAbi)} as const;
export const ERC20_ABI = ${JSON.stringify(erc20)} as const;
export const ERC721_ABI = ${JSON.stringify(erc721)} as const;
`;
writeFileSync(resolve(ROOT, "web/src/estateAbi.ts"), ts);
console.log("estate.json：ours", out.ours.length, "E steps", out.E.steps.length, "F steps", out.F.steps.length);
