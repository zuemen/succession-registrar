// 圍爐 Hearthround「自己簽一次（真交易）」伺服器端（Cloudflare Pages Functions：functions/api/try/[[path]].js；本機測試直接匯入）。
//
// 流程：評審用自己的瀏覽器錢包（或一次性測試錢包）只做「鏈下簽 EIP-712」，交易全部由伺服器的拋棄式測試鑰代送。
//   POST /api/try/start {address, chainId?}
//     → 在「示範身分註冊表」（manualIdentityAllowed，不是正式註冊表）把 address 登記成第 3 位繼承人的模擬 ME ID（KYC 2，模擬）
//     → 取一件事先備好的體驗案件（make-try-pool.mjs 備到「已受理」），送件（繼承人 3 位、第 3 位的錢包＝address）、補完稅、
//       提分割案 [1,1,1]、代送前兩位（伺服器推導的拋棄鑰）的 EIP-712 簽章、覆核登記公同共有 → 停在 2/3
//     → 回案號與要簽的 EIP-712 typed data（eth_signTypedData_v4 用）
//   POST /api/try/sign {caseId, signature}
//     → 用鏈上案件內容重算 typed data、還原簽名人，必須＝案件登記的第 3 位繼承人錢包，且示範註冊表裡這個錢包對應同一個 ME ID
//     → 中繼代送 submitConsent（3/3）→ 覆核 executePartition → 回交易雜湊與 address 鏈上持股
//   GET  /api/try/info → 鏈參數、代幣、今日剩餘額度（不回任何金鑰）
//   POST /api/try/faucet {address, chainId?} → W-D 生前設定頁：鑄示範 dUSD＋1 枚 dART 給 address、代付 0.0005 MEC gas（見 try-estate.js；每位址 1 次由鏈上保證）
//   POST /api/try/meid、meid-case、meid-sign，GET /api/try/meid-stats → M1／M2「用你的 ME ID 參加」與 ME ID 參與計數（見 try-meid.js；正式身分註冊表）
//   GET  /api/try/stats → 外部錢包真簽次數／不同位址數（從鏈上 ConsentGiven 事件數，排除伺服器自己的拋棄鑰與本站自測錢包 self-test-addresses.json；讀不到鏈就回錯誤，不給假數字）
//
// 防濫用：同一位址只能體驗 1 件（鏈上判斷：示範註冊表已登記＝用過）；全站 24 小時上限 TRY_DAILY_LIMIT（預設 20，11/18 由 50 調降；用量＝鏈上 24 小時事件數，
//   跨執行個體有效，見 try-quota.js；讀不到鏈才退回記憶體計數）；
//   中繼（出資）鑰餘額低於 TRY_MIN_BALANCE_WEI 就拒絕並回「今日額度用完」；只接受 chain 400；每個請求有總時限；同一個執行個體一次只處理一件。
// 金鑰：TRY_RELAY_KEY（中繼／出資，也是示範註冊表的登記員與 KYC 模擬發證者）、TRY_OP_KEY（經辦）、TRY_AP_KEY（覆核）、TRY_HEIR_SEED（推導前兩位繼承人）
//   都是 Cloudflare secret（本機用 .dev.vars），不寫進程式碼與紀錄；回應與錯誤訊息都不含金鑰。
import { createPublicClient, createWalletClient, http, defineChain, getAddress, isAddress, hashTypedData, recoverTypedDataAddress, BaseError, ContractFunctionRevertedError, TransactionReceiptNotFoundError } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { tryKey, planHashOf, CONSENT_TYPES, consentDomain, walletTypedData, TRY_CHAIN_ID, TRY_BPS } from "./try-derive.js";
import { faucetTry } from "./try-estate.js";
import { meidTry, meidCaseStart, meidCaseSign, meidStats } from "./try-meid.js";
import { usedOf, scanLogs } from "./try-quota.js";

const ZERO32 = "0x" + "0".repeat(64);
const MEC = 10n ** 16n; // ME EVM：1 MEC = 1e16 wei（實測）
const GRAN = 10n ** 10n; // ME 鏈上轉帳最小單位 1e10 wei
const GAS = { registerIdentity: 150_000n, setClaim: 120_000n, submitPlan: 500_000n, attachTaxClearance: 160_000n, proposePartition: 300_000n, submitConsent: 180_000n, holdInCommon: 400_000n, executePartition: 700_000n, transfer: 21_000n };

const json = (status, body) =>
  new Response(JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export class TryError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// ---------------- 每日額度（有 KV 綁定用 KV；沒有就用執行個體記憶體，只在單機準確） ----------------
const mem = new Map();
export function makeStore(env) {
  const kv = env.TRY_KV;
  if (kv && typeof kv.get === "function") {
    return { get: async (k) => (await kv.get(k)) ?? null, put: (k, v) => kv.put(k, String(v), { expirationTtl: 3 * 86400 }), kind: "kv" };
  }
  return { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, String(v)), kind: "memory" };
}
export const dayKey = (now = Date.now()) => "day:" + new Date(now + 8 * 3600_000).toISOString().slice(0, 10); // 台灣日期

