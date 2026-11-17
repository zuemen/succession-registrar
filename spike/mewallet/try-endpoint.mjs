// /api/try/me-consent 端點的測試網實測（2026-11-17）：直接呼叫 proxy-vercel/lib/try-meconsent.js 的 handler，不起伺服器。
// 用法：cd proxy-vercel && npm install；cd spike/mewallet && SECRETS_DIR=<heirscan/.secrets> node try-endpoint.mjs
//   - 體驗服務金鑰：.secrets/me-consent-keys.json 的 tryServer（第一次自動產生；要上 Vercel 時把它設成 TRY_ME_MNEMONIC）
//   - 「評審」：每次新產生一把拋棄式金鑰（餘額 0，驗證補手續費那條路），只存在記憶體
//   - 評審簽名：照端點回的 walletParams（就是要交給 window.meWallet.requestTransaction 的字串）拆出 contractAddress、msg，用 cosmjs 送同一個 MsgExecuteContract
import { SigningCosmWasmClient, CosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { GasPrice } from "@cosmjs/stargate";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { handleMeConsent } from "../../proxy-vercel/lib/try-meconsent.js";
import { ME_CONSENT } from "../../proxy-vercel/lib/try-meconsent-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const SECRETS = resolve(process.env.SECRETS_DIR ?? resolve(here, "../../.secrets"));
const KF = resolve(SECRETS, "me-consent-keys.json");
const OUT = resolve(here, "out-try-endpoint.json");
const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { runs: [] };
const run = { at: new Date().toISOString(), steps: [] };
out.runs.push(run);
const save = () => writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
const log = (name, extra) => { run.steps.push({ name, ...extra }); save(); console.log("•", name, JSON.stringify(extra).slice(0, 300)); };

const keys = JSON.parse(readFileSync(KF, "utf8"));
if (!keys.tryServer) {
  keys.tryServer = (await DirectSecp256k1HdWallet.generate(24, { prefix: "me" })).mnemonic;
  writeFileSync(KF, JSON.stringify(keys, null, 2), { mode: 0o600 });
  console.log("已產生體驗服務金鑰 tryServer（只在 .secrets，不印出）");
}
const gasPrice = GasPrice.fromString("0.1umec");
const q = await CosmWasmClient.connect(ME_CONSENT.rpc);
const server = await DirectSecp256k1HdWallet.fromMnemonic(keys.tryServer, { prefix: "me" });
const serverAddr = (await server.getAccounts())[0].address;
const sBal = BigInt((await q.getBalance(serverAddr, "umec")).amount);
if (sBal < 10_000_000n) {
  const demo = JSON.parse(readFileSync(resolve(SECRETS, "demo-keys.json"), "utf8"));
  const dw = await DirectSecp256k1HdWallet.fromMnemonic(demo.deployer, { prefix: "me" });
  const da = (await dw.getAccounts())[0].address;
  const dc = await SigningCosmWasmClient.connectWithSigner(ME_CONSENT.rpc, dw, { gasPrice });
  const r = await dc.sendTokens(da, serverAddr, [{ denom: "umec", amount: "30000000" }], "auto", "fund heir-consent try server");
  log("deployer → 體驗服務開案人 0.3 MEC", { tx: r.transactionHash, server: serverAddr });
}

const env = { TRY_ME_MNEMONIC: keys.tryServer };
const call = async (method, body, qs = "") => {
  const req = new Request(`https://x.test/api/try/me-consent${qs}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json" } });
  const res = await handleMeConsent(req, env);
  return { status: res.status, body: await res.json() };
};

// 反例：位址格式
const bad = await call("POST", { address: "0x7F1003bC0000000000000000000000000000000" });
log("錯誤位址 → 400", { status: bad.status, code: bad.body.code });

const ev = await DirectSecp256k1HdWallet.generate(24, { prefix: "me" });
const evAddr = (await ev.getAccounts())[0].address;
log("模擬評審錢包（新拋棄式，餘額 0）", { address: evAddr });

const t0 = Date.now();
const r1 = await call("POST", { address: evAddr });
log("POST 開案（伺服器：補手續費＋開案＋模擬甲乙同意）", { status: r1.status, ms: Date.now() - t0, caseId: r1.body.case?.caseId, consent: `${r1.body.case?.consentCount}/${r1.body.case?.needed}`, txs: r1.body.txs, gasGranted: r1.body.gasGranted, error: r1.body.error, detail: r1.body.detail });
if (r1.status !== 200) process.exit(1);

const r2 = await call("POST", { address: evAddr });
log("再 POST 一次 → 接續同一件、不再上鏈", { status: r2.status, resumed: r2.body.resumed, sameCase: r2.body.case.caseId === r1.body.case.caseId });

// 評審簽（照 walletParams）
const p = JSON.parse(r1.body.walletParams);
log("walletParams（要交給 window.meWallet.requestTransaction）", { params: p });
const evc = await SigningCosmWasmClient.connectWithSigner(ME_CONSENT.rpc, ev, { gasPrice });
const balBefore = (await q.getBalance(evAddr, "umec")).amount;
const signed = await evc.execute(p.initiatingAddress, p.contractAddress, JSON.parse(p.msg), "auto", p.memo);
const payouts = signed.events.flatMap((e) => e.attributes).find((a) => a.key === "payouts")?.value;
log("模擬評審錢包簽同意（3/3）→ 撥付", { tx: signed.transactionHash, gasUsed: String(signed.gasUsed), payouts, balBefore, balAfter: (await q.getBalance(evAddr, "umec")).amount });

const g = await call("GET", null, `?case=${encodeURIComponent(r1.body.case.caseId)}`);
log("GET 查案件", { status: g.status, statusField: g.body.case.status, consent: `${g.body.case.consentCount}/${g.body.case.needed}`, releasedHeight: g.body.case.releasedHeight });
