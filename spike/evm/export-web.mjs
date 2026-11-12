// 把測試網實測紀錄整理成前端資料（web/public/demo-case.json）。flow.mjs 跑完會呼叫；也可單獨跑：node export-web.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");

export function exportWeb(outFile = resolve(here, "out-testnet-evm.json")) {
  const o = JSON.parse(readFileSync(outFile, "utf8"));
  const keys = JSON.parse(readFileSync(resolve(ROOT, "spike/evm/addresses-evm.json"), "utf8"));
  const pick = (re) => o.steps.filter((s) => re.test(s.step)).map(({ step, ok, tx, simulated, reverted }) => ({ step, ok, tx, simulated, reverted }));
  const data = {
    note: "ME 測試網 EVM（chain id 400）實測紀錄；人物、憑證、KYC 等級皆為模擬，金鑰為拋棄式測試鑰",
    generatedAt: new Date().toISOString(),
    chainId: o.chainId,
    contracts: o.contracts,
    addresses: keys,
    bps: o.preview?.A?.length ? undefined : undefined,
    vc: o.vc,
    cases: o.cases,
    balances: o.balances,
    escrowLeft: o.escrowLeft,
    preview: o.preview,
    closureB: o.closureB,
    lamps: o.steps.find((s) => s.step === "offchain checkPackage")?.lamps ?? [],
    timeline: {
      A: pick(/^(A |anchor |股務代理不能代發)|託管|child2=2/),
      B: pick(/^B |乙公司設停止|股務代理不能自己設/),
    },
    eventCount: o.events?.length ?? 0,
    registerChanges: (o.events ?? []).filter((e) => e.event === "RegisterChanged").map((e) => ({ tx: e.tx, ...e.args })),
    credentialUses: (o.events ?? []).filter((e) => e.event === "CredentialUsed").map((e) => ({ tx: e.tx, ...e.args })),
  };
  delete data.bps;
  mkdirSync(resolve(ROOT, "web/public"), { recursive: true });
  writeFileSync(resolve(ROOT, "web/public/demo-case.json"), JSON.stringify(data, null, 2) + "\n");
  return data;
}

// v4（未分割遺產狀態機＋ME DidInfo 中繼）紀錄的格式和 v3 不同，另寫一份 web/public/demo-case-v4.json，
// 不覆寫 v3 前端正在讀的 demo-case.json。round 另外帶：flow-v4.mjs 的紀錄檔把 round 寫死成 3（第 4 輪檔也是）。
export function exportWebV4(outFile = resolve(here, "out-testnet-evm-v4-r4.json"), round = 4) {
  const o = JSON.parse(readFileSync(outFile, "utf8"));
  const pick = (re) =>
    o.steps.filter((s) => re.test(s.step)).map(({ step, ok, tx, simulated, reverted, block }) => ({ step, ok, tx, simulated, reverted, block }));
  const blocks = o.steps.filter((s) => s.block).map((s) => Number(s.block));
  const data = {
    note: "ME 測試網 EVM（chain id 400）v4 實測紀錄；案件 R 的 ME ID 是測試網上既有的紀錄（測試帳號，不是真人），案件 S 的身分、憑證、KYC 等級皆為模擬，金鑰為拋棄式測試鑰",
    round,
    source: outFile.split(/[\\/]/).pop(),
    generatedAt: new Date().toISOString(),
    chainId: o.chainId,
    rpc: o.rpc,
    meRest: o.meRest,
    stats: {
      steps: o.steps.length,
      ok: o.steps.filter((s) => s.ok).length,
      tx: o.steps.filter((s) => s.tx).length,
      simulated: o.steps.filter((s) => s.simulated).length,
      fromBlock: Math.min(...blocks),
      toBlock: Math.max(...blocks),
      startedAt: o.steps[0]?.at,
      finishedAt: o.steps.at(-1)?.at,
    },
    contracts: o.contracts,
    relay: o.relay,
    vc: o.vc,
    didsS: o.didsS,
    eip712: o.eip712,
    nativeBeforePartition: { R: o.nativeBeforePartitionR, S: o.nativeBeforePartitionS },
    summary: o.summary,
    timeline: {
      R: pick(/^(R |ME 中繼)/),
      S: pick(/^S /),
    },
  };
  mkdirSync(resolve(ROOT, "web/public"), { recursive: true });
  writeFileSync(resolve(ROOT, "web/public/demo-case-v4.json"), JSON.stringify(data, null, 2) + "\n");
  return data;
}


