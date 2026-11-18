// 圍爐 Hearthround：死亡錨點 → lockOnDeath 空窗的測試網實測與補法（2026-11-18）。所有身分模擬、金額是測試幣。
//
// 問題：EstateVault 不會自己發現死亡錨點（CredentialAnchor 只能用 vcHash 查），死亡錨點上鏈之後、有人送 lockOnDeath（或經辦受理）之前，
//       握被繼承人私鑰的人仍能 withdraw。補法（不重新部署）：①錨點寫入同一流程立刻送 lockOnDeath；②守門程式／健康檢查找出「有錨點但未鎖」並補鎖。
//
// 用法（先在 contracts/succession-evm 跑 `forge build`）：
//   timeout 900 node lock-gap.mjs            兩件實測（可續跑，紀錄 out-testnet-lock-gap.json）
//     G「空窗重現＋守門補鎖」：生前 setupPlan、存 0.0002 MEC → 模擬戶政只錨定死亡 → 私鑰持有人撤回 0.0001 MEC 成功（＝空窗）
//       → 守門（tools/death-lock-gap.mjs 找出空窗，任何人送 lockOnDeath）→ 再撤回：真的送一筆交易，收據 revert（IsLocked）
//     H「同一流程」：模擬戶政用連續 nonce 送「錨定死亡」與「lockOnDeath」→ 記兩筆區塊 → 私鑰持有人撤回：收據 revert（IsLocked）
//   timeout 300 node lock-gap.mjs --keeper   只跑守門：找出所有空窗，用 deployer（拋棄式測試鑰）逐筆送 lockOnDeath（逐筆 try/catch，紀錄寫 out-testnet-lock-gap-keeper.json）
// 金鑰：.secrets/evm-keys.json＋evm-keys-r5.json（新角色 deceasedG、deceasedH 自動產生並存進 r5）；只印位址與 tx，不印私鑰。只連 chain id 400。
import { encodeFunctionData } from "viem";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { didRef } from "../../engine/src/succession.ts";
import { setup, EVM_DIR, ABI, art, MEC, J } from "./lib/common.mjs";
import { makeVcs } from "./lib/case.mjs";
import { findDeathLockGaps } from "../../tools/death-lock-gap.mjs";

ABI.EstateVault = art("EstateVault").abi;
const KEEPER = process.argv.includes("--keeper");
// --keeper 的紀錄另寫 out-testnet-lock-gap-keeper.json，不覆寫／混入 G／H 實測證據檔
const ctx = setup({ outFile: process.env.OUT ?? (KEEPER ? "out-testnet-lock-gap-keeper.json" : "out-testnet-lock-gap.json") });
const { out, save, send, read, fund, ensureKeys, pub, wal, waitR, A, log, done, addr } = ctx;
out.kind = "lock-gap";
out.round = "1118";

const cid = await pub.getChainId();
if (cid !== 400 && !ctx.local) throw new Error(`chain id ${cid} 不是 400，停止`);
const OWNER_ADDR = "0xac26159ac2f7af1ca4b24c45b205c94c92816673"; // 本人主帳戶：不可當任何角色

// 沿用整份遺產金庫那一輪的合約（不重新部署）
if (!out.contracts.vault) {
  const b = JSON.parse(readFileSync(resolve(EVM_DIR, "out-testnet-estate.json"), "utf8"));
  for (const k of ["anchors", "regDemo", "module", "vault", "tokenE"]) out.contracts[k] = b.contracts[k];
  Object.assign(out.contractTypes, { anchors: "CredentialAnchor", regDemo: "IdentityRegistry", module: "SuccessionModule", vault: "EstateVault", tokenE: "SecurityToken" });
  out.base = "out-testnet-estate.json（W-C 金庫輪；合約不改）";
  save();
}
const ZADDR = "0x" + "0".repeat(40);
const DEPOSIT = MEC / 5000n; // 0.0002 MEC
const HALF = DEPOSIT / 2n;

