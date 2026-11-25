// 「處理中…（N 秒）」計時：每個階段開始都歸零（2026-11-25 修；不連網）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startElapsedTimer } from "../src/elapsedTimer.ts";

test("按簽名時計時歸零：第二階段不沿用開案階段的秒數，Try.tsx 用的是這支計時", () => {
  let clock = 1_000_000;
  let shown = -1;
  let tick = () => {};
  const run = () => startElapsedTimer((s) => (shown = s), () => clock, (fn) => ((tick = fn), 1));
  run(); // 開案階段
  assert.equal(shown, 0);
  clock += 14_000;
  tick();
  assert.equal(shown, 14);
  run(); // 簽名階段：一開始就要是 0，不是 14
  assert.equal(shown, 0);
  clock += 2_000;
  tick();
  assert.equal(shown, 2);
  const src = readFileSync(new URL("../src/Try.tsx", import.meta.url), "utf8");
  assert.match(src, /startElapsedTimer\(setElapsed\)/);
});
