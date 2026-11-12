// POST /api/evm → ME 測試網 EVM JSON-RPC（只放行唯讀方法；邏輯與 web/server/proxy.js 相同，lib/proxy.js 是它的複本）
import { proxyEvm } from "../lib/proxy.js";
import { preflight, withCors } from "../lib/cors.js";

const env = { EVM_RPC: process.env.EVM_RPC, ME_REST: process.env.ME_REST, RELAY_TOKEN: process.env.RELAY_TOKEN };
const handle = async (request) => withCors(request, await proxyEvm(request, env));

export const OPTIONS = preflight;
export const POST = handle;
export const GET = handle; // 回 405
