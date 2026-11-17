// 圍爐 Hearthround：體驗案件池唯讀盤點（不用金鑰、不讀 .secrets／.env、不送交易）。
// 讀 web/server/try-pool.json 的案件清單與合約位址，向 ME 測試網 EVM（chain 400）查每件體驗案件的 caseStatus，
// 再查中繼位址餘額。印出各狀態件數、還停在「已受理、可供體驗」（status 1）的件數、中繼餘額；剩不到 10 件印警告。
// 用法：cd spike/evm && npm ci && timeout 120 node pool-status.mjs [案件池檔]
//   預設讀 ../../web/server/try-pool.json；節點同 try.js：TRY_RPC 或 EVM_RPC，都沒設就用 http://118.175.0.249:8545。
// 結束碼：0＝讀完｜2＝讀不到案件池檔或節點。
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, defineChain, formatUnits } from "viem";
import { MODULE_ABI } from "./lib/shared.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(here, process.argv[2] ?? "../../web/server/try-pool.json");
const TIMEOUT_MS = 15_000;
const WARN_BELOW = 10;
// 合約 SuccessionModule.Status 的順序
const STATUS = ["None 未開案", "Opened 已受理（可供體驗）", "Planned 系統表到齊", "HeldInCommon 公同共有中", "Executed 已分割", "Cancelled 已撤件"];

let pool;
try {
  pool = JSON.parse(readFileSync(file, "utf8"));
} catch {
  console.error("讀不到案件池檔：", file);
  process.exit(2);
}

const RPC = process.env.TRY_RPC || process.env.EVM_RPC || "http://118.175.0.249:8545";
const chainId = Number(pool.chainId ?? 400);
const chain = defineChain({ id: chainId, name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: TIMEOUT_MS, retryCount: 1 }) });

/** 每個讀鏈呼叫外面再包一層總逾時，避免重試疊加卡住 */
const withTimeout = (p, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`逾時 ${TIMEOUT_MS * 2 / 1000} 秒：${label}`)), TIMEOUT_MS * 2))]);

try {
  const onChainId = await withTimeout(pub.getChainId(), "eth_chainId");
  if (onChainId !== chainId) {
    console.error(`節點鏈編號 ${onChainId}，案件池寫的是 ${chainId}，不一致，停止。`);
    process.exit(2);
  }
  const height = await withTimeout(pub.getBlockNumber(), "eth_blockNumber");
  console.log(`圍爐 Hearthround 體驗案件池盤點（節點 ${RPC}，chain id ${onChainId}，區塊高度 ${height}）`);
  console.log(`案件池檔：${file}`);
  console.log(`模組 ${pool.module}；案件 ${pool.cases.length} 件\n`);

  const counts = new Map();
  const errors = [];
  const available = [];
  // 一次 5 件，避免同時打太多請求
  for (let i = 0; i < pool.cases.length; i += 5) {
    const batch = pool.cases.slice(i, i + 5);
    const res = await Promise.allSettled(
      batch.map((c) => withTimeout(pub.readContract({ address: pool.module, abi: MODULE_ABI, functionName: "caseStatus", args: [BigInt(c.caseId)] }), `caseStatus(${c.caseId})`)),
    );
    res.forEach((r, k) => {
      const c = batch[k];
      if (r.status === "rejected") {
        errors.push(`案號 ${c.caseId}：${r.reason?.shortMessage ?? r.reason?.message ?? r.reason}`);
        return;
      }
      const st = Number(r.value[0]);
      counts.set(st, (counts.get(st) ?? 0) + 1);
      if (st === 1) available.push(c.caseId);
    });
  }

  console.log("各狀態件數：");
  for (const st of [...counts.keys()].sort((a, b) => a - b)) console.log(`  ${st} ${STATUS[st] ?? "未知"}：${counts.get(st)} 件`);
  if (errors.length) {
    console.log(`  讀取失敗：${errors.length} 件`);
    for (const e of errors) console.log(`    ${e}`);
  }
  console.log(`\n可供體驗（status 1）：${available.length} 件${available.length ? `（案號 ${available.join("、")}）` : ""}`);

  const bal = await withTimeout(pub.getBalance({ address: pool.relay }), "eth_getBalance(relay)");
  // ME EVM：1 MEC = 1e16 wei（實測，見 lib/shared.mjs）
  console.log(`中繼位址 ${pool.relay} 餘額：${bal} wei（${formatUnits(bal, 16)} MEC）`);

  if (available.length < WARN_BELOW) console.log(`\n警告：可供體驗的案件剩 ${available.length} 件，不到 ${WARN_BELOW} 件，要補案件池（make-try-pool.mjs）。`);
  process.exit(0);
} catch (e) {
  console.error("讀不到節點或讀鏈失敗：", e?.shortMessage ?? e?.message ?? e);
  process.exit(2);
}
