// GET /api/me/metaearth/did/didInfo?did=<數字> → ME 測試網 REST（只放行 ME ID 資料查詢；Vercel 純函式不支援 [...path] 萬用路由，所以直接放在唯一允許的路徑上，其他路徑一律 404）
import { proxyMe } from "../../../../lib/proxy.js";
import { preflight, withCors } from "../../../../lib/cors.js";

const env = { EVM_RPC: process.env.EVM_RPC, ME_REST: process.env.ME_REST };
const handle = async (request) => withCors(request, await proxyMe(request, env));

export const OPTIONS = preflight;
export const GET = handle;
export const POST = handle; // 回 405
