// v4 ME 原生閘門的中繼：照 ME 測試網 REST /metaearth/did/didInfo 與主帳戶的 /cosmos/auth/v1beta1/accounts 回傳，
// 轉成 IdentityRegistry.relayDidInfo 的參數。不收任何「自己填」的值：kycLevel、狀態、sub_account、主帳戶、主帳戶公鑰型別
// 都來自鏈上回應；查詢高度取自回應標頭 x-cosmos-block-height。
// sub_account 是同一把私鑰的 ethsecp256k1 位址，bech32 解碼後的 20 bytes 就是 EVM 位址（04 深化 1.3 實測）。
// 主帳戶型別只看 auth 帳戶的 pub_key.@type（DidInfo.pubkey 推不出主帳戶位址，不能當依據），而且要驗「公鑰真的推得出這個位址」：
//   ethsecp256k1＝Keccak-256(未壓縮公鑰去掉首位元組) 的後 20 bytes；secp256k1＝RIPEMD160(SHA256(壓縮公鑰))。不符就丟錯、不中繼。
import { createHash, ECDH } from "node:crypto";
import { didRef } from "./succession.ts";
import { TESTNET } from "./me.ts";
import { keccak256 } from "./keccak.ts";

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
  }
  return chk;
}

/** bech32（BIP-173）解碼，含檢查碼驗證；回傳 hrp 與資料 bytes */
export function bech32Decode(s: string): { hrp: string; bytes: Uint8Array } {
  const str = s.toLowerCase();
  if (str !== s && s.toUpperCase() !== s) throw new Error("bech32 大小寫混用");
  const pos = str.lastIndexOf("1");
  if (pos < 1 || pos + 7 > str.length) throw new Error("bech32 格式錯誤");
  const hrp = str.slice(0, pos);
  const data: number[] = [];
  for (const c of str.slice(pos + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) throw new Error("bech32 字元錯誤");
    data.push(v);
  }
  const hrpExp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  if (polymod(hrpExp.concat(data)) !== 1) throw new Error("bech32 檢查碼錯誤");
  // 5 bits → 8 bits
  let acc = 0, bits = 0;
  const out: number[] = [];
  for (const v of data.slice(0, -6)) {
    acc = (acc << 5) | v;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 0xff) !== 0) throw new Error("bech32 補位錯誤");
  return { hrp, bytes: Uint8Array.from(out) };
}

/** ME 位址（me1…）→ EVM 0x 位址（同 20 bytes） */
export function meToEvm(addr: string): string {
  const { hrp, bytes } = bech32Decode(addr);
  if (hrp !== "me" || bytes.length !== 20) throw new Error(`不是 ME 位址：${addr}`);
  return "0x" + Buffer.from(bytes).toString("hex");
}

export const KYC_LEVEL: Record<string, number> = { KYC_LEVEL_TWO: 2, KYC_LEVEL_ONE: 1 };

/** 主帳戶公鑰型別（與 IdentityRegistry.MeDid.mainKeyType 相同）：0 未上鏈｜1 Cosmos secp256k1｜2 ethsecp256k1 */
export const KEY_TYPE = { unknown: 0, cosmos: 1, eth: 2 } as const;
export const PUBKEY_TYPE_URL = {
  cosmos: "/cosmos.crypto.secp256k1.PubKey",
  eth: "/ethermint.crypto.v1.ethsecp256k1.PubKey",
} as const;

export type RelayArgs = {
  did: string; // ME ID 號碼
  didHash: string; // didRef("did:me:<號碼>")，與合約用的雜湊相同
  kycLevel: number;
  active: boolean;
  subAccount: string; // 0x…；沒有子帳戶時是零位址
  subAccountMe: string; // 原始 me1…
  mainAccount: string; // DidInfo.address 的 0x…
  mainAccountMe: string; // 原始 me1…
  mainKeyType: number; // 0 未上鏈｜1 Cosmos｜2 ethsecp256k1
  wallet: string; // 合約依規則 2b 會算出的收股錢包（不含主帳戶自證；自證後由合約保留）
  walletSource: number; // 0 無｜1 sub_account｜2 主帳戶 ethsecp256k1
  planWallet: string; // submitPlan 要填的位址：有錢包填錢包；型別未登記填主帳戶（進託管、自證後領回）；Cosmos 型且無子帳戶填零位址
  authPubKeyType: string; // auth 帳戶 pub_key.@type 原文；null 時是空字串
  meHeight: number;
  authHeight: number; // 實際讀到 auth 帳戶的高度（節點接受指定高度時＝meHeight；0＝沒查）
  raw: { kycLevel: string; status: string; regionId: string };
};

