// v4 ME 原生閘門的中繼：照 ME 測試網 REST /metaearth/did/didInfo 的回傳，轉成 IdentityRegistry.relayDidInfo 的參數。
// 不收任何「自己填」的值：kycLevel、狀態、sub_account 都來自鏈上回應；查詢高度取自回應標頭 x-cosmos-block-height。
// sub_account 是同一把私鑰的 ethsecp256k1 位址，bech32 解碼後的 20 bytes 就是 EVM 位址（04 深化 1.3 實測）。
import { didRef } from "./succession.ts";
import { TESTNET } from "./me.ts";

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

export type RelayArgs = {
  did: string; // ME ID 號碼
  didHash: string; // didRef("did:me:<號碼>")，與合約用的雜湊相同
  kycLevel: number;
  active: boolean;
  subAccount: string; // 0x…；沒有子帳戶時是零位址
  subAccountMe: string; // 原始 me1…
  meHeight: number;
  raw: { kycLevel: string; status: string; regionId: string };
};

const ZERO = "0x" + "0".repeat(40);

/** DidInfo（REST 原樣）＋查詢高度 → relayDidInfo 參數。純函式，方便測試。 */
export function toRelayArgs(info: { did: string; status: string; kycLevel: string; sub_account: string; regionId?: string }, meHeight: number): RelayArgs {
  if (!info?.did) throw new Error("DidInfo 缺 did");
  if (!Number.isInteger(meHeight) || meHeight <= 0) throw new Error("缺 ME 區塊高度");
  const active = info.status === "DID_STATUS_ACTIVE";
  return {
    did: info.did,
    didHash: didRef(`did:me:${info.did}`),
    kycLevel: active ? (KYC_LEVEL[info.kycLevel] ?? 0) : 0,
    active,
    subAccount: info.sub_account ? meToEvm(info.sub_account) : ZERO,
    subAccountMe: info.sub_account ?? "",
    meHeight,
    raw: { kycLevel: info.kycLevel, status: info.status, regionId: info.regionId ?? "" },
  };
}

/** 讀 ME 鏈上 DidInfo（唯讀、不用私鑰），回傳中繼參數與查詢網址 */
export async function readDidInfoForRelay(did: string, rest = TESTNET.rest): Promise<RelayArgs & { url: string }> {
  const url = `${rest}/metaearth/did/didInfo?did=${encodeURIComponent(did)}`;
  const r = await fetch(url, { headers: { "user-agent": "heirscan-engine/0.1" } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const h = Number(r.headers.get("grpc-metadata-x-cosmos-block-height") ?? r.headers.get("x-cosmos-block-height"));
  const body = await r.json();
  return { ...toRelayArgs(body.info, h), url };
}
