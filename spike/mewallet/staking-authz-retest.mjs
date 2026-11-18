// 質押 MEC 代領獎勵重測（2026-11-18）：第一次實測 staking-authz.mjs 的 MsgWithdrawDelegatorReward 驗證人填了 node3，
// 但 ME 鏈把委託記在 node2（experience_region），所以「代領獎勵失敗」可能只是驗證人填錯。這支用同一組拋棄式金鑰重測：
//   0. 委託人再委託一小筆，從鏈上讀回「實際」記帳的驗證人（不假設）
//   a. 對照組：委託人自己送 MsgWithdrawDelegatorReward（驗證人＝實際那個）
//   b. 被授權方 MsgExec 代送 MsgWithdrawDelegatorReward（驗證人＝實際那個；authz grant 沿用第一次的，到期 2026-12-18）
//   c. 補做：兩者也各對 node3 送一次，確認填錯驗證人時的錯誤訊息
// 只動拋棄式委託人／被授權方（不碰 tryRelay、ME 錢包開案人、本人主帳戶）；金鑰不印。
// 用法：cd spike/mewallet && SECRETS_DIR=<heirscan/.secrets> node staking-authz-retest.mjs → out-staking-authz-retest.json
import { SigningStargateClient, StargateClient, GasPrice } from "@cosmjs/stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { MsgWithdrawDelegatorReward } from "cosmjs-types/cosmos/distribution/v1beta1/tx.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const NET = { rpc: process.env.ME_RPC ?? "http://118.175.0.249:26657", rest: process.env.ME_REST ?? "http://118.175.0.249:1317", chainId: "mechain_400-1" };
const SECRETS = resolve(process.env.SECRETS_DIR ?? resolve(here, "../../.secrets"));
const OUT = resolve(here, "out-staking-authz-retest.json");
const gasPrice = GasPrice.fromString("0.1umec");
const DELEGATE = "1000000"; // 0.01 MEC（ME 最低委託 0.01 MEC，第一次重測 0.005 被拒：minimum delegate amount is 0.01）
const NODE2 = "mevaloper1ng46jx6ncrq8vc84enrcau8kke3520cg05pjlf";
const NODE3 = "mevaloper195tqpa956phnwm4475w53muhmpxamddjpcfmlh";

const out = { chainId: NET.chainId, purpose: "代領獎勵重測：驗證人改填鏈上實際記帳的那個", at: new Date().toISOString(), steps: [] };
const save = () => writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
const rest = async (p) => (await fetch(`${NET.rest}${p}`, { signal: AbortSignal.timeout(20_000) })).json();
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const record = (name, r, extra = {}) => {
  const e = { name, ok: r?.code === 0, at: new Date().toISOString(), tx: r?.transactionHash ?? null, height: r?.height ?? null, gasUsed: r?.gasUsed != null ? String(r.gasUsed) : null, code: r?.code ?? null, ...extra };
  if (r?.code) e.rawLog = String(r.rawLog ?? "").slice(0, 400);
  if (r?.events) e.events = r.events.filter((x) => /withdraw|reward|transfer/i.test(x.type)).map((x) => ({ type: x.type, attributes: x.attributes.map((a) => `${a.key}=${a.value}`) }));
  out.steps.push(e);
  save();
  console.log(`${e.ok ? "OK" : "FAIL"} ${name}${e.tx ? "  " + e.tx : ""}${e.rawLog ? "  " + e.rawLog.slice(0, 220) : ""}`);
  return e;
};
const tryTx = async (name, fn, extra = {}) => {
  try {
    return record(name, await fn(), extra);
  } catch (err) {
    const msg = String(err?.message ?? err);
    return record(name, { code: -1, rawLog: msg, transactionHash: msg.match(/[0-9A-F]{64}/)?.[0] ?? null }, { ...extra, note: "模擬或廣播即失敗（未上鏈則不收費）" });
  }
};

const km = JSON.parse(readFileSync(resolve(SECRETS, "staking-authz-keys.json"), "utf8"));
const W = {
  funder: await DirectSecp256k1HdWallet.fromMnemonic(JSON.parse(readFileSync(resolve(SECRETS, "demo-keys.json"), "utf8")).deployer, { prefix: "me" }),
  delegator: await DirectSecp256k1HdWallet.fromMnemonic(km.delegator, { prefix: "me" }),
  grantee: await DirectSecp256k1HdWallet.fromMnemonic(km.grantee, { prefix: "me" }),
};
const A = {};
for (const r of Object.keys(W)) A[r] = (await W[r].getAccounts())[0].address;
out.addresses = A;
const C = {};
for (const r of Object.keys(W)) C[r] = await SigningStargateClient.connectWithSigner(NET.rpc, W[r], { gasPrice });
const q = await StargateClient.connect(NET.rpc);
const bal = async (a) => BigInt((await q.getBalance(a, "umec")).amount);
out.before = { funder: (await bal(A.funder)).toString(), delegator: (await bal(A.delegator)).toString(), grantee: (await bal(A.grantee)).toString() };
out.grantsOnChain = (await rest(`/cosmos/authz/v1beta1/grants?granter=${A.delegator}&grantee=${A.grantee}`)).grants?.map((g) => ({ msg: g.authorization?.msg, expiration: g.expiration })) ?? null;
save();

