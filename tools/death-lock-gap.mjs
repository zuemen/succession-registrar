#!/usr/bin/env node
// 圍爐 Hearthround：找出「死亡錨點已上鏈、但整份遺產金庫還沒鎖」的計畫（2026-11-18 新增，只讀、不需要任何金鑰）。
//
// 為什麼要有：EstateVault.isLocked 只看兩件事——計畫裡記下的 deathVc 仍有效，或模組裡有進行中的案件。
//   CredentialAnchor 只能用 vcHash 查（沒有「依被繼承人查死亡錨點」的索引），所以金庫不會自己發現錨點；
//   死亡錨點上鏈之後、有人送 lockOnDeath（或經辦受理案件）之前，握被繼承人私鑰的人仍可 withdraw。
//   lockOnDeath 任何人都能送、只在錨點有效時成功、沒有副作用，所以用「錨點寫入同一流程立刻送 lockOnDeath」＋本檢查補空窗，
//   不重新部署合約（理由見 docs/死亡錨點鎖定空窗_2026-11-18.md）。
//
// 做法：讀 CredentialAnchor 的 Anchored 事件（kind＝1 死亡），逐一比對金庫每個有效計畫的被繼承人 ME ID 雜湊；
//       錨點仍有效、計畫卻 isLocked＝false → 列為空窗。
// 用法：node tools/death-lock-gap.mjs [--json] [--timeout 秒] [--cache 檔案]    結束碼 0＝沒有空窗、2＝有空窗、1＝讀不到鏈或逾時
//       --timeout：整次掃描的總逾時（預設 120 秒；每個 RPC 另有 20 秒逾時）。逾時會丟出清楚的錯誤（掃到哪個區塊）。
//       --cache：增量掃描。檔案記「已掃到的區塊＋死亡錨點清單」，下次只從快取起點往後掃 eth_getLogs（檔案不存在就從部署區塊掃）。
//       程式內：import { findDeathLockGaps } from "./death-lock-gap.mjs"（tools/healthcheck.mjs、spike/evm/lock-gap.mjs 共用）
// 環境變數：HC_RPC（預設測試網 EVM 裸 IP）

export const DEFAULTS = {
  rpc: "http://118.175.0.249:8545",
  vault: "0x37cac322c2b83e0fc242413e9b54319420294ae4", // EstateVault（docs/架構_2026-11-17.md 2.1）
  anchors: "0x638187cb0a4e43447f646ab693425af7366be9d7", // CredentialAnchor
  anchorsFromBlock: 5282021, // CredentialAnchor 部署區塊（spike/evm/out-testnet-evm-v5b.json「deploy anchors」）
  chunk: 10_000,
  totalTimeoutMs: 120_000,
};
// 選擇器與事件 topic（cast sig／cast sig-event 算出）
const SEL = {
  planCount: "0x382d39bb",
  planInfo: "0xe7226b30",
  isLocked: "0xf6aacfb1",
  identityRegistry: "0x134e18f4",
  identity: "0xf0eb5e54",
  isValid: "0xcbad5044",
};
const TOPIC_ANCHORED = "0x626b2029e0b6bef288e5665e0018f70abf5866dcb60816daf90f40b2cd4046bb"; // Anchored(bytes32,uint8,address,bytes32,bytes32)
const KIND_DEATH = 1;
const ZERO32 = "0x" + "0".repeat(64);

const pad = (hex) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const word = (data, i) => "0x" + data.slice(2 + i * 64, 2 + (i + 1) * 64);
const toAddr = (w) => "0x" + w.slice(-40);

function rpcClient(url, timeoutMs = 20_000) {
  let id = 0;
  return async (method, params = []) => {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json();
    if (j.error || j.result === undefined) throw new Error(j.error?.message || `HTTP ${r.status}`);
    return j.result;
  };
}

/**
 * 回 { head, deaths, plans, gaps }。gaps 每筆：{ planId, owner, ownerDid, vcHash, anchoredBlock, mec }。
 * 只讀；所有參數可省（用 DEFAULTS）。
 */
