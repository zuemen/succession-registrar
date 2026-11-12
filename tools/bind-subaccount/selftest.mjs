#!/usr/bin/env node
// selftest.mjs — 只用拋棄式測試鑰，在測試網實測 bind.mjs 用的「找鑰＋組交易＋簽章＋simulate／廣播」。
// 拋棄鑰存 heirscan/.secrets/bind-selftest.json（.gitignore 擋），不印私鑰或助記詞。結果寫 selftest-result.json（無秘密）。
// 另做一項唯讀 simulate：以本人 ME ID 主帳戶為 creator、隨機公鑰，看鏈對 Keccak 主帳戶回什麼（simulate 不上鏈、不改狀態、不用本人金鑰）。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { secp256k1 } from "@noble/curves/secp256k1";
import * as L from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SECRETS = resolve(here, "../../.secrets");
const KEYFILE = resolve(SECRETS, "bind-selftest.json");
const OUT = resolve(here, "selftest-result.json");
// T6 要查的主帳戶由環境變數 ME_MAIN 給（個人帳戶位址不寫死在程式裡）；沒給就略過 T6
const USER_MAIN = process.env.ME_MAIN ?? "";
const res = { at: new Date().toISOString(), chain: L.NET.chainId, tests: [] };
const rec = (name, ok, extra = {}) => {
  res.tests.push({ name, ok, ...extra });
  writeFileSync(OUT, JSON.stringify(res, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  console.log(ok ? "PASS" : "FAIL", name, JSON.stringify(extra, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
};

const node = await L.getChainId();
if (node.network !== L.NET.chainId) throw new Error("不是測試網");
res.nodeVersion = node.version;

// 拋棄鑰：一組新助記詞，故意放在 m/44'/60'/0'/0/2 的 Keccak 位址，驗證 findKey 會掃到索引 2
if (!existsSync(KEYFILE)) {
  mkdirSync(SECRETS, { recursive: true });
  writeFileSync(KEYFILE, JSON.stringify({ note: "bind-subaccount selftest 拋棄式測試網金鑰", mnemonic: generateMnemonic(wordlist, 256) }, null, 2), { mode: 0o600 });
}
const { mnemonic } = JSON.parse(readFileSync(KEYFILE, "utf8"));
const { HDKey } = await import("@scure/bip32");
const { mnemonicToSeedSync } = await import("@scure/bip39");
const k2 = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic)).derive("m/44'/60'/0'/0/2");
const keccakTarget = L.toMe(L.keccakAddr(k2.publicKey));
const ripemdTarget = L.toMe(L.ripemdAddr(HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic)).derive("m/44'/118'/0'/0/3").publicKey));
res.throwaway = { keccak_60_idx2: keccakTarget, keccak_0x: "0x" + L.hex(L.fromMe(keccakTarget)), ripemd_118_idx3: ripemdTarget };

// T1 找鑰（兩種算法、不同索引）
const f1 = L.findKey(mnemonic, keccakTarget);
rec("T1a findKey 找到 Keccak 位址（路徑 60、索引 2）", f1.match?.path === "m/44'/60'/0'/0/2" && f1.match?.algo === "keccak", { path: f1.match?.path, algo: f1.match?.algo, candidates: f1.tried.length });
const f2 = L.findKey(mnemonic, ripemdTarget);
rec("T1b findKey 找到 RIPEMD 位址（路徑 118、索引 3）", f2.match?.path === "m/44'/118'/0'/0/3" && f2.match?.algo === "ripemd", { path: f2.match?.path, algo: f2.match?.algo });
let bad = false; try { L.findKey("abandon abandon wrong", keccakTarget); } catch (e) { bad = !/abandon|wrong/.test(e.message); }
rec("T1c 助記詞錯誤時錯誤訊息不含助記詞內容", bad);
const signerK = { priv: f1.match.priv, pub: f1.match.pub, algo: "keccak" };

// 部署帳號（Cosmos RIPEMD，路徑 118/0）出資
const dep = JSON.parse(readFileSync(resolve(SECRETS, "demo-keys.json"), "utf8")).deployer;
const fd = L.findKey(dep, "me1hswc42v0cpf4p82t0wtptgq3rn9g7d4vk378pz");
const signerD = { priv: fd.match.priv, pub: fd.match.pub, algo: fd.match.algo };
rec("T1d 部署帳號以 RIPEMD／118 找到", fd.match?.algo === "ripemd", { path: fd.match?.path });
const DEP = "me1hswc42v0cpf4p82t0wtptgq3rn9g7d4vk378pz";

// T2 Cosmos secp256k1 簽章：部署帳號轉 0.2 MEC 給 Keccak 拋棄鑰（不足才轉）
const balK = await L.getBalance(keccakTarget);
if (balK < 100_000n) {
  const p = await L.prepare({ signer: signerD, address: DEP, messages: [L.anyMsgSend(DEP, keccakTarget, 200_000n)], memo: "selftest fund" });
  if (!p.ok) { rec("T2 部署帳號 → 拋棄鑰 轉帳（Cosmos secp256k1 簽章）", false, p); process.exit(1); }
  const b = await L.broadcast(p.txBytes);
  rec("T2 部署帳號 → 拋棄鑰 轉帳（Cosmos secp256k1 簽章）", b.ok, { txhash: b.txhash, height: b.height, code: b.code, error: b.error, fee: p.fee });
} else rec("T2 拋棄鑰已有餘額，略過轉帳", true, { balance: balK });