// 0'. 委託人餘額不足 0.01 MEC＋手續費 → 由拋棄式部署者 me1hswc… 補（和第一次相同來源）
if ((await bal(A.delegator)) < 1_150_000n) {
  await tryTx("fund delegator 0.003 MEC（拋棄式部署者）", () => C.funder.sendTokens(A.funder, A.delegator, [{ denom: "umec", amount: "300000" }], "auto", "Hearthround retest fund"), { amount: "300000" });
}
// 0. 再委託 0.01 MEC（這次訊息直接填 node2），讀回鏈上實際記帳的驗證人
await tryTx("MsgDelegate 0.01 MEC（訊息填 node2）", () => C.delegator.delegateTokens(A.delegator, NODE2, { denom: "umec", amount: DELEGATE }, "auto", "Hearthround retest delegate"));
const dl = (await rest(`/cosmos/staking/v1beta1/delegations/${A.delegator}`)).delegation_responses ?? [];
out.delegations = dl;
const actual = dl.find((d) => BigInt(d.balance?.amount ?? "0") > 0n || BigInt(d.delegation?.amount ?? "0") > 0n)?.delegation?.validator_address ?? dl[0]?.delegation?.validator_address ?? null;
out.actualValidator = actual;
save();
console.log("鏈上實際驗證人", actual);
if (!actual) throw new Error("讀不到委託，停止");

await sleep(30_000); // 讓幾個區塊過去
out.rewardsQuery = await rest(`/cosmos/distribution/v1beta1/delegators/${A.delegator}/rewards`).catch((e) => ({ error: String(e) }));
out.rewardsQueryActual = await rest(`/cosmos/distribution/v1beta1/delegators/${A.delegator}/rewards/${actual}`).catch((e) => ({ error: String(e) }));
save();

const wd = (v) => ({ typeUrl: "/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward", value: { delegatorAddress: A.delegator, validatorAddress: v } });
const exec = (v) => ({ typeUrl: "/cosmos.authz.v1beta1.MsgExec", value: { grantee: A.grantee, msgs: [{ typeUrl: "/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward", value: MsgWithdrawDelegatorReward.encode({ delegatorAddress: A.delegator, validatorAddress: v }).finish() }] } });

// a. 對照組：委託人自己領（實際驗證人）
{
  const b = await bal(A.delegator);
  await tryTx("(a) 委託人自己 MsgWithdrawDelegatorReward（實際驗證人）", () => C.delegator.signAndBroadcast(A.delegator, [wd(actual)], "auto", "Hearthround retest self withdraw"), { validator: actual, delegatorBalanceBefore: b.toString() });
  out.steps.at(-1).delegatorBalanceAfter = (await bal(A.delegator)).toString();
  save();
}
// b. 被授權方 MsgExec 代領（實際驗證人）
{
  const b = await bal(A.delegator);
  const g = await bal(A.grantee);
  await tryTx("(b) 被授權方 MsgExec 代領獎勵（實際驗證人）", () => C.grantee.signAndBroadcast(A.grantee, [exec(actual)], "auto", "Hearthround retest exec withdraw"), { validator: actual, delegatorBalanceBefore: b.toString(), granteeBalanceBefore: g.toString() });
  Object.assign(out.steps.at(-1), { delegatorBalanceAfter: (await bal(A.delegator)).toString(), granteeBalanceAfter: (await bal(A.grantee)).toString() });
  save();
}
// c. 填 node3（對照第一次的錯誤）
if (actual !== NODE3) {
  await tryTx("(c1) 委託人自己 MsgWithdrawDelegatorReward（node3，填錯）", () => C.delegator.signAndBroadcast(A.delegator, [wd(NODE3)], "auto", "Hearthround retest self withdraw node3"), { validator: NODE3 });
  await tryTx("(c2) 被授權方 MsgExec 代領獎勵（node3，填錯）", () => C.grantee.signAndBroadcast(A.grantee, [exec(NODE3)], "auto", "Hearthround retest exec withdraw node3"), { validator: NODE3 });
}

out.after = { funder: (await bal(A.funder)).toString(), delegator: (await bal(A.delegator)).toString(), grantee: (await bal(A.grantee)).toString(), delegations: (await rest(`/cosmos/staking/v1beta1/delegations/${A.delegator}`)).delegation_responses ?? null, at: new Date().toISOString() };
save();
console.log("完成", JSON.stringify({ actual, after: out.after.delegator }));
