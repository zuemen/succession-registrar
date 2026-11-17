// 讀鏈代理測試：node --test test/（第一組不連網；第二組連 ME 測試網，連不上就略過）
import { test } from "node:test";
import assert from "node:assert/strict";
import { proxyEvm, proxyMe } from "../server/proxy.js";

const post = (body) => new Request("https://x.example/api/evm", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

test("擋寫入與危險方法", async () => {
  for (const m of ["eth_sendRawTransaction", "eth_sendTransaction", "personal_sign", "debug_traceTransaction", "admin_peers"]) {
    const r = await proxyEvm(post({ jsonrpc: "2.0", id: 1, method: m, params: [] }));
    assert.equal(r.status, 403, m);
  }
});
test("送交易只給帶對 x-relay-token 的中繼；錢包要的唯讀方法有開；OPTIONS 回 CORS", async () => {
  const raw = (h) => new Request("https://x.example/api/evm", { method: "POST", headers: h, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: ["0x00"] }) });
  assert.equal((await proxyEvm(raw({}), {})).status, 403, "沒設 RELAY_TOKEN");
  assert.equal((await proxyEvm(raw({ "x-relay-token": "" }), { RELAY_TOKEN: "" })).status, 403, "空 token");
  assert.equal((await proxyEvm(raw({ "x-relay-token": "wrong" }), { RELAY_TOKEN: "right" })).status, 403, "錯 token");
  const opt = await proxyEvm(new Request("https://x.example/api/evm", { method: "OPTIONS" }));
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get("access-control-allow-origin"), "*");
});
test("擋批次、非 JSON、GET、過大請求", async () => {
  assert.equal((await proxyEvm(post([{ method: "eth_chainId" }]))).status, 400);
  assert.equal((await proxyEvm(post("not json"))).status, 400);
  assert.equal((await proxyEvm(new Request("https://x.example/api/evm"))).status, 405);
  assert.equal((await proxyEvm(post({ method: "eth_call", params: ["x".repeat(9000)] }))).status, 413);
});
test("ME REST 只開放 didInfo 且 did 是數字", async () => {
  assert.equal((await proxyMe(new Request("https://x.example/api/me/cosmos/bank/v1beta1/balances/me1abc"))).status, 403);
  assert.equal((await proxyMe(new Request("https://x.example/api/me/metaearth/did/didInfo?did=1;drop"))).status, 403);
  assert.equal((await proxyMe(new Request("https://x.example/api/me/metaearth/did/didInfo?did=1", { method: "POST", body: "{}" }))).status, 405);
});
test("連測試網：鏈編號 400、ME ID 資料帶區塊高度（連不上就略過）", async (t) => {
  const r = await proxyEvm(post({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }));
  if (r.status === 502) return t.skip("測試網連不上");
  assert.equal((await r.json()).result, "0x190");
  const m = await proxyMe(new Request("https://x.example/api/me/metaearth/did/didInfo?did=1788228745702"));
  assert.equal(m.status, 200);
  assert.equal((await m.json()).info.kycLevel, "KYC_LEVEL_TWO");
  assert.ok(Number(m.headers.get("grpc-metadata-x-cosmos-block-height")) > 5264000);
});
test("測試網掛掉時回 502（前端據此退回快照）", async () => {
  const r = await proxyEvm(post({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), { EVM_RPC: "http://127.0.0.1:9" });
  assert.equal(r.status, 502);
});
test("直連失敗時轉送備援代理（連不上備援就略過）", async (t) => {
  const env = { EVM_RPC: "http://127.0.0.1:9", ME_REST: "http://127.0.0.1:9", FALLBACK_PROXY: "https://succession-registrar-proxy.vercel.app" };
  const r = await proxyEvm(post({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), env);
  if (r.status === 502) return t.skip("備援代理連不上");
  assert.equal(r.headers.get("x-upstream"), "fallback");
  assert.equal((await r.json()).result, "0x190");
  const m = await proxyMe(new Request("https://x.example/api/me/metaearth/did/didInfo?did=1788228745702"), env);
  assert.equal(m.headers.get("x-upstream"), "fallback");
  assert.equal((await m.json()).info.kycLevel, "KYC_LEVEL_TWO");
  assert.ok(Number(m.headers.get("grpc-metadata-x-cosmos-block-height")) > 5264000);
  // 寫入方法在轉送前就擋掉
  assert.equal((await proxyEvm(post({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [] }), env)).status, 403);
});
test("Vercel 代理的 lib/proxy.js 與本檔一致", async () => {
  const { readFile } = await import("node:fs/promises");
  const norm = (s) => s.replace(/\r\n/g, "\n");
  const a = norm(await readFile(new URL("../server/proxy.js", import.meta.url), "utf8"));
  const b = norm(await readFile(new URL("../../proxy-vercel/lib/proxy.js", import.meta.url), "utf8"));
  assert.equal(a, b, "改了 web/server/proxy.js 要複製到 proxy-vercel/lib/proxy.js 並重新部署 Vercel");
});

test("Vercel 的「自己簽一次」複本（try.js、try-derive.js、try-pool.json）與 web/server 一致", async () => {
  const { readFile } = await import("node:fs/promises");
  const norm = (s) => s.replace(/\r\n/g, "\n");
  for (const f of ["try.js", "try-derive.js", "try-estate.js", "try-meid.js", "try-quota.js", "try-pool.json", "try-meid.json"]) {
    const a = norm(await readFile(new URL(`../server/${f}`, import.meta.url), "utf8"));
    const b = norm(await readFile(new URL(`../../proxy-vercel/lib/${f}`, import.meta.url), "utf8"));
    assert.equal(a, b, `改了 web/server/${f} 要複製到 proxy-vercel/lib/${f} 並重新部署 Vercel`);
  }
  const a = norm(await readFile(new URL("../public/self-test-addresses.json", import.meta.url), "utf8"));
  const b = norm(await readFile(new URL("../../proxy-vercel/lib/self-test-addresses.json", import.meta.url), "utf8"));
  assert.equal(a, b, "本站自測位址清單兩份要一致（python web/test/selftest_addrs.py 會一起寫）");
});

test("Cloudflare 的 /api/try/* 在設了 TRY_API 時原樣轉送（只放行五個端點）", async () => {
  const { onRequest } = await import("../functions/api/try/[[path]].js");
  const seen = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    seen.push([String(u), init.method, init.body]);
    return new Response(JSON.stringify({ ok: true, echo: 1 }), { status: 200 });
  };
  try {
    const env = { TRY_API: "https://api.example/" };
    const r = await onRequest({ request: new Request("https://site.example/api/try/start", { method: "POST", body: '{"address":"0x1"}' }), env });
    assert.equal(r.status, 200);
    assert.deepEqual(seen[0], ["https://api.example/api/try/start", "POST", '{"address":"0x1"}']);
    const bad = await onRequest({ request: new Request("https://site.example/api/try/../evm"), env });
    assert.equal(bad.status, 404);
    const nope = await onRequest({ request: new Request("https://site.example/api/try/other"), env });
    assert.equal(nope.status, 404);
    assert.equal(seen.length, 1);
  } finally {
    globalThis.fetch = orig;
  }
});