// T3 simulate MsgCreateSubAccount（Keccak 拋棄鑰、ethsecp256k1 公鑰）：沒有 DID → 預期業務邏輯拒絕
const subK = L.subAccountFor(signerK.pub);
const msgK = L.anyMsgCreateSubAccount({ creator: keccakTarget, ...subK });
const s3 = await L.prepare({ signer: signerK, address: keccakTarget, messages: [msgK], memo: "selftest sim" });
rec("T3 simulate MsgCreateSubAccount（ethsecp256k1）→ 預期 DID not found", !s3.ok && /DID not found|did not found/i.test(s3.error ?? ""), { error: s3.error, code: s3.code, subAccount: subK.subAccount });

// T4 真正廣播 ethsecp256k1 簽的交易（simulate 不驗簽，只有廣播才驗）：Keccak 拋棄鑰轉 1000 umec 回部署帳號
const p4 = await L.prepare({ signer: signerK, address: keccakTarget, messages: [L.anyMsgSend(keccakTarget, DEP, 1000n)], memo: "selftest ethsecp256k1 sig" });
if (p4.ok) {
  const b = await L.broadcast(p4.txBytes);
  const acc = await L.getAccount(keccakTarget);
  rec("T4 廣播 ethsecp256k1 簽章交易（MsgSend）→ 預期 code 0、帳戶公鑰變 ethsecp256k1", b.ok && acc?.pubKey?.["@type"] === L.TYPE_ETH_PUB, { txhash: b.txhash, height: b.height, code: b.code, error: b.error, accountPubKeyType: acc?.pubKey?.["@type"] });
} else rec("T4 廣播 ethsecp256k1 簽章交易（MsgSend）", false, { error: p4.error });

// T5 廣播 MsgCreateSubAccount（Keccak 拋棄鑰）：CheckTx 驗簽通過、DeliverTx 因沒有 DID 失敗 → 證明這個訊息的簽章格式被鏈接受
{
  const acc = await L.getAccount(keccakTarget);
  const txBytes = L.buildTx({ signer: signerK, messages: [msgK], memo: "selftest sub", accountNumber: acc.accountNumber, sequence: acc.sequence, gasLimit: 300_000n, feeAmount: 30_000n });
  const b = await L.broadcast(txBytes);
  rec("T5 廣播 MsgCreateSubAccount（ethsecp256k1）→ 預期 CheckTx 過、DeliverTx 因沒有 DID 被拒", b.stage === "DeliverTx" && /DID not found/i.test(b.error ?? ""), { stage: b.stage, txhash: b.txhash, height: b.height, code: b.code, codespace: b.codespace, error: b.error });
}

// T6 唯讀 simulate：creator＝本人 ME ID 主帳戶，隨機公鑰（不是本人的鑰；simulate 不驗簽、不上鏈、不改狀態）
// 注意：T6 的結果只反映「送進去的公鑰型別」，不能用來判斷該主帳戶是 Keccak 型還是 Cosmos 型
// （對任何鏈上公鑰還是空的帳戶都會得到同樣結果）；帳戶型別只能看 auth 帳戶的 pub_key.@type。
for (const algo of USER_MAIN ? ["keccak", "ripemd"] : []) {
  const priv = secp256k1.utils.randomPrivateKey();
  const s = { priv, pub: secp256k1.getPublicKey(priv, true), algo };
  const msg = L.anyMsgCreateSubAccount({ creator: USER_MAIN, ...L.subAccountFor(s.pub) });
  const acc = await L.getAccount(USER_MAIN);
  const sim = await L.simulate(L.buildTx({ signer: s, messages: [msg], memo: "", accountNumber: acc.accountNumber, sequence: acc.sequence, gasLimit: 2_000_000n, feeAmount: 0n }));
  rec(`T6-${algo} 唯讀 simulate：本人 DID 主帳戶＋隨機 ${algo === "keccak" ? "ethsecp256k1" : "Cosmos secp256k1"} 公鑰 → 看鏈回什麼`, !sim.ok, { error: sim.error, code: sim.code });
}

// T7 對照：測試網樣本 DID（成功綁過子帳戶）主帳戶公鑰型別
const sample = await L.didInfo("1788228745701");
const sm = await L.getAccount(sample.address), ss = await L.getAccount(sample.sub_account);
rec("T7 對照：已綁子帳戶的樣本 DID 主帳戶是 Cosmos secp256k1、子帳戶是 ethsecp256k1、同一把公鑰", sm.pubKey["@type"] === L.TYPE_COSMOS_PUB && ss.pubKey["@type"] === L.TYPE_ETH_PUB && sm.pubKey.key === ss.pubKey.key, { main: sample.address, mainType: sm.pubKey["@type"], sub: sample.sub_account, subType: ss.pubKey["@type"] });

console.log("\n結果寫在", OUT);
