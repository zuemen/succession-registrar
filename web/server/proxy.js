// 讀鏈代理的共用邏輯（Cloudflare Pages Functions 與本機測試共用）。
// 只轉送「讀」的請求：EVM 只放行唯讀 JSON-RPC 方法，ME REST 只放行 ME ID 資料查詢。
// 測試網節點是 http，瀏覽器在 https 頁面直接打會被混合內容擋下，所以一律經過這裡。

export const DEFAULT_EVM = "http://118.175.0.249:8545";
export const DEFAULT_ME = "http://118.175.0.249:1317";

// 備援：Cloudflare 正式環境的 Functions 連不到「http＋裸 IP＋非標準埠」的測試網（2026-11-12 實測回連線失敗），
// 直連失敗時改轉送到 Vercel 上的同一份唯讀代理（proxy-vercel/）。env.FALLBACK_PROXY 留空＝不轉送（Vercel 端本身就是這樣）。
// 直連逾時縮短成 4 秒，讓「直連＋備援」總時間仍在前端 10 秒逾時內。
const directTimeout = (env) => (env.FALLBACK_PROXY ? 4000 : 8000);

async function viaFallback(env, path, init) {
  const r = await fetch(`${env.FALLBACK_PROXY.replace(/\/$/, "")}${path}`, { ...init, signal: AbortSignal.timeout(5000) });
  return r;
}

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
  const init = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, method: body.method, params: body.params ?? [] }),
  };
  try {
    const r = await fetch(env.EVM_RPC || DEFAULT_EVM, { ...init, signal: AbortSignal.timeout(directTimeout(env)) });
    return json(r.status, await r.json(), { "x-upstream": "direct" });
  } catch (e) {
    if (env.FALLBACK_PROXY) {
      try {
        const r = await viaFallback(env, "/api/evm", init);
        return json(r.status, await r.json(), { "x-upstream": "fallback" });
      } catch (e2) {
        e = e2;
      }
    }
    return json(502, { error: { message: `測試網沒有回應：${e && e.name === "TimeoutError" ? "逾時" : "連線失敗"}` } });
  }
}

export async function proxyMe(request, env = {}) {
  if (request.method !== "GET") return json(405, { error: "只收 GET" });
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/me/, "");
  const did = url.searchParams.get("did") ?? "";
  if (path !== "/metaearth/did/didInfo" || !/^\d{1,20}$/.test(did)) return json(403, { error: "只開放 ME ID 資料查詢（did 必須是數字）" });
  const pass = async (r, upstream) => {
    const height = r.headers.get("grpc-metadata-x-cosmos-block-height");
    return json(r.status, await r.json(), { "x-upstream": upstream, ...(height ? { "grpc-metadata-x-cosmos-block-height": height } : {}) });
  };
  try {
    const r = await fetch(`${env.ME_REST || DEFAULT_ME}/metaearth/did/didInfo?did=${did}`, { signal: AbortSignal.timeout(directTimeout(env)) });
    return await pass(r, "direct");
  } catch (e) {
    if (env.FALLBACK_PROXY) {
      try {
        return await pass(await viaFallback(env, `/api/me/metaearth/did/didInfo?did=${did}`, { method: "GET" }), "fallback");
      } catch (e2) {
        e = e2;
      }
    }
    return json(502, { error: `ME 測試網沒有回應：${e && e.name === "TimeoutError" ? "逾時" : "連線失敗"}` });
  }
}
