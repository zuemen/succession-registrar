// CORS：只允許本作品的 Cloudflare Pages 網址（正式與預覽子網域）。
// 主要呼叫者是 Pages Functions（伺服器對伺服器，不需要 CORS）；這裡留給前端直連時用。
const ALLOW = /^https:\/\/([a-z0-9-]+\.)?succession-registrar\.pages\.dev$/;

export function corsHeaders(request) {
  const origin = request.headers.get("origin") || "";
  if (!ALLOW.test(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-relay-token",
    "access-control-expose-headers": "grpc-metadata-x-cosmos-block-height",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

export function preflight(request) {
  const h = corsHeaders(request);
  return new Response(null, { status: Object.keys(h).length ? 204 : 403, headers: h });
}

export async function withCors(request, res) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(corsHeaders(request))) out.headers.set(k, v);
  return out;
}
