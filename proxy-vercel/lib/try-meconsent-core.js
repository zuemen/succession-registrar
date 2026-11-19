// ME 原生路線（heir-consent CosmWasm）的純函式：不連網、不依賴套件，前後端與測試共用。
// 合約與部署紀錄見 docs/ME錢包簽署_CosmWasm.md、spike/mewallet/out-testnet.json（2026-11-17 v0.1）、out-kyc-v2.json（2026-11-18 v0.2）。
// 11/19 起體驗服務改用 heir-consent v0.2（code 24，合約可在開案時設 min_kyc_level、同意時直接查簽名人的 ME ID KYC 等級）。
// 門檻是「整件案件一個值」、不能分人設；體驗案件另兩位是伺服器模擬鑰（沒有 ME ID），所以體驗開案 min_kyc_level＝0（與 v0.1 行為相同）。
// 門檻 >0 時沒有 ME ID 的簽名人會被合約拒絕：鏈上實例 tx 0BC761E9…65E0（高度 5,382,988）。

export const ME_CONSENT = Object.freeze({
  chainId: "mechain_400-1",
  rpc: "http://118.175.0.249:26657",
  rest: "http://118.175.0.249:1317",
  codeId: 24,
  contract: "me1yd6hfm2ws7sq4jwe5eam0vzz5rgfzphvlj9nxde05xzre9r43sgsh90lr8",
  denom: "umec",
});

// v0.1（code 23）合約，11/18 以前的體驗案件都在這裡，仍可查詢
export const ME_CONSENT_V1 = Object.freeze({ codeId: 23, contract: "me1kd3mza5ev6f5ur0sl3dmq4f2jhpcupsjwjvucpc8ey58a0dr2spqvlxat3" });

// 體驗案件參數（umec；1 MEC＝1e8 umec）
export const TRY_ME = Object.freeze({
  escrow: "300000", // 開案存入 0.003 MEC，齊了照比例撥給三位繼承人
  gasGrant: "200000", // 評審錢包餘額不足時補 0.002 MEC 手續費（一次同意約 0.00003 MEC，夠 60 次以上；11/18 由 0.01 調降，避免換位址刷光開案人）
  gasGrantBelow: 100000n,
  simTopUp: "2000000",
  simTopUpBelow: 500000n,
  perAddress: 2, // 同一個 me1 位址最多開 2 件
  dailyOpens: 12, // 11/18：全站 24 小時最多開 12 件（以開案人在鏈上送出的交易數計，跨執行個體有效）
  shares: [3333, 3333, 3334], // [模擬繼承人甲, 模擬繼承人乙, 你]
  minKyc: 0, // v0.2 的 min_kyc_level；體驗案件的模擬繼承人沒有 ME ID，設 >0 會讓模擬同意被拒、體驗跑不完
});

// ---------------- bech32（BIP-173）驗證：只收 me1 開頭、20 bytes 的帳戶位址
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= GEN[i];
  }
  return chk;
}
const hrpExpand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];

export function isMeAddress(s, { bytes = 20 } = {}) {
  if (typeof s !== "string" || s !== s.toLowerCase() || !s.startsWith("me1")) return false;
  const data = [];
  for (const c of s.slice(3)) {
    const i = CHARSET.indexOf(c);
    if (i < 0) return false;
    data.push(i);
  }
  if (data.length < 6 || polymod([...hrpExpand("me"), ...data]) !== 1) return false;
  return Math.floor(((data.length - 6) * 5) / 8) === bytes;
}

// ---------------- 案件與訊息
export const tryCaseId = (address, nowMs) => `try-${address.slice(-8)}-${Math.floor(nowMs / 1000).toString(36)}`;

export const tryPlan = (evaluator, simA, simB) => ({ heirs: [simA, simB, evaluator], shares_bps: [...TRY_ME.shares] });

export const consentMsg = (caseId, planHash) => ({ consent: { case_id: caseId, plan_hash: planHash } });

/** Meta Earth Wallet 擴充 requestTransaction 的參數（ContractExecution）：msg、funds 都要是 JSON「字串」，整包再 JSON.stringify。
 *  欄位名照擴充 v3.5.10 原始碼（background.js 的欄位白名單）：transactionType、initiatingAddress、contractAddress、msg、funds、memo。 */
export function contractExecutionParams({ initiatingAddress, contractAddress, msg, funds, memo }) {
  const p = { transactionType: "ContractExecution", initiatingAddress, contractAddress, msg: JSON.stringify(msg) };
  if (funds && funds.length) p.funds = JSON.stringify(funds.map((c) => ({ denom: c.denom, amount: String(c.amount) })));
  if (memo) p.memo = memo;
  return JSON.stringify(p);
}

/** 從某位址的案件清單挑「還沒完成、可以接續」的體驗案件 */
export function pickResumable(views, address) {
  return views.find((v) => v.case_id.startsWith("try-") && v.status === "open" && v.heirs.some((h) => h.address === address && !h.consented)) ?? null;
}

/** 11/18 SEC-4：只把「自家開案人（伺服器第 0 把鑰）開的」try- 案件當成體驗案件。
 *  heir-consent 的 open_case 不限開案人，別人也能開一件 try- 開頭、把評審列為繼承人的案件；只看 id 前綴會被導去簽別人的案件或被次數上限擋下。
 *  views＝案件查詢結果（CaseResponse，開案人欄位是 opener，見 contracts/heir-consent/src/msg.rs）。 */
export function ownTryCases(views, opener) {
  return (views ?? []).filter((v) => v && typeof v.case_id === "string" && v.case_id.startsWith("try-") && v.opener === opener);
}

/** 11/18 SEC-2：這件案件還缺哪幾位模擬繼承人的同意（依 [simA, simB] 順序）。
 *  開案成功但模擬甲／乙同意失敗時，再按一次要先補齊，否則評審簽完最多 2/3、永遠不撥付。案件不是 open 就不補。 */
export function missingSimConsents(v, simA, simB) {
  if (!v || v.status !== "open" || !Array.isArray(v.heirs)) return [];
  return [simA, simB].filter((s) => v.heirs.some((h) => h.address === s && !h.consented));
}

/** 案件查詢結果 → 前端要的精簡格式 */
export function summarize(v) {
  return {
    caseId: v.case_id,
    status: v.status,
    planHash: v.plan_hash,
    planPreimage: v.plan_preimage,
    proposalNonce: v.proposal_nonce,
    consentCount: v.consent_count,
    needed: v.needed,
    heirs: v.heirs.map((h) => ({ address: h.address, shareBps: h.share_bps, consented: h.consented, height: h.consent_height ?? null })),
    escrow: v.escrow,
    releasedHeight: v.released_height ?? null,
  };
}

/** 11/18：開案人最近 24 小時送出幾筆交易（REST tx 搜尋的結果 → 數量）。txs＝tx_responses（新到舊）。 */
export function countRecent(txResponses, now = Date.now(), windowMs = 86_400_000) {
  return (txResponses ?? []).filter((t) => {
    const at = Date.parse(t?.timestamp ?? "");
    return Number.isFinite(at) && now - at < windowMs;
  }).length;
}
