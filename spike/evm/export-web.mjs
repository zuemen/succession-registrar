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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const d = exportWeb(process.argv[2] ? resolve(process.argv[2]) : undefined);
  console.log("已寫前端資料：", d.registerChanges.length, "筆名簿異動、", d.credentialUses.length, "筆憑證使用紀錄");
}
