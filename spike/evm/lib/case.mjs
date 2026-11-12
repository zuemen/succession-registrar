// 圍爐 Hearthround：建一件「停在 2/3 簽名」的未分割案件（常駐案件 P 與遊樂場 Q 共用）。所有身分都是模擬身分。
// 流程：示範註冊表登記被繼承人與 3 位繼承人（KYC 2，模擬）→ 部署 Compliance＋SecurityToken（9,000 股）→ setSuccessionModule
//   → 錨定死亡、繼承系統表、完稅 → 受理 → 送件 → 補完稅 → 登記公同共有 → 存股利 0.03 MEC → 提出分割案 [1,1,1]
//   → 送出第 1、2 位繼承人的 EIP-712 簽章 → 停在這裡（不執行分割）。
import { hashTypedData } from "viem";
import { makeMockIssuer, issue, present, memoryStatusList, verifyPresentation } from "../../../engine/src/vc.ts";
import { toEvmAnchor, didRef } from "../../../engine/src/succession.ts";
import { SHARES, DIVIDEND, CONSENT_TYPES, consentDigestArgs, consentDomain } from "./shared.mjs";

export async function makeVcs(ctx, tag, D, HEIRS) {
  const { out, save } = ctx;
  out.vc ??= {};
  if (out.vc[tag]) return out.vc[tag];
  const st = memoryStatusList();
  const iss = { household: makeMockIssuer("模擬戶政事務所（測試）"), tax: makeMockIssuer("模擬國稅局（測試）") };
  const trusted = [{ did: iss.household.did, kinds: ["Death", "Heirship"] }, { did: iss.tax.did, kinds: ["TaxClearance"] }];
  const pkg = {
    Death: present(issue(iss.household, { kind: "Death", subjectDid: D, visible: { deathAfterNewReserveLaw: false }, hidden: { deathDate: "（模擬）" }, statusIdx: 1 }), []),
    Heirship: present(issue(iss.household, { kind: "Heirship", subjectDid: D, visible: { heirs: HEIRS }, hidden: { names: ["（模擬）"] }, statusIdx: 2 }), []),
    TaxClearance: present(issue(iss.tax, { kind: "TaxClearance", subjectDid: D, visible: { certType: "cleared" }, hidden: { caseNo: "（模擬）" }, statusIdx: 3 }), []),
  };
  const res = {};
  for (const k of Object.keys(pkg)) res[k] = toEvmAnchor(await verifyPresentation(pkg[k], { trusted, status: st.check, expectSubjectDid: D }));
  out.vc[tag] = res;
  save();
  return res;
}

/**
 * cfg：tag（P、Q1…）、label、tokenName、symbol、issuer／op／ap（角色名）、deceased（地址）、heirs（3 個地址）、
 *      signers（前兩位繼承人的 viem account）、extra（之後要做的事，可省）。
 * 回傳 out.cases[tag]。
 */
