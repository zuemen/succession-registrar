// lib.mjs — ME 測試網 MsgCreateSubAccount 工具的核心（不讀檔、不寫檔、不印任何秘密）。
// 密碼學只用 @noble / @scure（不用 cosmjs 的 elliptic）；protobuf 只用 cosmjs-types。
import { secp256k1 } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha256";
import { ripemd160 } from "@noble/hashes/ripemd160";
import { keccak_256 } from "@noble/hashes/sha3";
import { bech32 } from "@scure/base";
import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { TxBody, AuthInfo, SignDoc, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx.js";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing.js";
import { PubKey as Secp256k1PubKeyProto } from "cosmjs-types/cosmos/crypto/secp256k1/keys.js";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx.js";

// ---------- 網路（只限測試網） ----------
export const NET = {
  chainId: "mechain_400-1",
  rest: process.env.ME_REST ?? "http://118.175.0.249:1317",
  prefix: "me",
  denom: "umec",
  gasPrice: 0.1, // umec／gas；之前測試網實測可上鏈（spike flow.mjs）
  minFee: 10n, // fee_deduct.go：fee 必須 > 10umec
};
export const TYPE_SUB = "/metaearth.kyc.MsgCreateSubAccount";
export const TYPE_ETH_PUB = "/ethermint.crypto.v1.ethsecp256k1.PubKey";
export const TYPE_COSMOS_PUB = "/cosmos.crypto.secp256k1.PubKey";

const TIMEOUT_MS = 20_000;
async function http(path, body) {
  const url = NET.rest + path;
  const init = body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : { method: "GET" };
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { j = { raw: text }; }
  return { status: r.status, json: j };
}

// ---------- 位址 ----------
export const toMe = (bytes20) => bech32.encode(NET.prefix, bech32.toWords(bytes20));
export const fromMe = (addr) => {
  const { prefix, words } = bech32.decode(addr);
  if (prefix !== NET.prefix) throw new Error("不是 me 開頭的位址");
  return Uint8Array.from(bech32.fromWords(words));
};
export const hex = (b) => Buffer.from(b).toString("hex");
export const ripemdAddr = (pub33) => ripemd160(sha256(pub33)); // Cosmos secp256k1
export const keccakAddr = (pub33) =>
  keccak_256(secp256k1.ProjectivePoint.fromHex(pub33).toRawBytes(false).slice(1)).slice(-20); // Ethermint ethsecp256k1

// ---------- 助記詞 → 候選金鑰 ----------
export const PATHS = [];
for (let i = 0; i < 5; i++) PATHS.push(`m/44'/60'/0'/0/${i}`);
for (let i = 0; i < 5; i++) PATHS.push(`m/44'/118'/0'/0/${i}`);

export function normalizeMnemonic(m) {
  return String(m ?? "").normalize("NFKD").trim().toLowerCase().split(/\s+/).join(" ");
}

/** 回傳 { match, tried }；match = { path, algo, priv, pub } 或 null。錯誤訊息不含任何助記詞內容。 */
export function findKey(mnemonic, targetMe, paths = PATHS) {
  const m = normalizeMnemonic(mnemonic);
  if (!validateMnemonic(m, wordlist)) throw new Error("助記詞格式不正確（字數或拼字或檢查碼不對）。內容不會顯示。");
  const target = hex(fromMe(targetMe));
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(m));
  const tried = [];
  let match = null;
  for (const path of paths) {
    const k = root.derive(path);
    const pub = k.publicKey; // 33 bytes 壓縮
    for (const [algo, fn] of [["keccak", keccakAddr], ["ripemd", ripemdAddr]]) {
      const a = toMe(fn(pub));
      const hit = hex(fn(pub)) === target;
      tried.push({ path, algo, address: a, hit });
      if (hit && !match) match = { path, algo, priv: k.privateKey, pub };
    }
  }
  return { match, tried };
}

/** 從私鑰建簽署者（拋棄式測試鑰用）。 */
export function signerFromPriv(priv, algo) {
  const pub = secp256k1.getPublicKey(priv, true);
  return { priv, pub, algo };
}
export function signerAddress(s) {
  return toMe(s.algo === "keccak" ? keccakAddr(s.pub) : ripemdAddr(s.pub));
}

