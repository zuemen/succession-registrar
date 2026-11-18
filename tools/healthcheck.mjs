#!/usr/bin/env node
// 圍爐 Hearthround 正式站健康檢查（2026-11-18 穩定度檢查新增）。只讀：不送交易、不讀金鑰、不讀 .secrets。
//
// 檢查：首頁 200＋主程式檔可下載｜/api/try/info 開放中、體驗池剩幾件｜/api/try/stats、meid-stats 讀得到（花多久）｜
//       me-consent 已設定｜經網站讀鏈：區塊有在前進、最新區塊時間不太舊｜各拋棄鑰（伺服器出資／經辦／覆核、ME 錢包體驗開案人）餘額高於門檻｜
//       金庫「有死亡錨點但未鎖」的計畫（11/18 新增，tools/death-lock-gap.mjs）。
// 用法：node tools/healthcheck.mjs                 印白話報告；結束碼 0＝正常、1＝有警告、2＝有故障
//       node tools/healthcheck.mjs --notify        有警告或故障時推一則到手機（ntfy：環境變數 NTFY_TOPIC 或 ~/.ntfy_topic；沒設就不推）
//                                                 同樣狀態 6 小時內不重複推；恢復正常推一次「已恢復」。狀態記在 ~/.hearthround-health.json
//       node tools/healthcheck.mjs --json          輸出 JSON（給其他程式用）
// 環境變數（都可不設）：HC_SITE（預設正式站）、HC_RPC、HC_REST（餘額直接問節點；預設測試網裸 IP）
// 排程（Windows，不跳視窗）：見 tools/install_healthcheck.ps1 開頭說明（本人自己執行，程式不會自己建排程）。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { findDeathLockGaps } from "./death-lock-gap.mjs";

const SITE = (process.env.HC_SITE || "https://succession-registrar.pages.dev").replace(/\/$/, "");
const RPC = process.env.HC_RPC || "http://118.175.0.249:8545";
const REST = process.env.HC_REST || "http://118.175.0.249:1317";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) hearthround-healthcheck"; // Cloudflare 會擋 Python／空白 UA（error 1010）
const MEC = 1e16; // ME EVM：1 MEC＝1e16 wei
const UMEC = 1e8; // ME 鏈本體：1 MEC＝1e8 umec
// 只有公開位址（見 docs/架構_2026-11-17.md 2.1／2.2）
const KEYS = [
  { name: "伺服器出資鑰 tryRelay（開案、faucet 每次 0.0005 MEC）", addr: "0xA9e655F12EB14bF3c116DE05cec04c1E13280399", fail: 0.02, warn: 0.12 },
  { name: "體驗經辦 tryOp（不夠會由出資鑰自動補）", addr: "0x83D99Ed1CBD5522FCB7692210ed20A2c98AFD745", fail: 0, warn: 0.002 },
  { name: "體驗覆核 tryAp（不夠會由出資鑰自動補）", addr: "0xeB3732337A290f8dF8Bf63BF2BDaC41CF30A7f2B", fail: 0, warn: 0.002 },
];
const ME_OPENER = { name: "ME 錢包體驗開案人", addr: "me1wx9r2gz03wtwkjcxwqap7zm50s5gfxtpvdk4c7", fail: 0.02, warn: 0.06 };
const POOL_WARN = 15;
const NOTIFY = process.argv.includes("--notify");
const JSON_OUT = process.argv.includes("--json");

const rows = []; // {level: ok|warn|fail, item, detail}
const add = (level, item, detail) => rows.push({ level, item, detail });