export async function buildStuckCase(ctx, cfg) {
  const { out, save, send, deploy, read, A, chain } = ctx;
  const { tag } = cfg;
  out.cases ??= {};
  const c = (out.cases[tag] ??= { tag, label: cfg.label, simulated: true });
  c.dids ??= (() => {
    const t = Date.now();
    const low = tag.toLowerCase();
    return { deceased: `did:me:demo-${low}-deceased-${t}`, heirs: [1, 2, 3].map((i) => `did:me:demo-${low}-heir${i}-${t}`) };
  })();
  c.addresses ??= { issuer: A[cfg.issuer], operator: A[cfg.op], approver: A[cfg.ap], deceased: cfg.deceased, heirs: cfg.heirs };
  save();
  const T = (s) => `${tag} ${s}`;

  // 1. 示範註冊表：被繼承人＋3 位繼承人，KYC 2（模擬）
  const people = [["被繼承人", cfg.deceased, c.dids.deceased], ...cfg.heirs.map((w, i) => [`繼承人 ${i + 1}`, w, c.dids.heirs[i]])];
  for (const [who, w, did] of people) {
    await send("idAgent", "regDemo", "registerIdentity", [w, didRef(did), 158], T(`示範註冊表登記 ${who}（模擬身分）`));
    await send("oracle", "regDemo", "setClaim", [w, 1n, 2n], T(`示範 KYC ${who}=2（模擬）`));
  }

  // 2. 代幣（9,000 股）＋繼承模組
  const compKey = `comp${tag}`;
  const tokenKey = `token${tag}`;
  await deploy(cfg.issuer, "Compliance", [out.contracts.regDemo, false], compKey);
  const token = await deploy(cfg.issuer, "SecurityToken", [cfg.tokenName, cfg.symbol, out.contracts.regDemo, out.contracts[compKey]], tokenKey);
  await send(cfg.issuer, compKey, "bindToken", [token], T("bindToken"));
  await send(cfg.issuer, tokenKey, "addAgent", [A[cfg.issuer]], T("發行公司 addAgent self（發股用）"));
  await send(cfg.issuer, tokenKey, "setSuccessionModule", [out.contracts.module], T("setSuccessionModule（模組成為 agent，之後不能移除）"));
  await send(cfg.issuer, tokenKey, "mint", [cfg.deceased, SHARES], T("發 9,000 股給被繼承人"));
  await send(cfg.issuer, tokenKey, "removeAgent", [A[cfg.issuer]], T("發行公司 removeAgent self"));
  await send(cfg.issuer, "module", "appointRegistrar", [token, A[cfg.op], A[cfg.ap]], T("委任股務代理（經辦、覆核）"));

  // 3. 錨定死亡、繼承系統表、完稅（模擬戶政、模擬國稅局）
  const v = await makeVcs(ctx, tag, c.dids.deceased, c.dids.heirs);
  const role = { Death: "household", Heirship: "household", TaxClearance: "taxOffice" };
  for (const k of ["Death", "Heirship", "TaxClearance"]) await send(role[k], "anchors", "anchor", [v[k].vcHash, v[k].kind, v[k].subject, v[k].claimHash], T(`錨定 ${k}（模擬）`));

  // 4. 受理 → 送件 → 補完稅 → 登記公同共有 → 股利 → 分割案
  await send(cfg.op, "module", "openCase", [token, cfg.deceased, v.Death.vcHash], T("受理（凍結被繼承人）"));
  if (!c.caseId) {
    c.caseId = (await read("module", "activeCase", [token, cfg.deceased])).toString();
    save();
  }
  const caseId = BigInt(c.caseId);
  await send(cfg.op, "module", "submitPlan", [caseId, v.Heirship.vcHash, c.dids.heirs.map(didRef), cfg.heirs], T("送件（繼承人 3 位、各自的錢包）"));
  await send(cfg.op, "module", "attachTaxClearance", [caseId, v.TaxClearance.vcHash], T("補完稅證明"));
  await send(cfg.ap, "module", "holdInCommon", [caseId], T("覆核登記公同共有（9,000 股進共有帳）"));
  await send(cfg.issuer, "module", "depositDividend", [caseId], T("發行公司存入共有期間股利 0.03 MEC"), DIVIDEND);
  const pp = await send(cfg.op, "module", "proposePartition", [caseId, [1, 1, 1]], T("提出分割案（份數 [1,1,1]）"));

  // 5. 前兩位繼承人的 EIP-712 簽章（簽章由各自的拋棄式測試鑰產生，經辦代送）
  const cs = await read("module", "getCase", [caseId]);
  c.proposalNonce = Number(cs.proposalNonce);
  c.planHash = cs.planHash;
  c.proposeTx = pp.tx;
  const domain = consentDomain(chain.id, out.contracts.module);
  c.consents ??= {};
  for (const i of [0, 1]) {
    const name = T(`送出繼承人 ${i + 1} 的 EIP-712 簽章`);
    if (!ctx.done(name)) {
      const message = consentDigestArgs(caseId, token, cs, i);
      const sig = await cfg.signers[i].signTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message });
      const local = hashTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message });
      const onchain = await read("module", "consentDigest", [caseId, BigInt(i)]);
      if (local !== onchain) throw new Error(`${tag} 錢包端 EIP-712 摘要與合約不一致`);
    const r = await send(cfg.op, "module", "submitConsent", [caseId, BigInt(i), sig], name);
      c.consents[`heir${i + 1}`] = { signer: cfg.heirs[i], digest: onchain, tx: r.tx, block: r.block?.toString?.() ?? r.block };
      save();
    } else if (!c.consents[`heir${i + 1}`]) {
      const s = ctx.done(name);
      c.consents[`heir${i + 1}`] = { signer: cfg.heirs[i], tx: s.tx, block: s.block };
      save();
    }
  }
  c.tokenKey = tokenKey;
  c.token = token;
  c.compliance = out.contracts[compKey];
  save();
  return c;
}
