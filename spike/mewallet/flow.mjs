// ME 原生路線 heir-consent 測試網一輪（2026-11-17）。
// 用法：cd spike/mewallet && npm install && SECRETS_DIR=<heirscan/.secrets> node flow.mjs
//   - 部署者：.secrets/demo-keys.json 的 deployer（11/11 spike 的拋棄式測試帳號，不是本人錢包）
//   - 開案人與三位繼承人：第一次執行時新產生的拋棄式金鑰，助記詞只寫 .secrets/me-consent-keys.json（.gitignore 擋），畫面只印位址
//   - heir3 代表「評審自己的 Meta Earth Wallet」：程式用拋棄式金鑰模擬「錢包簽」，訊息格式和擴充送出的 MsgExecuteContract 完全相同
// 結果（每步交易雜湊、code id、合約地址、查詢結果）寫 out-testnet.json；已部署的合約會沿用（REDEPLOY=1 重新部署）。
import { SigningCosmWasmClient, CosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { GasPrice } from "@cosmjs/stargate";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const NET = { rpc: process.env.ME_RPC ?? "http://118.175.0.249:26657", chainId: "mechain_400-1" };
const SECRETS = resolve(process.env.SECRETS_DIR ?? resolve(here, "../../.secrets"));
const WASM = resolve(here, "../../contracts/heir-consent/artifacts/heir_consent.wasm");
const OUT = resolve(here, "out-testnet.json");
const ROLES = ["opener", "heir1", "heir2", "heir3"];
const ESCROW = "3000000"; // 0.03 MEC（1 MEC＝1e8 umec）
const FUND_EACH = "1000000"; // 每個角色 0.01 MEC 手續費
const gasPrice = GasPrice.fromString(process.env.GAS_PRICE ?? "0.1umec");

const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: NET.chainId, steps: [] };
const save = () => writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
const step = (name, r, extra = {}) => {
  const e = { name, ok: true, tx: r?.transactionHash ?? null, height: r?.height ?? null, gasUsed: r?.gasUsed != null ? String(r.gasUsed) : null, ...extra };
  out.steps.push(e);
  save();
  console.log(`✓ ${name}${e.tx ? "  " + e.tx : ""}`);
  return r;
};
const fail = (name, err) => {
  const msg = String(err?.message ?? err).slice(0, 400);
  out.steps.push({ name, ok: false, expectedFailure: true, error: msg });
  save();
  console.log(`✗（預期）${name}：${msg.slice(0, 160)}`);
};

// ---- 金鑰（不印助記詞）
const demo = JSON.parse(readFileSync(resolve(SECRETS, "demo-keys.json"), "utf8"));
const KF = resolve(SECRETS, "me-consent-keys.json");
if (!existsSync(KF)) {
  mkdirSync(SECRETS, { recursive: true });
  const m = {};
  for (const r of ROLES) m[r] = (await DirectSecp256k1HdWallet.generate(24, { prefix: "me" })).mnemonic;
  writeFileSync(KF, JSON.stringify(m, null, 2), { mode: 0o600 });
  console.log("已產生新的拋棄式金鑰（助記詞只在 .secrets/me-consent-keys.json，不印出）");
}
const km = JSON.parse(readFileSync(KF, "utf8"));
const W = {};
W.deployer = await DirectSecp256k1HdWallet.fromMnemonic(demo.deployer, { prefix: "me" });
for (const r of ROLES) W[r] = await DirectSecp256k1HdWallet.fromMnemonic(km[r], { prefix: "me" });
const A = {};
for (const r of Object.keys(W)) A[r] = (await W[r].getAccounts())[0].address;
out.addresses = A;
save();
writeFileSync(resolve(here, "addresses.json"), JSON.stringify(A, null, 2) + "\n");
console.log("位址：", A);

const C = {};
for (const r of Object.keys(W)) C[r] = await SigningCosmWasmClient.connectWithSigner(NET.rpc, W[r], { gasPrice });
const q = await CosmWasmClient.connect(NET.rpc);
const bal = async (a) => (await q.getBalance(a, "umec")).amount;

// ---- 1. store／instantiate（沿用既有）
if (!out.contract || process.env.REDEPLOY) {
  const wasm = readFileSync(WASM);
  const sha = createHash("sha256").update(wasm).digest("hex");
  const s = step("store heir-consent", await C.deployer.upload(A.deployer, wasm, "auto", "heir-consent v0.1 (Hearthround ME-native consent)"), { wasmSha256: sha, wasmBytes: wasm.length });
  out.codeId = s.codeId;
  const i = await C.deployer.instantiate(A.deployer, s.codeId, { max_heirs: 16 }, "heir-consent", "auto", { admin: undefined });
  step("instantiate heir-consent（無 admin，不可升級）", i, { codeId: s.codeId, contract: i.contractAddress });
  out.contract = i.contractAddress;
  save();
}
const CONTRACT = out.contract;
console.log("code id", out.codeId, "合約", CONTRACT);

