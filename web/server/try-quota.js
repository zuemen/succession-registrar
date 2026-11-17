// 圍爐 Hearthround 體驗端點的「每日額度」：用鏈上事件數當上限（跨執行個體有效，不需要 KV、不需要新服務或新 secret）。
// （web/server 與 proxy-vercel/lib 兩份複本要一致）
//
// 為什麼：Vercel 的每個執行個體記憶體各自獨立，原本「沒有 KV 就用記憶體計數」只在單機準確，冷啟動或同時多個執行個體時額度會被放大。
// 做法：每種體驗動作都會在鏈上留下一個只有我們伺服器會產生的事件，數「最近 24 小時」的事件數就是已用量：
//   自己簽一次（start）   → 過戶模組 PlanSubmitted，案號屬於體驗案件池
//   用你的 ME ID 參加（寫入）→ 正式身分註冊表 MeDidInfoRelayed，relayer＝tryRelay；同一個 ME ID 24 小時內寫過＝不再寫
//   真 ME ID 案件（meid-case）→ 過戶模組 PlanSubmitted，案號屬於真 ME ID 案件池
//   領示範資產（faucet）  → 體驗用 dART 的 Transfer(from=0)（每次領鑄 1 枚）
// 已用量＝max(鏈上 24 小時事件數, 本執行個體記憶體的當日計數)。記憶體只補「已送出但還沒上鏈」那幾秒的空窗。
// 「24 小時」用區塊數換算：ME 測試網約 4.9 秒一塊（實測），每次以最新區塊與 2,000 塊前的時間差估算，eth_getLogs 每段 ≤ 9,999 塊（節點上限 10,000）。

export const LOG_SPAN = 9_999;
export const WINDOW_SEC = 86_400;
const SAMPLE = 2_000n;

export const QUOTA_EVENTS = {
  PlanSubmitted: { type: "event", name: "PlanSubmitted", inputs: [{ name: "caseId", type: "uint256", indexed: true }, { name: "heirshipVc", type: "bytes32", indexed: false }, { name: "heirs", type: "uint256", indexed: false }] },
  MeDidInfoRelayed: {
    type: "event", name: "MeDidInfoRelayed",
    inputs: [
      { name: "did", type: "bytes32", indexed: true }, { name: "kycLevel", type: "uint8", indexed: false }, { name: "active", type: "bool", indexed: false },
      { name: "subAccount", type: "address", indexed: true }, { name: "mainAccount", type: "address", indexed: false }, { name: "mainKeyType", type: "uint8", indexed: false },
      { name: "wallet", type: "address", indexed: true }, { name: "walletSource", type: "uint8", indexed: false }, { name: "meHeight", type: "uint64", indexed: false },
      { name: "relayer", type: "address", indexed: false },
    ],
  },
  Transfer721: { type: "event", name: "Transfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "id", type: "uint256", indexed: true }] },
};

// 每塊秒數的估計值，同一個執行個體 10 分鐘內沿用（出塊速度不會短時間大變）
let pace = null;
/** 最近 windowSec 秒的區塊範圍 [from, latest]（用 2,000 塊前的時間差估每塊秒數，多算 5% 保守） */
export async function windowRange(pub, windowSec = WINDOW_SEC, latestIn) {
  const latest = latestIn ?? (await pub.getBlockNumber());
  let perBlock = pace && Date.now() - pace.at < 600_000 ? pace.v : null;
  if (perBlock === null) {
    const back = latest > SAMPLE ? SAMPLE : latest;
    const [a, b] = await Promise.all([pub.getBlock({ blockNumber: latest }), pub.getBlock({ blockNumber: latest - back })]);
    const dt = Number(a.timestamp - b.timestamp);
    perBlock = dt > 0 && back > 0n ? dt / Number(back) : 5;
    pace = { at: Date.now(), v: perBlock };
  }
  const n = BigInt(Math.ceil((windowSec / perBlock) * 1.05));
  return { from: latest > n ? latest - n : 0n, to: latest, perBlock };
}

/** 分段 eth_getLogs（每段 ≤ LOG_SPAN 塊） */
export async function logsIn(pub, { address, event, args }, from, to) {
  const out = [];
  for (let s = from; s <= to; s += BigInt(LOG_SPAN) + 1n) {
    const e = s + BigInt(LOG_SPAN) > to ? to : s + BigInt(LOG_SPAN);
    out.push(...(await pub.getLogs({ address, event, args, fromBlock: s, toBlock: e })));
  }
  return out;
}

// 快取鍵含「最新區塊」：同一塊內重複查才用快取；有新區塊（含我們自己剛送的交易）就重讀，不會讀到舊數字
const cache = new Map();
async function cached(key, fn) {
  if (cache.has(key)) return cache.get(key);
  const v = await fn();
  if (cache.size > 200) cache.clear();
  cache.set(key, v);
  return v;
}
export const clearQuotaCache = () => {
  cache.clear();
  pace = null;
};

/**
 * 讀最近 24 小時的鏈上用量。kind：
 *   "start"     {module, caseIds}
 *   "meid"      {registry, relayer, didHash?} → { used, didUsed }
 *   "meidCase"  {module, caseIds}
 *   "faucet"    {dart}
 */
export async function chainUsed(pub, kind, o) {
  const latest = await pub.getBlockNumber();
  return cached(`${kind}:${latest}:${JSON.stringify(o)}`, async () => {
    const { from, to } = await windowRange(pub, WINDOW_SEC, latest);
    if (kind === "start" || kind === "meidCase") {
      const ids = new Set(o.caseIds.map(String));
      const logs = await logsIn(pub, { address: o.module, event: QUOTA_EVENTS.PlanSubmitted }, from, to);
      return { used: logs.filter((l) => ids.has(String(l.args.caseId))).length, from, to };
    }
    if (kind === "meid") {
      const logs = (await logsIn(pub, { address: o.registry, event: QUOTA_EVENTS.MeDidInfoRelayed }, from, to)).filter(
        (l) => String(l.args.relayer).toLowerCase() === String(o.relayer).toLowerCase(),
      );
      const didUsed = o.didHash ? logs.some((l) => String(l.args.did).toLowerCase() === String(o.didHash).toLowerCase()) : false;
      return { used: logs.length, didUsed, from, to };
    }
    if (kind === "faucet") {
      const logs = await logsIn(pub, { address: o.dart, event: QUOTA_EVENTS.Transfer721, args: { from: "0x0000000000000000000000000000000000000000" } }, from, to);
      return { used: logs.length, from, to };
    }
    throw new Error(`未知的額度種類 ${kind}`);
  });
}

/**
 * 已用量＝max(鏈上 24 小時, 記憶體當日)。讀不到鏈時退回記憶體計數並標 source="memory"（不因為讀鏈失敗就把體驗關掉）。
 * deps：{ pub, store, key }
 */
export async function usedOf({ pub, store, key }, kind, o) {
  const mem = Number((await store.get(key)) ?? 0);
  try {
    const c = await chainUsed(pub, kind, o);
    return { used: Math.max(mem, c.used), chain: c.used, mem, didUsed: !!c.didUsed, source: "chain" };
  } catch {
    return { used: mem, chain: null, mem, didUsed: false, source: "memory" };
  }
}
