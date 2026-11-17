// 圍爐 Hearthround M1「用你的 ME ID 參加」：在 ME 測試網備「以正式身分註冊表判資格」的體驗案件（每件停在「已受理」）。
// 用法：cd spike/evm && timeout 900 node make-meid-pool.mjs [代幣數，預設 2]   （可續跑；最後匯出 web/server/try-meid.json 與 proxy-vercel/lib/try-meid.json）
//
// 為什麼不能沿用「自己簽一次」的體驗池：那些案件的代幣綁示範註冊表（manualIdentityAllowed），評審的錢包是當場登記成模擬 ME ID；
//   要讓「真 ME ID」當繼承人，代幣必須綁正式註冊表（只收 ME 鏈上 DidInfo 中繼），而且繼承系統表要列他的 ME ID 雜湊。
// 設計：每件只有 1 位繼承人＝來參加的真 ME ID（他的收股錢包由正式註冊表依規則 2b 算出）；被繼承人是 ME 測試網既有測試帳號
//   1788228745701～703（第 5b 輪已中繼進正式註冊表，KYC 2、有子帳戶；不是真人遺產）。一枚代幣、一位被繼承人一件。
//   繼承系統表要列繼承人的 ME ID 雜湊，評審來之前不知道是誰，所以由網站伺服器的 tryRelay 當場錨定（本腳本授權它只能發「繼承系統表」一種）。
//
// 本腳本做的授權（信任模型變更，要在回報與文件寫清楚）：
//   1. 正式註冊表 setTrustedIssuer(1, tryRelay)：tryRelay 成為第二個 DidInfo 中繼（原本只有 oracle）。
//      合約本來就是「信任中繼照 ME 鏈上回應寫入」，不驗 ME 鏈證明；所以多一把中繼鑰＝多一個可寫 KYC 等級的人。
//      伺服器程式只把 ME REST 讀到的值原樣送出、每筆附 ME 高度，任何人可依高度回查；隨時可用 setTrustedIssuer(1, tryRelay, false) 收回。
//   2. 錨點合約 setIssuer(tryRelay, 只有 HEIRSHIP)：tryRelay 可錨定繼承系統表（標「體驗用模擬戶政」）。
//      錨點本身不動資產；只有該代幣的案件經辦（tryOp）送件時才會被引用。正式案件的經辦不是 tryOp，不受影響。
// 金鑰：deployer、household、taxOffice（.secrets/evm-keys.json）只在本機用；tryRelay／tryOp／tryAp／tryIssuer（.secrets/try-keys.json）。只印位址與 tx，不印私鑰。
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { setup, MEC, ROOT, EVM_DIR, art, ZERO } from "./lib/common.mjs";
import { makeMockIssuer, issue, present, memoryStatusList, verifyPresentation } from "../../engine/src/vc.ts";
import { toEvmAnchor, didRef } from "../../engine/src/succession.ts";

const TOKENS = Number(process.argv[2] ?? 2);
const SHARES = 1_000n;
const DECEASED_DIDS = ["1788228745701", "1788228745702", "1788228745703"]; // ME 測試網既有測試帳號（不是真人遺產）
const keys = JSON.parse(readFileSync(resolve(ROOT, ".secrets/try-keys.json"), "utf8"));
const v5b = JSON.parse(readFileSync(resolve(EVM_DIR, "out-testnet-evm-v5b.json"), "utf8"));

const ctx = setup({ outFile: "out-testnet-evm-meid.json" });
const { out, save, log, acct, A, pub, wal, waitR, deploy, send, read, fund, done } = ctx;
for (const r of ["tryRelay", "tryOp", "tryAp", "tryIssuer"]) {
  acct[r] = privateKeyToAccount(keys[r].privateKey);
  A[r] = acct[r].address;
}
if (!out.contracts.module) {
  out.round = "meid-pool";
  out.kind = "try-meid-pool";
  out.note = "M1「用你的 ME ID 參加」：以正式身分註冊表判資格的體驗案件池。被繼承人是 ME 測試網既有測試帳號（不是真人遺產），繼承人是來參加的真 ME ID。";
  for (const k of ["module", "regMe", "anchors"]) {
    out.contracts[k] = v5b.contracts[k];
    out.contractTypes[k] = { module: "SuccessionModule", regMe: "IdentityRegistry", anchors: "CredentialAnchor" }[k];
  }
  save();
}
const HEIRSHIP_BIT = 1n << 2n;