// 第 5 輪（flow-v5.mjs）：另寫 web/public/demo-case-v5.json。案件 R 有一格是隊員本人的 ME ID（真人）：
// 前端資料只放代號「隊員 ME ID（真人，KYC 二級）」，不放 DID、主帳戶位址（0x 與 me1…）、DID 雜湊與查詢網址；中繼 tx 與 ME 高度保留。
// 做法：先結構化改寫，再把整份文字裡出現的這些值一律換成代號，最後檢查一次，還有殘留就丟錯、不寫檔。
// 第 5b 輪：node export-web.mjs --v5 out-testnet-evm-v5b.json demo-case-v5b.json（第 5 輪的 demo-case-v5.json 保留不覆寫）
export function exportWebV5(outFile = resolve(here, "out-testnet-evm-v5.json"), target = "demo-case-v5.json") {
  const o = JSON.parse(readFileSync(outFile, "utf8"));
  const LABEL = "隊員 ME ID（真人，KYC 二級）";
  const MASK = "（隊員，不公開）";
  const m = o.memberSlot;
  const mr = o.relay[m.did];
  const secrets = [m.did, mr.mainAccount, mr.mainAccountMe, mr.didHash, mr.didHash?.replace(/^0x/, "")].filter(Boolean);
  const pick = (re) =>
    o.steps.filter((s) => re.test(s.step)).map(({ step, ok, tx, simulated, reverted, block }) => ({ step, ok, tx, simulated, reverted, block }));
  const relay = {};
  for (const [did, r] of Object.entries(o.relay)) {
    if (did === m.did) {
      relay[LABEL] = {
        label: LABEL, kycLevel: r.kycLevel, active: r.active, status: r.raw?.status, hasSubAccount: !/^0x0{40}$/.test(r.subAccount),
        mainKeyType: r.mainKeyType, authPubKeyType: r.authPubKeyType || null, walletSource: r.walletSource,
        meHeight: r.meHeight, authHeight: r.authHeight, sameHeight: r.sameHeight, tx: r.tx, block: r.block,
      };
    } else relay[did] = r;
  }
  const holders = {};
  for (const [did, h] of Object.entries(o.summary.R.holders)) holders[did === m.did ? LABEL : did] = did === m.did ? { ...h, label: LABEL, planWallet: MASK } : h;
  const data = {
    note: `ME 測試網 EVM（chain id 400）第 ${o.round} 輪實測紀錄。案件 R：被繼承人與 3 位繼承人是測試網上既有的 ME ID（測試帳號），另 1 位是隊員本人的 ME ID（真人，只做唯讀查詢，沒有簽任何東西、沒有用它送交易）；案件 S 與規則 2b 示範的身分、憑證、KYC 等級皆為模擬；金鑰為拋棄式測試鑰${o.cancelX ? "。第 5b 輪（補 P1-1）另含：案件 S 受理後改派股務代理的攻擊、撤件兩段式小案 X（模擬身分）" : ""}`,
    round: o.round,
    source: outFile.split(/[\\/]/).pop(),
    generatedAt: new Date().toISOString(),
    chainId: o.chainId,
    rpc: o.rpc,
    meRest: o.meRest,
    stats: o.stats,
    contracts: o.contracts,
    relay,
    memberSlot: {
      label: LABEL, kind: m.kind, kindText: m.kindText, mainKeyType: m.basis.mainKeyType, authPubKeyType: m.basis.authPubKeyType,
      meHeight: m.basis.meHeight, authHeight: m.basis.authHeight, registryWalletSource: m.registryWalletSource, relayTx: m.relayTx, kycLevel: m.kycLevel,
      outcome: holders[LABEL],
    },
    vc: o.vc,
    didsS: o.didsS,
    eip712: o.eip712,
    rule2b: o.rule2b,
    dids2b: o.dids2b,
    nativeBeforePartition: { R: o.nativeBeforePartitionR, S: o.nativeBeforePartitionS },
    nativeAfterPartition: { R: o.nativeAfterPartitionR, S: o.nativeAfterPartitionS },
    summary: { ...o.summary, R: { ...o.summary.R, holders } },
    registrarSwapS: o.registrarSwapS,
    cancelX: o.cancelX,
    timeline: {
      R: pick(/^(R |ME 中繼|丙公司|正式註冊表|舊高度)/),
      S: pick(/^(S |丁公司)/),
      rule2b: pick(/^2b /),
      ...(o.cancelX ? { X: pick(/^X /) } : {}),
    },
  };
  let text = JSON.stringify(data, null, 2) + "\n";
  // 這些值只含英數字（DID 號碼、0x 位址、me1… 位址、雜湊），不用跳脫
  for (const s of secrets) text = text.replace(new RegExp(s, "gi"), MASK);
  const low = text.toLowerCase();
  for (const s of secrets) if (low.includes(s.toLowerCase())) throw new Error("前端資料仍含隊員識別資料，不寫檔");
  mkdirSync(resolve(ROOT, "web/public"), { recursive: true });
  writeFileSync(resolve(ROOT, "web/public", target), text);
  return JSON.parse(text);
}

