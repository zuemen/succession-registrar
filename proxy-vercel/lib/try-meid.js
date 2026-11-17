// 圍爐 Hearthround M1／M2「用你的 ME ID 參加」與「ME ID 參與計數」伺服器端（由 try.js 的 handleTry 轉進來；web/server 與 proxy-vercel/lib 兩份複本要一致）。
//
//   POST /api/try/meid {did}
//     → 讀 ME 測試網 REST /metaearth/did/didInfo 與主帳戶 /cosmos/auth/v1beta1/accounts（指定同一個區塊高度），
//       回 KYC 等級、狀態、子帳戶、主帳戶、主帳戶公鑰型別與收股錢包來源（規則 2b，和 engine/src/relay.ts、IdentityRegistry 相同）。
//     → 正式身分註冊表還沒有這個 ME ID，或鏈上資料和註冊表不同時，由 tryRelay（已授權的 DidInfo 中繼）呼叫 relayDidInfo 寫入，附 ME 高度。
//       防濫用：只收 10～16 位數字；同一個 ME ID 24 小時內最多寫 1 次；全站 24 小時最多 TRY_MEID_DAILY 次（預設 100）；中繼餘額不足就不寫。
//       兩個額度都以鏈上 MeDidInfoRelayed（relayer＝tryRelay）事件計，跨執行個體有效（見 try-quota.js）。
//   POST /api/try/meid-case {did, address}
//     → 這個 ME ID 在正式註冊表有收股錢包、而且 address 就是那個錢包，才開一件「真 ME ID 案件」（make-meid-pool.mjs 備好的、停在已受理）：
//       tryRelay 錨定繼承系統表（只列這個 ME ID）→ 經辦送件（受領錢包＝註冊表綁定的錢包）、補完稅、提分割案 → 覆核登記公同共有 → 回要簽的 EIP-712。
//       同一個 ME ID 只開 1 件（之後再按會接續同一件）；全站每天最多 TRY_MEID_CASE_DAILY 件（預設 20）。
//   POST /api/try/meid-sign {caseId, signature}
//     → 簽名人必須是案件登記的受領錢包，而且正式註冊表裡這個錢包對應同一個 ME ID → 代送同意 → 覆核分割。
//       KYC 二級且錢包可驗 → 股份直接撥到錢包；KYC 一級或錢包不合格 → 進託管（之後本人錢包 claimEscrow 領回）。
//   GET  /api/try/meid-stats
//     → 從正式註冊表 MeDidInfoRelayed 事件數「不同的 ME ID」（排除 meHeight＝1 的模擬資料），另列本站中繼了幾個、真 ME ID 案件完成幾件。讀不到鏈就回錯誤。
//
// 不用 node:crypto（Cloudflare Functions 沒開 nodejs_compat 也要能打包）：雜湊用 viem，secp256k1 公鑰解壓縮用 BigInt。
import { getAddress, isAddress, keccak256, sha256, ripemd160, encodeAbiParameters, toBytes, bytesToHex, hashTypedData, recoverTypedDataAddress } from "viem";
import { CONSENT_TYPES, consentDomain, walletTypedData, planHashOf, TRY_CHAIN_ID } from "./try-derive.js";
import { usedOf } from "./try-quota.js";

export const ME_REST_DEFAULT = "http://118.175.0.249:1317";
export const DID_RE = /^[1-9][0-9]{9,15}$/;
const ZERO = "0x" + "0".repeat(40);
const ZERO32 = "0x" + "0".repeat(64);
const MEC = 10n ** 16n;

