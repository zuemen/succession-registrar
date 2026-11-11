// 第一天 spike 流程：store → instantiate → 登記＋authz 授權（同一筆）→ 允受 → 死亡證明錨點 → 申請 → 見證 → 分配。
// 用法：CHAIN=testnet node flow.mjs   （或 CHAIN=local，打本機 me-hub 單節點）
// 只用 .secrets 裡的拋棄式 demo 金鑰；不印私鑰或助記詞。結果寫 out-<CHAIN>.json。
import { SigningCosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { GasPrice } from "@cosmjs/stargate";
import { MsgGrant } from "cosmjs-types/cosmos/authz/v1beta1/tx.js";
import { SendAuthorization } from "cosmjs-types/cosmos/bank/v1beta1/authz.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWallets } from "./keys.mjs";
import { makeMockIssuer, issue, present, verifyPresentation, toAnchor, memoryStatusList } from "../../engine/src/vc.ts";

const here = dirname(fileURLToPath(import.meta.url));
const CHAIN = process.env.CHAIN ?? "testnet";
const NET = {
  testnet: { rpc: "http://118.175.0.249:26657", chainId: "mechain_400-1" },
  local: { rpc: process.env.LOCAL_RPC ?? "http://127.0.0.1:26657", chainId: process.env.LOCAL_CHAIN_ID ?? "local" },
}[CHAIN];
const DENOM = "umec";
const WASM = resolve(here, "../../contracts/heir-vault/artifacts/heir_vault.wasm");
const OUT = resolve(here, `out-${CHAIN}.json`);
const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chain: CHAIN, chainId: NET.chainId, steps: [] };
const save = () => writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const log = (step, ok, extra = {}) => {
  const row = { step, ok, at: new Date().toISOString(), ...extra };
  out.steps.push(row);
  save();
  console.log(ok ? "OK  " : "FAIL", step, JSON.stringify(extra));
};

const W = await loadWallets("me");
const gasPrice = GasPrice.fromString(process.env.GAS_PRICE ?? "0.1umec");
const cli = {};
for (const r of Object.keys(W)) cli[r] = await SigningCosmWasmClient.connectWithSigner(NET.rpc, W[r].wallet, { gasPrice });
const addr = Object.fromEntries(Object.entries(W).map(([k, v]) => [k, v.address]));
const bal = async (a) => (await cli.deployer.getBalance(a, DENOM)).amount;
const fee = 1.6;

// 0. 餘額檢查與分發（deployer 先領水龍頭）
const dep = BigInt(await bal(addr.deployer));
console.log("deployer", addr.deployer, "餘額", dep.toString(), DENOM);
if (dep === 0n) {
  console.log("deployer 沒有測試幣：請到水龍頭領給上面這個位址，再重跑。");
  process.exit(2);
}
const want = { oracle: 3_000_000n, household: 3_000_000n, A: 20_000_000n, B: 3_000_000n, W: 3_000_000n };
for (const [r, amt] of Object.entries(want)) {
  const b = BigInt(await bal(addr[r]));
  if (b < amt / 2n) {
    const res = await cli.deployer.sendTokens(addr.deployer, addr[r], [{ denom: DENOM, amount: (amt - b).toString() }], fee);
    log(`fund ${r}`, res.code === 0, { tx: res.transactionHash });
  }
}

// 1. store code
if (!out.codeId) {
  const wasm = readFileSync(WASM);
  const res = await cli.deployer.upload(addr.deployer, wasm, fee, "heirscan heir-vault spike");
  out.codeId = res.codeId;
  log("store code", true, { tx: res.transactionHash, codeId: res.codeId, sha256: createHash("sha256").update(wasm).digest("hex"), bytes: wasm.length, gasUsed: String(res.gasUsed) });
}

// 2. 模擬發行方（測試網模擬戶政）＋ instantiate
const household = makeMockIssuer("模擬戶政事務所（測試）");
const t = Date.now();
const DID = { A: `demo-did-A-${t}`, B: `demo-did-B-${t}`, W: `demo-did-W-${t}` };
{
  const msg = {
    admin: addr.deployer, oracle: addr.oracle,
    trusted_issuers: [{ did: household.did, address: addr.household, kinds: ["death", "kinship"] }],
    min_timelock_secs: 10, min_heartbeat_secs: 10, reserve_new_law_from: 1802793600, claim_timeout_secs: 600, max_period_secs: 315360000,
  };
  const res = await cli.deployer.instantiate(addr.deployer, out.codeId, msg, `heirscan-spike-${t}`, fee, { admin: addr.deployer });
  out.contract = res.contractAddress;
  log("instantiate", true, { tx: res.transactionHash, contract: res.contractAddress });
}
const C = out.contract;
const exec = async (who, step, msg, expectFail = false) => {
  try {
    const res = await cli[who].execute(addr[who], C, msg, fee);
    log(step, !expectFail, { tx: res.transactionHash, gasUsed: String(res.gasUsed), ...(expectFail ? { note: "預期失敗卻成功" } : {}) });
    return res;
  } catch (e) {
    log(step, expectFail, { error: String(e.message ?? e).slice(0, 600) });
    if (!expectFail) throw e;
  }
};

// 3. oracle 寫入身分（拋棄式位址沒有 ME ID，DID 用 demo 字串；W 等級 2）
await exec("oracle", "RecordIdentity A", { record_identity: { address: addr.A, did: DID.A, kyc_level: 2 } });
await exec("oracle", "RecordIdentity B", { record_identity: { address: addr.B, did: DID.B, kyc_level: 2 } });
await exec("oracle", "RecordIdentity W", { record_identity: { address: addr.W, did: DID.W, kyc_level: 2 } });

