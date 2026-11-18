// 質押中的 MEC 能不能由「被授權方」代為領獎勵與解押？ME 測試網小額實測（2026-11-18）。
// 流程：MsgDelegate（委託人自己）→ MsgGrant（authz，GenericAuthorization：只授權「領獎勵」與「解押」兩種訊息）
//       → 被授權方 MsgExec（MsgWithdrawDelegatorReward、MsgUndelegate，委託人欄位填委託人）→ 讀回委託／解押中／餘額
//       → 反例：被授權方用 MsgExec 代送 MsgSend（沒授權）→ 應被拒。
// 金鑰：委託人、被授權方兩把都是這支程式第一次執行時新產生的拋棄式金鑰（助記詞只寫 .secrets/staking-authz-keys.json，不印出）；
//       手續費與委託金額由 .secrets/demo-keys.json 的拋棄式部署者 me1hswc… 小額轉入（不碰本人主帳戶、不碰體驗服務的開案人）。
// 用法：cd spike/mewallet && SECRETS_DIR=<heirscan/.secrets> node staking-authz.mjs   → out-staking-authz.json（可續跑）
import { SigningStargateClient, StargateClient, GasPrice } from "@cosmjs/stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { GenericAuthorization } from "cosmjs-types/cosmos/authz/v1beta1/authz.js";
import { MsgWithdrawDelegatorReward } from "cosmjs-types/cosmos/distribution/v1beta1/tx.js";
import { MsgUndelegate } from "cosmjs-types/cosmos/staking/v1beta1/tx.js";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const NET = { rpc: process.env.ME_RPC ?? "http://118.175.0.249:26657", rest: process.env.ME_REST ?? "http://118.175.0.249:1317", chainId: "mechain_400-1" };
const SECRETS = resolve(process.env.SECRETS_DIR ?? resolve(here, "../../.secrets"));
const OUT = resolve(here, "out-staking-authz.json");
const KF = resolve(SECRETS, "staking-authz-keys.json");
const gasPrice = GasPrice.fromString(process.env.GAS_PRICE ?? "0.1umec");
const DELEGATE = "2000000"; // 0.02 MEC（1 MEC＝1e8 umec）
const FUND = { delegator: 3_000_000n, grantee: 500_000n };
const UNDELEGATE = "1000000"; // 解押一半 0.01 MEC

const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: NET.chainId, purpose: "質押 MEC：authz 代領獎勵與代解押（拋棄式小額）", steps: [] };
const save = () => writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
const done = (name) => out.steps.find((s) => s.name === name && s.ok);
const step = (name, r, extra = {}) => {
  const e = { name, ok: r?.code === 0 || r?.code === undefined, at: new Date().toISOString(), tx: r?.transactionHash ?? null, height: r?.height ?? null, gasUsed: r?.gasUsed != null ? String(r.gasUsed) : null, code: r?.code ?? null, ...extra };
  if (r?.code) e.rawLog = String(r.rawLog ?? "").slice(0, 400);
  out.steps.push(e);
  save();
  console.log(`${e.ok ? "OK" : "FAIL"} ${name}${e.tx ? "  " + e.tx : ""}${e.rawLog ? "  " + e.rawLog.slice(0, 200) : ""}`);
  return e;
};
const rest = async (p) => (await fetch(`${NET.rest}${p}`, { signal: AbortSignal.timeout(20_000) })).json();
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---- 金鑰（不印助記詞）
if (!existsSync(KF)) {
  const m = {};
  for (const r of ["delegator", "grantee"]) m[r] = (await DirectSecp256k1HdWallet.generate(24, { prefix: "me" })).mnemonic;
  writeFileSync(KF, JSON.stringify(m, null, 2), { mode: 0o600 });
  console.log("已產生拋棄式金鑰（助記詞只在 .secrets/staking-authz-keys.json，不印出）");
}
const km = JSON.parse(readFileSync(KF, "utf8"));
const demo = JSON.parse(readFileSync(resolve(SECRETS, "demo-keys.json"), "utf8"));
const W = {
  funder: await DirectSecp256k1HdWallet.fromMnemonic(demo.deployer, { prefix: "me" }),
  delegator: await DirectSecp256k1HdWallet.fromMnemonic(km.delegator, { prefix: "me" }),
  grantee: await DirectSecp256k1HdWallet.fromMnemonic(km.grantee, { prefix: "me" }),
};
const A = {};
for (const r of Object.keys(W)) A[r] = (await W[r].getAccounts())[0].address;
out.addresses = A;
save();
console.log("位址：", A);
const C = {};
for (const r of Object.keys(W)) C[r] = await SigningStargateClient.connectWithSigner(NET.rpc, W[r], { gasPrice });
const q = await StargateClient.connect(NET.rpc);
const bal = async (a) => BigInt((await q.getBalance(a, "umec")).amount);