// ---------------- 純函式（和 engine/src/relay.ts 一致；web/test/try-meid.test.mjs 交叉比對） ----------------
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
  }
  return chk;
}
/** bech32 解碼（含檢查碼） */
export function bech32Decode(s) {
  const str = s.toLowerCase();
  if (str !== s && s.toUpperCase() !== s) throw new Error("bech32 大小寫混用");
  const pos = str.lastIndexOf("1");
  if (pos < 1 || pos + 7 > str.length) throw new Error("bech32 格式錯誤");
  const hrp = str.slice(0, pos);
  const data = [];
  for (const c of str.slice(pos + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) throw new Error("bech32 字元錯誤");
    data.push(v);
  }
  const hrpExp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  if (polymod(hrpExp.concat(data)) !== 1) throw new Error("bech32 檢查碼錯誤");
  let acc = 0, bits = 0;
  const out = [];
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
export function meToEvm(addr) {
  const { hrp, bytes } = bech32Decode(addr);
  if (hrp !== "me" || bytes.length !== 20) throw new Error(`不是 ME 位址：${addr}`);
  return bytesToHex(bytes);
}

const P = 2n ** 256n - 2n ** 32n - 977n;
const modpow = (b, e, m) => {
  let r = 1n;
  b %= m;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
};
const big = (u8) => BigInt(bytesToHex(u8));
const be32 = (n) => toBytes(n, { size: 32 });
/** secp256k1 公鑰 → { x, y }（壓縮 33 bytes 或未壓縮 65 bytes），驗證點在曲線上 */
function point(pk) {
  if (pk.length === 65 && pk[0] === 4) {
    const x = big(pk.subarray(1, 33)), y = big(pk.subarray(33));
    if ((y * y - (x * x * x + 7n)) % P !== 0n) throw new Error("公鑰不在曲線上");
    return { x, y };
  }
  if (pk.length === 33 && (pk[0] === 2 || pk[0] === 3)) {
    const x = big(pk.subarray(1));
    const y2 = (x * x * x + 7n) % P;
    let y = modpow(y2, (P + 1n) / 4n, P);
    if ((y * y) % P !== y2) throw new Error("公鑰不在曲線上");
    if ((y & 1n) !== BigInt(pk[0] & 1)) y = P - y;
    return { x, y };
  }
  throw new Error(`公鑰長度不對：${pk.length}`);
}
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const PUBKEY_TYPE_URL = { cosmos: "/cosmos.crypto.secp256k1.PubKey", eth: "/ethermint.crypto.v1.ethsecp256k1.PubKey" };
/** 公鑰（base64）依型別推出 20 bytes 位址：ethsecp256k1＝Keccak 後 20 bytes；secp256k1＝RIPEMD160(SHA256(壓縮公鑰)) */
export function addressFromPubKey(typeUrl, keyB64) {
  const { x, y } = point(b64(keyB64));
  if (typeUrl === PUBKEY_TYPE_URL.eth) {
    const u = new Uint8Array(64);
    u.set(be32(x), 0);
    u.set(be32(y), 32);
    return "0x" + keccak256(u).slice(-40);
  }
  if (typeUrl === PUBKEY_TYPE_URL.cosmos) {
    const c = new Uint8Array(33);
    c[0] = y & 1n ? 3 : 2;
    c.set(be32(x), 1);
    return ripemd160(sha256(c));
  }
  throw new Error(`不認得的公鑰型別：${typeUrl}`);
}
/** auth 帳戶 → 主帳戶型別：0 未上鏈｜1 Cosmos｜2 ethsecp256k1；公鑰推不出主帳戶位址就丟錯 */
export function mainKeyTypeOf(mainAccount, account) {
  const pk = account?.pub_key ?? account?.base_account?.pub_key ?? null;
  if (!pk) return { mainKeyType: 0, authPubKeyType: "" };
  const t = pk["@type"];
  const derived = addressFromPubKey(t, pk.key);
  if (derived.toLowerCase() !== mainAccount.toLowerCase()) throw new Error(`主帳戶公鑰推不出主帳戶位址（${t}），不中繼`);
  return { mainKeyType: t === PUBKEY_TYPE_URL.eth ? 2 : 1, authPubKeyType: t };
}
/** 和 engine didRef("did:me:<號碼>") 相同：sha256(utf8) */
export const didHashOf = (did) => sha256(toBytes(`did:me:${did}`));
const KYC = { KYC_LEVEL_TWO: 2, KYC_LEVEL_ONE: 1 };

/** DidInfo＋高度＋auth 帳戶 → relayDidInfo 參數與規則 2b 的收股錢包（和 engine toRelayArgs 相同） */
export function toRelayArgs(info, meHeight, auth) {
  if (!info?.did) throw new Error("DidInfo 缺 did");
  if (!Number.isInteger(meHeight) || meHeight <= 0) throw new Error("缺 ME 區塊高度");
  const active = info.status === "DID_STATUS_ACTIVE";
  const subAccount = info.sub_account ? meToEvm(info.sub_account) : ZERO;
  const mainAccount = info.address ? meToEvm(info.address) : ZERO;
  const { mainKeyType, authPubKeyType } = mainAccount === ZERO ? { mainKeyType: 0, authPubKeyType: "" } : mainKeyTypeOf(mainAccount, auth?.account);
  if (subAccount !== ZERO && mainKeyType === 2) throw new Error("DidInfo 不一致：ethsecp256k1 主帳戶不可能有子帳戶");
  let wallet = ZERO, walletSource = 0;
  if (subAccount !== ZERO) [wallet, walletSource] = [subAccount, 1];
  else if (mainKeyType === 2 && mainAccount !== ZERO) [wallet, walletSource] = [mainAccount, 2];
  return {
    did: info.did, didHash: didHashOf(info.did), kycLevel: active ? KYC[info.kycLevel] ?? 0 : 0, active,
    subAccount, subAccountMe: info.sub_account ?? "", mainAccount, mainAccountMe: info.address ?? "", mainKeyType, authPubKeyType,
    wallet, walletSource, meHeight, authHeight: auth?.height ?? 0, raw: { kycLevel: info.kycLevel, status: info.status },
  };
}

export const SOURCE_LABEL = ["沒有可驗證的錢包", "子帳戶（sub_account）", "主帳戶（鏈上公鑰是 Keccak 型 ethsecp256k1）", "主帳戶（本人送 EVM 交易自證）"];

/** 下一步建議：有錢包 → 用它參加；主帳戶公鑰未上鏈 → 主帳戶自證；Cosmos 主帳戶又沒子帳戶 → 先建子帳戶 */
export function nextStepOf(onchainWallet, a) {
  if (onchainWallet && onchainWallet !== ZERO) return "evm";
  if (a.subAccount === ZERO && a.mainKeyType === 0 && a.mainAccount !== ZERO) return "prove";
  return "none";
}

/** M2：MeDidInfoRelayed 事件 → 不同 ME ID 數（排除 meHeight＝1 的模擬資料） */
export function countMeIds(logs, relay) {
  const all = new Set(), site = new Set();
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

/** 真 ME ID 案件的繼承系統表錨點：vcHash 由（模組、案號、ME ID 雜湊）決定，重按不會重複錨定；claimHash＝sha256(abi.encode([ME ID 雜湊])) */
export function heirshipOf(module_, caseId, didHash) {
  return {
    vcHash: keccak256(encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "uint256" }, { type: "bytes32" }], ["hearthround-meid-heirship", module_, BigInt(caseId), didHash])),
    claimHash: sha256(encodeAbiParameters([{ type: "bytes32[]" }], [[didHash]])),
  };
}