// ---------- 授權（deployer） ----------
const ti = await read("regMe", "isTrustedIssuer", [1n, A.tryRelay]);
if (!ti) await send("deployer", "regMe", "setTrustedIssuer", [1n, A.tryRelay, true], "正式註冊表授權 tryRelay 為 DidInfo 中繼（主題 1）");
const mask = await read("anchors", "issuerKinds", [A.tryRelay]);
if ((mask & HEIRSHIP_BIT) === 0n) await send("deployer", "anchors", "setIssuer", [A.tryRelay, mask | HEIRSHIP_BIT], "錨點授權 tryRelay 只發繼承系統表（體驗用模擬戶政）");
await fund("tryIssuer", MEC / 20n);
await fund("tryOp", MEC / 50n);
await fund("tryAp", MEC / 50n);
await fund("tryRelay", MEC / 10n);

// ---------- 被繼承人：既有測試帳號（第 5b 輪已中繼進正式註冊表） ----------
const dec = [];
for (const d of DECEASED_DIDS) {
  const r = v5b.relay[d];
  const ref = didRef(`did:me:${d}`);
  if (r.didHash !== ref) throw new Error(`${d} 雜湊對不上`);
  const id = await read("regMe", "identity", [r.wallet]);
  if (id !== ref) throw new Error(`${d} 的錢包 ${r.wallet} 在正式註冊表對不上 ME ID`);
  if (!(await read("regMe", "isVerified", [r.wallet]))) throw new Error(`${d} 的錢包未通過 isVerified`);
  dec.push({ did: d, ref, wallet: r.wallet });
}

// ---------- 死亡證明、完稅證明（模擬戶政、模擬國稅局；每位被繼承人一份，各代幣共用） ----------
out.vc ??= {};
for (const d of dec) {
  if (out.vc[d.did]) continue;
  const D = `did:me:${d.did}`;
  const st = memoryStatusList();
  const iss = { household: makeMockIssuer("模擬戶政事務所（測試）"), tax: makeMockIssuer("模擬國稅局（測試）") };
  const trusted = [{ did: iss.household.did, kinds: ["Death"] }, { did: iss.tax.did, kinds: ["TaxClearance"] }];
  const t = Date.now();
  const pkg = {
    Death: present(issue(iss.household, { kind: "Death", subjectDid: D, visible: { deathAfterNewReserveLaw: false, note: `體驗用 meid ${t}` }, hidden: { deathDate: "（模擬）" }, statusIdx: 1 }), []),
    TaxClearance: present(issue(iss.tax, { kind: "TaxClearance", subjectDid: D, visible: { certType: "cleared", note: `體驗用 meid ${t}` }, hidden: { caseNo: "（模擬）" }, statusIdx: 2 }), []),
  };
  const v = {};
  for (const k of Object.keys(pkg)) v[k] = toEvmAnchor(await verifyPresentation(pkg[k], { trusted, status: st.check, expectSubjectDid: D }));
  out.vc[d.did] = v;
  save();
}
for (const d of dec) {
  const v = out.vc[d.did];
  await send("household", "anchors", "anchor", [v.Death.vcHash, v.Death.kind, v.Death.subject, v.Death.claimHash], `錨定死亡證明 ${d.did}（模擬戶政）`);
  await send("taxOffice", "anchors", "anchor", [v.TaxClearance.vcHash, v.TaxClearance.kind, v.TaxClearance.subject, v.TaxClearance.claimHash], `錨定完稅證明 ${d.did}（模擬國稅局）`);
}

