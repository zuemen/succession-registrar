// 「自己簽一次（真交易）」在 Vercel 上的入口（2026-11-13 從 Cloudflare Pages Functions 搬來）。
// 為什麼搬：Cloudflare 免費方案每次呼叫最多 50 個子請求，一次開案要 60～70 個 RPC 請求，超過就失敗；
//   而且 Cloudflare 連不到測試網裸 IP，原本要再繞一次這個代理（雙跳）。Vercel 直連測試網、沒有子請求上限。
// 網站（succession-registrar.pages.dev）的 /api/try/* 由 Cloudflare Function 原樣轉送到這裡（一個子請求），前端不用改。
// 金鑰從 Vercel env 讀（TRY_RELAY_KEY、TRY_OP_KEY、TRY_AP_KEY、TRY_HEIR_SEED），不寫進程式碼與回應。
// try.js、try-derive.js、try-estate.js、try-meid.js、try-pool.json、try-meid.json 是 web/server/ 的複本（web/test/proxy.test.mjs 檢查一致）。
import { createRequire } from "node:module";
import { handleTry } from "./try.js";
import { preflight, withCors } from "./cors.js";

const req = createRequire(import.meta.url);

// 11/18 穩定度檢查：兩個開案請求同時進來時，曾有一個拿到 Vercel 的非 JSON 502（函式行程掛掉）。
// 未處理的 Promise 拒絕在 Node 會讓整個行程結束，連帶同一個執行個體上其他請求一起失敗；這裡改成只記錄、不讓行程掛掉。
if (!globalThis.__hearthroundGuard) {
  globalThis.__hearthroundGuard = true;
  process.on("unhandledRejection", (e) => console.error("[try] unhandledRejection", String(e?.shortMessage ?? e?.message ?? e).slice(0, 300)));
  process.on("uncaughtException", (e) => console.error("[try] uncaughtException", String(e?.message ?? e).slice(0, 300)));
}
const pool = req("./try-pool.json");
const meid = req("./try-meid.json");
const selfTest = req("./self-test-addresses.json"); // web/public/self-test-addresses.json 的複本：本站自測錢包，外部計數排除
const NAMES = ["TRY_RELAY_KEY", "TRY_OP_KEY", "TRY_AP_KEY", "TRY_HEIR_SEED", "TRY_RPC", "TRY_RPC_TOKEN", "EVM_RPC", "TRY_DAILY_LIMIT", "TRY_MIN_BALANCE_WEI", "TRY_DEADLINE_MS", "TRY_FAUCET_DAILY", "TRY_FAUCET_FLOOR_WEI", "ME_REST", "TRY_MEID_DAILY", "TRY_MEID_CASE_DAILY"];
const env = () => Object.fromEntries(NAMES.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

export const handle = async (request) => withCors(request, await handleTry(request, env(), { pool, meid, selfTest }));
export { preflight };
