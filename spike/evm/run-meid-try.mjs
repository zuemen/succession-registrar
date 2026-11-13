// M1／M2 本機實測：直接呼叫網站伺服器的 handleTry（和 Vercel 同一份程式），金鑰從 web/.dev.vars 讀（不印出），打真 ME 測試網。
// 用法：cd spike/evm && timeout 300 node run-meid-try.mjs <路徑> '<JSON body>'   例：meid '{"did":"1788228745704"}'；meid-stats（GET）
// 結果追加到 spike/evm/out-testnet-meid-try.json（不含金鑰）。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { handleTry } from "../../web/server/try.js";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const env = Object.fromEntries(readFileSync(resolve(ROOT, "web/.dev.vars"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
delete env.TRY_API;
env.TRY_RPC = "http://118.175.0.249:8545"; // 本機直連測試網
delete env.TRY_RPC_TOKEN;
env.TRY_DEADLINE_MS = "120000";
const pool = JSON.parse(readFileSync(resolve(ROOT, "web/server/try-pool.json"), "utf8"));
const meid = JSON.parse(readFileSync(resolve(ROOT, "web/server/try-meid.json"), "utf8"));
const [path, body] = process.argv.slice(2);
const req = new Request(`http://local/api/try/${path}`, body ? { method: "POST", body } : { method: "GET" });
const t0 = Date.now();
const r = await handleTry(req, env, { pool, meid });
const j = await r.json();
const OUT = resolve(here, "out-testnet-meid-try.json");
const log = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { kind: "實測", note: "M1／M2 本機呼叫網站伺服器 handleTry 打 ME 測試網（不含金鑰）", runs: [] };
log.runs.push({ at: new Date().toISOString(), path, body: body ? JSON.parse(body) : null, status: r.status, ms: Date.now() - t0, response: j });
writeFileSync(OUT, JSON.stringify(log, null, 1) + "\n");
const s = JSON.stringify(j, null, 1);
for (const v of Object.values(env)) if (/^0x[0-9a-fA-F]{64}$/.test(v) && s.includes(v.slice(2))) throw new Error("回應含金鑰！");
console.log(r.status, s);
