// 讀鏈代理的共用邏輯（Cloudflare Pages Functions 與本機測試共用）。
// 只轉送「讀」的請求：EVM 只放行唯讀 JSON-RPC 方法，ME REST 只放行 ME ID 資料查詢。
// 測試網節點是 http，瀏覽器在 https 頁面直接打會被混合內容擋下，所以一律經過這裡。

import { parseTransaction } from "viem";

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
  // 錢包（MetaMask 等）把這個代理當成 chain 400 的 RPC 時會問的唯讀方法（2026-11-12「自己簽一次」）
  "net_version",
  "eth_gasPrice",
  "eth_getBlockByNumber",
  "eth_getTransactionCount",
  "eth_estimateGas",
  "eth_feeHistory",
  "eth_maxPriorityFeePerGas",
  "eth_syncing",
]);

// 送交易只給「自己簽一次」的伺服器中繼用：請求標頭 x-relay-token 必須等於 env.RELAY_TOKEN（空值＝永遠不放行）。
// 一般瀏覽器與錢包不會送交易（評審只做鏈下簽名），所以公開端點照樣擋。
const RELAY_ONLY = new Set(["eth_sendRawTransaction"]);
const relayAllowed = (request, env) => !!env.RELAY_TOKEN && request.headers.get("x-relay-token") === env.RELAY_TOKEN;

// W-D 生前設定頁（2026-11-13）：體驗者用「自己的錢包」送交易（setupPlan、approve、存入、撤回）。
// 公開端點只轉送「已簽好、鏈編號 400、收件合約在白名單」的原始交易：整份遺產金庫＋體驗用示範資產（dUSD、dART）。
// 不能部署合約、不能轉帳給任意位址；簽名是使用者錢包自己簽的，代理拿不到也不需要任何金鑰。
export const PUBLIC_SEND_TO = new Set([
  "0x37cac322c2b83e0fc242413e9b54319420294ae4", // EstateVault
  "0x25e476a1bfa8b0fd8531eaafbf2535b36559d017", // 體驗用 dUSD（DemoERC20，minter＝體驗中繼鑰）
  "0x41106c3761d0c84c976bef12214331a892c7bcb7", // 體驗用 dART（DemoERC721）
]);
export function publicSendAllowed(body) {
  if (body.method !== "eth_sendRawTransaction" || !Array.isArray(body.params) || typeof body.params[0] !== "string") return false;
  try {
    const tx = parseTransaction(body.params[0]);
    return Number(tx.chainId) === 400 && !!tx.to && PUBLIC_SEND_TO.has(tx.to.toLowerCase());
  } catch {
    return false;
  }
}

// eth_getLogs（W-F 鏈上即時動態）：一定要指定合約位址（最多 4 個）、起訖區塊都是數字、範圍不超過 10,000 塊，避免拿代理掃全鏈。
export const LOG_RANGE_MAX = 10_000; // 節點本身上限也是 10,000（"maximum [from, to] blocks distance: 10000"）
export function logsAllowed(body) {
  if (body.method !== "eth_getLogs" || !Array.isArray(body.params) || body.params.length !== 1) return false;
  const f = body.params[0];
  if (!f || typeof f !== "object" || f.blockHash) return false;
  const addrs = Array.isArray(f.address) ? f.address : [f.address];
  if (!addrs.length || addrs.length > 4 || !addrs.every((a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a))) return false;
  const hex = (x) => typeof x === "string" && /^0x[0-9a-fA-F]{1,16}$/.test(x);
  if (!hex(f.fromBlock) || !hex(f.toBlock)) return false;
  const span = BigInt(f.toBlock) - BigInt(f.fromBlock);
  return span >= 0n && span <= BigInt(LOG_RANGE_MAX);
}

// 錢包擴充功能從自己的背景頁呼叫 RPC，給唯讀端點加寬鬆 CORS（只讀，不帶憑證）
export const PUBLIC_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "600",
};

const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });

export async function proxyEvm(request, env = {}) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PUBLIC_CORS });
  if (request.method !== "POST") return json(405, { error: { message: "只收 POST" } });
  const text = await request.text();
  if (text.length > 8192) return json(413, { error: { message: "請求太大" } });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: { message: "不是 JSON" } });
  }
  if (Array.isArray(body) || typeof body !== "object" || body === null) return json(400, { error: { message: "不收批次請求" } });
  const relay = RELAY_ONLY.has(body.method) && relayAllowed(request, env);
  if (!READ_ONLY.has(body.method) && !relay && !publicSendAllowed(body) && !logsAllowed(body)) return json(403, { error: { message: `不允許的方法：${String(body.method)}` } });
  const init = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, method: body.method, params: body.params ?? [] }),
  };
  try {
    const r = await fetch(env.EVM_RPC || DEFAULT_EVM, { ...init, signal: AbortSignal.timeout(directTimeout(env)) });
    return json(r.status, await r.json(), { "x-upstream": "direct", ...PUBLIC_CORS });
  } catch (e) {
    if (env.FALLBACK_PROXY) {
      try {
        const r = await viaFallback(env, "/api/evm", relay ? { ...init, headers: { ...init.headers, "x-relay-token": env.RELAY_TOKEN } } : init);
        return json(r.status, await r.json(), { "x-upstream": "fallback", ...PUBLIC_CORS });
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
  // W-G：EVM 交易雜湊 → Cosmos 交易雜湊（官方測試網瀏覽器 explorer-testnet.me 只認 Cosmos 雜湊）。只回 txhash 與高度。
  if (path === "/evmtx") {
    const h = url.searchParams.get("hash") ?? "";
    if (!/^0x[0-9a-fA-F]{64}$/.test(h)) return json(403, { error: "hash 必須是 0x 加 64 個十六進位字元" });
    const q = `/cosmos/tx/v1beta1/txs?events=${encodeURIComponent(`ethereum_tx.ethereumTxHash='${h.toLowerCase()}'`)}&pagination.limit=1`;
    const slim = async (r, upstream) => {
      const j = await r.json().catch(() => null);
      const t = j?.tx_responses?.[0];
      return json(r.ok ? 200 : r.status, t ? { txhash: t.txhash, height: t.height } : { txhash: null }, { "x-upstream": upstream });
    };
    try {
      const r0 = await fetch(`${env.ME_REST || DEFAULT_ME}${q}`, { signal: AbortSignal.timeout(directTimeout(env)) });
      // Cloudflare 連裸 IP 會拿到 403 之類的非 2xx（不是例外）；非 2xx 一律改走備援（2026-11-17 實測 Pages 直連回 403）
      if (!r0.ok) throw new Error(`direct ${r0.status}`);
      return await slim(r0, "direct");
    } catch (e) {
      if (env.FALLBACK_PROXY) {
        try {
          const r = await viaFallback(env, `/api/me/evmtx?hash=${h}`, { method: "GET" });
          return json(r.status, await r.json(), { "x-upstream": "fallback" });
        } catch {
          /* 落到下面 */
        }
      }
      return json(502, { error: "ME 測試網沒有回應" });
    }
  }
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
