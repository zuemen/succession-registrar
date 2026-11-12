import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256Hex } from "../src/keccak.ts";

// 標準向量（以太坊 Keccak-256）；135／136／200 bytes 跨 rate 邊界的值另用 @noble/hashes keccak_256 交叉核對過
test("Keccak-256：空字串與 abc 標準向量", () => {
  assert.equal(keccak256Hex(new Uint8Array()), "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
  assert.equal(keccak256Hex(Buffer.from("abc")), "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
});

test("Keccak-256：跨 rate（136 bytes）邊界與多區塊", () => {
  assert.equal(keccak256Hex(Buffer.alloc(135, 0x61)), "34367dc248bbd832f4e3e69dfaac2f92638bd0bbd18f2912ba4ef454919cf446");
  assert.equal(keccak256Hex(Buffer.alloc(136, 0x61)), "a6c4d403279fe3e0af03729caada8374b5ca54d8065329a3ebcaeb4b60aa386e");
  assert.equal(keccak256Hex(Buffer.alloc(200, 0x61)), "96ea54061def936c4be90b518992fdc6f12f535068a256229aca54267b4d084d");
});