async function get(url, init = {}, ms = 30_000) {
  const t0 = Date.now();
  const r = await fetch(url, { ...init, headers: { "user-agent": UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(ms) });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON */
  }
  return { status: r.status, text, json, sec: (Date.now() - t0) / 1000, headers: r.headers };
}
const rpc = async (base, method, params = []) => {
  const r = await get(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }, 20_000);
  if (!r.json || r.json.error || r.json.result === undefined) throw new Error(r.json?.error?.message || `HTTP ${r.status}`);
  return r.json.result;
};
const why = (e) => (e?.name === "TimeoutError" ? "逾時" : String(e?.message || e).slice(0, 120));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function checkHome() {
  try {
    const r = await get(`${SITE}/`);
    const js = r.text.match(/\/assets\/[^"']+\.js/)?.[0];
    if (r.status !== 200 || !js) return add("fail", "首頁", `HTTP ${r.status}${js ? "" : "，找不到主程式檔"}`);
    const a = await get(`${SITE}${js}`);
    if (a.status !== 200 || a.text.length < 10_000) return add("fail", "首頁主程式檔", `${js} HTTP ${a.status}`);
    add("ok", "首頁", `200（${r.sec.toFixed(1)} 秒），主程式 ${js.split("/").pop()} 可下載`);
  } catch (e) {
    add("fail", "首頁", `打不開：${why(e)}`);
  }
}

async function checkInfo() {
  try {
    const r = await get(`${SITE}/api/try/info`, {}, 45_000);
    const j = r.json;
    if (!j?.ok) return add("fail", "自己簽一次（info）", `HTTP ${r.status}：${j?.error || r.text.slice(0, 80)}`);
    const reason = { pool: "體驗案件用完", daily: "24 小時額度已滿", balance: "出資餘額不足" }[j.closed] || "";
    if (!j.open) add(j.closed === "daily" ? "warn" : "fail", "自己簽一次", `目前關閉${reason ? `（${reason}）` : ""}`);
    else add("ok", "自己簽一次", `開放中；24 小時內已用 ${j.usedToday}／${j.dailyLimit}（${r.sec.toFixed(1)} 秒）`);
    if (j.poolLeft === null || j.poolLeft === undefined) add("warn", "體驗池", "剩餘件數讀不到");
    else if (j.poolLeft === 0) add("fail", "體驗池", `0／${j.poolSize} 件——要補：cd spike/evm && node make-try-pool.mjs <新總數>，再重新部署`);
    else if (j.poolLeft < POOL_WARN) add("warn", "體驗池", `剩 ${j.poolLeft}／${j.poolSize} 件（低於 ${POOL_WARN}），建議補池`);
    else add("ok", "體驗池", `剩 ${j.poolLeft}／${j.poolSize} 件`);
    return j;
  } catch (e) {
    add("fail", "自己簽一次（info）", `沒有回應：${why(e)}`);
  }
}

async function checkStats(path, label) {
  try {
    const r = await get(`${SITE}/api/try/${path}`, {}, 60_000);
    if (!r.json?.ok) return add("fail", label, `HTTP ${r.status}：${r.json?.error || r.text.slice(0, 80)}`);
    const extra = path === "stats" ? `外部真簽 ${r.json.signatures} 次／${r.json.addresses} 位址` : `ME ID ${r.json.meIds} 個`;
    // 前端等 30 秒；超過 20 秒先警告
    add(r.sec > 20 ? "warn" : "ok", label, `${extra}（${r.sec.toFixed(1)} 秒${r.sec > 20 ? "，偏慢：前端 30 秒逾時" : ""}）`);
  } catch (e) {
    add("fail", label, `沒有回應：${why(e)}`);
  }
}

async function checkMeConsent() {
  try {
    const r = await get(`${SITE}/api/try/me-consent?status=1`);
    if (r.json?.ok && r.json.configured) add("ok", "ME 錢包體驗", "已開放");
    else add("warn", "ME 錢包體驗", `未開放或讀不到（HTTP ${r.status}）`);
  } catch (e) {
    add("warn", "ME 錢包體驗", `沒有回應：${why(e)}`);
  }
}

async function checkChain() {
  try {
    const a = BigInt(await rpc(`${SITE}/api/evm`, "eth_blockNumber"));
    await sleep(12_000);
    const b = BigInt(await rpc(`${SITE}/api/evm`, "eth_blockNumber"));
    const blk = await rpc(`${SITE}/api/evm`, "eth_getBlockByNumber", ["latest", false]);
    const age = Math.round(Date.now() / 1000 - Number(BigInt(blk.timestamp)));
    if (b <= a) add("fail", "測試網出塊（經網站讀鏈）", `12 秒內區塊沒前進（${a}）`);
    else if (age > 180) add("fail", "測試網出塊（經網站讀鏈）", `最新區塊 ${b} 已是 ${age} 秒前`);
    else add("ok", "測試網出塊（經網站讀鏈）", `區塊 ${a} → ${b}（12 秒），最新區塊 ${age} 秒前`);
  } catch (e) {
    add("fail", "測試網讀鏈（經網站）", `讀不到：${why(e)}——各頁會退回快照`);
  }
}

async function checkBalances() {
  for (const k of KEYS) {
    try {
      const v = Number(BigInt(await rpc(RPC, "eth_getBalance", [k.addr, "latest"]))) / MEC;
      const lv = v < k.fail ? "fail" : v < k.warn ? "warn" : "ok";
      add(lv, k.name, `${v.toFixed(4)} MEC${lv === "ok" ? "" : `（門檻 ${lv === "fail" ? k.fail : k.warn}）——從 deployer 補`}`);
    } catch (e) {
      add("warn", k.name, `餘額讀不到：${why(e)}`);
    }
  }
  try {
    const r = await get(`${REST}/cosmos/bank/v1beta1/balances/${ME_OPENER.addr}`, {}, 20_000);
    const amt = Number(r.json?.balances?.find((x) => x.denom === "umec")?.amount ?? 0) / UMEC;
    const lv = amt < ME_OPENER.fail ? "fail" : amt < ME_OPENER.warn ? "warn" : "ok";
    add(lv, ME_OPENER.name, `${amt.toFixed(4)} MEC${lv === "ok" ? "" : "——從 ME 部署者 me1hswc… 補"}`);
  } catch (e) {
    add("warn", ME_OPENER.name, `餘額讀不到：${why(e)}`);
  }
}

// 11/18 新增：死亡錨點已上鏈、金庫卻還沒鎖（握私鑰的人此刻還能撤回）→ 故障。直接問節點，不經網站。
async function checkDeathLockGap() {
  try {
    const r = await findDeathLockGaps({ rpc: RPC });
    if (r.gaps.length) add("fail", "金庫死亡鎖定空窗", `${r.gaps.length} 個計畫有有效死亡錨點但未鎖（計畫 ${r.gaps.map((g) => g.planId).join("、")}）——跑 cd spike/evm && node lock-gap.mjs --keeper`);
    else add("ok", "金庫死亡鎖定空窗", `0（死亡錨點 ${r.deaths} 筆、金庫計畫 ${r.plans.length} 個）`);
  } catch (e) {
    add("warn", "金庫死亡鎖定空窗", `讀不到：${why(e)}`);
  }
}

async function notify(level, text) {
  const topic = process.env.NTFY_TOPIC || (existsSync(join(homedir(), ".ntfy_topic")) ? readFileSync(join(homedir(), ".ntfy_topic"), "utf8").trim() : "");
  if (!topic) return false;
  const title = level === "ok" ? "圍爐網站已恢復" : level === "fail" ? "圍爐網站故障" : "圍爐網站警告";
  try {
    const r = await fetch(`https://ntfy.sh/${topic}`, {
      method: "POST",
      body: text.slice(0, 300),
      headers: { Title: "=?UTF-8?B?" + Buffer.from(title).toString("base64") + "?=", Click: SITE, Tags: level === "ok" ? "white_check_mark" : "warning", Priority: level === "fail" ? "high" : "default" },
      signal: AbortSignal.timeout(15_000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const t0 = Date.now();
await Promise.all([checkHome(), checkInfo(), checkStats("stats", "外部真簽計數（stats）"), checkStats("meid-stats", "ME ID 計數（meid-stats）"), checkMeConsent(), checkChain(), checkBalances(), checkDeathLockGap()]);
const worst = rows.some((r) => r.level === "fail") ? "fail" : rows.some((r) => r.level === "warn") ? "warn" : "ok";
const order = { fail: 0, warn: 1, ok: 2 };
rows.sort((a, b) => order[a.level] - order[b.level]);
const mark = { ok: "正常", warn: "警告", fail: "故障" };
const when = new Date(Date.now() + 8 * 3600_000).toISOString().replace("T", " ").slice(0, 16);

if (JSON_OUT) console.log(JSON.stringify({ at: when, site: SITE, status: worst, rows }, null, 1));
else {
  console.log(`圍爐 Hearthround 健康檢查（${when} 台灣時間，${SITE}，${((Date.now() - t0) / 1000).toFixed(0)} 秒）`);
  console.log(`總結：${mark[worst]}\n`);
  for (const r of rows) console.log(`[${mark[r.level]}] ${r.item}：${r.detail}`);
}

if (NOTIFY) {
  const f = join(homedir(), ".hearthround-health.json");
  let prev = { status: "ok", at: 0 };
  try {
    prev = JSON.parse(readFileSync(f, "utf8"));
  } catch {
    /* 第一次 */
  }
  const bad = rows.filter((r) => r.level !== "ok").map((r) => `${r.item}：${r.detail}`);
  let send = false;
  if (worst !== "ok" && (worst !== prev.status || Date.now() - (prev.notifiedAt || 0) > 6 * 3600_000)) send = true;
  if (worst === "ok" && prev.status !== "ok") send = true;
  let notifiedAt = prev.notifiedAt || 0;
  if (send && (await notify(worst, worst === "ok" ? "所有檢查項目恢復正常。" : bad.slice(0, 4).join("\n")))) notifiedAt = Date.now();
  writeFileSync(f, JSON.stringify({ status: worst, at: Date.now(), notifiedAt }) + "\n");
}
process.exit(worst === "fail" ? 2 : worst === "warn" ? 1 : 0);
