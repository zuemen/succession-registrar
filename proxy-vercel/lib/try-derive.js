// 圍爐 Hearthround「自己簽一次（真交易）」：體驗案件的共用推導（伺服器 functions 與 spike/evm/make-try-pool.mjs 共用）。
// 前兩位繼承人的拋棄式測試鑰不另外存檔，由一把種子（TRY_HEIR_SEED，只放 .secrets 與 Cloudflare secret）按案件序號推導。
// 這裡只有公式，沒有任何金鑰值。
import { keccak256, concat, toHex, encodeAbiParameters } from "viem";

export const TRY_CHAIN_ID = 400;
export const TRY_BPS = [1, 1, 1];
export const TRY_SHARES = 9000n;

/** 第 i 件體驗案件、第 j 位（0 被繼承人｜1、2 繼承人）的拋棄式測試鑰 */
export function tryKey(seed, i, j) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(seed ?? "")) throw new Error("TRY_HEIR_SEED 格式不對（要 0x 開頭 64 個十六進位字）");
  return keccak256(concat([seed, toHex("hearthround-try", { size: 16 }), toHex(i, { size: 4 }), toHex(j, { size: 1 })]));
}

/** 合約 proposePartition 算的 planHash：keccak256(abi.encode(heirDids, bps, wallets)) */
export function planHashOf(heirRefs, bps, wallets) {
  return keccak256(encodeAbiParameters([{ type: "bytes32[]" }, { type: "uint16[]" }, { type: "address[]" }], [heirRefs, bps, wallets]));
}

export const CONSENT_TYPES = {
  PartitionConsent: [
    { name: "caseId", type: "uint256" },
    { name: "token", type: "address" },
    { name: "deceasedDid", type: "bytes32" },
    { name: "heirDid", type: "bytes32" },
    { name: "planHash", type: "bytes32" },
    { name: "proposalNonce", type: "uint32" },
  ],
};
export const consentDomain = (module_) => ({ name: "SuccessionRegistrar", version: "4", chainId: TRY_CHAIN_ID, verifyingContract: module_ });

/** 給錢包 eth_signTypedData_v4 的完整 JSON（數字一律字串，含 EIP712Domain） */
export function walletTypedData(module_, msg) {
  return {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ...CONSENT_TYPES,
    },
    primaryType: "PartitionConsent",
    domain: consentDomain(module_),
    message: { ...msg, caseId: String(msg.caseId), proposalNonce: Number(msg.proposalNonce) },
  };
}
