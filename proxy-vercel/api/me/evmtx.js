// GET /api/me/evmtx?hash=0x… → EVM 交易雜湊換成 Cosmos 交易雜湊（W-G：官方測試網瀏覽器只認 Cosmos 雜湊）。邏輯見 lib/proxy.js proxyMe。
import { proxyMe } from "../../lib/proxy.js";
import { preflight, withCors } from "../../lib/cors.js";

const env = { EVM_RPC: process.env.EVM_RPC, ME_REST: process.env.ME_REST };
const handle = async (request) => withCors(request, await proxyMe(request, env));

export const OPTIONS = preflight;
export const GET = handle;
