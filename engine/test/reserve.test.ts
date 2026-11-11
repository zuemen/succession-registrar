import { test } from "node:test";
import assert from "node:assert/strict";
import { sharesByRelation, checkReserve } from "../src/shares.ts";

test("關係清單算應繼分：配偶＋兩名子女各 1/3", () => {
  assert.deepEqual(sharesByRelation(["spouse", "descendant", "descendant"]), [
    { num: 1, den: 3 }, { num: 1, den: 3 }, { num: 1, den: 3 },
  ]);
});
test("特留分：子女應繼分 1/3 → 特留分 1/6，低於 1667 萬分比被擋（§1223）", () => {
  const rel = ["spouse", "descendant", "descendant"] as const;
  assert.deepEqual(checkReserve([...rel], [3334, 3333, 3333], false), []);
  assert.deepEqual(checkReserve([...rel], [6000, 2400, 1600], false), [{ index: 2, need: 1667, got: 1600 }]);
});
test("新 §1223 施行後兄弟姊妹沒有特留分", () => {
  assert.equal(checkReserve(["sibling", "other"], [0, 10_000], false).length, 1);
  assert.equal(checkReserve(["sibling", "other"], [0, 10_000], true).length, 0);
});