// ---------------- 同一個執行個體一次只處理一件（避免同一把鑰 nonce 打架） ----------------
let chainTail = Promise.resolve();
function serial(fn) {
  const run = chainTail.then(fn, fn);
  chainTail = run.catch(() => {});
  return run;
}

/** 讀設定與金鑰；缺任何一項就丟 503（不說缺哪個值，只說缺哪個名稱） */
export function loadConfig(env, pool) {
  const need = ["TRY_RELAY_KEY", "TRY_OP_KEY", "TRY_AP_KEY", "TRY_HEIR_SEED"];
  const miss = need.filter((k) => !/^0x[0-9a-fA-F]{64}$/.test(env[k] ?? ""));
  if (miss.length) throw new TryError(503, "NOT_CONFIGURED", `伺服器還沒設定體驗用金鑰（${miss.join("、")}），這個功能暫時關閉。`);
  if (!pool?.cases?.length) throw new TryError(503, "NO_POOL", "伺服器沒有體驗案件清單，這個功能暫時關閉。");
  const relay = privateKeyToAccount(env.TRY_RELAY_KEY);
  const op = privateKeyToAccount(env.TRY_OP_KEY);
  const ap = privateKeyToAccount(env.TRY_AP_KEY);
  const same = (a, b) => a.toLowerCase() === String(b).toLowerCase();
  if (!same(relay.address, pool.relay) || !same(op.address, pool.operator) || !same(ap.address, pool.approver)) {
    throw new TryError(503, "KEY_MISMATCH", "伺服器金鑰和體驗案件清單對不上，這個功能暫時關閉。");
  }
  const rpc = env.TRY_RPC || env.EVM_RPC || "http://118.175.0.249:8545";
  const headers = env.TRY_RPC_TOKEN ? { "x-relay-token": env.TRY_RPC_TOKEN } : undefined;
  return {
    relay, op, ap, seed: env.TRY_HEIR_SEED, rpc, headers,
    dailyLimit: Number(env.TRY_DAILY_LIMIT || 20), // 11/18：50→20，用新位址連刷時池子至少撐 2 天以上，留時間補池
    faucetDaily: Number(env.TRY_FAUCET_DAILY || 40), // 11/18：100→40（每份真的轉出 0.0005 MEC；評審用不到這麼多）
    minRelay: BigInt(env.TRY_MIN_BALANCE_WEI || MEC / 100n),
    faucetFloor: BigInt(env.TRY_FAUCET_FLOOR_WEI || MEC / 10n), // 出資鑰低於 0.1 MEC 就停 faucet，保留給開案（開案幾乎不花 MEC）
    deadlineMs: Number(env.TRY_DEADLINE_MS || 45_000),
    meRest: env.ME_REST || "http://118.175.0.249:1317",
    meidDaily: Number(env.TRY_MEID_DAILY || 100),
    meidCaseDaily: Number(env.TRY_MEID_CASE_DAILY || 20),
  };
}

function clients(cfg) {
  const chain = defineChain({ id: TRY_CHAIN_ID, name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [cfg.rpc] } } });
  const transport = http(cfg.rpc, { timeout: 15_000, retryCount: 1, fetchOptions: cfg.headers ? { headers: cfg.headers } : undefined });
  const pub = createPublicClient({ chain, transport });
  const wal = (account) => createWalletClient({ account, chain, transport });
  return { pub, wal, chain };
}

const revertName = (e) => {
  const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  return rev?.data?.errorName ?? null;
};

/**
 * 同一把鑰連續送多筆（nonce 依序遞增，不等上一筆上鏈；同一個送件人的交易依 nonce 排序執行），
 * 不同送件人之間如有先後依賴，呼叫端要分批並等上一批的收據。
 */
async function broadcast(ctx, account, calls) {
  const { pub, wal } = ctx;
  const gasPrice = await ctx.gasPrice();
  return sendSeq(
    () => pub.getTransactionCount({ address: account.address, blockTag: "pending" }),
    calls,
    (c, nonce) => wal(account).writeContract({ address: c.address, abi: c.abiItems ?? ctx.abi[c.abi], functionName: c.fn, args: c.args, type: "legacy", gas: c.gas ?? GAS[c.fn], gasPrice, nonce, ...(c.value ? { value: c.value } : {}) }),
    account.address,
  );
}

// ---------------- nonce 撞號重試（11/18 穩定度檢查） ----------------
// Vercel 同時有多個執行個體時，serial() 只擋得住同一個執行個體；兩個執行個體用同一把鑰（tryRelay／tryOp）同時送，
// 會拿到同一個 pending nonce，後到的那筆被節點拒收（invalid nonce／already known…）。
// 做法：被拒收（交易根本沒進 mempool）就重讀 pending nonce、隨機等一下再送同一筆；最多 NONCE_RETRIES 次。
export const NONCE_RETRIES = 4;
export const isNonceError = (e) => /nonce|already known|replacement transaction|tx already in mempool|account sequence|sequence mismatch/i.test(String(e?.details ?? "") + " " + String(e?.shortMessage ?? "") + " " + String(e?.message ?? e));
/**
 * 依序送一串交易（nonce 連號）；遇到 nonce 撞號就重讀 nonce 重送同一筆。
 * getNonce()→number、send(call, nonce)→hash；回傳 [{step, hash, from}]。sleep 可注入（測試用）。
 */
