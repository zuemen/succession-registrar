// 讀鏈代理的共用邏輯（Cloudflare Pages Functions 與本機測試共用）。
// 只轉送「讀」的請求：EVM 只放行唯讀 JSON-RPC 方法，ME REST 只放行 ME ID 資料查詢。
// 測試網節點是 http，瀏覽器在 https 頁面直接打會被混合內容擋下，所以一律經過這裡。

export const DEFAULT_EVM = "http://118.175.0.249:8545";
export const DEFAULT_ME = "http://118.175.0.249:1317";

const READ_ONLY = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_call",
  "eth_getBalance",
  "eth_getCode",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
]);

const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });

export async function proxyEvm(request, env = {}) {
  if (request.method !== "POST") return json(405, { error: { message: "只收 POST" } });
  const text = await request.text();
  if (text.length > 4096) return json(413, { error: { message: "請求太大" } });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: { message: "不是 JSON" } });
  }
  if (Array.isArray(body) || typeof body !== "object" || body === null) return json(400, { error: { message: "不收批次請求" } });
  if (!READ_ONLY.has(body.method)) return json(403, { error: { message: `不允許的方法：${String(body.method)}` } });
  try {
    const r = await fetch(env.EVM_RPC || DEFAULT_EVM, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, method: body.method, params: body.params ?? [] }),
      signal: AbortSignal.timeout(8000),
    });
    return json(r.status, await r.json());
  } catch (e) {
    return json(502, { error: { message: `測試網沒有回應：${e && e.name === "TimeoutError" ? "逾時" : "連線失敗"}` } });
  }
}

export async function proxyMe(request, env = {}) {
  if (request.method !== "GET") return json(405, { error: "只收 GET" });
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/me/, "");
  const did = url.searchParams.get("did") ?? "";
  if (path !== "/metaearth/did/didInfo" || !/^\d{1,20}$/.test(did)) return json(403, { error: "只開放 ME ID 資料查詢（did 必須是數字）" });
  try {
    const r = await fetch(`${env.ME_REST || DEFAULT_ME}/metaearth/did/didInfo?did=${did}`, { signal: AbortSignal.timeout(8000) });
    const height = r.headers.get("grpc-metadata-x-cosmos-block-height");
    return json(r.status, await r.json(), height ? { "grpc-metadata-x-cosmos-block-height": height } : {});
  } catch (e) {
    return json(502, { error: `ME 測試網沒有回應：${e && e.name === "TimeoutError" ? "逾時" : "連線失敗"}` });
  }
}