// ---------- 訊息 ----------
function varint(n) { const o = []; while (n > 127) { o.push((n & 127) | 128); n >>>= 7; } o.push(n); return o; }
function pbString(field, s) {
  if (!s) return [];
  const b = new TextEncoder().encode(s);
  return [(field << 3) | 2, ...varint(b.length), ...b];
}
/** metaearth.kyc.MsgCreateSubAccount { creator=1, sub_account=2, sub_account_pubkey=3 }（proto/metaearth/kyc/tx.proto） */
export function encodeMsgCreateSubAccount({ creator, subAccount, subAccountPubkey }) {
  return Uint8Array.from([...pbString(1, creator), ...pbString(2, subAccount), ...pbString(3, subAccountPubkey)]);
}
/** 子帳戶 = 同一把鑰的 Ethermint（Keccak）位址；pubkey 欄位是 SDK 的 JSON 字串格式（me-hub PubKeyFromString 解析）。 */
export function subAccountFor(pub33) {
  return {
    subAccount: toMe(keccakAddr(pub33)),
    subAccountPubkey: JSON.stringify({ "@type": TYPE_ETH_PUB, key: Buffer.from(pub33).toString("base64") }),
  };
}
export function anyMsgCreateSubAccount(v) {
  return { typeUrl: TYPE_SUB, value: encodeMsgCreateSubAccount(v) };
}
export function anyMsgSend(from, to, amount) {
  return {
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: MsgSend.encode({ fromAddress: from, toAddress: to, amount: [{ denom: NET.denom, amount: String(amount) }] }).finish(),
  };
}

// ---------- 簽章 ----------
/** 公鑰 Any：Keccak 帳戶必須用 ethsecp256k1（位址＝Keccak），RIPEMD 帳戶用 Cosmos secp256k1。兩者 proto 都是 { bytes key = 1 }。 */
export function pubkeyAny(s) {
  return {
    typeUrl: s.algo === "keccak" ? TYPE_ETH_PUB : TYPE_COSMOS_PUB,
    value: Secp256k1PubKeyProto.encode({ key: s.pub }).finish(),
  };
}
/** ethsecp256k1：secp256k1 簽 keccak256(signBytes)，64 bytes r||s（ethermint VerifySignature 會去掉 V）。
 *  Cosmos secp256k1：簽 sha256(signBytes)，64 bytes r||s（low-s）。 */
export function signBytes(s, bytes) {
  const digest = s.algo === "keccak" ? keccak_256(bytes) : sha256(bytes);
  const sig = secp256k1.sign(digest, s.priv, { lowS: true });
  const out = sig.toCompactRawBytes();
  // 本地自我驗證：同鏈上 VerifySignature 的算法
  if (!secp256k1.verify(out, digest, s.pub)) throw new Error("本地簽章自我驗證失敗");
  return out;
}

export async function getAccount(addr) {
  const { status, json } = await http(`/cosmos/auth/v1beta1/accounts/${addr}`);
  if (status === 404 || json?.code === 5) return null;
  if (!json.account) throw new Error("讀帳戶失敗：" + JSON.stringify(json).slice(0, 300));
  const a = json.account.base_account ?? json.account;
  return { accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence), pubKey: a.pub_key ?? null };
}
export async function getBalance(addr) {
  const { json } = await http(`/cosmos/bank/v1beta1/balances/${addr}`);
  return BigInt(json.balances?.find((b) => b.denom === NET.denom)?.amount ?? "0");
}
export async function getChainId() {
  // node_info 在測試網偶爾 30 秒不回（11/12 實測），改讀最新區塊的 chain_id；版本另從 RPC abci_info 讀，讀不到不影響
  const { json } = await http(`/cosmos/base/tendermint/v1beta1/blocks/latest`);
  let version = "未知";
  try {
    const rpc = NET.rest.replace(/:1317$/, ":26657");
    const r = await fetch(`${rpc}/abci_info`, { signal: AbortSignal.timeout(8000) });
    version = (await r.json()).result?.response?.version ?? version;
  } catch {}
  return { network: json.block?.header?.chain_id, version };
}
export async function didByAddress(addr) {
  const { json } = await http(`/metaearth/did/did?address=${addr}`);
  return json.info ?? null;
}
export async function didInfo(did) {
  const { json } = await http(`/metaearth/did/didInfo?did=${did}`);
  return json.info ?? null;
}
export async function didBySubAccount(sub) {
  const { json } = await http(`/metaearth/kyc/QuerySubAccountDidResponse?sub_account=${sub}`);
  return json;
}

