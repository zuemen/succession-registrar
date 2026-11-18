// heir-consent v0.2（合約直接查 ME ID KYC 等級）測試網實測（2026-11-18）。
// 前提：測試網 me-hub 已是 v2.0.18（REST node_info 實測 v2.0.18-1-gabc64c60，含 PR #1491 的 Stargate 查詢白名單）。
// 用法：cd spike/mewallet && SECRETS_DIR=<heirscan/.secrets> WASM=<heir_consent.wasm> node kyc-v2.mjs
//   - 部署者：.secrets/demo-keys.json 的 deployer（拋棄式 me1hswc…，不是本人錢包）
//   - 開案人與繼承人：flow.mjs 產生的拋棄式金鑰（.secrets/me-consent-keys.json；這幾個位址沒有 ME ID）
//   - 只讀別人的公開 DID 資料（鏈上 /metaearth/did/did 本來就公開），不用任何人的私鑰
// 結果寫 out-kyc-v2.json；已部署會沿用（REDEPLOY=1 重新部署）。只印位址與交易雜湊，不印助記詞。
import { SigningCosmWasmClient, CosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { GasPrice } from "@cosmjs/stargate";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const NET = { rpc: process.env.ME_RPC ?? "http://118.175.0.249:26657", rest: process.env.ME_REST ?? "http://118.175.0.249:1317", chainId: "mechain_400-1" };
const SECRETS = resolve(process.env.SECRETS_DIR ?? resolve(here, "../../.secrets"));
const WASM = resolve(process.env.WASM ?? resolve(here, "../../contracts/heir-consent/artifacts/heir_consent_v0.2.wasm"));
const OUT = resolve(here, "out-kyc-v2.json");
const gasPrice = GasPrice.fromString(process.env.GAS_PRICE ?? "0.1umec");
// 要讀的公開位址：兩個有 ME ID（等級 2、1；取自 web/server/try-meid.json 已公開的自測紀錄）＋一個沒有 ME ID 的拋棄式位址
const PROBE = ["me18yfque5f77pauhdgaeuy2tp5zl0hr7gv4h3vwp", "me1tes4hhrew6uurw5e4dnnlydenre9y7g4x52c39"];

const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: NET.chainId, steps: [] };
const save = () => writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
const step = (name, r, extra = {}) => {
  const e = { name, ok: true, at: new Date().toISOString(), tx: r?.transactionHash ?? null, height: r?.height ?? null, gasUsed: r?.gasUsed != null ? String(r.gasUsed) : null, ...extra };
  out.steps.push(e);
  save();
  console.log(`OK ${name}${e.tx ? "  " + e.tx : ""}`);
  return r;
};
const done = (name) => out.steps.find((s) => s.name === name && s.ok);

const nodeInfo = await (await fetch(`${NET.rest}/cosmos/base/tendermint/v1beta1/node_info`, { signal: AbortSignal.timeout(20_000) })).json();
out.nodeVersion = { version: nodeInfo.application_version?.version, commit: nodeInfo.application_version?.git_commit, at: new Date().toISOString() };
save();
console.log("測試網版本", out.nodeVersion.version);

const demo = JSON.parse(readFileSync(resolve(SECRETS, "demo-keys.json"), "utf8"));
const km = JSON.parse(readFileSync(resolve(SECRETS, "me-consent-keys.json"), "utf8"));
const W = { deployer: await DirectSecp256k1HdWallet.fromMnemonic(demo.deployer, { prefix: "me" }) };
for (const r of ["opener", "heir1", "heir2"]) W[r] = await DirectSecp256k1HdWallet.fromMnemonic(km[r], { prefix: "me" });
const A = {};
for (const r of Object.keys(W)) A[r] = (await W[r].getAccounts())[0].address;
out.addresses = A;
save();
const C = {};
for (const r of Object.keys(W)) C[r] = await SigningCosmWasmClient.connectWithSigner(NET.rpc, W[r], { gasPrice });
const q = await CosmWasmClient.connect(NET.rpc);

// 1. store／instantiate（無 admin）
if (!out.contract || process.env.REDEPLOY) {
  const wasm = readFileSync(WASM);
  const sha = createHash("sha256").update(wasm).digest("hex");
  const s = step("store heir-consent v0.2", await C.deployer.upload(A.deployer, wasm, "auto", "heir-consent v0.2 (min_kyc_level via /metaearth.did.Query/Did)"), { wasmSha256: sha, wasmBytes: wasm.length });
  out.codeId = s.codeId;
  const i = await C.deployer.instantiate(A.deployer, s.codeId, { max_heirs: 16 }, "heir-consent v0.2", "auto", { admin: undefined });
  step("instantiate heir-consent v0.2（無 admin，不可升級）", i, { codeId: s.codeId, contract: i.contractAddress });
  out.contract = i.contractAddress;
  save();
}
const CONTRACT = out.contract;
const info = await q.getContract(CONTRACT);
out.contractInfo = { codeId: info.codeId, admin: info.admin ?? "", creator: info.creator };
save();
console.log("code id", out.codeId, "合約", CONTRACT, "admin", JSON.stringify(info.admin ?? ""));

