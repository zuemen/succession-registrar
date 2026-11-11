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
test("擋批次、非 JSON、GET、過大請求", async () => {
  assert.equal((await proxyEvm(post([{ method: "eth_chainId" }]))).status, 400);
  assert.equal((await proxyEvm(post("not json"))).status, 400);
  assert.equal((await proxyEvm(new Request("https://x.example/api/evm"))).status, 405);
  assert.equal((await proxyEvm(post({ method: "eth_call", params: ["x".repeat(5000)] }))).status, 413);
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
