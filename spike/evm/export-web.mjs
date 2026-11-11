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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === "--v4") {
  // node export-web.mjs --v4 [紀錄檔] [輪次]
  const d = exportWebV4(process.argv[3] ? resolve(process.argv[3]) : undefined, process.argv[4] ? Number(process.argv[4]) : 4);
  console.log(`已寫 v4 前端資料（第 ${d.round} 輪）：`, d.stats, "R 時間線", d.timeline.R.length, "步、S 時間線", d.timeline.S.length, "步");
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const d = exportWeb(process.argv[2] ? resolve(process.argv[2]) : undefined);
  console.log("已寫前端資料：", d.registerChanges.length, "筆名簿異動、", d.credentialUses.length, "筆憑證使用紀錄");
}
