// GET /api/me/metaearth/did/didInfo?did=<數字> → ME 測試網 REST（只放行 ME ID 資料查詢）
import { proxyMe } from "../../../server/proxy.js";
export const onRequest = ({ request, env }) => proxyMe(request, env);
