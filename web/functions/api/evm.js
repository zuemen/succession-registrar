// POST /api/evm → ME 測試網 EVM JSON-RPC（只放行唯讀方法）
import { proxyEvm } from "../../server/proxy.js";
export const onRequest = ({ request, env }) => proxyEvm(request, env);