// ---------------- 讀 ME REST ----------------
const UA = { "user-agent": "hearthround-try/0.1" };
const heightOf = (r) => Number(r.headers.get("grpc-metadata-x-cosmos-block-height") ?? r.headers.get("x-cosmos-block-height"));

export async function readMe(did, rest, f, TryError) {
  const url = `${rest}/metaearth/did/didInfo?did=${encodeURIComponent(did)}`;
  let r;
  try {
    r = await f(url, { headers: UA, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new TryError(502, "ME_REST", "讀不到 ME 測試網（REST 逾時或連不上），請稍後再試。");
  }
  const body = await r.json().catch(() => null);
  if (!r.ok || !body?.info) {
    if (/not found|code 111/i.test(String(body?.message ?? ""))) throw new TryError(404, "ME_ID_NOT_FOUND", "ME 測試網上查不到這個 ME ID 號碼。");
    throw new TryError(502, "ME_REST", `ME 測試網回 ${r.status}，請稍後再試。`);
  }
  const h = heightOf(r);
  if (!Number.isInteger(h) || h <= 0) throw new TryError(502, "ME_REST", "ME 測試網回應沒有區塊高度，不能中繼。");
  const info = body.info;
  let auth = { account: null, height: 0 };
  let authUrl = "";
  if (info.address) {
    authUrl = `${rest}/cosmos/auth/v1beta1/accounts/${encodeURIComponent(info.address)}`;
    let a = await f(authUrl, { headers: { ...UA, "x-cosmos-block-height": String(h) }, signal: AbortSignal.timeout(15_000) });
    if (!a.ok && a.status !== 404) a = await f(authUrl, { headers: UA, signal: AbortSignal.timeout(15_000) });
    if (a.status === 404) auth = { account: null, height: heightOf(a) };
    else if (a.ok) auth = { account: (await a.json()).account ?? null, height: heightOf(a) };
    else throw new TryError(502, "ME_REST", `讀主帳戶 auth 帳戶失敗（${a.status}）。`);
  }
  try {
    return { ...toRelayArgs(info, h, auth), url, authUrl };
  } catch (e) {
    throw new TryError(409, "ME_INCONSISTENT", `ME 鏈上資料不一致，不中繼：${e.message}`);
  }
}

// ---------------- 共用 ----------------
const needPool = (h) => {
  if (!h.meid?.cases || !h.meid?.regMe) throw new h.TryError(503, "NO_MEID_POOL", "伺服器沒有真 ME ID 案件清單，這個功能暫時關閉。");
  return h.meid;
};
const rd = (h, kind, address, fn, args = []) => h.ctx.pub.readContract({ address, abi: h.meid.abi[kind], functionName: fn, args });
const checkDid = (h, did) => {
  const s = String(did ?? "").trim();
  if (!DID_RE.test(s)) throw new h.TryError(400, "BAD_DID", "ME ID 號碼格式不對（10～16 位數字）。");
  return s;
};
async function onchainOf(h, didHash) {
  const m = await rd(h, "registry", h.meid.regMe, "meDid", [didHash]);
  const wallet = m[6];
  const verified = wallet !== ZERO ? await rd(h, "registry", h.meid.regMe, "isVerified", [wallet]) : false;
  return { kycLevel: Number(m[0]), active: !!m[1], subAccount: m[2], meHeight: Number(m[3]), mainAccount: m[4], mainKeyType: Number(m[5]), wallet, walletSource: Number(m[7]), verified };
}
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------------- M1：讀 ME ID、必要時寫進正式註冊表 ----------------
export async function meidTry(h, body) {
  const meid = needPool(h);
  const did = checkDid(h, body.did);
  const a = await readMe(did, h.cfg.meRest, h.fetch ?? fetch, h.TryError);
  const before = await onchainOf(h, a.didHash);
  const differs =
    before.meHeight === 0 || before.kycLevel !== a.kycLevel || before.active !== a.active || !same(before.subAccount, a.subAccount) ||
    !same(before.mainAccount, a.mainAccount) || before.mainKeyType !== a.mainKeyType;
  let write = { needed: differs };
  if (differs) {
    const today = h.dayKey();
    const kDid = `meid:${a.didHash}:${today}`;
    const kDay = `meidw:${today}`;
    const q = await usedOf({ pub: h.ctx.pub, store: h.store, key: kDay }, "meid", { registry: meid.regMe, relayer: h.cfg.relay.address, didHash: a.didHash });
    const used = q.used;
    if (q.didUsed || (await h.store.get(kDid))) write = { needed: true, skipped: "PER_DID", note: "這個 ME ID 24 小時內已經寫過一次，稍後再更新。" };
    else if (used >= h.cfg.meidDaily) write = { needed: true, skipped: "DAILY", note: `今日寫入額度用完（24 小時內 ${h.cfg.meidDaily} 次，以鏈上紀錄計）。` };
    else if ((await h.ctx.pub.getBalance({ address: h.cfg.relay.address })) < h.cfg.minRelay) write = { needed: true, skipped: "DAILY", note: "今日寫入額度用完（中繼帳戶餘額不足）。" };
    else if (a.meHeight <= before.meHeight) write = { needed: true, skipped: "STALE", note: "ME 節點回的高度不比註冊表新，這次不寫。" };
    else {
      await h.checkChain(h.ctx);
      const args = [a.didHash, a.kycLevel, a.active, a.subAccount, a.mainAccount, a.mainKeyType, BigInt(a.meHeight)];
      try {
        await h.ctx.pub.simulateContract({ account: h.cfg.relay, address: meid.regMe, abi: meid.abi.registry, functionName: "relayDidInfo", args });
      } catch (e) {
        const name = h.revertName(e);
        const why = { WalletTaken: "這個錢包已經綁在別的 ME ID 上", NotTrustedIssuer: "伺服器的中繼鑰還沒被授權", InconsistentDidInfo: "ME 鏈上資料不一致", StaleMeHeight: "高度不比註冊表新" }[name] ?? name ?? "未知錯誤";
        throw new h.TryError(409, "RELAY_REVERT", `正式註冊表拒絕寫入（${why}）。`, { me: publicMe(a) });
      }
      const sent = await h.broadcast(h.ctx, h.cfg.relay, [{ address: meid.regMe, abiItems: meid.abi.registry, fn: "relayDidInfo", args, gas: 320_000n, step: `中繼 ME ID DidInfo 寫進正式註冊表（ME 高度 ${a.meHeight}）` }]);
      const done = await h.waitAll(h.ctx, sent);
      await h.store.put(kDid, 1);
      await h.store.put(kDay, q.mem + 1);
      write = { needed: true, tx: done[0].hash, block: done[0].block };
      statsCache = null;
    }
  }
  const onchain = differs && write.tx ? await onchainOf(h, a.didHash) : before;
  return {
    did, didHash: a.didHash, me: publicMe(a), registry: meid.regMe, onchain,
    rule: { wallet: a.wallet, walletSource: a.walletSource, label: SOURCE_LABEL[a.walletSource] },
    walletLabel: SOURCE_LABEL[onchain.walletSource] ?? "",
    next: nextStepOf(onchain.wallet, a),
    write,
  };
}
const publicMe = (a) => ({
  kycLevel: a.kycLevel, kycRaw: a.raw.kycLevel, status: a.raw.status, active: a.active, subAccount: a.subAccount, subAccountMe: a.subAccountMe,
  mainAccount: a.mainAccount, mainAccountMe: a.mainAccountMe, mainKeyType: a.mainKeyType, authPubKeyType: a.authPubKeyType,
  meHeight: a.meHeight, authHeight: a.authHeight, sameHeight: a.authHeight === a.meHeight, url: a.url, authUrl: a.authUrl,
});

// ---------------- M1 下一步：用該 ME ID 綁定的錢包參加一件真 ME ID 案件 ----------------
async function caseRead(h, c) {
  return rd(h, "module", h.meid.module, "getCase", [BigInt(c.caseId)]);
}
async function caseResult(h, pc, cs) {
  const did = cs.heirDids[0], w = cs.wallets[0];
  const [shares, esc, verified] = await Promise.all([
    rd(h, "token", pc.token, "balanceOf", [w]),
    rd(h, "module", h.meid.module, "escrowed", [BigInt(pc.caseId), did]),
    rd(h, "registry", h.meid.regMe, "isVerified", [w]),
  ]);
  return { status: Number(cs.status), wallet: w, shares, escrowed: esc, verified };
}

export async function meidCaseStart(h, body) {
  const meid = needPool(h);
  const did = checkDid(h, body.did);
  if (body.chainId !== undefined && Number(body.chainId) !== TRY_CHAIN_ID) throw new h.TryError(400, "WRONG_CHAIN", "只接受 ME 測試網 EVM（鏈編號 400）。");
  if (!isAddress(String(body.address ?? ""), { strict: false })) throw new h.TryError(400, "BAD_ADDRESS", "錢包位址格式不對。");
  const addr = getAddress(body.address);
  await h.checkChain(h.ctx);
  const didHash = didHashOf(did);
  const on = await onchainOf(h, didHash);
  if (on.meHeight === 0) throw new h.TryError(409, "NOT_RELAYED", "這個 ME ID 還沒寫進正式註冊表，請先按「讀取並寫入」。");
  if (!on.active) throw new h.TryError(409, "NOT_ACTIVE", "這個 ME ID 在 ME 鏈上不是有效狀態。");
  if (on.wallet === ZERO) throw new h.TryError(409, "NO_WALLET", "這個 ME ID 在正式註冊表還沒有收股錢包（需要子帳戶、Keccak 型主帳戶，或主帳戶自證）。");
  if (!same(on.wallet, addr)) throw new h.TryError(403, "WRONG_WALLET", `請用這個 ME ID 在註冊表綁定的錢包 ${on.wallet} 連線（現在連的是 ${addr}）。`);

  // 同一個 ME ID 只開 1 件：先找已經送過件的
  const all = await Promise.all(meid.cases.map(async (c) => ({ c, cs: await caseRead(h, c) })));
  const mine = all.find(({ cs }) => cs.heirDids.length === 1 && same(cs.heirDids[0], didHash) && Number(cs.status) !== 5);
  if (mine) {
    const st = Number(mine.cs.status);
    if (st === 4) throw new h.TryError(409, "ALREADY_DONE", "這個 ME ID 已經參加過一件，分割已完成。", { caseId: mine.c.caseId, result: await caseResult(h, mine.c, mine.cs) });
    return { resumed: true, caseId: mine.c.caseId, ...(await advanceMeid(h, mine.c, didHash, addr, mine.cs)) };
  }
  const today = h.dayKey();
  const kDay = `meidc:${today}`;
  const q = await usedOf({ pub: h.ctx.pub, store: h.store, key: kDay }, "meidCase", { module: meid.module, caseIds: meid.cases.map((c) => c.caseId) });
  const used = q.used;
  if (used >= h.cfg.meidCaseDaily) throw new h.TryError(429, "DAILY_LIMIT", `今日真 ME ID 案件額度用完（24 小時內 ${h.cfg.meidCaseDaily} 件，以鏈上紀錄計）。`);
  if ((await h.ctx.pub.getBalance({ address: h.cfg.relay.address })) < h.cfg.minRelay) throw new h.TryError(503, "DAILY_LIMIT", "今日額度用完（出資帳戶餘額不足）。");
  const free = all.find(({ c, cs }) => Number(cs.status) === 1 && !same(c.deceased, addr) && !same(c.deceasedRef, didHash));
  if (!free) throw new h.TryError(503, "DAILY_LIMIT", "事先備好的真 ME ID 案件都用掉了，請稍後再試。");
  const out = await advanceMeid(h, free.c, didHash, addr, free.cs);
  await h.store.put(kDay, q.mem + 1);
  return { resumed: false, caseId: free.c.caseId, ...out };
}

async function advanceMeid(h, pc, didHash, addr, cs) {
  const { meid, cfg } = h;
  const caseId = BigInt(pc.caseId);
  const st = Number(cs.status);
  const { vcHash, claimHash } = heirshipOf(meid.module, pc.caseId, didHash);
  const planHash = planHashOf([didHash], [1], [addr]);
  const M = (fn, args, step, gas) => ({ address: meid.module, abiItems: meid.abi.module, fn, args, step, gas });
  const txs = [];
  if (st === 1) {
    const an = await rd(h, "anchors", meid.anchors, "get", [vcHash]);
    if (an.issuer === ZERO) {
      txs.push(...(await h.waitAll(h.ctx, await h.broadcast(h.ctx, cfg.relay, [{ address: meid.anchors, abiItems: meid.abi.anchors, fn: "anchor", args: [vcHash, 2, pc.deceasedRef, claimHash], gas: 250_000n, step: "錨定繼承系統表（只列你的 ME ID；體驗用模擬戶政）" }]))));
    }
  } else if (!same(cs.wallets[0], addr)) {
    throw new h.TryError(409, "WRONG_WALLET", `這件案件登記的受領錢包是 ${cs.wallets[0]}，請用它連線。`);
  }
  const op = [];
  if (st === 1) op.push(M("submitPlan", [caseId, vcHash, [didHash], [addr]], "經辦送件（繼承人＝你的 ME ID，受領錢包＝註冊表綁定的錢包）", 400_000n));
  if (st <= 2 && cs.taxVc === ZERO32) op.push(M("attachTaxClearance", [caseId, pc.taxVc], "經辦補完稅證明（模擬國稅局）", 160_000n));
  const proposed = st >= 2 && cs.planHash !== ZERO32;
  if (proposed && cs.planHash !== planHash) throw new h.TryError(502, "PLAN_MISMATCH", "鏈上的分割案和伺服器算的不一致。");
  if (!proposed) op.push(M("proposePartition", [caseId, [1]], "經辦提出分割案（全部歸你）", 250_000n));
  if (op.length) txs.push(...(await h.waitAll(h.ctx, await h.broadcast(h.ctx, cfg.op, op))));
  if (st < 3) txs.push(...(await h.waitAll(h.ctx, await h.broadcast(h.ctx, cfg.ap, [M("holdInCommon", [caseId], "覆核登記公同共有（被繼承人的股份進共有帳）", 400_000n)]))));
  const cs2 = txs.length ? await caseRead(h, pc) : cs;
  if (Number(cs2.status) !== 3) throw new h.TryError(409, "BAD_STATE", "案件狀態不對，請再按一次。", { caseId: pc.caseId });
  const msg = { caseId, token: pc.token, deceasedDid: cs2.deceasedDid, heirDid: didHash, planHash: cs2.planHash, proposalNonce: Number(cs2.proposalNonce) };
  const local = hashTypedData({ domain: consentDomain(meid.module), types: CONSENT_TYPES, primaryType: "PartitionConsent", message: msg });
  const onchain = await rd(h, "module", meid.module, "consentDigest", [caseId, 0n]);
  if (local !== onchain) throw new h.TryError(502, "DIGEST_MISMATCH", "要簽的內容和合約算的摘要不一致。");
  return { address: addr, token: pc.token, symbol: meid.symbol, module: meid.module, registry: meid.regMe, digest: onchain, typedData: walletTypedData(meid.module, msg), txs: txs.map((t) => ({ step: t.step, hash: t.hash, block: t.block })) };
}

export async function meidCaseSign(h, body) {
  const meid = needPool(h);
  const pc = meid.cases.find((c) => String(c.caseId) === String(body.caseId ?? ""));
  if (!pc) throw new h.TryError(400, "BAD_CASE", "案號不是真 ME ID 體驗案件。");
  const sig = String(body.signature ?? "");
  if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new h.TryError(400, "BAD_SIGNATURE", "簽章格式不對（要 65 bytes）。");
  await h.checkChain(h.ctx);
  const caseId = BigInt(pc.caseId);
  const cs = await caseRead(h, pc);
  if (Number(cs.status) === 4) return { already: true, caseId: pc.caseId, ...(await caseResult(h, pc, cs)), txs: [] };
  if (Number(cs.status) !== 3) throw new h.TryError(409, "BAD_STATE", "這件案件還沒走到「等你簽」。");
  const msg = { caseId, token: pc.token, deceasedDid: cs.deceasedDid, heirDid: cs.heirDids[0], planHash: cs.planHash, proposalNonce: Number(cs.proposalNonce) };
  let signer;
  try {
    signer = await recoverTypedDataAddress({ domain: consentDomain(meid.module), types: CONSENT_TYPES, primaryType: "PartitionConsent", message: msg, signature: sig });
  } catch {
    throw new h.TryError(400, "BAD_SIGNATURE", "簽章解不開。");
  }
  if (!same(signer, cs.wallets[0])) throw new h.TryError(403, "NOT_HEIR", `簽名人 ${signer} 不是這件案件登記的受領錢包（${cs.wallets[0]}）。`);
  const id = await rd(h, "registry", meid.regMe, "identity", [signer]);
  if (!same(id, cs.heirDids[0])) throw new h.TryError(409, "ID_MISMATCH", "正式註冊表裡這個錢包現在不是對應這個 ME ID（可能已換綁），不能代送。");
  const M = (fn, args, step, gas) => ({ address: meid.module, abiItems: meid.abi.module, fn, args, step, gas });
  const txs = [];
  const done = await rd(h, "module", meid.module, "consented", [caseId, Number(cs.proposalNonce), 0n]);
  if (!done) {
    try {
      await h.ctx.pub.simulateContract({ account: h.cfg.relay, address: meid.module, abi: meid.abi.module, functionName: "submitConsent", args: [caseId, 0n, sig] });
    } catch (e) {
      throw new h.TryError(400, "REVERT", `合約拒絕這個簽章（${h.revertName(e) ?? "未知錯誤"}）。`);
    }
    txs.push(...(await h.waitAll(h.ctx, await h.broadcast(h.ctx, h.cfg.relay, [M("submitConsent", [caseId, 0n, sig], "中繼代送你的 EIP-712 簽章（1/1）", 200_000n)]))));
  }
  txs.push(...(await h.waitAll(h.ctx, await h.broadcast(h.ctx, h.cfg.ap, [M("executePartition", [caseId, ZERO32], "覆核分割：KYC 二級直接撥到你的錢包；一級或錢包不合格先託管", 700_000n)]))));
  statsCache = null;
  return { already: false, caseId: pc.caseId, ...(await caseResult(h, pc, await caseRead(h, pc))), txs: txs.map((t) => ({ step: t.step, hash: t.hash, block: t.block })) };
}

// ---------------- M2：ME ID 參與計數 ----------------
let statsCache = null;
export async function meidStats(h, now = Date.now()) {
  const meid = needPool(h);
  if (statsCache && now - statsCache.at < 60_000) return statsCache.body;
  const ev = meid.abi.registry.find((x) => x.type === "event" && x.name === "MeDidInfoRelayed");
  const latest = await h.ctx.pub.getBlockNumber();
  const from = BigInt(meid.regMeFromBlock);
  const step = BigInt(meid.logRange ?? 10_000);
  const logs = [];
  for (let a = from; a <= latest; a += step) {
    const b = a + step - 1n < latest ? a + step - 1n : latest;
    logs.push(...(await h.ctx.pub.getLogs({ address: meid.regMe, event: ev, fromBlock: a, toBlock: b })));
  }
  const st = await Promise.all(meid.cases.map((c) => rd(h, "module", meid.module, "caseStatus", [BigInt(c.caseId)])));
  const body = {
    ...countMeIds(logs, h.cfg.relay.address),
    realCasesDone: st.filter((s) => Number(s[0]) === 4).length,
    realCasesTotal: meid.cases.length,
    realCasesLeft: st.filter((s) => Number(s[0]) === 1).length,
    registry: meid.regMe,
    fromBlock: from,
    toBlock: latest,
    source: "正式身分註冊表 MeDidInfoRelayed 事件（不同 ME ID 雜湊，排除 meHeight＝1 的模擬資料）",
  };
  statsCache = { at: now, body };
  return body;
}
export const _resetMeidStats = () => void (statsCache = null);
void MEC;