// ---- 0. 選一個 bonded 驗證人
if (!out.validator) {
  const v = await rest("/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=50");
  const pick = v.validators.filter((x) => !x.jailed).sort((a, b) => (BigInt(b.tokens) > BigInt(a.tokens) ? 1 : -1))[0];
  out.validator = { operator: pick.operator_address, moniker: pick.description?.moniker, commission: pick.commission?.commission_rates?.rate };
  out.stakingParams = (await rest("/cosmos/staking/v1beta1/params")).params;
  save();
}
const VAL = out.validator.operator;
console.log("驗證人", VAL, out.validator.moniker);

// ---- 1. 補手續費與委託金額（部署者 → 兩把拋棄鑰）
out.funderBefore ??= (await bal(A.funder)).toString();
save();
for (const r of ["delegator", "grantee"]) {
  const name = `fund ${r}`;
  if (done(name)) continue;
  if ((await bal(A[r])) >= FUND[r]) continue;
  step(name, await C.funder.sendTokens(A.funder, A[r], [{ denom: "umec", amount: FUND[r].toString() }], "auto", "Hearthround staking-authz spike fund"), { amount: FUND[r].toString() });
}

// ---- 2. MsgDelegate（委託人自己）
if (!done("MsgDelegate 0.02 MEC")) {
  try {
    step("MsgDelegate 0.02 MEC", await C.delegator.delegateTokens(A.delegator, VAL, { denom: "umec", amount: DELEGATE }, "auto", "Hearthround spike delegate"));
  } catch (e) {
    step("MsgDelegate 0.02 MEC", { code: -1, rawLog: String(e?.message ?? e) });
  }
}
out.delegationAfterDelegate = (await rest(`/cosmos/staking/v1beta1/delegations/${A.delegator}`)).delegation_responses ?? null;
save();

// ---- 3. MsgGrant：只授權兩種訊息（GenericAuthorization），30 天到期
const GRANTS = ["/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward", "/cosmos.staking.v1beta1.MsgUndelegate"];
if (!done("MsgGrant（領獎勵＋解押）")) {
  const exp = BigInt(Math.floor(Date.now() / 1000) + 30 * 86400);
  const msgs = GRANTS.map((msg) => ({
    typeUrl: "/cosmos.authz.v1beta1.MsgGrant",
    value: {
      granter: A.delegator,
      grantee: A.grantee,
      grant: { authorization: { typeUrl: "/cosmos.authz.v1beta1.GenericAuthorization", value: GenericAuthorization.encode({ msg }).finish() }, expiration: { seconds: exp, nanos: 0 } },
    },
  }));
  try {
    step("MsgGrant（領獎勵＋解押）", await C.delegator.signAndBroadcast(A.delegator, msgs, "auto", "Hearthround spike authz grant"), { grants: GRANTS, expirationUnix: exp.toString() });
  } catch (e) {
    step("MsgGrant（領獎勵＋解押）", { code: -1, rawLog: String(e?.message ?? e) });
  }
}
out.grantsOnChain = (await rest(`/cosmos/authz/v1beta1/grants?granter=${A.delegator}&grantee=${A.grantee}`)).grants?.map((g) => ({ type: g.authorization?.["@type"], msg: g.authorization?.msg, expiration: g.expiration })) ?? null;
save();

// 等幾個區塊讓獎勵累積
if (!done("MsgExec 代領獎勵")) await sleep(20_000);
const rewardsBefore = await rest(`/cosmos/distribution/v1beta1/delegators/${A.delegator}/rewards`);
out.rewardsBeforeWithdraw ??= rewardsBefore.total ?? rewardsBefore;
save();

const execMsg = (typeUrl, bytes) => ({ typeUrl: "/cosmos.authz.v1beta1.MsgExec", value: { grantee: A.grantee, msgs: [{ typeUrl, value: bytes }] } });