/** 組簽好的 TxRaw bytes。fee=0 只用於 simulate（me-hub fee_deduct.go simulate 時不扣費）。 */
export function buildTx({ signer, messages, memo = "", accountNumber, sequence, gasLimit, feeAmount }) {
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages, memo })).finish();
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [{ publicKey: pubkeyAny(signer), modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } }, sequence }],
      fee: { amount: feeAmount > 0n ? [{ denom: NET.denom, amount: String(feeAmount) }] : [], gasLimit },
    }),
  ).finish();
  const doc = SignDoc.encode({ bodyBytes, authInfoBytes, chainId: NET.chainId, accountNumber }).finish();
  const sig = signBytes(signer, doc);
  return TxRaw.encode({ bodyBytes, authInfoBytes, signatures: [sig] }).finish();
}

/** /cosmos/tx/v1beta1/simulate：不上鏈。注意 SDK simulate 不驗簽章、不比對公鑰與位址（cosmos-sdk ante sigverify.go），
 *  所以本工具另做本地驗簽與公鑰→位址比對；真正驗簽只有廣播時才發生。 */
export async function simulate(txBytes) {
  const { json } = await http(`/cosmos/tx/v1beta1/simulate`, { tx_bytes: Buffer.from(txBytes).toString("base64") });
  if (json.gas_info) return { ok: true, gasUsed: BigInt(json.gas_info.gas_used), raw: json };
  return { ok: false, error: json.message ?? JSON.stringify(json).slice(0, 500), code: json.code, raw: json };
}

export async function broadcast(txBytes) {
  const { json } = await http(`/cosmos/tx/v1beta1/txs`, { tx_bytes: Buffer.from(txBytes).toString("base64"), mode: "BROADCAST_MODE_SYNC" });
  const r = json.tx_response;
  if (!r) return { ok: false, error: JSON.stringify(json).slice(0, 500) };
  if (r.code !== 0) return { ok: false, stage: "CheckTx", code: r.code, codespace: r.codespace, error: r.raw_log, txhash: r.txhash };
  // 等出塊（每次查詢都有逾時；最多約 60 秒）
  for (let i = 0; i < 20; i++) {
    await new Promise((res) => setTimeout(res, 3000));
    const q = await http(`/cosmos/tx/v1beta1/txs/${r.txhash}`);
    const t = q.json.tx_response;
    if (t) return { ok: t.code === 0, stage: "DeliverTx", code: t.code, codespace: t.codespace, error: t.code ? t.raw_log : "", txhash: r.txhash, height: t.height, gasUsed: t.gas_used };
  }
  return { ok: false, stage: "timeout", error: "60 秒內查不到交易結果，請用 txhash 自行查詢", txhash: r.txhash };
}

/** simulate → 依 gas 算費用 → 回傳正式要廣播的 bytes（不廣播）。 */
export async function prepare({ signer, address, messages, memo }) {
  const acc = await getAccount(address);
  if (!acc) return { ok: false, error: "鏈上查不到這個帳戶（沒收過幣）。請先領測試幣。" };
  const sim = await simulate(buildTx({ signer, messages, memo, accountNumber: acc.accountNumber, sequence: acc.sequence, gasLimit: 2_000_000n, feeAmount: 0n }));
  if (!sim.ok) return { ok: false, stage: "simulate", ...sim, account: acc };
  const gasLimit = (sim.gasUsed * 15n) / 10n + 10_000n;
  let fee = BigInt(Math.ceil(Number(gasLimit) * NET.gasPrice));
  if (fee <= NET.minFee) fee = NET.minFee + 1n;
  const txBytes = buildTx({ signer, messages, memo, accountNumber: acc.accountNumber, sequence: acc.sequence, gasLimit, feeAmount: fee });
  return { ok: true, gasUsed: sim.gasUsed, gasLimit, fee, txBytes, account: acc };
}