// 2. 透過合約讀 KYC（合約內 Stargate 查詢）並和 REST 對照
out.kycProbe = [];
for (const a of [...PROBE, A.heir1]) {
  const viaContract = await q.queryContractSmart(CONTRACT, { kyc: { address: a } });
  const rest = await (await fetch(`${NET.rest}/metaearth/did/did?address=${a}`, { signal: AbortSignal.timeout(20_000) })).json();
  const row = { address: a, viaContract, viaRest: rest.info ? { kycLevel: rest.info.kycLevel, status: rest.info.status, did: rest.info.did } : { error: rest.message } };
  out.kycProbe.push(row);
  console.log("KYC", a, "合約讀到", JSON.stringify(viaContract), "REST", JSON.stringify(row.viaRest));
}
save();

// 3. 要求 KYC ≥ 2 的案件：沒有 ME ID 的繼承人送同意 → 合約拒絕（不經中繼）
const caseK = (out.caseK ??= `kyc2-${Date.now()}`);
save();
if (!done("開案 min_kyc_level=2")) {
  const r = await C.opener.execute(A.opener, CONTRACT, { open_case: { case_id: caseK, heirs: [A.heir1, A.heir2], shares_bps: [5000, 5000], evm_ref: null, min_kyc_level: 2 } }, "auto");
  step("開案 min_kyc_level=2", r, { caseId: caseK });
}
const ck = await q.queryContractSmart(CONTRACT, { case: { case_id: caseK } });
out.caseKView = { min_kyc_level: ck.min_kyc_level, plan_preimage_tail: ck.plan_preimage.split("\n").slice(-1)[0], consent_count: ck.consent_count, needed: ck.needed };
save();
if (!out.kycReject) {
  try {
    const r = await C.heir1.execute(A.heir1, CONTRACT, { consent: { case_id: caseK, plan_hash: ck.plan_hash } }, "auto");
    out.kycReject = { unexpectedSuccess: true, tx: r.transactionHash };
  } catch (e) {
    out.kycReject = { rejected: true, error: String(e?.message ?? e).slice(0, 500) };
  }
  save();
  console.log("沒有 ME ID 的繼承人同意：", JSON.stringify(out.kycReject).slice(0, 300));
}

// 3b. 同一筆同意用固定手續費真的送上鏈（跳過模擬）→ 區塊裡留下一筆失敗交易當證據
if (!out.kycRejectOnChain) {
  const fee = { amount: [{ denom: "umec", amount: "40000" }], gas: "400000" };
  try {
    const r = await C.heir1.execute(A.heir1, CONTRACT, { consent: { case_id: caseK, plan_hash: ck.plan_hash } }, fee);
    out.kycRejectOnChain = { unexpectedSuccess: true, tx: r.transactionHash };
  } catch (e) {
    const msg = String(e?.message ?? e);
    out.kycRejectOnChain = { rejected: true, tx: msg.match(/[0-9A-F]{64}/)?.[0] ?? null, error: msg.slice(0, 500) };
  }
  if (out.kycRejectOnChain.tx) {
    const t = await (await fetch(`${NET.rest}/cosmos/tx/v1beta1/txs/${out.kycRejectOnChain.tx}`, { signal: AbortSignal.timeout(20_000) })).json();
    out.kycRejectOnChain.height = t.tx_response?.height;
    out.kycRejectOnChain.code = t.tx_response?.code;
    out.kycRejectOnChain.rawLog = String(t.tx_response?.raw_log ?? "").slice(0, 300);
  }
  save();
  console.log("上鏈失敗交易：", JSON.stringify(out.kycRejectOnChain).slice(0, 400));
}

// 4. 對照：不設 min_kyc（＝v0.1 行為）兩位都同意 → 協議成立
const case0 = (out.case0 ??= `kyc0-${Date.now()}`);
save();
if (!done("開案 min_kyc_level 不填")) {
  const r = await C.opener.execute(A.opener, CONTRACT, { open_case: { case_id: case0, heirs: [A.heir1, A.heir2], shares_bps: [5000, 5000], evm_ref: null } }, "auto");
  step("開案 min_kyc_level 不填", r, { caseId: case0 });
}
const c0 = await q.queryContractSmart(CONTRACT, { case: { case_id: case0 } });
for (const h of ["heir1", "heir2"]) {
  if (done(`同意 ${h}（不檢查 KYC）`)) continue;
  const r = await C[h].execute(A[h], CONTRACT, { consent: { case_id: case0, plan_hash: c0.plan_hash } }, "auto");
  step(`同意 ${h}（不檢查 KYC）`, r);
}
const c0b = await q.queryContractSmart(CONTRACT, { case: { case_id: case0 } });
out.case0Final = { status: c0b.status, consent_count: c0b.consent_count, released_height: c0b.released_height };
save();
console.log("完成", JSON.stringify({ codeId: out.codeId, contract: CONTRACT, kycReject: out.kycReject?.rejected, case0: out.case0Final }));
