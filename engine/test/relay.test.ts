import { test } from "node:test";
import assert from "node:assert/strict";
import { addressFromPubKey, bech32Decode, countMeIds, meToEvm, readAuthAccount, readDidInfoForRelay, toRelayArgs } from "../src/relay.ts";
import { didRef } from "../src/succession.ts";

// 測試網樣本 DID 1788228745701 的子帳戶（2026-11-11 REST 實測回傳）；04 深化 1.3 已核對它的 ethsecp256k1 公鑰位址是 0x277c…a9b4
const SUB = "me1ya7xmdc765w9nwaqw3fvmr2tn73xh2d5f3vyrc";

test("bech32：ME 子帳戶解碼成 20 bytes EVM 位址", () => {
  const evm = meToEvm(SUB);
  assert.match(evm, /^0x[0-9a-f]{40}$/);
  assert.ok(evm.startsWith("0x277c") && evm.endsWith("a9b4"));
});

test("bech32：檢查碼錯一個字就拒絕", () => {
  const bad = SUB.slice(0, -1) + (SUB.endsWith("c") ? "q" : "c");
  assert.throws(() => bech32Decode(bad), /檢查碼/);
  assert.throws(() => meToEvm("cosmos1ya7xmdc765w9nwaqw3fvmr2tn73xh2d5f3vyrc"));
});

test("DidInfo → 中繼參數：等級、狀態、子帳戶、高度都照鏈上", () => {
  const a = toRelayArgs({ did: "1788228745701", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: SUB, regionId: "chn" }, 5263237);
  assert.equal(a.kycLevel, 2);
  assert.equal(a.active, true);
  assert.equal(a.subAccount, meToEvm(SUB));
  assert.equal(a.meHeight, 5263237);
  assert.equal(a.didHash, didRef("did:me:1788228745701"));
});

