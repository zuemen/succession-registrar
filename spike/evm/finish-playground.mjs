// 圍爐 Hearthround：結掉一件遊樂場案件（只限紀錄檔裡的 Q 案件；常駐案件 P 一律拒絕；每件只能做一次）。
// 用法：cd spike/evm && timeout 300 node finish-playground.mjs Q1
//   （本機演練：LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8646 OUT=out-local-v5-standing.json node finish-playground.mjs Q1）
// 輸出只有位址、tx 與分割結果；不印私鑰。結束碼：0 結案成功｜2 拒絕｜1 其他錯誤。
import { finishPlayground, Refused } from "./lib/finish.mjs";

try {
  const r = await finishPlayground(process.argv[2]);
  console.log(`已結案 ${r.tag}（案號 ${r.result.caseId}，代幣 ${r.result.token}）`);
  console.log(`  繼承人 3 簽章 tx ${r.consentTx}（區塊 ${r.consentBlock}）`);
  console.log(`  覆核分割   tx ${r.executeTx}（區塊 ${r.executeBlock}）`);
  for (const h of r.result.heirs) console.log(`  繼承人 ${h.heir} ${h.wallet}：${h.shares} 股、股利 ${h.dividendWei} wei`);
  console.log(`  案件狀態 ${r.result.status}（4＝已分割）`);
} catch (e) {
  if (e instanceof Refused) {
    console.error(e.message);
    process.exitCode = 2;
  } else {
    console.error("錯誤：", e.shortMessage ?? e.message);
    process.exitCode = 1;
  }
}
