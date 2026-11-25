// 「處理中…（N 秒）」的計時（純函式，web/test/elapsed-timer.test.mjs 檢查）。
// 2026-11-25 修：每次開始都先歸零。原本只在整秒才更新，按「用錢包簽名」的第一秒會沿用上一階段（開案）的秒數。
export function startElapsedTimer(
  set: (seconds: number) => void,
  now: () => number = () => Date.now(),
  every: (fn: () => void, ms: number) => unknown = (fn, ms) => setInterval(fn, ms),
): unknown {
  const t0 = now();
  set(0);
  return every(() => set(Math.round((now() - t0) / 1000)), 1000);
}