// 4. 同一筆交易：MsgGrant（SendAuthorization；allow_list 故意先只放 W，用來測 allow_list 會擋）＋ RegisterPlan
const grantMsg = (allow) => ({
  typeUrl: "/cosmos.authz.v1beta1.MsgGrant",
  value: MsgGrant.fromPartial({
    granter: addr.A, grantee: C,
    grant: {
      authorization: {
        typeUrl: "/cosmos.bank.v1beta1.SendAuthorization",
        value: SendAuthorization.encode(SendAuthorization.fromPartial({ spendLimit: [{ denom: DENOM, amount: "1000000" }], allowList: allow })).finish(),
      },
      expiration: { seconds: BigInt(Math.floor(Date.now() / 1000) + 365 * 86400), nanos: 0 },
    },
  }),
});
const plan = {
  heirs: [{ did: DID.B, address: addr.B, relation: "descendant", share_bps: 10000 }],
  witnesses: [{ did: DID.W, address: addr.W }],
  threshold: 1, timelock_secs: 10, heartbeat_secs: 10, denom: DENOM, cap: "1000000", declared_all_statutory_heirs: true,
};
{
  const msgs = [
    grantMsg([addr.W]),
    { typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract", value: { sender: addr.A, contract: C, msg: new TextEncoder().encode(JSON.stringify({ register_plan: plan })), funds: [] } },
  ];
  const res = await cli.A.signAndBroadcast(addr.A, msgs, fee);
  log("RegisterPlan + MsgGrant 同一筆（allow_list=[W]）", res.code === 0, { tx: res.transactionHash, code: res.code, rawLog: res.code ? res.rawLog : undefined });
  if (res.code) process.exit(1);
}

// 5. 憑證：模擬戶政發親屬關係與死亡證明 → 選擇性出示 → 驗證 → 發行方自己送錨點
const st = memoryStatusList();
const trusted = [{ did: household.did, kinds: ["Death", "Kinship"] }];
const anchorOf = async (sdjwt, reveal, who) => {
  const r = await verifyPresentation(present(sdjwt, reveal), { trusted, status: st.check, expectSubjectDid: who });
  if (!r.ok) throw new Error("憑證驗證不通過 " + r.reasons.join("、"));
  const a = toAnchor(r);
  return { ...a, kind: a.kind.toLowerCase() }; // 合約 enum 是 snake_case（death／kinship）
};
const kin = await anchorOf(
  issue(household, { kind: "Kinship", subjectDid: DID.B, visible: {}, hidden: { relation: "descendant", relativeOfDid: DID.A, fullName: "（模擬）" }, statusIdx: 2 }),
  ["relation", "relativeOfDid"], DID.B,
);
await exec("household", "AnchorCredential 親屬關係（發行方自己送）", { anchor_credential: kin });
await exec("oracle", "AnchorCredential 由 oracle 代發（應被拒）", { anchor_credential: { ...kin, vc_hash: "0".repeat(64), status_idx: 99 } }, true);
await exec("B", "AcceptGift", { accept_gift: { granter: addr.A, kinship_vc_hash: kin.vc_hash } });

console.log("等心跳逾期 12 秒…");
await sleep(12);
const death = await anchorOf(
  issue(household, { kind: "Death", subjectDid: DID.A, visible: { deathAfterNewReserveLaw: false }, hidden: { deathDate: "2026-10-03" }, statusIdx: 1 }),
  [], DID.A,
);
await exec("household", "AnchorCredential 死亡證明", { anchor_credential: death });
const q = await cli.deployer.queryContractSmart(C, { anchor: { vc_hash: death.vc_hash } });
log("Query::Anchor 讀回死亡證明錨點", q.vc_hash === death.vc_hash, { claim_code: q.claim_code });
await exec("B", "ClaimDeath", { claim_death: { granter: addr.A, death_vc_hash: death.vc_hash } });
await exec("W", "Attest（門檻 1 → Locked）", { attest: { granter: addr.A } });
console.log("等時間鎖 12 秒…");
await sleep(12);

// 6. allow_list 只有 W：Distribute 要送給 B → 應被 authz 擋下
const bBefore = await bal(addr.B);
await exec("deployer", "Distribute（allow_list 不含 B，應失敗）", { distribute: { granter: addr.A } }, true);
log("失敗後 B 餘額不變", (await bal(addr.B)) === bBefore, { B: bBefore });

// 7. 本人重新授權（allow_list=[B]）→ Distribute 成功
{
  const res = await cli.A.signAndBroadcast(addr.A, [grantMsg([addr.B])], fee);
  log("MsgGrant 改 allow_list=[B]", res.code === 0, { tx: res.transactionHash });
}
const aBefore = await bal(addr.A);
const res = await exec("deployer", "Distribute（合約以 grantee 送 MsgExec(MsgSend)）", { distribute: { granter: addr.A } });
const bAfter = await bal(addr.B);
const aAfter = await bal(addr.A);
const cBal = await bal(C);
log("分配結果", BigInt(bAfter) - BigInt(bBefore) === 1000000n, { B_before: bBefore, B_after: bAfter, A_before: aBefore, A_after: aAfter, contract_balance: cBal });
if (res) {
  const tx = await cli.deployer.getTx(res.transactionHash);
  const actions = (tx?.events ?? []).filter((e) => e.type === "message").flatMap((e) => e.attributes.filter((a) => a.key === "action").map((a) => a.value));
  log("分配交易內的訊息種類", true, { actions });
}
const p = await cli.deployer.queryContractSmart(C, { plan: { granter: addr.A } });
log("計畫狀態", JSON.stringify(p.status) === JSON.stringify("distributed"), { status: p.status });
console.log("完成，結果在", OUT);
