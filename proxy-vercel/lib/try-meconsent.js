// /api/try/me-consent：ME 原生路線「用你自己的 Meta Earth Wallet 簽」的伺服器端（2026-11-17）。
//
//   POST {address: "me1…"}  → 幫這個位址開一件體驗案件（或接續還沒簽的那件）：
//       1) 伺服器拋棄式測試鑰（TRY_ME_MNEMONIC 第 0 把＝開案人）一筆交易：評審錢包餘額不足就補手續費、補兩位模擬繼承人手續費、
//          OpenCase（繼承人＝[模擬甲, 模擬乙, 你]，存入 0.003 MEC）
//       2) 模擬甲、模擬乙（同一組助記詞第 1、2 把）各自送 Consent → 2/3
//       → 回 caseId、planHash、要給錢包簽的 ContractExecution 參數。最後 1/3 由評審自己的錢包簽，合約當場撥付。
//   GET ?case=<caseId> → 唯讀查案件（同意者、數量、狀態）。
//
// 信任：伺服器只當「另外兩位繼承人」和「出示範資產的人」；評審那一票只有評審的錢包簽得出來（合約以 info.sender 判定）。
// 防濫用：同一 me1 位址最多 2 件；開案人餘額低於 TRY_ME_MIN_BALANCE（預設 2,000,000 umec）就停。整站額度＝開案人錢包裡放多少測試幣。
// 金鑰只從 Vercel env 讀，不寫進程式碼與回應。
import { SigningCosmWasmClient, CosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { DirectSecp256k1HdWallet, makeCosmoshubPath } from "@cosmjs/proto-signing";
import { GasPrice } from "@cosmjs/stargate";
import { ME_CONSENT, TRY_ME, isMeAddress, tryCaseId, tryPlan, consentMsg, contractExecutionParams, pickResumable, summarize, countRecent } from "./try-meconsent-core.js";

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (status, code, error) => json(status, { ok: false, code, error });

function cfg(env) {
  return {
    rpc: env.TRY_ME_RPC || ME_CONSENT.rpc,
    contract: env.TRY_ME_CONTRACT || ME_CONSENT.contract,
    minBalance: BigInt(env.TRY_ME_MIN_BALANCE || "2000000"),
    gasPrice: GasPrice.fromString(env.TRY_ME_GAS_PRICE || "0.1umec"),
    rest: env.TRY_ME_REST || ME_CONSENT.rest,
    dailyOpens: Number(env.TRY_ME_DAILY || TRY_ME.dailyOpens),
  };
}

export async function handleMeConsent(request, env, now = Date.now) {
  const c = cfg(env);
  const url = new URL(request.url);
  // GET ?status=1：前端用來判斷體驗服務是否已開放（不連鏈、不透露任何金鑰，只回「有沒有設」）
  if (request.method === "GET" && url.searchParams.has("status"))
    return json(200, { ok: true, configured: !!env.TRY_ME_MNEMONIC, chainId: ME_CONSENT.chainId, contract: c.contract });
  let q;
  try {
    q = await CosmWasmClient.connect(c.rpc);
  } catch {
    return fail(502, "CHAIN", "連不上 ME 測試網，請稍後再試。");
  }
  const view = async (id) => q.queryContractSmart(c.contract, { case: { case_id: id } });

  if (request.method === "GET") {
    const id = url.searchParams.get("case") || "";
    if (!/^[A-Za-z0-9._:-]{1,64}$/.test(id)) return fail(400, "BAD_CASE", "案件編號格式不對。");
    try {
      return json(200, { ok: true, contract: c.contract, case: summarize(await view(id)) });
    } catch {
      return fail(404, "NO_CASE", "找不到這件案件。");
    }
  }
  if (request.method !== "POST") return fail(405, "METHOD", "只收 GET／POST。");

  let body;
  try {
    body = JSON.parse((await request.text()).slice(0, 2048));
  } catch {
    return fail(400, "BAD_JSON", "請求格式不對。");
  }
  const address = String(body?.address || "").trim();
  if (!isMeAddress(address)) return fail(400, "BAD_ADDRESS", "請給 me1 開頭的 ME 錢包位址。");
  if (!env.TRY_ME_MNEMONIC) return fail(503, "NOT_CONFIGURED", "體驗服務還沒設定 ME 測試網金鑰。");

  // 接續：這個位址已經有還沒簽完的體驗案件，就回那件
  const ids = await q.queryContractSmart(c.contract, { cases_by_heir: { heir: address } });
  const tryIds = ids.filter((id) => id.startsWith("try-"));
  const views = await Promise.all(tryIds.map(view));
  const resume = pickResumable(views, address);
  if (resume) return json(200, reply(c, address, resume, { resumed: true }));
  if (tryIds.length >= TRY_ME.perAddress) return fail(429, "LIMIT", `同一個錢包最多體驗 ${TRY_ME.perAddress} 次。`);

  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(env.TRY_ME_MNEMONIC, {
    prefix: "me",
    hdPaths: [0, 1, 2].map((i) => makeCosmoshubPath(i)),
  });
  const [opener, simA, simB] = (await wallet.getAccounts()).map((a) => a.address);
  if ([simA, simB, opener].includes(address)) return fail(400, "BAD_ADDRESS", "這是體驗服務自己的位址。");
  const bal = async (a) => BigInt((await q.getBalance(a, ME_CONSENT.denom)).amount);
  if ((await bal(opener)) < c.minBalance) return fail(503, "EMPTY", "體驗服務的測試幣用完了，請通知作者補充。");
  // 11/18 穩定度檢查：原本只有「每個位址 2 件」，換新位址就能一直開、每件吃掉開案人約 0.013 MEC（約 16 次刷光）。
  // 加全站 24 小時上限：數開案人最近送出的交易（每次開案＝開案人 1 筆交易），讀不到就照舊放行（不因查詢失敗關掉功能）。
  try {
    const used = await openerRecentTxs(c, opener, now());
    if (used >= c.dailyOpens) return fail(429, "DAILY_LIMIT", `今日 ME 錢包體驗額度用完（24 小時內 ${c.dailyOpens} 件），請明天再來。`);
  } catch {
    /* 查不到就不擋 */
  }

  const signer = await SigningCosmWasmClient.connectWithSigner(c.rpc, wallet, { gasPrice: c.gasPrice });
  const caseId = tryCaseId(address, now());
  const plan = tryPlan(address, simA, simB);
  const send = (to, amount) => ({
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: { fromAddress: opener, toAddress: to, amount: [{ denom: ME_CONSENT.denom, amount }] },
  });
  const msgs = [];
  let gasGranted = "0";
  if ((await bal(address)) < TRY_ME.gasGrantBelow) {
    msgs.push(send(address, TRY_ME.gasGrant));
    gasGranted = TRY_ME.gasGrant;
  }
  for (const s of [simA, simB]) if ((await bal(s)) < TRY_ME.simTopUpBelow) msgs.push(send(s, TRY_ME.simTopUp));
  msgs.push({
    typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
    value: {
      sender: opener,
      contract: c.contract,
      msg: new TextEncoder().encode(JSON.stringify({ open_case: { case_id: caseId, ...plan, evm_ref: null } })),
      funds: [{ denom: ME_CONSENT.denom, amount: TRY_ME.escrow }],
    },
  });
  const txs = {};
  try {
    txs.open = (await signer.signAndBroadcast(opener, msgs, "auto", "Hearthround try: open case")).transactionHash;
    const v0 = await view(caseId);
    txs.simA = (await signer.execute(simA, c.contract, consentMsg(caseId, v0.plan_hash), "auto", "Hearthround try: heir A consent")).transactionHash;
    txs.simB = (await signer.execute(simB, c.contract, consentMsg(caseId, v0.plan_hash), "auto", "Hearthround try: heir B consent")).transactionHash;
  } catch (e) {
    return json(502, { ok: false, code: "TX", error: "上鏈失敗，請再按一次（會接續同一件）。", detail: String(e?.message ?? e).slice(0, 200), caseId, txs });
  }
  return json(200, reply(c, address, await view(caseId), { resumed: false, txs, gasGranted }));
}

function reply(c, address, v, extra) {
  return {
    ok: true,
    chainId: ME_CONSENT.chainId,
    contract: c.contract,
    case: summarize(v),
    // 給 Meta Earth Wallet 擴充 requestTransaction 的參數（字串）；ME Pass 小程式的 sendAuthSign 用同一個 msg
    walletParams: contractExecutionParams({
      initiatingAddress: address,
      contractAddress: c.contract,
      msg: consentMsg(v.case_id, v.plan_hash),
      memo: "Hearthround consent",
    }),
    ...extra,
  };
}

async function openerRecentTxs(c, opener, now) {
  const q = `events=${encodeURIComponent(`message.sender='${opener}'`)}&order_by=ORDER_BY_DESC&pagination.limit=${c.dailyOpens + 5}`;
  const r = await fetch(`${c.rest}/cosmos/tx/v1beta1/txs?${q}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`REST ${r.status}`);
  return countRecent((await r.json()).tx_responses, now);
}