test("KYC 一級、沒有子帳戶 → 等級 1、零位址（沒有可收股的錢包）", () => {
  const a = toRelayArgs({ did: "1", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_ONE", sub_account: "" }, 10);
  assert.equal(a.kycLevel, 1);
  assert.equal(a.subAccount, "0x" + "0".repeat(40));
});

test("DID 不是 ACTIVE → 等級寫 0；沒有高度 → 拒絕", () => {
  assert.equal(toRelayArgs({ did: "1", status: "DID_STATUS_REVOKED", kycLevel: "KYC_LEVEL_TWO", sub_account: "" }, 10).kycLevel, 0);
  assert.throws(() => toRelayArgs({ did: "1", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO", sub_account: "" }, NaN), /高度/);
});

// ---------------- 規則 2b：主帳戶型別（auth 帳戶 pub_key.@type）＋公鑰推位址 ----------------
// 固定測資：測試網上公開的測試帳號，同一把公鑰兩種位址算法（2026-11-12 REST 實測兩個帳號都存在）
const PK = "A5AONMO1fZyUraBoaKrXRH0/F832XWD4mLxRgmGrAckc";
const COSMOS_ME = "me1npamyg2lnnv2f9czqne93j6u2v7u4v89yemxxc"; // RIPEMD160(SHA256(壓縮公鑰))
const ETH_ME = "me1lfr0r096aj9fgf3k2sapawn0chpnw7gxdw0vcn"; // Keccak 位址
const ETH_0X = "0xfa46f1bcbaec8a942636543a1eba6fc5c3377906";
const T_COSMOS = "/cosmos.crypto.secp256k1.PubKey";
const T_ETH = "/ethermint.crypto.v1.ethsecp256k1.PubKey";
const ZERO = "0x" + "0".repeat(40);
const base = { did: "1788228745799", status: "DID_STATUS_ACTIVE", kycLevel: "KYC_LEVEL_TWO" };

test("公鑰推位址：ethsecp256k1＝Keccak 後 20 bytes；secp256k1＝RIPEMD160(SHA256)", () => {
  assert.equal(addressFromPubKey(T_ETH, PK), ETH_0X);
  assert.equal(meToEvm(ETH_ME), ETH_0X);
  assert.equal(addressFromPubKey(T_COSMOS, PK), meToEvm(COSMOS_ME));
  assert.throws(() => addressFromPubKey("/foo.PubKey", PK), /不認得/);
});

test("主帳戶 pub_key null（沒送過交易）→ 型別 0、沒有錢包、planWallet＝主帳戶（進託管、自證後領回）", () => {
  const a = toRelayArgs({ ...base, sub_account: "", address: ETH_ME }, 100, { account: { pub_key: null }, height: 100 });
  assert.equal(a.mainKeyType, 0);
  assert.equal(a.mainAccount, ETH_0X);
  assert.equal(a.mainAccountMe, ETH_ME);
  assert.equal(a.wallet, ZERO);
  assert.equal(a.walletSource, 0);
  assert.equal(a.planWallet, ETH_0X);
  assert.equal(a.authPubKeyType, "");
  assert.equal(a.authHeight, 100);
});

test("主帳戶 Cosmos secp256k1、沒有子帳戶 → 型別 1、沒有錢包、planWallet＝零位址", () => {
  const a = toRelayArgs({ ...base, sub_account: "", address: COSMOS_ME }, 100, { account: { pub_key: { "@type": T_COSMOS, key: PK } }, height: 100 });
  assert.equal(a.mainKeyType, 1);
  assert.equal(a.authPubKeyType, T_COSMOS);
  assert.equal(a.wallet, ZERO);
  assert.equal(a.planWallet, ZERO);
});

test("主帳戶 ethsecp256k1 → 型別 2、錢包＝主帳戶（來源 2）、planWallet＝主帳戶", () => {
  const a = toRelayArgs({ ...base, sub_account: "", address: ETH_ME }, 100, { account: { pub_key: { "@type": T_ETH, key: PK } }, height: 100 });
  assert.equal(a.mainKeyType, 2);
  assert.equal(a.wallet, ETH_0X);
  assert.equal(a.walletSource, 2);
  assert.equal(a.planWallet, ETH_0X);
});

test("有子帳戶（主帳戶 Cosmos）→ 錢包＝子帳戶（來源 1）、planWallet＝子帳戶", () => {
  const a = toRelayArgs({ ...base, sub_account: SUB, address: COSMOS_ME }, 100, { account: { pub_key: { "@type": T_COSMOS, key: PK } } });
  assert.equal(a.wallet, meToEvm(SUB));
  assert.equal(a.walletSource, 1);
  assert.equal(a.planWallet, meToEvm(SUB));
});

test("公鑰推不出主帳戶位址 → 丟錯、不中繼（型別寫錯或帳戶對不上）", () => {
  assert.throws(
    () => toRelayArgs({ ...base, sub_account: "", address: COSMOS_ME }, 100, { account: { pub_key: { "@type": T_ETH, key: PK } } }),
    /推不出/,
  );
  assert.throws(
    () => toRelayArgs({ ...base, sub_account: "", address: ETH_ME }, 100, { account: { pub_key: { "@type": T_COSMOS, key: PK } } }),
    /推不出/,
  );
});

test("有子帳戶但主帳戶是 ethsecp256k1 → 丟錯（鏈規則 108，合約也會 InconsistentDidInfo）", () => {
  assert.throws(
    () => toRelayArgs({ ...base, sub_account: SUB, address: ETH_ME }, 100, { account: { pub_key: { "@type": T_ETH, key: PK } } }),
    /不一致/,
  );
});

/** 假 fetch：記錄每次請求的標頭，依網址與是否帶高度回應 */
function fakeFetch(opts: { acceptHeight: boolean; account: unknown | 404 }) {
  const calls: { url: string; headers: Record<string, string>; signal: unknown }[] = [];
  const f = (async (url: string, init: { headers: Record<string, string>; signal: unknown }) => {
    calls.push({ url, headers: init.headers, signal: init.signal });
    if (url.includes("/metaearth/did/didInfo")) {
      return new Response(JSON.stringify({ info: { ...base, sub_account: "", address: ETH_ME } }), {
        headers: { "grpc-metadata-x-cosmos-block-height": "500" },
      });
    }
    const withH = "x-cosmos-block-height" in init.headers;
    if (withH && !opts.acceptHeight) return new Response("{}", { status: 400, headers: { "grpc-metadata-x-cosmos-block-height": "0" } });
    const h = withH ? init.headers["x-cosmos-block-height"] : "512";
    if (opts.account === 404) return new Response(JSON.stringify({ code: 5 }), { status: 404, headers: { "grpc-metadata-x-cosmos-block-height": h } });
    return new Response(JSON.stringify({ account: opts.account }), { headers: { "grpc-metadata-x-cosmos-block-height": h } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

test("readDidInfoForRelay：auth 帳戶照 DidInfo 高度查（標頭 x-cosmos-block-height）、兩個請求都有逾時", async () => {
  const { f, calls } = fakeFetch({ acceptHeight: true, account: { pub_key: { "@type": T_ETH, key: PK } } });
  const a = await readDidInfoForRelay("1788228745799", "http://node", f);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].headers["x-cosmos-block-height"], "500");
  assert.ok(calls.every((c) => c.signal instanceof AbortSignal));
  assert.equal(a.meHeight, 500);
  assert.equal(a.authHeight, 500);
  assert.equal(a.wallet, ETH_0X);
  assert.match(a.authUrl, /\/cosmos\/auth\/v1beta1\/accounts\/me1lfr0r/);
});

test("readAuthAccount：節點不接受指定高度 → 不帶重查、記實際高度；帳戶不存在（404）＝pub_key null", async () => {
  const x = fakeFetch({ acceptHeight: false, account: { pub_key: null } });
  const r = await readAuthAccount(ETH_ME, 500, "http://node", x.f);
  assert.equal(x.calls.length, 2);
  assert.equal("x-cosmos-block-height" in x.calls[1].headers, false);
  assert.equal(r.height, 512);
  const y = fakeFetch({ acceptHeight: true, account: 404 });
  const r2 = await readAuthAccount(ETH_ME, 500, "http://node", y.f);
  assert.equal(r2.account, null);
  assert.equal(toRelayArgs({ ...base, sub_account: "", address: ETH_ME }, 500, r2).mainKeyType, 0);
});

test("M2 計數：同一個 ME ID 中繼多次只算 1；meHeight＝1 的模擬資料不算；本站中繼另計", () => {
  const R = "0x" + "a".repeat(40);
  const L = (did: string, h: number, relayer = "0x" + "b".repeat(40)) => ({ args: { did, meHeight: BigInt(h), relayer } });
  assert.deepEqual(countMeIds([L("0x01", 5), L("0x01", 6), L("0x02", 7, R), L("0x03", 1)], R), { meIds: 2, viaSite: 1, relays: 3, simulatedExcluded: 1 });
  assert.deepEqual(countMeIds([]), { meIds: 0, viaSite: 0, relays: 0, simulatedExcluded: 0 });
});
