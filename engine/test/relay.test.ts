import { test } from "node:test";
import assert from "node:assert/strict";
import { bech32Decode, meToEvm, toRelayArgs } from "../src/relay.ts";
import { didRef } from "../src/succession.ts";

// 測試網樣本 DID 1788228745701 的子帳戶（2026-11-11 REST 實測回傳）；04 深化 1.3 已核對它的 ethsecp256k1 公鑰位址是 0x277c…a9b4
const SUB = "me1ya7xmdc765w9nwaqw3fvmr2tn73xh2d5f3vyrc";

test("bech32：ME 子帳戶解碼成 20 bytes EVM 位址", () => {
  const evm = meToEvm(SUB);
  assert.match(evm, /^0x[0-9a-f]{40}$/);
  assert.ok(evm.startsWith("0x277c") && evm.endsWith("a9b4"));
});

test("bech32：檢查碼錯一個字就拒絕", () => {
  const bad = SUB.slice(0, -1) + (SUB.endsWith("c") ? "q" : "c");
  assert.throws(() => bech32Decode(bad), /檢查碼/);
  assert.throws(() => meToEvm("cosmos1ya7xmdc765w9nwaqw3fvmr2tn73xh2d5f3vyrc"));
});

test("DidInfo → 中繼參數：等級、狀態、子帳戶、高度都照鏈上", () => {
  const a = toRelayArgs({ did: "1788228745701", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: SUB, regionId: "chn" }, 5263237);
  assert.equal(a.kycLevel, 2);
  assert.equal(a.active, true);
  assert.equal(a.subAccount, meToEvm(SUB));
  assert.equal(a.meHeight, 5263237);
  assert.equal(a.didHash, didRef("did:me:1788228745701"));
});

test("KYC 一級、沒有子帳戶 → 等級 1、零位址（沒有可收股的錢包）", () => {
  const a = toRelayArgs({ did: "1", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_ONE", sub_account: "" }, 10);
  assert.equal(a.kycLevel, 1);
  assert.equal(a.subAccount, "0x" + "0".repeat(40));
});

test("DID 不是 ACTIVE → 等級寫 0；沒有高度 → 拒絕", () => {
  assert.equal(toRelayArgs({ did: "1", status: "DID_STATUS_REVOKED", kycLevel: "KYC_LEVEL_TWO", sub_account: "" }, 10).kycLevel, 0);
  assert.throws(() => toRelayArgs({ did: "1", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: "" }, NaN), /高度/);
});
