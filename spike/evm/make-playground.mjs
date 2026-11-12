// 圍爐 Hearthround：日後補一件遊樂場案件（結構同常駐案件 P：9,000 股、0.03 MEC 股利、停在 2/3 簽章；第 3 位繼承人的測試鑰存 .secrets）。
// 用法：cd spike/evm && timeout 540 node make-playground.mjs [編號]   （省略編號＝下一個；可續跑：沒跑完就用同一指令再跑）
// 寫進同一份紀錄檔 out-testnet-evm-v5-standing.json（需先跑過 standing-v5.mjs）。
import { setup } from "./lib/common.mjs";
import { makePlayground } from "./lib/playground.mjs";

const ctx = setup();
if (!ctx.out.base) {
  console.error("紀錄檔還沒有第 5 輪基礎合約，請先跑 standing-v5.mjs");
  process.exit(2);
}
const list = ctx.out.playground ?? [];
const unfinished = list.find((t) => !ctx.out.cases[t]?.consents?.heir2?.tx);
const n = Number(process.argv[2] ?? (unfinished ? unfinished.slice(1) : list.length + 1));
if (!Number.isInteger(n) || n < 1) {
  console.error("編號要是正整數");
  process.exit(2);
}
const c = await makePlayground(ctx, n);
console.log(`遊樂場 Q${n}：案號 ${c.caseId}、代幣 ${c.token}、繼承人 ${c.addresses.heirs.join("、")}、簽章 2/3（停在這裡）`);
