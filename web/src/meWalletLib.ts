// Meta Earth Wallet（Chrome 擴充）連線與簽署的純邏輯（MeWallet.tsx 用；web/test/me-wallet.test.mjs 以假 window.meWallet 測）。
//
// 重要：window.meWallet 是擴充 v3.5.10 注入的介面，**ME 沒有公開文件**，以下格式照擴充原始碼（injectedScript.js／background.js）讀出，
// 擴充改版可能變動。它不支援 EIP-1193／EIP-712／WalletConnect，只能簽 Cosmos 交易（這裡用 ContractExecution＝CosmWasm 執行）。
//   connect(paramsStr)            paramsStr＝JSON 字串 {appName, icon}  → {status:"success", addressList:[…]}／{status:"error", code|message}
//   getAccount(paramsStr)         paramsStr＝JSON 字串 {address?}       → {status:"success", addressList:[{address, accountName, isActive,…}]} 或 {detail}
//   requestTransaction(paramsStr) paramsStr＝JSON 字串 {transactionType:"ContractExecution", initiatingAddress, contractAddress, msg(JSON 字串), funds?(JSON 字串), memo?}
//                                 → {txHash}／{status:"error", code, message}／{status:"error", message:"cancelled"}
//   on('accountsChanged', cb)     cb(addressList: string[])
// 注意：所有參數都是「字串」；msg 與 funds 在物件裡也要先 JSON.stringify（擴充用 typeof === "string" 檢查）。

export const ME_WALLET_STORE_URL = "https://chromewebstore.google.com/detail/meta-earth-wallet/baokghoddjopfpobfonciijjedpfbnfc";

/** heir-consent 合約（ME 測試網；11/19 起 v0.2，code 24，2026-11-18 部署；和 proxy-vercel/lib/try-meconsent-core.js 的 ME_CONSENT 一致，測試會比對） */
export const ME_CONSENT = {
  chainId: "mechain_400-1",
  rpc: "http://118.175.0.249:26657",
  rest: "http://118.175.0.249:1317",
  codeId: 24,
  contract: "me1yd6hfm2ws7sq4jwe5eam0vzz5rgfzphvlj9nxde05xzre9r43sgsh90lr8",
  denom: "umec",
} as const;

export type MeWalletResult = { status?: string; code?: string; message?: string; txHash?: string; addressList?: unknown[]; detail?: unknown };
export interface MeWalletApi {
  connect(paramsStr: string): Promise<MeWalletResult>;
  getAccount(paramsStr: string): Promise<MeWalletResult>;
  requestTransaction(paramsStr: string): Promise<MeWalletResult>;
  on?(event: "accountsChanged", cb: (list: string[]) => void): void;
  off?(event: "accountsChanged", cb: (list: string[]) => void): void;
}

type Host = { meWallet?: unknown };

export function getMeWallet(host: Host = globalThis as unknown as Host): MeWalletApi | null {
  const w = host.meWallet as Partial<MeWalletApi> | undefined;
  if (!w || typeof w.connect !== "function" || typeof w.requestTransaction !== "function" || typeof w.getAccount !== "function") return null;
  return w as MeWalletApi;
}