export async function sendSeq(getNonce, calls, send, from, { retries = NONCE_RETRIES, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  let nonce = await getNonce();
  const out = [];
  for (const c of calls) {
    for (let k = 0; ; k++) {
      try {
        const hash = await send(c, nonce);
        out.push({ step: c.step, hash, from });
        nonce++;
        break;
      } catch (e) {
        if (!isNonceError(e) || k >= retries) throw e;
        await sleep(300 + Math.floor(Math.random() * 900));
        nonce = await getNonce();
      }
    }
  }
  return out;
}

// 等收據：只打 eth_getTransactionReceipt 輪詢（不用 viem waitForTransactionReceipt——它每輪還會打 eth_blockNumber、
// eth_getTransactionByHash、eth_getBlockByNumber，一次開案就 70 多個 RPC 請求；2026-11-13 實測 Cloudflare 免費方案
// 每次呼叫上限 50 個子請求，超過就丟「HTTP request failed」或輪詢靜默失敗到逾時——這就是正式站開案失敗的根因）。
async function waitAll(ctx, sent) {
  const end = Math.max(Date.now() + 5_000, ctx.deadline);
  const left = new Set(sent.map((_, i) => i));
  while (left.size) {
    await Promise.all(
      [...left].map(async (i) => {
        try {
          const r = await ctx.pub.getTransactionReceipt({ hash: sent[i].hash });
          sent[i].block = r.blockNumber;
          sent[i].ok = r.status === "success";
          left.delete(i);
        } catch (e) {
          if (!(e instanceof TransactionReceiptNotFoundError)) ctx.rpcErrors = (ctx.rpcErrors ?? 0) + 1;
        }
      }),
    );
    if (!left.size) break;
    if (Date.now() > end) {
      throw new TryError(504, "TIMEOUT", "測試網出塊太慢，交易已送出但還沒上鏈；請過一分鐘再按一次（會接續同一件，不會重複送）。", { txs: sent.map((t) => ({ step: t.step, hash: t.hash, block: t.block })) });
    }
    await new Promise((ok) => setTimeout(ok, ctx.pollMs ?? 1_200));
  }
  const bad = sent.find((s) => !s.ok);
  if (bad) throw new TryError(502, "TX_FAILED", `鏈上交易失敗：${bad.step}（${bad.hash}）`, { txs: sent });
  return sent;
}

function context(cfg, pool) {
  const c = clients(cfg);
  let gp;
  return {
    ...c, cfg, pool, abi: pool.abi,
    deadline: Date.now() + cfg.deadlineMs,
    gasPrice: async () => (gp ??= await c.pub.getGasPrice()),
    read: (abi, address, fn, args = []) => c.pub.readContract({ address, abi: pool.abi[abi], functionName: fn, args }),
  };
}

/** 出資：經辦／覆核的 gas 不夠就從中繼鑰補（ME 轉帳金額要是 1e10 wei 的倍數） */
async function topUp(ctx) {
  const low = MEC / 1000n;
  const sent = [];
  for (const acc of [ctx.cfg.op, ctx.cfg.ap]) {
    const bal = await ctx.pub.getBalance({ address: acc.address });
    if (bal < low) {
      const value = ((MEC / 100n) / GRAN) * GRAN;
      const hash = await ctx.wal(ctx.cfg.relay).sendTransaction({ to: acc.address, value, type: "legacy", gas: GAS.transfer, gasPrice: await ctx.gasPrice() });
      sent.push({ step: `出資：補 gas 給 ${acc.address}`, hash });
    }
  }
  if (sent.length) await waitAll(ctx, sent);
}

async function checkChain(ctx) {
  const id = await ctx.pub.getChainId();
  if (id !== TRY_CHAIN_ID) throw new TryError(502, "WRONG_CHAIN", `節點的鏈編號是 ${id}，不是 ME 測試網 EVM（400）。`);
}

async function caseOf(ctx, caseId) {
  return ctx.read("module", ctx.pool.module, "getCase", [BigInt(caseId)]);
}

function consentMessage(pc, token, planHash, j, nonce = 1) {
  return { caseId: BigInt(pc.caseId), token, deceasedDid: pc.deceasedRef, heirDid: pc.heirRefs[j], planHash, proposalNonce: nonce };
}

/** 依鏈上案件內容組出評審要簽的 typed data */
function typedForCase(pool, caseId, cs) {
  const msg = { caseId: BigInt(caseId), token: cs.token, deceasedDid: cs.deceasedDid, heirDid: cs.heirDids[2], planHash: cs.planHash, proposalNonce: Number(cs.proposalNonce) };
  return { msg, wallet: walletTypedData(pool.module, msg) };
}

async function resultFor(ctx, caseId, wallet) {
  const [st, shares] = await Promise.all([
    ctx.read("module", ctx.pool.module, "caseStatus", [BigInt(caseId)]),
    ctx.read("token", ctx.pool.token, "balanceOf", [wallet]),
  ]);
  return { status: Number(st[0]), consentCount: Number(st[1]), heirs: Number(st[2]), shares };
}

/** 正式身分註冊表（只收 ME 鏈上 DidInfo 中繼）查這個錢包：有就回 ME ID 雜湊（號碼本身不上鏈）與 KYC 等級 */
export async function formalOf(ctx, addr) {
  if (!ctx.pool.regMe) return { checked: false };
  try {
    const did = await ctx.read("registry", ctx.pool.regMe, "identity", [addr]);
    if (did === ZERO32) return { checked: true, found: false, registry: ctx.pool.regMe };
    const m = await ctx.read("registry", ctx.pool.regMe, "meDid", [did]);
    return { checked: true, found: true, registry: ctx.pool.regMe, didHash: did, kycLevel: Number(m[0]), active: !!m[1] };
  } catch {
    return { checked: false };
  }
}

// ---------------- 外部錢包真簽計數（從鏈上 ConsentGiven 事件數，不從資料庫） ----------------
let statsCache = null;
export async function statsTry(ctx, now = Date.now()) {
  if (statsCache && now - statsCache.at < 60_000) return statsCache.body;
  const { pool, pub } = ctx;
  const ev = pool.abi.module.find((x) => x.type === "event" && x.name === "ConsentGiven");
  const ours = new Set([pool.relay, pool.operator, pool.approver, pool.issuer, ...pool.cases.flatMap((c) => [c.deceased, ...c.heirs])].map((x) => x.toLowerCase()));
  const ids = new Set(pool.cases.map((c) => String(c.caseId)));
  const latest = await pub.getBlockNumber();
  if (!pool.fromBlock) throw new TryError(503, "NO_POOL", "體驗案件清單沒有起始區塊，讀不到計數。");
  const from = BigInt(pool.fromBlock);
  const step = BigInt(pool.logRange ?? 10_000);
  // 並行＋封存段快取（見 try-quota.js scanLogs；11/18 穩定度檢查：依序掃描 12 月中旬會超過 30 秒）
  const logs = await scanLogs(pub, { address: pool.module, event: ev }, from, latest, step);
  // 本站自測錢包（Playwright 注入的評審錢包、一次性錢包…，清單 web/public/self-test-addresses.json）不是外部使用者，另計不算進外部
  const self = ctx.selfTest ?? new Set();
  const signed = logs.filter((l) => ids.has(String(l.args.caseId)) && !ours.has(String(l.args.signer).toLowerCase()));
  const ext = signed.filter((l) => !self.has(String(l.args.signer).toLowerCase()));
  const mine = signed.filter((l) => self.has(String(l.args.signer).toLowerCase()));
  const body = {
    signatures: ext.length,
    addresses: new Set(ext.map((l) => String(l.args.signer).toLowerCase())).size,
    selfTest: { signatures: mine.length, addresses: new Set(mine.map((l) => String(l.args.signer).toLowerCase())).size, listed: self.size },
    fromBlock: from,
    toBlock: latest,
    source: "ConsentGiven 事件（體驗案件、排除伺服器自己的拋棄鑰與本站自測錢包）",
    recent: ext.slice(-5).map((l) => ({ caseId: String(l.args.caseId), signer: l.args.signer, tx: l.transactionHash, block: l.blockNumber })),
  };
  statsCache = { at: now, body };
  return body;
}

// ---------------- start ----------------
export async function startTry(ctx, store, body) {
  const { pool, cfg } = ctx;
  if (body.chainId !== undefined && Number(body.chainId) !== TRY_CHAIN_ID) throw new TryError(400, "WRONG_CHAIN", "只接受 ME 測試網 EVM（鏈編號 400）。請先把錢包切到這條鏈。");
  if (!isAddress(String(body.address ?? ""), { strict: false })) throw new TryError(400, "BAD_ADDRESS", "錢包位址格式不對。");
  const addr = getAddress(body.address);
  const ours = [pool.relay, pool.operator, pool.approver, pool.issuer].map((x) => x.toLowerCase());
  if (ours.includes(addr.toLowerCase())) throw new TryError(400, "BAD_ADDRESS", "這是伺服器自己的位址，不能拿來體驗。");
  await checkChain(ctx);

  // 同一位址只能 1 件：示範註冊表已登記過＝用過。上次中途失敗（逾時、斷線）的話，從鏈上狀態接著做同一件，不另開新案、不重複扣額度。
  const id = await ctx.read("registry", pool.regDemo, "identity", [addr]);
  if (id !== ZERO32) {
    const pc = pool.cases.find((c) => c.heirRefs[2].toLowerCase() === id.toLowerCase());
    if (!pc) throw new TryError(409, "ADDRESS_USED", "這個位址已經在示範身分註冊表登記成別的角色，請換一個錢包位址。");
    const cs = await caseOf(ctx, pc.caseId);
    const st = Number(cs.status);
    const mine = cs.wallets.length === 3 && cs.wallets[2].toLowerCase() === addr.toLowerCase();
    if (st === 4 && mine) {
      throw new TryError(409, "ALREADY_DONE", "每個位址只能體驗一次；你的案件已經分割完成。", { caseId: pc.caseId, result: await resultFor(ctx, pc.caseId, addr) });
    }
    if ((st === 1 && cs.wallets.length === 0) || (mine && (st === 2 || st === 3))) {
      return { resumed: true, caseId: pc.caseId, ...(await advance(ctx, pc, addr, cs, true)) };
    }
    throw new TryError(409, "ADDRESS_USED", "這個位址之前開的體驗案件已經被別人接手，請換一個錢包位址。", { caseId: pc.caseId });
  }

  const today = dayKey();
  const { used, mem } = await usedOf({ pub: ctx.pub, store, key: today }, "start", { module: pool.module, caseIds: pool.cases.map((c) => c.caseId) });
  if (used >= cfg.dailyLimit) throw new TryError(429, "DAILY_LIMIT", `今日額度用完（24 小時內 ${cfg.dailyLimit} 件，以鏈上紀錄計），稍後再來，或先看站上已完成的實測紀錄。`);
  const bal = await ctx.pub.getBalance({ address: cfg.relay.address });
  if (bal < cfg.minRelay) throw new TryError(503, "DAILY_LIMIT", "今日額度用完（出資帳戶餘額不足），請稍後再試。");

  // 找一件還停在「已受理」的體驗案件並「認領」（11/18 穩定度檢查：兩個請求同時開案曾撞同一件，一個失敗）。
  //   ①從隨機位置開始找（不同執行個體不會都從第一件開始）；
  //   ②先單獨送 submitPlan 並等收據——合約只讓狀態「已受理」的案件送件一次，鏈上只有一筆會成功，這就是原子認領；
  //   ③認領成功才登記評審錢包、送其他步驟；別人先認領了（收據 revert）就換下一件，最多 CLAIM_TRIES 件。
  // 中途失敗而停在其他狀態的案件（錢包是別人的）自然跳過，不會卡住池子。
  await topUp(ctx);
  let pc = null;
  let tries = 0;
  const claimTxs = [];
  for (const k of pickOrder(pool.cases.length)) {
    const c = pool.cases[k];
    const st = await ctx.read("module", pool.module, "caseStatus", [BigInt(c.caseId)]);
    if (Number(st[0]) !== 1) continue;
    if (tries++ >= CLAIM_TRIES) break;
    const wallets = [c.heirs[0], c.heirs[1], addr].map((x) => getAddress(x));
    try {
      const sent = await broadcast(ctx, cfg.op, [{ abi: "module", address: pool.module, fn: "submitPlan", args: [BigInt(c.caseId), c.heirshipVc, c.heirRefs, wallets], step: "經辦送件（繼承人 3 位，第 3 位的錢包是你）" }]);
      claimTxs.push(...(await waitAll(ctx, sent)));
      pc = c;
      break;
    } catch (e) {
      if (e instanceof TryError && e.code === "TX_FAILED") continue; // 被別的請求搶先認領：換下一件
      throw e;
    }
  }
  if (!pc && tries === 0) throw new TryError(503, "DAILY_LIMIT", "今日額度用完（事先備好的體驗案件都用掉了），請稍後再試。");
  if (!pc) throw new TryError(503, "BUSY", "同時有好幾位在開案，這次沒搶到案件；請再按一次「開案」。");
  const cs = await caseOf(ctx, pc.caseId);
  const out = await advance(ctx, pc, addr, cs, false, claimTxs);
  await store.put(today, mem + 1); // 只有走到「等你簽」才扣額度（鏈上 PlanSubmitted 事件同時成為跨執行個體的計數）
  poolCache = null;
  return { resumed: false, caseId: pc.caseId, ...out };
}

/**
 * 依鏈上現況把案件推進到「已登記公同共有、2/3、等第 3 位簽」：每一步先看鏈上做過沒有，做過就跳過。
 * 所以上次中途失敗（交易其實已上鏈、只是沒等到收據）再按一次，只補沒做完的步驟。
 */
export const CLAIM_TRIES = 3;
/** 從隨機位置開始的輪轉順序 [s, s+1, …, n-1, 0, …, s-1]（rand 可注入，測試用） */
export function pickOrder(n, rand = Math.random) {
  const s = n > 0 ? Math.min(n - 1, Math.floor(rand() * n)) : 0;
  return Array.from({ length: n }, (_, k) => (s + k) % n);
}

async function advance(ctx, pc, addr, cs, resumed, pre = []) {
  const { pool, cfg } = ctx;
  await topUp(ctx);
  const caseId = BigInt(pc.caseId);
  const h = [1, 2].map((j) => privateKeyToAccount(tryKey(cfg.seed, pc.i, j)));
  if (h[0].address.toLowerCase() !== pc.heirs[0].toLowerCase() || h[1].address.toLowerCase() !== pc.heirs[1].toLowerCase()) throw new TryError(503, "KEY_MISMATCH", "伺服器的繼承人種子和體驗案件清單對不上。");
  const wallets = [pc.heirs[0], pc.heirs[1], addr].map((x) => getAddress(x));
  const planHash = planHashOf(pc.heirRefs, TRY_BPS, wallets);
  const st = Number(cs.status);
  const M = (fn, args, step) => ({ abi: "module", address: pool.module, fn, args, step });

  // 中繼：示範註冊表登記評審錢包（KYC 2 模擬）
  const relayCalls = [];
  const [id, verified] = await Promise.all([ctx.read("registry", pool.regDemo, "identity", [addr]), ctx.read("registry", pool.regDemo, "isVerified", [addr])]);
  if (id === ZERO32) relayCalls.push({ abi: "registry", address: pool.regDemo, fn: "registerIdentity", args: [addr, pc.heirRefs[2], 158], step: "示範註冊表登記你的錢包＝繼承人 3 的模擬 ME ID" });
  if (!verified) relayCalls.push({ abi: "registry", address: pool.regDemo, fn: "setClaim", args: [addr, 1n, 2n], step: "示範 KYC 等級 2（模擬）" });

  // 經辦：送件→補完稅→提分割案→代送前兩位簽章（同一把鑰，依 nonce 排序）
  const opCalls = [];
  if (st === 1) opCalls.push(M("submitPlan", [caseId, pc.heirshipVc, pc.heirRefs, wallets], "經辦送件（繼承人 3 位，第 3 位的錢包是你）"));
  if (st <= 2 && cs.taxVc === ZERO32) opCalls.push(M("attachTaxClearance", [caseId, pc.taxVc], "經辦補完稅證明（模擬國稅局）"));
  const proposed = st >= 2 && cs.planHash !== ZERO32;
  if (proposed && cs.planHash !== planHash) throw new TryError(502, "PLAN_MISMATCH", "鏈上的分割案和伺服器算的不一致。");
  if (!proposed) opCalls.push(M("proposePartition", [caseId, TRY_BPS], "經辦提出分割案（各 1/3）"));
  const nonce = proposed ? Number(cs.proposalNonce) : Number(cs.proposalNonce) + 1;
  const done = proposed ? await Promise.all([0n, 1n].map((j) => ctx.read("module", pool.module, "consented", [caseId, nonce, j]))) : [false, false];
  const domain = consentDomain(pool.module);
  for (const j of [0, 1]) {
    if (done[j]) continue;
    const sig = await h[j].signTypedData({ domain, types: CONSENT_TYPES, primaryType: "PartitionConsent", message: consentMessage(pc, pool.token, planHash, j, nonce) });
    opCalls.push(M("submitConsent", [caseId, BigInt(j), sig], `代送繼承人 ${j + 1} 的 EIP-712 簽章（${j + 1}/3）`));
  }

  const txs = [...pre]; // 認領時已送的 submitPlan（新案）
  const batch = await Promise.all([relayCalls.length ? broadcast(ctx, cfg.relay, relayCalls) : [], opCalls.length ? broadcast(ctx, cfg.op, opCalls) : []]);
  if (batch.flat().length) txs.push(...(await waitAll(ctx, batch.flat())));
  // 覆核登記公同共有（要等完稅證明上鏈）
  if (st < 3) txs.push(...(await waitAll(ctx, await broadcast(ctx, cfg.ap, [M("holdInCommon", [caseId], resumed ? "覆核登記公同共有（續做）" : "覆核登記公同共有（9,000 股進共有帳）")]))));

  const cs2 = txs.length ? await caseOf(ctx, pc.caseId) : cs;
  if (Number(cs2.status) !== 3) throw new TryError(409, "BAD_STATE", "體驗案件狀態不對，請再按一次；還是不行請聯絡作者。", { caseId: pc.caseId });
  if (cs2.planHash !== planHash) throw new TryError(502, "PLAN_MISMATCH", "鏈上的分割案和伺服器算的不一致。");
  return startPayload(ctx, pc, cs2, addr, txs);
}

async function startPayload(ctx, pc, cs, addr, txs) {
  const { msg, wallet } = typedForCase(ctx.pool, pc.caseId, cs);
  const local = hashTypedData({ domain: consentDomain(ctx.pool.module), types: CONSENT_TYPES, primaryType: "PartitionConsent", message: msg });
  const onchain = await ctx.read("module", ctx.pool.module, "consentDigest", [BigInt(pc.caseId), 2n]);
  if (local !== onchain) throw new TryError(502, "DIGEST_MISMATCH", "要簽的內容和合約算的摘要不一致。");
  return {
    address: addr,
    token: ctx.pool.token,
    symbol: ctx.pool.symbol,
    module: ctx.pool.module,
    consentCount: Number(cs.consentCount),
    heirs: cs.wallets.length,
    wallets: cs.wallets,
    digest: onchain,
    formal: await formalOf(ctx, addr),
    typedData: wallet,
    txs: txs.map((t) => ({ step: t.step, hash: t.hash, block: t.block })),
  };
}

// ---------------- sign ----------------
export async function signTry(ctx, body) {
  const { pool, cfg } = ctx;
  const pc = pool.cases.find((c) => String(c.caseId) === String(body.caseId ?? ""));
  if (!pc) throw new TryError(400, "BAD_CASE", "案號不是體驗案件。");
  const sig = String(body.signature ?? "");
  if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new TryError(400, "BAD_SIGNATURE", "簽章格式不對（要 65 bytes）。");
  await checkChain(ctx);
  const caseId = BigInt(pc.caseId);
  const cs = await caseOf(ctx, pc.caseId);
  if (cs.token.toLowerCase() !== pool.token.toLowerCase()) throw new TryError(400, "BAD_CASE", "案號不是體驗案件。");
  const judge = cs.wallets[2];
  if (Number(cs.status) === 4) return { already: true, caseId: pc.caseId, address: judge, ...(await resultFor(ctx, pc.caseId, judge)), txs: [] };
  if (Number(cs.status) !== 3) throw new TryError(409, "BAD_STATE", "這件案件還沒走到「等最後一人簽」。");

  const { msg } = typedForCase(pool, pc.caseId, cs);
  let signer;
  try {
    signer = await recoverTypedDataAddress({ domain: consentDomain(pool.module), types: CONSENT_TYPES, primaryType: "PartitionConsent", message: msg, signature: sig });
  } catch {
    throw new TryError(400, "BAD_SIGNATURE", "簽章解不開。");
  }
  if (signer.toLowerCase() !== judge.toLowerCase()) {
    throw new TryError(403, "NOT_HEIR", `簽名人 ${signer} 不是這件案件登記的第 3 位繼承人錢包（${judge}）。請用開案時連的那個錢包簽。`);
  }
  const id = await ctx.read("registry", pool.regDemo, "identity", [judge]);
  if (id.toLowerCase() !== cs.heirDids[2].toLowerCase()) throw new TryError(409, "ID_MISMATCH", "示範註冊表裡這個錢包對應的 ME ID 不是案件的第 3 位繼承人。");

  const M = (fn, args, step) => ({ abi: "module", address: pool.module, fn, args, step });
  const txs = [];
  const done = await ctx.read("module", pool.module, "consented", [caseId, Number(cs.proposalNonce), 2n]);
  if (!done) {
    // 先模擬一次，簽章不對就在這裡擋下，不浪費交易
    try {
      await ctx.pub.simulateContract({ account: cfg.relay, address: pool.module, abi: pool.abi.module, functionName: "submitConsent", args: [caseId, 2n, sig] });
    } catch (e) {
      throw new TryError(400, "REVERT", `合約拒絕這個簽章（${revertName(e) ?? "未知錯誤"}）。`);
    }
    txs.push(...(await waitAll(ctx, await broadcast(ctx, cfg.relay, [M("submitConsent", [caseId, 2n, sig], "中繼代送你的 EIP-712 簽章（3/3）")]))));
  }
  txs.push(...(await waitAll(ctx, await broadcast(ctx, cfg.ap, [M("executePartition", [caseId, ZERO32], "覆核分割：9,000 股依 1/3 撥到三位繼承人的錢包")]))));
  statsCache = null;
  poolCache = null;
  return { already: false, caseId: pc.caseId, address: judge, formal: await formalOf(ctx, judge), ...(await resultFor(ctx, pc.caseId, judge)), txs: txs.map((t) => ({ step: t.step, hash: t.hash, block: t.block })) };
}

// ---------------- info ----------------
let poolCache = null;
/** 體驗案件池還剩幾件停在「已受理」（可供體驗）。同一個執行個體 30 秒內用快取。 */
export async function poolLeftOf(ctx, now = Date.now()) {
  if (poolCache && now - poolCache.at < 30_000) return poolCache.v;
  const st = await Promise.all(ctx.pool.cases.map((c) => ctx.read("module", ctx.pool.module, "caseStatus", [BigInt(c.caseId)]).then((x) => Number(x[0]), () => -1)));
  const v = { left: st.filter((x) => x === 1).length, size: st.length, unknown: st.filter((x) => x < 0).length };
  poolCache = { at: now, v };
  return v;
}

export async function infoTry(ctx, store) {
  const [q, bal, pl] = await Promise.all([
    usedOf({ pub: ctx.pub, store, key: dayKey() }, "start", { module: ctx.pool.module, caseIds: ctx.pool.cases.map((c) => c.caseId) }),
    ctx.pub.getBalance({ address: ctx.cfg.relay.address }),
    poolLeftOf(ctx).catch(() => null),
  ]);
  const used = q.used;
  return {
    chainId: TRY_CHAIN_ID,
    module: ctx.pool.module,
    regDemo: ctx.pool.regDemo,
    token: ctx.pool.token,
    symbol: ctx.pool.symbol,
    decimals: 0,
    dailyLimit: ctx.cfg.dailyLimit,
    usedToday: used,
    open: used < ctx.cfg.dailyLimit && bal >= ctx.cfg.minRelay && (!pl || pl.left > 0),
    // 11/18：關閉時說明原因（前端顯示用）：pool＝案件用完、daily＝24 小時額度、balance＝出資餘額不足
    closed: pl && pl.left === 0 ? "pool" : used >= ctx.cfg.dailyLimit ? "daily" : bal < ctx.cfg.minRelay ? "balance" : null,
    counter: q.source === "chain" ? "chain" : store.kind,
    window: "24h",
    poolLeft: pl ? pl.left : null,
    poolSize: pl ? pl.size : ctx.pool.cases.length,
    poolLow: pl ? pl.left < 10 : null,
  };
}

// ---------------- faucet（W-D 生前設定頁：領示範資產） ----------------
export async function faucet(ctx, store, body) {
  const { pool, cfg } = ctx;
  await checkChain(ctx);
  const send = async (calls) => {
    const gasPrice = await ctx.gasPrice();
    return sendSeq(
      () => ctx.pub.getTransactionCount({ address: cfg.relay.address, blockTag: "pending" }),
      calls,
      (c, nonce) => {
        const base = { type: "legacy", gas: c.gas, gasPrice, nonce };
        return c.kind === "value"
          ? ctx.wal(cfg.relay).sendTransaction({ ...base, to: c.to, value: c.value })
          : ctx.wal(cfg.relay).writeContract({ ...base, address: c.address, abi: c.abi, functionName: c.fn, args: c.args });
      },
      cfg.relay.address,
    );
  };
  return faucetTry(
    {
      pub: ctx.pub, relay: cfg.relay, send, wait: (sent) => waitAll(ctx, sent), store, dayKey, TryError, getAddress, isAddress,
      // 11/18：faucet 每次真的轉出 0.0005 MEC，給它較高的停止線（faucetFloor），刷 faucet 也不會把「自己簽一次」要用的出資餘額吃光
      ours: [pool.relay, pool.operator, pool.approver, pool.issuer], dailyLimit: cfg.faucetDaily, minRelay: cfg.faucetFloor,
    },
    body,
  );
}

// ---------------- 路由 ----------------
export async function handleTry(request, env = {}, { pool, store, meid, fetchImpl, selfTest } = {}) {
  const path = new URL(request.url).pathname.replace(/^\/api\/try\/?/, "");
  try {
    const cfg = loadConfig(env, pool);
    const ctx = context(cfg, pool);
    ctx.selfTest = new Set((selfTest?.addresses ?? []).map((x) => String(x.address ?? x).toLowerCase()));
    const st = store ?? makeStore(env);
    if (path === "info" && request.method === "GET") return json(200, { ok: true, ...(await infoTry(ctx, st)) });
    if (path === "stats" && request.method === "GET") return json(200, { ok: true, ...(await statsTry(ctx)) });
    const mh = { ctx, cfg, store: st, meid, fetch: fetchImpl, TryError, dayKey, broadcast, waitAll, checkChain, revertName };
    if (path === "meid-stats" && request.method === "GET") return json(200, { ok: true, ...(await meidStats(mh)) });
    if (request.method !== "POST") throw new TryError(405, "METHOD", "只收 POST。");
    const MEID = { meid: meidTry, "meid-case": meidCaseStart, "meid-sign": meidCaseSign };
    if (path !== "start" && path !== "sign" && path !== "faucet" && !MEID[path]) throw new TryError(404, "NOT_FOUND", "沒有這個端點。");
    const text = await request.text();
    if (text.length > 2048) throw new TryError(413, "TOO_LARGE", "請求太大。");
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new TryError(400, "BAD_JSON", "不是 JSON。");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new TryError(400, "BAD_JSON", "請求格式不對。");
    const run = () => {
      ctx.deadline = Date.now() + cfg.deadlineMs;
      if (MEID[path]) return MEID[path](mh, body);
      return path === "start" ? startTry(ctx, st, body) : path === "faucet" ? faucet(ctx, st, body) : signTry(ctx, body);
    };
    const res = await withDeadline(serial(run), cfg.deadlineMs + 8_000);
    return json(200, { ok: true, ...res });
  } catch (e) {
    if (e instanceof TryError) return json(e.status, { ok: false, code: e.code, error: e.message, ...e.extra });
    const msg = e?.name === "TimeoutError" || /timed? ?out/i.test(String(e?.message)) ? "測試網回應逾時，請稍後再按一次（已送出的交易不會重複）。" : "測試網或伺服器出錯，請稍後再試。";
    return json(502, { ok: false, code: "UPSTREAM", error: msg, detail: String(e?.shortMessage ?? e?.message ?? e).slice(0, 200) });
  }
}

function withDeadline(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, bad) => (t = setTimeout(() => bad(new TryError(504, "TIMEOUT", "處理逾時，請稍後再按一次（已送出的交易不會重複）。")), ms)))]).finally(() => clearTimeout(t));
}