/** 守門：找出空窗並送 lockOnDeath（任何人都能送；錨點無效時合約自己擋） */
async function keeper(role, tag) {
  const r = await findDeathLockGaps({ rpc: ctx.rpc, vault: addr("vault"), anchors: addr("anchors") });
  out.keeperRuns ??= [];
  const run = { tag, at: new Date().toISOString(), head: r.head, deaths: r.deaths, plans: r.plans.length, gaps: r.gaps.map((g) => ({ planId: g.planId, vcHash: g.vcHash, anchoredBlock: g.anchoredBlock })), locked: [], failed: [] };
  // 逐筆 try/catch：一筆失敗（例如別人剛好先鎖、gas 不足、RPC 逾時）記下錯誤，繼續下一筆
  for (const g of r.gaps) {
    try {
      const s = await send(role, "vault", "lockOnDeath", [BigInt(g.planId), g.vcHash], `${tag} 守門補鎖 計畫 ${g.planId}`);
      run.locked.push({ planId: g.planId, tx: s.tx, block: s.block });
    } catch (e) {
      run.failed.push({ planId: g.planId, vcHash: g.vcHash, error: String(e?.shortMessage ?? e?.message ?? e).slice(0, 300) });
      console.error(`守門補鎖 計畫 ${g.planId} 失敗，繼續下一筆：${String(e?.shortMessage ?? e?.message ?? e).slice(0, 160)}`);
    }
    save();
  }
  out.keeperRuns.push(run);
  save();
  console.log(`守門 ${tag}：區塊 ${r.head}、死亡錨點 ${r.deaths}、計畫 ${r.plans.length}、空窗 ${r.gaps.length}、補鎖 ${run.locked.length}、失敗 ${run.failed.length}`);
  return run;
}

/** 真的送一筆撤回交易（固定 gas，跳過估算），記收據狀態；預期 revert 時 ok＝收據失敗 */
async function withdrawTx(role, planId, amount, name, expectRevert) {
  if (done(name)) return done(name);
  const sim = await ctx.simulate(A[role], "vault", "withdraw", [planId, 0, ZADDR, amount]);
  const hash = await wal(role).sendTransaction({ to: addr("vault"), data: encodeFunctionData({ abi: ABI.EstateVault, functionName: "withdraw", args: [planId, 0, ZADDR, amount] }), gas: 200_000n });
  const rc = await waitR(hash);
  const reverted = rc.status !== "success";
  log(name, reverted === expectRevert, { tx: hash, from: A[role], fn: "withdraw", amount, receiptStatus: rc.status, block: rc.blockNumber, simulatedError: sim.errorName, expected: expectRevert ? "revert（IsLocked）" : "成功" });
  if (reverted !== expectRevert) throw new Error(`${name}：收據 ${rc.status}，不符預期`);
  return { tx: hash, block: rc.blockNumber, status: rc.status, simulatedError: sim.errorName };
}

async function setupPlanFor(tag, role) {
  const c = (out.cases ??= {})[tag] ??= { tag, simulated: true, did: `did:me:demo-lockgap-${tag.toLowerCase()}-${Date.now()}` };
  c.deceased = A[role];
  save();
  const T = (s) => `${tag} ${s}`;
  await fund(role, MEC / 1000n);
  await send("idAgent", "regDemo", "registerIdentity", [A[role], didRef(c.did), 158], T("示範註冊表登記被繼承人（模擬身分）"));
  await send(role, "vault", "setupPlan", [addr("tokenE"), []], T("生前 setupPlan（本人錢包）"));
  if (!c.planId) {
    c.planId = (await read("vault", "planOf", [A[role], addr("tokenE")])).toString();
    save();
  }
  await send(role, "vault", "depositMEC", [BigInt(c.planId)], T("存入 0.0002 MEC"), DEPOSIT);
  c.vc ??= (await makeVcs(ctx, `lockgap-${tag}`, c.did, [`${c.did}-heir1`])).Death;
  save();
  return c;
}