const ZERO = "0x" + "0".repeat(40);
const hex = (b: Uint8Array) => "0x" + Buffer.from(b).toString("hex");

/** secp256k1 公鑰（壓縮或未壓縮，base64）→ 依型別推出的 20 bytes 位址（0x…） */
export function addressFromPubKey(typeUrl: string, keyB64: string): string {
  const pk = Buffer.from(keyB64, "base64");
  if (pk.length !== 33 && pk.length !== 65) throw new Error(`公鑰長度不對：${pk.length}`);
  if (typeUrl === PUBKEY_TYPE_URL.eth) {
    const u = ECDH.convertKey(pk, "secp256k1", undefined, "buffer", "uncompressed") as Buffer;
    return hex(keccak256(u.subarray(1)).subarray(12));
  }
  if (typeUrl === PUBKEY_TYPE_URL.cosmos) {
    const c = ECDH.convertKey(pk, "secp256k1", undefined, "buffer", "compressed") as Buffer;
    return hex(createHash("ripemd160").update(createHash("sha256").update(c).digest()).digest());
  }
  throw new Error(`不認得的公鑰型別：${typeUrl}`);
}

type PubKey = { "@type": string; key: string } | null | undefined;
export type AuthAccount = { pub_key?: PubKey; base_account?: { pub_key?: PubKey } } | null | undefined;

/** auth 帳戶 → 主帳戶型別；pub_key null＝0；公鑰推不出主帳戶位址就丟錯 */
export function mainKeyTypeOf(mainAccount: string, account: AuthAccount): { mainKeyType: number; authPubKeyType: string } {
  const pk = account?.pub_key ?? account?.base_account?.pub_key ?? null;
  if (!pk) return { mainKeyType: KEY_TYPE.unknown, authPubKeyType: "" };
  const t = pk["@type"];
  const derived = addressFromPubKey(t, pk.key);
  if (derived.toLowerCase() !== mainAccount.toLowerCase()) {
    throw new Error(`主帳戶公鑰推不出主帳戶位址（${t}：${derived} ≠ ${mainAccount}），不中繼`);
  }
  return { mainKeyType: t === PUBKEY_TYPE_URL.eth ? KEY_TYPE.eth : KEY_TYPE.cosmos, authPubKeyType: t };
}

export type DidInfoRest = { did: string; status: string; kycLevel: string; sub_account: string; address?: string; regionId?: string };

/** DidInfo（REST 原樣）＋查詢高度＋主帳戶 auth 帳戶 → relayDidInfo 參數。純函式，方便測試。
 *  沒有 auth（舊呼叫）時主帳戶型別記 0（未登記）。 */