// 第 5 輪常駐案件（standing-v5.mjs 的紀錄檔）→ web/public/standing.json，給 Demo 頁最上方的「常駐案件即時狀態」與唯讀版「自己按」。
// 只挑公開資料：位址、案號、三個模擬呼叫的 to／from／calldata、錯誤選擇器對照、快照值、對照組 tx、重查指令。
// 不帶任何金鑰、不帶遊樂場案件（遊樂場只給本機示範模式用，那邊直接讀紀錄檔）、不帶寫有金鑰檔名的說明文字。
const SEL = { caseStatus: "0xffaad7f2", consented: "0x2a225b63", balanceOf: "0x70a08231" }; // cast sig 算出（見 web/src/chain.ts）
const word = (x) => BigInt(x).toString(16).padStart(64, "0");

export function buildStanding(o) {
  const P = o.cases.P;
  const C = o.control;
  const S = o.summary.P;
  const rpc = o.rpc;
  const sims = {};
  for (const [k, v] of Object.entries(P.simulations)) sims[k] = { to: v.to, from: v.from, fn: v.fn, calldata: v.calldata, expected: v.expected };
  const caseStatusData = SEL.caseStatus + word(P.caseId);
  const ep = sims.executePartition;
  const data = {
    note: `ME 測試網 EVM（chain id 400）第 ${o.round} 輪常駐案件 P（卡在 2/3 簽名、永遠不結案）與對照組 C（一般 ERC-3643 forcedTransfer）。所有身分都是模擬身分；示範代幣不是真股票；第三位繼承人的私鑰產生後即丟棄。`,
    round: o.round,
    source: o.sourceFile ?? "out-testnet-evm-v5-standing.json",
    generatedAt: new Date().toISOString(),
    chainId: o.chainId,
    rpc,
    module: o.contracts.module,
    stock: P.token, // 欄位不叫 token：gitleaks 的 generic-api-key 會把「token＋十六進位位址」誤判成金鑰
    caseId: P.caseId,
    proposalNonce: P.proposalNonce,
    shares: 9000,
    addresses: { ...P.addresses, impostor: P.impostor.signer },
    consentTxs: [P.consents.heir1, P.consents.heir2].map((c) => ({ signer: c.signer, tx: c.tx, block: c.block })),
    addAgentTx: P.addAgentTx,
    completedBlock: P.completedBlock,
    selectors: SEL,
    simulations: sims,
    errorSelectors: o.errorSelectors,
    snapshot: {
      block: o.stats.toBlock,
      at: o.stats.finishedAt,
      status: S.status,
      consentCount: S.consentCount,
      heirs: Number(S.heirs),
      commonPool: S.commonPool,
      commonDividendWei: S.commonDividend,
      proposalNonce: S.proposalNonce,
      consented: S.consented,
      heirBalances: [S.balances.heirP1, S.balances.heirP2, S.balances.heirP3],
      moduleBalance: S.balances.module,
      deceasedBalance: S.balances.deceased,
    },
    control: {
      stock: C.token, agent: C.agent, deceased: C.deceased, heir1: C.heir1,
      tx: C.tx, block: C.block, gasUsed: C.gasUsed, status: C.status,
      measures: C.measures, balancesAfter: C.balancesAfter, positioning: C.positioning,
    },
    recheck: {
      rpc,
      cast: [
        `R=${rpc}; M=${o.contracts.module}; T=${P.token}`,
        `cast call --rpc-url $R $M "caseStatus(uint256)(uint8,uint32,uint256,uint256,uint256,uint32)" ${P.caseId}`,
        `cast call --rpc-url $R $M "consented(uint256,uint32,uint256)(bool)" ${P.caseId} ${P.proposalNonce} 2`,
        `cast call --rpc-url $R $T "balanceOf(address)(uint256)" ${P.addresses.heirs[2]}`,
        `cast call --rpc-url $R --from ${ep.from} $M "executePartition(uint256,bytes32)" ${P.caseId} 0x${"0".repeat(64)}`,
        `cast call --rpc-url $R --from ${sims.forcedTransferByIssuer.from} $T "forcedTransfer(address,address,uint256)(bool)" $M ${P.addresses.heirs[0]} 9000`,
        `cast call --rpc-url $R ${C.token} "balanceOf(address)(uint256)" ${C.heir1}`,
      ],
      curl: [
        `curl -s --max-time 20 -X POST -H 'content-type: application/json' ${rpc} --data '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"${o.contracts.module}","data":"${caseStatusData}"},"latest"]}'`,
        `curl -s --max-time 20 -X POST -H 'content-type: application/json' ${rpc} --data '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"from":"${ep.from}","to":"${ep.to}","data":"${ep.calldata}"},"latest"]}'`,
      ],
      script: "cd spike/evm && npm ci && timeout 300 node recheck.mjs",
    },
  };
  const text = JSON.stringify(data);
  if (/privateKey|mnemonic|\.secrets/i.test(text)) throw new Error("常駐案件前端資料含金鑰字樣，不寫檔");
  return data;
}