if (KEEPER) {
  const run = await keeper("deployer", `keeper ${new Date().toISOString()}`);
  process.exit(run.failed.length ? 1 : 0);
}

ensureKeys(["deceasedG", "deceasedH"]);
for (const r of ["deceasedG", "deceasedH"]) if (A[r].toLowerCase() === OWNER_ADDR) throw new Error("角色不可用本人位址");
await fund("household", MEC / 300n);
await fund("idAgent", MEC / 300n);

// ---------- G：空窗重現 → 守門補鎖 ----------
{
  const c = await setupPlanFor("G", "deceasedG");
  const planId = BigInt(c.planId);
  const a = await send("household", "anchors", "anchor", [c.vc.vcHash, c.vc.kind, c.vc.subject, c.vc.claimHash], "G 模擬戶政只錨定死亡（不送 lockOnDeath）");
  c.anchorBlock ??= a.block;
  c.lockedAfterAnchorOnly ??= await read("vault", "isLocked", [planId]);
  save();
  c.gapWithdraw ??= await withdrawTx("deceasedG", planId, HALF, "G 空窗：錨點已上鏈、尚未鎖 → 私鑰持有人撤回 0.0001 MEC（預期成功＝空窗存在）", false);
  save();
  if (!c.keeper) {
    c.keeper = await keeper("deployer", "G");
    save();
  }
  c.lockedAfterKeeper ??= await read("vault", "isLocked", [planId]);
  c.afterWithdraw ??= await withdrawTx("deceasedG", planId, HALF, "G 守門補鎖後：私鑰持有人再撤回 0.0001 MEC（預期 revert）", true);
  c.planMecLeft = (await read("vault", "planInfo", [planId]))[6].toString();
  save();
}

// ---------- H：同一流程（錨定與 lockOnDeath 連續 nonce） ----------
{
  const c = await setupPlanFor("H", "deceasedH");
  const planId = BigInt(c.planId);
  const name = "H 模擬戶政同一流程：錨定死亡＋lockOnDeath（連續 nonce）";
  if (!done(name)) {
    const w = wal("household");
    const nonce = await pub.getTransactionCount({ address: A.household, blockTag: "pending" });
    const h1 = await w.writeContract({ address: addr("anchors"), abi: ABI.CredentialAnchor, functionName: "anchor", args: [c.vc.vcHash, c.vc.kind, c.vc.subject, c.vc.claimHash], nonce, gas: 250_000n });
    const h2 = await w.writeContract({ address: addr("vault"), abi: ABI.EstateVault, functionName: "lockOnDeath", args: [planId, c.vc.vcHash], nonce: nonce + 1, gas: 200_000n });
    const [r1, r2] = [await waitR(h1), await waitR(h2)];
    c.sameFlow = { anchorTx: h1, anchorBlock: r1.blockNumber, anchorStatus: r1.status, lockTx: h2, lockBlock: r2.blockNumber, lockStatus: r2.status, sameBlock: r1.blockNumber === r2.blockNumber };
    log(name, r1.status === "success" && r2.status === "success", c.sameFlow);
    if (r1.status !== "success" || r2.status !== "success") throw new Error(`${name} 失敗`);
  }
  c.lockedAfterSameFlow ??= await read("vault", "isLocked", [planId]);
  c.afterWithdraw ??= await withdrawTx("deceasedH", planId, HALF, "H 同一流程鎖定後：私鑰持有人撤回 0.0001 MEC（預期 revert）", true);
  c.planMecLeft = (await read("vault", "planInfo", [planId]))[6].toString();
  save();
}

// ---------- 收尾：全鏈再掃一次，應為 0 空窗 ----------
const fin = await findDeathLockGaps({ rpc: ctx.rpc, vault: addr("vault"), anchors: addr("anchors") });
out.finalScan = { head: fin.head, deaths: fin.deaths, plans: fin.plans.length, gaps: fin.gaps.length };
save();
console.log("完成：", J({ G: out.cases.G, H: out.cases.H, finalScan: out.finalScan }));