/** 擴充的注入腳本是非同步載入的：頁面剛開時可能還沒有 window.meWallet，等一下再判斷 */
export async function waitForMeWallet(timeoutMs = 1500, host: Host = globalThis as unknown as Host, stepMs = 100): Promise<MeWalletApi | null> {
  const t0 = Date.now();
  for (;;) {
    const w = getMeWallet(host);
    if (w || Date.now() - t0 >= timeoutMs) return w;
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** addressList 可能是字串陣列（connect）或物件陣列（getAccount）；有 isActive 的排前面 */
export function addressesOf(r: MeWalletResult | null | undefined): string[] {
  const list = Array.isArray(r?.addressList) ? r!.addressList : [];
  const items = list
    .map((x) => (typeof x === "string" ? { address: x, active: false } : { address: String((x as { address?: unknown })?.address ?? ""), active: !!(x as { isActive?: unknown })?.isActive }))
    .filter((x) => /^me1[02-9ac-hj-np-z]{38,}$/.test(x.address));
  items.sort((a, b) => Number(b.active) - Number(a.active));
  return [...new Set(items.map((x) => x.address))];
}

export class MeWalletError extends Error {
  code: string;
  cancelled: boolean;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.cancelled = code === "TX_USER_REJECTED" || code === "AUTH_USER_REJECTED" || code === "CANCELLED" || code === "TX_POPUP_CLOSED" || code === "AUTH_POPUP_CLOSED";
  }
}

const PLAIN: Record<string, string> = {
  CANCELLED: "你在錢包視窗按了取消，沒有送出任何東西。",
  AUTH_USER_REJECTED: "你在錢包視窗拒絕了連線。",
  AUTH_POPUP_CLOSED: "錢包視窗在確認前被關掉了。",
  AUTH_NO_ADDRESS_SELECTED: "錢包裡沒有選擇要授權的位址。",
  TX_USER_REJECTED: "你在錢包視窗拒絕了簽署，沒有送出任何交易。",
  TX_POPUP_CLOSED: "錢包視窗在確認前被關掉了，沒有送出任何交易。",
  TX_SESSION_EXPIRED: "錢包對這個網頁的授權過期了，請重新連線。",
  TX_SIGNER_NOT_PERMITTED: "這個位址沒有授權給本網頁，請重新連線並勾選它。",
  TX_GAS_ESTIMATE_FAILED: "錢包試算手續費失敗：常見原因是錢包不在測試網（請切到 Testnet）、餘額不足，或案件已完成。",
  TX_SUBMIT_FAILED: "交易送出失敗，請稍後再試。",
  TX_CONTRACT_ADDRESS_INVALID: "合約位址格式不對。",
  TX_CONTRACT_MSG_INVALID: "要簽的內容格式不對。",
  BRIDGE_REQUEST_TIMEOUT: "等錢包回應逾時（5 分鐘），請重試。",
  BRIDGE_TRANSPORT_UNAVAILABLE: "擴充沒有回應，請重新整理頁面再試。",
  NO_WALLET: "這個瀏覽器沒有安裝 Meta Earth Wallet 擴充。",
  NO_ADDRESS: "錢包沒有回傳任何 me1 位址。",
};
export const explainMeError = (code: string, fallback = "") => PLAIN[code] ?? (fallback || `錢包回報錯誤（${code}）`);

function check(r: MeWalletResult | null | undefined): MeWalletResult {
  if (r && r.status === "error") {
    const code = r.code || (r.message === "cancelled" ? "CANCELLED" : r.message === "not authorized" ? "TX_SESSION_EXPIRED" : "UNKNOWN");
    throw new MeWalletError(code, explainMeError(code, r.message));
  }
  return r ?? {};
}

/** 連線：跳出錢包視窗讓使用者選位址；回授權的 me1 位址（第一個是目前使用中的） */
export async function meConnect(api: MeWalletApi, appName = "圍爐 Hearthround", icon?: string): Promise<string[]> {
  const r = check(await api.connect(JSON.stringify(icon ? { appName, icon } : { appName })));
  let list = addressesOf(r);
  try {
    const acc = check(await api.getAccount(JSON.stringify(list[0] ? { address: list[0] } : {})));
    const more = addressesOf(acc);
    if (more.length) list = [...new Set([...more.filter((a) => list.length === 0 || list.includes(a)), ...list])];
  } catch {
    /* getAccount 失敗不影響連線結果 */
  }
  if (!list.length) throw new MeWalletError("NO_ADDRESS", explainMeError("NO_ADDRESS"));
  return list;
}

export function contractExecutionParams(p: { initiatingAddress: string; contractAddress: string; msg: unknown; funds?: { denom: string; amount: string | number }[]; memo?: string }): string {
  const o: Record<string, string> = {
    transactionType: "ContractExecution",
    initiatingAddress: p.initiatingAddress,
    contractAddress: p.contractAddress,
    msg: JSON.stringify(p.msg),
  };
  if (p.funds && p.funds.length) o.funds = JSON.stringify(p.funds.map((c) => ({ denom: c.denom, amount: String(c.amount) })));
  if (p.memo) o.memo = p.memo;
  return JSON.stringify(o);
}

/** 用錢包簽「同意」：送出的是 MsgExecuteContract{consent:{case_id, plan_hash}}，簽名人就是同意的人 */
export async function meSignConsent(
  api: MeWalletApi,
  a: { address: string; caseId: string; planHash: string; contract?: string },
): Promise<string> {
  const params = contractExecutionParams({
    initiatingAddress: a.address,
    contractAddress: a.contract ?? ME_CONSENT.contract,
    msg: { consent: { case_id: a.caseId, plan_hash: a.planHash } },
    memo: "Hearthround consent",
  });
  const r = check(await api.requestTransaction(params));
  if (typeof r.txHash !== "string" || !r.txHash) throw new MeWalletError("TX_RESULT_INVALID", "錢包沒有回傳交易雜湊。");
  return r.txHash.toUpperCase();
}

/** 鏈上原始紀錄（ME 測試網 REST；Cosmos 交易雜湊） */
export const meTxRestUrl = (hash: string) => `${ME_CONSENT.rest}/cosmos/tx/v1beta1/txs/${hash}`;