export function toRelayArgs(info: DidInfoRest, meHeight: number, auth?: { account: AuthAccount; height?: number }): RelayArgs {
  if (!info?.did) throw new Error("DidInfo 缺 did");
  if (!Number.isInteger(meHeight) || meHeight <= 0) throw new Error("缺 ME 區塊高度");
  const active = info.status === "DID_STATUS_ACTIVE";
  const subAccount = info.sub_account ? meToEvm(info.sub_account) : ZERO;
  const mainAccount = info.address ? meToEvm(info.address) : ZERO;
  const { mainKeyType, authPubKeyType } =
    mainAccount === ZERO ? { mainKeyType: KEY_TYPE.unknown, authPubKeyType: "" } : mainKeyTypeOf(mainAccount, auth?.account);
  // 鏈規則 108：Keccak（ethsecp256k1）主帳戶建不了子帳戶；兩者同時出現代表讀錯，合約也會 revert InconsistentDidInfo
  if (subAccount !== ZERO && mainKeyType === KEY_TYPE.eth) throw new Error("DidInfo 不一致：ethsecp256k1 主帳戶不可能有子帳戶");
  let wallet = ZERO;
  let walletSource = 0;
  if (subAccount !== ZERO) {
    wallet = subAccount;
    walletSource = 1;
  } else if (mainKeyType === KEY_TYPE.eth && mainAccount !== ZERO) {
    wallet = mainAccount;
    walletSource = 2;
  }
  const planWallet = wallet !== ZERO ? wallet : mainKeyType === KEY_TYPE.unknown ? mainAccount : ZERO;
  return {
    did: info.did,
    didHash: didRef(`did:me:${info.did}`),
    kycLevel: active ? (KYC_LEVEL[info.kycLevel] ?? 0) : 0,
    active,
    subAccount,
    subAccountMe: info.sub_account ?? "",
    mainAccount,
    mainAccountMe: info.address ?? "",
    mainKeyType,
    wallet,
    walletSource,
    planWallet,
    authPubKeyType,
    meHeight,
    authHeight: auth?.height ?? 0,
    raw: { kycLevel: info.kycLevel, status: info.status, regionId: info.regionId ?? "" },
  };
}

const UA = { "user-agent": "heirscan-engine/0.1" };
const heightOf = (r: Response) => Number(r.headers.get("grpc-metadata-x-cosmos-block-height") ?? r.headers.get("x-cosmos-block-height"));

/** 讀主帳戶 auth 帳戶：先指定高度（標頭 x-cosmos-block-height）；節點不接受就不帶，實際高度照回應標頭記。
 *  帳戶不存在（404）＝pub_key null。 */
export async function readAuthAccount(addr: string, height: number, rest = TESTNET.rest, f: typeof fetch = fetch): Promise<{ account: AuthAccount; height: number; url: string }> {
  const url = `${rest}/cosmos/auth/v1beta1/accounts/${encodeURIComponent(addr)}`;
  let r = await f(url, { headers: { ...UA, "x-cosmos-block-height": String(height) }, signal: AbortSignal.timeout(20000) });
  if (!r.ok && r.status !== 404) r = await f(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  const h = heightOf(r);
  if (r.status === 404) return { account: null, height: h, url };
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const body = await r.json();
  return { account: body.account ?? null, height: h, url };
}

/** 讀 ME 鏈上 DidInfo＋主帳戶 auth 帳戶（唯讀、不用私鑰），回傳中繼參數與查詢網址 */
export async function readDidInfoForRelay(did: string, rest = TESTNET.rest, f: typeof fetch = fetch): Promise<RelayArgs & { url: string; authUrl: string }> {
  const url = `${rest}/metaearth/did/didInfo?did=${encodeURIComponent(did)}`;
  const r = await f(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const h = heightOf(r);
  const body = await r.json();
  const info = body.info as DidInfoRest;
  if (!info?.address) throw new Error("DidInfo 缺 address（主帳戶）");
  const auth = await readAuthAccount(info.address, h, rest, f);
  return { ...toRelayArgs(info, h, auth), url, authUrl: auth.url };
}

/** M2「ME ID 參與計數」：正式註冊表 MeDidInfoRelayed 事件 → 不同 ME ID 數（排除 meHeight＝1 的模擬資料；relay 給定時另算本站中繼的）。
 *  網站伺服器 web/server/try-meid.js 的 countMeIds 是同一個規則（web/test/try-meid.test.mjs 交叉比對）。 */
export type RelayedLog = { args: { did: string; meHeight: bigint | number | string; relayer: string } };
export function countMeIds(logs: RelayedLog[], relay?: string) {
  const all = new Set<string>();
  const site = new Set<string>();
  let sim = 0;
  for (const l of logs) {
    if (BigInt(l.args.meHeight) === 1n) {
      sim++;
      continue;
    }
    const d = String(l.args.did).toLowerCase();
    all.add(d);
    if (relay && String(l.args.relayer).toLowerCase() === relay.toLowerCase()) site.add(d);
  }
  return { meIds: all.size, viaSite: site.size, relays: logs.length - sim, simulatedExcluded: sim };
}
