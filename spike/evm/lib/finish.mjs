// 圍爐 Hearthround：結掉一件遊樂場案件 Qn（第 3 位繼承人簽 EIP-712 → submitConsent → executePartition）。
// 只接受紀錄檔 playground 清單裡的 Q 案件；常駐案件 P 與任何其他案號一律拒絕；每件只能做一次。
// 可被別的程式匯入：import { finishPlayground } from "./lib/finish.mjs"。
import { hashTypedData } from "viem";
import { setup } from "./common.mjs";
import { CONSENT_TYPES, consentDomain, consentDigestArgs, ZERO32 } from "./shared.mjs";

export class Refused extends Error {}

/** 把命令列參數（"Q1"、"q1" 或案號數字）對應到紀錄檔裡的遊樂場案件；不符就丟 Refused */
export function resolvePlayground(out, arg) {
  const s = String(arg ?? "").trim();
  if (!s) throw new Refused("沒有指定案件。用法：node finish-playground.mjs Q1");
  const pCase = out.cases?.P?.caseId;
  if (/^p$/i.test(s) || (pCase && s === String(pCase))) throw new Refused(`拒絕：${s} 是常駐案件 P（案號 ${pCase}），永遠不結案。`);
  const list = out.playground ?? [];
  const tag = list.find((t) => t.toLowerCase() === s.toLowerCase() || String(out.cases[t]?.caseId) === s);
  if (!tag) throw new Refused(`拒絕：${s} 不是紀錄檔裡的遊樂場案件（可用：${list.map((t) => `${t}＝案號 ${out.cases[t].caseId}`).join("、") || "無"}）。`);
  return tag;
}

export async function finishPlayground(arg, opts = {}) {
  const ctx = setup(opts);
  const { out, save, read, pub, send, A, acct, chain } = ctx;
  const tag = resolvePlayground(out, arg);
  const c = out.cases[tag];
  if (c.finish?.executeTx) throw new Refused(`拒絕：${tag} 已經結案過（tx ${c.finish.executeTx}），每件只能做一次。`);
  const caseId = BigInt(c.caseId);
  // 鏈上再核一次：案件的代幣就是紀錄檔裡的 Qn 代幣、仍在共有、簽章 2/3、第 3 格還沒簽
  const cs = await read("module", "getCase", [caseId]);
  if (cs.token.toLowerCase() !== c.token.toLowerCase()) throw new Refused(`拒絕：鏈上案號 ${caseId} 的代幣不是 ${tag} 的代幣。`);
  if (c.token.toLowerCase() === out.cases.P?.token?.toLowerCase()) throw new Refused("拒絕：這是常駐案件 P 的代幣。");
  const s = await read("module", "caseStatus", [caseId]);
  const consentStep = `${tag} 結案：送出繼承人 3 的 EIP-712 簽章（3/3）`;
  const resumed = Number(s[1]) === 3 && !!ctx.done(consentStep); // 上次簽章已上鏈、分割沒送成 → 只補分割
  if (Number(s[0]) !== 3 || (Number(s[1]) !== 2 && !resumed)) throw new Refused(`拒絕：${tag} 鏈上狀態不是「共有中、簽章 2/3」（狀態 ${s[0]}、簽章 ${s[1]}），可能已結案。`);
  const h3 = c.heir3KeyRole;
  if (!acct[h3] || acct[h3].address.toLowerCase() !== c.addresses.heirs[2].toLowerCase()) throw new Refused(`拒絕：.secrets 裡沒有 ${tag} 第 3 位繼承人的測試鑰。`);

  const domain = consentDomain(chain.id, out.contracts.module);
  const message = consentDigestArgs(caseId, c.token, cs, 2);
  const sig = await acct[h3].signTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message });
  const onchain = await read("module", "consentDigest", [caseId, 2n]);
  if (hashTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message }) !== onchain) throw new Error("錢包端 EIP-712 摘要與合約不一致");

  const wallets = c.addresses.heirs;
  const ops = c.addresses.operator.toLowerCase() === A.opQ?.toLowerCase() ? "opQ" : null;
  const aps = c.addresses.approver.toLowerCase() === A.apQ?.toLowerCase() ? "apQ" : null;
  if (!ops || !aps) throw new Refused("拒絕：經辦／覆核不是遊樂場的 opQ／apQ。");
  const r1 = await send(ops, "module", "submitConsent", [caseId, 2n, sig], consentStep);
  const before = await Promise.all(wallets.map((w) => pub.getBalance({ address: w })));
  const r2 = await send(aps, "module", "executePartition", [caseId, ZERO32], `${tag} 結案：覆核分割（9,000 股＋0.03 MEC 股利同一筆撥付）`);
  const blk = BigInt(r2.block);
  const [after, prev] = await Promise.all([
    Promise.all(wallets.map((w) => pub.getBalance({ address: w, blockNumber: blk }))),
    Promise.all(wallets.map((w) => pub.getBalance({ address: w, blockNumber: blk - 1n }))),
  ]).catch(async () => [await Promise.all(wallets.map((w) => pub.getBalance({ address: w }))), before]);
  const pubToken = (w) => pub.readContract({ address: c.token, abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }], functionName: "balanceOf", args: [w] });
  const result = {
    caseId: c.caseId, token: c.token,
    heirs: await Promise.all(wallets.map(async (w, i) => ({ heir: i + 1, wallet: w, shares: (await pubToken(w)).toString(), dividendWei: (after[i] - prev[i]).toString() }))),
    status: Number((await read("module", "caseStatus", [caseId]))[0]),
  };
  c.finish = { consentTx: r1.tx, consentBlock: String(r1.block), executeTx: r2.tx, executeBlock: String(r2.block), result, at: new Date().toISOString() };
  save();
  return { tag, ...c.finish };
}