export function exportStanding(outFile = resolve(here, "out-testnet-evm-v5-standing.json")) {
  const data = buildStanding({ ...JSON.parse(readFileSync(outFile, "utf8")), sourceFile: outFile.split(/[\\/]/).pop() });
  mkdirSync(resolve(ROOT, "web/public"), { recursive: true });
  writeFileSync(resolve(ROOT, "web/public/standing.json"), JSON.stringify(data, null, 2) + String.fromCharCode(10));
  return data;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === "--standing") {
  // node export-web.mjs --standing [紀錄檔]
  const d = exportStanding(process.argv[3] ? resolve(process.argv[3]) : undefined);
  console.log("已寫常駐案件前端資料 web/public/standing.json：案號", d.caseId, "代幣", d.stock, "快照區塊", d.snapshot.block);
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === "--v5") {
  // node export-web.mjs --v5 [紀錄檔]
  const d = exportWebV5(process.argv[3] ? resolve(process.argv[3]) : undefined, process.argv[4]);
  console.log(`已寫 v5 前端資料（第 ${d.round} 輪）：`, d.stats, "隊員那一格", d.memberSlot.kind);
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === "--v4") {
  // node export-web.mjs --v4 [紀錄檔] [輪次]
  const d = exportWebV4(process.argv[3] ? resolve(process.argv[3]) : undefined, process.argv[4] ? Number(process.argv[4]) : 4);
  console.log(`已寫 v4 前端資料（第 ${d.round} 輪）：`, d.stats, "R 時間線", d.timeline.R.length, "步、S 時間線", d.timeline.S.length, "步");
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const d = exportWeb(process.argv[2] ? resolve(process.argv[2]) : undefined);
  console.log("已寫前端資料：", d.registerChanges.length, "筆名簿異動、", d.credentialUses.length, "筆憑證使用紀錄");
}
