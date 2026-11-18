// /api/try/*：「自己簽一次（真交易）」——評審只做鏈下 EIP-712 簽名，交易由伺服器的拋棄式測試鑰代送。邏輯見 ../../../server/try.js。
// 正式站（設了 TRY_API）：原樣轉送到 Vercel（proxy-vercel/api/try/*，直連測試網、金鑰在 Vercel env）。
//   原因：Cloudflare 免費方案每次呼叫最多 50 個子請求，一次開案要 60～70 個 RPC 請求（2026-11-13 實測 64～71 個），
//   在這裡直接跑會丟「HTTP request failed」或等收據等到逾時。轉送只用 1 個子請求。
// 本機 wrangler pages dev 沒設 TRY_API（.dev.vars 寫 TRY_API= 留空）時，照舊在這裡直接跑。
// 11/18 SEC-1：設了 TRY_FORWARD_SECRET（Vercel 也設同值）時，轉送加 x-hearthround-forward 標頭讓 Vercel 認得是本站轉來的，
//   並把 cf-connecting-ip 以 x-hearthround-client-ip 轉給上游（目前只供記錄）。沒設時送出的請求與以前完全相同。
import { handleTry } from "../../../server/try.js";
import pool from "../../../server/try-pool.json" with { type: "json" };
import meid from "../../../server/try-meid.json" with { type: "json" };
import selfTest from "../../../public/self-test-addresses.json" with { type: "json" }; // 本站自測錢包（計數排除）

const fail = (status, code, error) =>
  new Response(JSON.stringify({ ok: false, code, error }), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** 轉送給 Vercel 的標頭；沒設 TRY_FORWARD_SECRET 時與改前相同（只有 POST 帶 content-type） */
export function forwardHeaders(request, env, hasBody) {
  const h = hasBody ? { "content-type": "application/json" } : {};
  if (env.TRY_FORWARD_SECRET) {
    h["x-hearthround-forward"] = env.TRY_FORWARD_SECRET;
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) h["x-hearthround-client-ip"] = ip.slice(0, 64);
  }
  return h;
}

export async function onRequest({ request, env }) {
  if (!env.TRY_API) return handleTry(request, env, { pool, meid, selfTest });
  const u = new URL(request.url);
  const m = u.pathname.match(/^\/api\/try\/(start|sign|info|stats|faucet|meid|meid-case|meid-sign|meid-stats|me-consent)$/);
  if (!m) return fail(404, "NOT_FOUND", "沒有這個端點。");
  if (request.method !== "GET" && request.method !== "POST") return fail(405, "METHOD", "只收 GET／POST。");
  const body = request.method === "POST" ? await request.text() : undefined;
  if (body && body.length > 2048) return fail(413, "TOO_LARGE", "請求太大。");
  try {
    // 查詢字串要一起轉（me-consent 的 GET ?case=／?status= 靠它）
    const r = await fetch(`${env.TRY_API.replace(/\/$/, "")}/api/try/${m[1]}${u.search}`, {
      method: request.method,
      headers: forwardHeaders(request, env, !!body),
      body,
      signal: AbortSignal.timeout(58_000),
    });
    const text = await r.text();
    const json = /^\s*\{/.test(text);
    if (!json) return fail(502, "UPSTREAM", `體驗服務沒有回應（HTTP ${r.status}），請稍後再試。`);
    return new Response(text, { status: r.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  } catch (e) {
    return fail(e?.name === "TimeoutError" ? 504 : 502, "UPSTREAM", e?.name === "TimeoutError" ? "處理逾時，請稍後再按一次（會接續同一件，不會重複送）。" : "體驗服務連不上，請稍後再試。");
  }
}
