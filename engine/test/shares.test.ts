import { test } from "node:test";
import assert from "node:assert/strict";
import { statutoryShares, splitAmount } from "../src/shares.ts";

const none = { spouse: false, descendants: 0, parents: 0, siblings: 0, grandparents: 0 };

test("配偶＋兩名子女：各 1/3（§1144①）", () => {
  const r = statutoryShares({ ...none, spouse: true, descendants: 2 });
  assert.deepEqual(r.shares.map((s) => [s.each.num, s.each.den, s.count]), [[1, 3, 1], [1, 3, 2]]);
});
test("配偶＋父母：配偶 1/2、父母各 1/4（§1144②）", () => {
  const r = statutoryShares({ ...none, spouse: true, parents: 2 });
  assert.deepEqual(r.shares.map((s) => [s.each.num, s.each.den]), [[1, 2], [1, 4]]);
});
test("配偶＋祖父母 3 人：配偶 2/3、其餘各 1/9（§1144③）", () => {
  const r = statutoryShares({ ...none, spouse: true, grandparents: 3 });
  assert.deepEqual(r.shares.map((s) => [s.each.num, s.each.den]), [[2, 3], [1, 9]]);
});
test("只有配偶：全部（§1144④）", () => {
  assert.deepEqual(statutoryShares({ ...none, spouse: true }).shares[0].each, { num: 1, den: 1 });
});
test("無繼承人：回空並提示國庫", () => {
  assert.equal(statutoryShares(none).shares.length, 0);
});
test("不變量：任何組合加總＝1", () => {
  for (const spouse of [true, false]) {
    for (const k of ["descendants", "parents", "siblings", "grandparents"] as const) {
      for (let n = 1; n <= 5; n++) {
        const r = statutoryShares({ ...none, spouse, [k]: n });
        const sum = r.shares.reduce((a, s) => a + (s.each.num / s.each.den) * s.count, 0);
        assert.ok(Math.abs(sum - 1) < 1e-12, `${spouse} ${k} ${n}`);
      }
    }
  }
});
test("分配金額加總等於原額（含餘數）", () => {
  const r = statutoryShares({ ...none, spouse: true, descendants: 2 });
  const parts = splitAmount(1_000_000_001n, r.shares);
  assert.equal(parts.reduce((a, b) => a + b, 0n), 1_000_000_001n);
  assert.equal(parts.length, 3);
});
