import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyBridgeReceivers, applyAiNote } from "../src/evidence.ts";
import type { Item } from "../src/evidence.ts";

test("有往返才標疑似本人", () => {
  const r = classifyBridgeReceivers(
    ["me1dad"],
    [
      { sender: "me1dad", receiver: "0xAAA", amount: "1", txhash: "t1" },
      { sender: "me1dad", receiver: "0xBBB", amount: "1", txhash: "t2" },
    ],
    [{ receiver: "me1dad", fromExternal: "0xaaa", txhash: "t3" }],
  );
  assert.deepEqual(r.map((x) => [x.receiver, x.selfLikely]), [["0xaaa", true], ["0xbbb", false]]);
});

test("AI 不能把強度往上調", () => {
  const item: Item = { layer: "L2", chain: "BSC", address: "0x1", asset: "USDT", amount: "1", strength: "推得", why: "橋轉出" };
  assert.equal(applyAiNote(item, "確定", "看起來是本人").strength, "推得");
  assert.equal(applyAiNote(item, "未知", "像付款對象").strength, "未知");
});