// ---------- 代幣（綁正式註冊表）與案件 ----------
out.cases ??= [];
for (let k = 0; k < TOKENS; k++) {
  const comp = await deploy("tryIssuer", "Compliance", [out.contracts.regMe, false], `compMeid${k}`);
  const token = await deploy("tryIssuer", "SecurityToken", [`體驗用示範公司普通股（正式身分註冊表 ${k + 1}）`, "TRY-MEID", out.contracts.regMe, comp], `tokenMeid${k}`);
  await send("tryIssuer", `compMeid${k}`, "bindToken", [token], `bindToken ${k}`);
  await send("tryIssuer", `tokenMeid${k}`, "setSuccessionModule", [out.contracts.module], `setSuccessionModule ${k}`);
  await send("tryIssuer", "module", "appointRegistrar", [token, A.tryOp, A.tryAp], `委任體驗用股務代理 ${k}（經辦 tryOp、覆核 tryAp）`);
  const need = [];
  for (const d of dec) if (!done(`發 ${SHARES} 股給被繼承人 ${d.did}（代幣 ${k}）`)) need.push(d);
  if (need.length) {
    await send("tryIssuer", `tokenMeid${k}`, "addAgent", [A.tryIssuer], `發行公司 addAgent self（代幣 ${k}）`);
    for (const d of need) await send("tryIssuer", `tokenMeid${k}`, "mint", [d.wallet, SHARES], `發 ${SHARES} 股給被繼承人 ${d.did}（代幣 ${k}）`);
    await send("tryIssuer", `tokenMeid${k}`, "removeAgent", [A.tryIssuer], `發行公司 removeAgent self（代幣 ${k}）`);
  }
  for (const d of dec) {
    await send("tryOp", "module", "openCase", [token, d.wallet, out.vc[d.did].Death.vcHash], `受理 ${d.did}（代幣 ${k}）`);
    const caseId = (await read("module", "activeCase", [token, d.wallet])).toString();
    if (caseId === "0") throw new Error(`代幣 ${k} 被繼承人 ${d.did} 沒有受理成功`);
    if (!out.cases.find((c) => c.caseId === caseId)) out.cases.push({ caseId, token, k, deceasedDid: d.did, deceased: d.wallet, deceasedRef: d.ref, taxVc: out.vc[d.did].TaxClearance.vcHash });
  }
  save();
}

// ---------- 匯出給網站伺服器（只有公開位址、雜湊與 ABI 片段，沒有金鑰） ----------
const pick = (name, fns, evs = []) => art(name).abi.filter((x) => (x.type === "function" && fns.includes(x.name)) || (x.type === "event" && evs.includes(x.name)) || x.type === "error");
const regMeBlock = Math.min(...v5b.steps.filter((s) => s.block && /regMe/.test(s.step)).map((s) => Number(s.block)));
const meid = {
  note: "圍爐 Hearthround M1「用你的 ME ID 參加」：正式身分註冊表與真 ME ID 體驗案件（make-meid-pool.mjs 產生）。被繼承人是 ME 測試網既有測試帳號，不是真人遺產。不含金鑰。",
  chainId: 400,
  module: out.contracts.module,
  regMe: out.contracts.regMe,
  anchors: out.contracts.anchors,
  regMeFromBlock: Number.isFinite(regMeBlock) ? regMeBlock : 5282000,
  logRange: 10000,
  symbol: "TRY-MEID",
  shares: String(SHARES),
  generatedAt: new Date().toISOString(),
  cases: out.cases.map((c) => ({ caseId: c.caseId, token: c.token, deceased: c.deceased, deceasedRef: c.deceasedRef, taxVc: c.taxVc })),
  abi: {
    module: pick("SuccessionModule", ["getCase", "caseStatus", "consentDigest", "consented", "submitPlan", "attachTaxClearance", "proposePartition", "submitConsent", "holdInCommon", "executePartition", "escrowed"], ["ConsentGiven"]),
    registry: pick("IdentityRegistry", ["identity", "isVerified", "meDid", "walletOf", "relayDidInfo", "isTrustedIssuer"], ["MeDidInfoRelayed"]),
    anchors: pick("CredentialAnchor", ["anchor", "get", "isValid"]),
    token: pick("SecurityToken", ["balanceOf"]),
  },
};
for (const f of ["web/server/try-meid.json", "proxy-vercel/lib/try-meid.json"]) writeFileSync(resolve(ROOT, f), JSON.stringify(meid, null, 1) + "\n");
out.summary = { tokens: TOKENS, cases: out.cases.map((c) => c.caseId), exportedTo: ["web/server/try-meid.json", "proxy-vercel/lib/try-meid.json"], at: new Date().toISOString() };
save();
console.log(`真 ME ID 體驗案件：${out.cases.length} 件（案號 ${out.cases.map((c) => c.caseId).join("、")}）`);
console.log((await Promise.all(["tryRelay", "tryOp", "tryAp", "tryIssuer"].map(async (r) => `${r} ${A[r]} ${Number(await pub.getBalance({ address: A[r] })) / 1e16} MEC`))).join("\n"));
void ZERO; void wal; void waitR; void log;