export async function findDeathLockGaps(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const rpc0 = opts.rpcFn || rpcClient(o.rpc);
  const deadline = Date.now() + o.totalTimeoutMs;
  let stage = "開始";
  const rpc = async (m, p) => {
    if (Date.now() > deadline) throw new Error(`death-lock-gap 掃描超過總逾時 ${Math.round(o.totalTimeoutMs / 1000)} 秒（停在：${stage}）；可加大 --timeout 或用 --cache 增量掃描`);
    return rpc0(m, p);
  };
  const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const head = Number(await rpc("eth_blockNumber"));

  // 1. 所有死亡錨點（subject 不是 indexed，從 data 第 0 個字取）；有快取就從快取的下一個區塊往後掃
  const c = o.cache && o.cache.anchors?.toLowerCase() === o.anchors.toLowerCase() && Number.isInteger(o.cache.scannedTo) ? o.cache : null;
  const deaths = c ? [...(c.deathList || [])] : [];
  const from = c ? c.scannedTo + 1 : o.anchorsFromBlock;
  for (let s = from; s <= head; s += o.chunk) {
    const e = Math.min(head, s + o.chunk - 1);
    stage = `掃死亡錨點 區塊 ${s}–${e}（目標 ${head}）`;
    const logs = await rpc("eth_getLogs", [
      { address: o.anchors, fromBlock: "0x" + s.toString(16), toBlock: "0x" + e.toString(16), topics: [TOPIC_ANCHORED, null, "0x" + pad(KIND_DEATH.toString(16))] },
    ]);
    for (const l of logs) deaths.push({ vcHash: l.topics[1], issuer: toAddr(l.topics[3]), subject: word(l.data, 0), block: Number(l.blockNumber) });
  }
  const bySubject = new Map();
  for (const d of deaths) {
    const k = d.subject.toLowerCase();
    if (!bySubject.has(k)) bySubject.set(k, []);
    bySubject.get(k).push(d);
  }

  // 2. 金庫每個計畫
  stage = "讀金庫計畫";
  const n = Number(await call(o.vault, SEL.planCount));
  const plans = [];
  const gaps = [];
  for (let id = 1; id <= n; id++) {
    stage = `讀金庫計畫 ${id}/${n}`;
    const r = await call(o.vault, SEL.planInfo + pad(id.toString(16)));
    const owner = toAddr(word(r, 0));
    const token = toAddr(word(r, 1));
    let ownerDid = word(r, 2);
    const status = Number(word(r, 3));
    const deathVc = word(r, 5);
    const mec = BigInt(word(r, 6));
    if (ownerDid === ZERO32) {
      const reg = toAddr(await call(token, SEL.identityRegistry));
      ownerDid = await call(reg, SEL.identity + pad(owner));
    }
    const locked = BigInt(await call(o.vault, SEL.isLocked + pad(id.toString(16)))) !== 0n;
    const p = { planId: id, owner, token, ownerDid, status, locked, deathVcRecorded: deathVc !== ZERO32, mec: mec.toString() };
    plans.push(p);
    if (status !== 1 || locked || ownerDid === ZERO32) continue;
    for (const d of bySubject.get(ownerDid.toLowerCase()) || []) {
      const v = await call(o.anchors, SEL.isValid + pad(d.vcHash) + pad("1") + pad(ownerDid));
      if (BigInt(word(v, 0)) !== 0n) {
        gaps.push({ planId: id, owner, ownerDid, vcHash: d.vcHash, anchoredBlock: d.block, mec: mec.toString() });
        break;
      }
    }
  }
  return { head, deaths: deaths.length, plans, gaps, cache: { anchors: o.anchors, scannedTo: head, deathList: deaths }, incrementalFrom: c ? from : null };
}

// 直接執行時印報告
// process.argv[1] 在 node -e／REPL／被打包時可能不存在，先防護再比對
const argv1 = process.argv[1] ?? "";
if (argv1 && (import.meta.url === `file://${argv1.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1:")}` || argv1.endsWith("death-lock-gap.mjs"))) {
  const json = process.argv.includes("--json");
  const arg = (k) => {
    const i = process.argv.indexOf(k);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const { existsSync, readFileSync, writeFileSync } = await import("node:fs");
  try {
    const t = Number(arg("--timeout"));
    const cacheFile = arg("--cache");
    let cache = null;
    if (cacheFile && existsSync(cacheFile)) {
      try {
        cache = JSON.parse(readFileSync(cacheFile, "utf8"));
      } catch {
        console.error(`快取 ${cacheFile} 讀不懂，改從部署區塊全掃`);
      }
    }
    const r = await findDeathLockGaps({ rpc: process.env.HC_RPC || DEFAULTS.rpc, ...(t > 0 ? { totalTimeoutMs: t * 1000 } : {}), cache });
    if (cacheFile) writeFileSync(cacheFile, JSON.stringify(r.cache) + "\n");
    if (r.incrementalFrom != null && !json) console.log(`（增量掃描：從快取區塊 ${r.incrementalFrom} 起）`);
    if (json) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`區塊 ${r.head}；死亡錨點 ${r.deaths} 筆；金庫計畫 ${r.plans.length} 個（鎖定 ${r.plans.filter((p) => p.locked).length}）`);
      if (!r.gaps.length) console.log("沒有空窗：每個「被繼承人已有有效死亡錨點」的計畫都已鎖定。");
      for (const g of r.gaps) console.log(`空窗：計畫 ${g.planId}（設定者 ${g.owner}）死亡錨點 ${g.vcHash}（區塊 ${g.anchoredBlock}）有效但金庫未鎖 → 任何人送 lockOnDeath(${g.planId}, ${g.vcHash})；可用 spike/evm/lock-gap.mjs --keeper`);
    }
    process.exit(r.gaps.length ? 2 : 0);
  } catch (e) {
    console.error("讀不到鏈：", e?.message || e);
    process.exit(1);
  }
}