// ---- 4. 被授權方 MsgExec：代領獎勵（獎勵入委託人帳戶）
if (!done("MsgExec 代領獎勵")) {
  const before = await bal(A.delegator);
  const gBefore = await bal(A.grantee);
  try {
    const r = await C.grantee.signAndBroadcast(A.grantee, [execMsg("/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward", MsgWithdrawDelegatorReward.encode({ delegatorAddress: A.delegator, validatorAddress: VAL }).finish())], "auto", "Hearthround spike exec withdraw reward");
    const after = await bal(A.delegator);
    step("MsgExec 代領獎勵", r, { delegatorBalanceDelta: (after - before).toString(), granteePaidFee: (gBefore - (await bal(A.grantee))).toString() });
  } catch (e) {
    step("MsgExec 代領獎勵", { code: -1, rawLog: String(e?.message ?? e) });
  }
}

// ---- 5. 被授權方 MsgExec：代解押一半
if (!done("MsgExec 代解押 0.01 MEC")) {
  try {
    const r = await C.grantee.signAndBroadcast(A.grantee, [execMsg("/cosmos.staking.v1beta1.MsgUndelegate", MsgUndelegate.encode({ delegatorAddress: A.delegator, validatorAddress: VAL, amount: { denom: "umec", amount: UNDELEGATE } }).finish())], "auto", "Hearthround spike exec undelegate");
    step("MsgExec 代解押 0.01 MEC", r);
  } catch (e) {
    step("MsgExec 代解押 0.01 MEC", { code: -1, rawLog: String(e?.message ?? e) });
  }
}
// 5b. 再代解押剩下的一半（確認可以全數解押；ME 的獎勵是在解押時一併發，事件 tag Undelegate_SendRewards_<region>）
if (done("MsgExec 代解押 0.01 MEC") && !done("MsgExec 代解押剩下 0.01 MEC")) {
  try {
    const r = await C.grantee.signAndBroadcast(A.grantee, [execMsg("/cosmos.staking.v1beta1.MsgUndelegate", MsgUndelegate.encode({ delegatorAddress: A.delegator, validatorAddress: VAL, amount: { denom: "umec", amount: UNDELEGATE } }).finish())], "auto", "Hearthround spike exec undelegate rest");
    step("MsgExec 代解押剩下 0.01 MEC", r);
  } catch (e) {
    step("MsgExec 代解押剩下 0.01 MEC", { code: -1, rawLog: String(e?.message ?? e) });
  }
}
out.delegationAfterExec =(await rest(`/cosmos/staking/v1beta1/delegations/${A.delegator}`)).delegation_responses ?? null;
out.unbonding = (await rest(`/cosmos/staking/v1beta1/delegators/${A.delegator}/unbonding_delegations`)).unbonding_responses ?? null;
save();

// ---- 6. 反例：被授權方代送沒授權的 MsgSend（把委託人的錢轉給自己）→ 應被拒
if (!out.negativeSend) {
  const m = execMsg("/cosmos.bank.v1beta1.MsgSend", MsgSend.encode({ fromAddress: A.delegator, toAddress: A.grantee, amount: [{ denom: "umec", amount: "1000" }] }).finish());
  try {
    const r = await C.grantee.signAndBroadcast(A.grantee, [m], { amount: [{ denom: "umec", amount: "30000" }], gas: "300000" }, "Hearthround spike negative");
    out.negativeSend = { rejected: r.code !== 0, code: r.code, tx: r.transactionHash, height: r.height, rawLog: String(r.rawLog ?? "").slice(0, 300) };
  } catch (e) {
    const msg = String(e?.message ?? e);
    out.negativeSend = { rejected: true, tx: msg.match(/[0-9A-F]{64}/)?.[0] ?? null, error: msg.slice(0, 400) };
  }
  save();
  console.log("反例 MsgSend：", JSON.stringify(out.negativeSend).slice(0, 300));
}

out.final = { delegator: (await bal(A.delegator)).toString(), grantee: (await bal(A.grantee)).toString(), funder: (await bal(A.funder)).toString(), at: new Date().toISOString() };
save();
console.log("完成", JSON.stringify({ delegationAfterExec: out.delegationAfterExec, unbonding: out.unbonding, final: out.final }));