// ---- 2. 補手續費給四個拋棄式角色（一筆交易多個 MsgSend）
const needFund = [];
for (const r of ROLES) if (BigInt(await bal(A[r])) < 300000n) needFund.push(r);
if (needFund.length) {
  const msgs = needFund.map((r) => ({
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: { fromAddress: A.deployer, toAddress: A[r], amount: [{ denom: "umec", amount: r === "opener" ? "5000000" : FUND_EACH }] },
  }));
  step(`fund ${needFund.join(",")}`, await C.deployer.signAndBroadcast(A.deployer, msgs, "auto", "heir-consent spike fund"));
}

// ---- 3. 開案（開案人存入示範資產 0.03 MEC）
const caseId = process.env.CASE_ID ?? `spike-${Date.now().toString(36)}`;
const heirs = [A.heir1, A.heir2, A.heir3];
const open = await C.opener.execute(
  A.opener, CONTRACT,
  { open_case: { case_id: caseId, heirs, shares_bps: [3334, 3333, 3333], evm_ref: null } },
  "auto", "Hearthround open case", [{ denom: "umec", amount: ESCROW }],
);
step(`open_case ${caseId}（存入 ${ESCROW} umec）`, open);
const view = async () => q.queryContractSmart(CONTRACT, { case: { case_id: caseId } });
let v = await view();
const planHash = v.plan_hash;
const reHash = createHash("sha256").update(v.plan_preimage).digest("hex");
out.case = { caseId, planHash, preimage: v.plan_preimage, rehashMatches: reHash === planHash };
save();
console.log("plan_hash", planHash, "公開原文重算一致：", reHash === planHash);

const before = Object.fromEntries(await Promise.all(heirs.map(async (h) => [h, await bal(h)])));
const consentMsg = (ph = planHash, cid = caseId) => ({ consent: { case_id: cid, plan_hash: ph } });

// ---- 4. 反例（鏈上實測被拒）
try { await C.opener.execute(A.opener, CONTRACT, consentMsg(), "auto"); fail("開案人冒名同意 → 應被拒", "竟然成功"); out.steps.at(-1).expectedFailure = false; }
catch (e) { fail("開案人（非繼承人）送同意 → 拒絕 NotHeir", e); }
try { await C.heir1.execute(A.heir1, CONTRACT, consentMsg("00".repeat(32)), "auto"); fail("錯 planHash → 應被拒", "竟然成功"); out.steps.at(-1).expectedFailure = false; }
catch (e) { fail("繼承人 1 用錯的 plan_hash → 拒絕 PlanHashMismatch", e); }

// ---- 5. 同意 1/3 → 2/3（＋重送冪等）→ 3/3 釋放
step("heir1 同意（1/3）", await C.heir1.execute(A.heir1, CONTRACT, consentMsg(), "auto", "Hearthround consent"));
step("heir2 同意（2/3）", await C.heir2.execute(A.heir2, CONTRACT, consentMsg(), "auto", "Hearthround consent"));
const dup = await C.heir2.execute(A.heir2, CONTRACT, consentMsg(), "auto", "Hearthround consent (retry)");
const dupAttr = dup.events.flatMap((e) => e.attributes).find((a) => a.key === "already_consented");
step("heir2 重送（冪等，不重複計數）", dup, { alreadyConsented: dupAttr?.value ?? null });
v = await view();
const mid = { consentCount: v.consent_count, needed: v.needed, status: v.status, heir1Balance: await bal(A.heir1) };
out.mid = mid;
save();
console.log("2/3 時：", mid, "（少一人，一樣都不動）");

const last = await C.heir3.execute(A.heir3, CONTRACT, consentMsg(), "auto", "Hearthround consent");
const payouts = last.events.flatMap((e) => e.attributes).find((a) => a.key === "payouts")?.value;
step("heir3（模擬評審錢包）同意（3/3）→ 合約當場撥付", last, { payouts });
v = await view();
const after = Object.fromEntries(await Promise.all(heirs.map(async (h) => [h, await bal(h)])));
out.final = {
  status: v.status, consentCount: v.consent_count, releasedHeight: v.released_height,
  contractBalance: await bal(CONTRACT),
  // 繼承人餘額變化（扣掉自己付的手續費，所以是「收到的撥付 − 手續費」）
  heirBalanceDelta: Object.fromEntries(heirs.map((h) => [h, (BigInt(after[h]) - BigInt(before[h])).toString()])),
};
out.config = await q.queryContractSmart(CONTRACT, { config: {} });
save();
console.log("完成：", out.final, out.config);
