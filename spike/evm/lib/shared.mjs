// 圍爐 Hearthround：不需要合約建置產物（out/）也能用的常數與 ABI（recheck 只匯入這個檔，任何人裝好 viem 就能跑）。
import { parseAbi, keccak256, toHex } from "viem";

export const MEC = 10n ** 16n; // ME EVM：1 MEC = 1e16 wei（實測）
export const SHARES = 9_000n;
export const DIVIDEND = (3n * MEC) / 100n; // 0.03 MEC＝300,000,000,000,000 wei
export const ZERO32 = "0x" + "0".repeat(64);

export const CONSENT_TYPES = {
  PartitionConsent: [
    { name: "caseId", type: "uint256" }, { name: "token", type: "address" }, { name: "deceasedDid", type: "bytes32" },
    { name: "heirDid", type: "bytes32" }, { name: "planHash", type: "bytes32" }, { name: "proposalNonce", type: "uint32" },
  ],
};
export const consentDomain = (chainId, module_) => ({ name: "SuccessionRegistrar", version: "4", chainId, verifyingContract: module_ });
export const consentDigestArgs = (caseId, token, cs, i) => ({
  caseId: BigInt(caseId), token, deceasedDid: cs.deceasedDid, heirDid: cs.heirDids[i], planHash: cs.planHash, proposalNonce: Number(cs.proposalNonce),
});

export const ERRORS = [
  "error NotIssuerOwner()", "error SameOperatorApprover()", "error NotOperator()", "error NotApprover()", "error NotAgentOfToken()",
  "error CaseAlreadyOpen()", "error UnknownDeceased()", "error InvalidCredential(uint8 kind)", "error ContentMismatch(uint8 kind)",
  "error BadPlan()", "error WrongStatus()", "error InClosurePeriod()", "error TaxClearanceMissing()", "error NothingEscrowed()",
  "error NotEligible()", "error NotHeir()", "error NotRepresentative()", "error AlreadyVoted()", "error NoProposal()",
  "error BadSignature()", "error AlreadyConsented()", "error ConsentsIncomplete(uint256 have, uint256 need)", "error BadQuorum()",
  "error Reentrancy()", "error NothingToWithdraw()", "error DividendNotGranular(uint256 amount, uint256 granularity)", "error CancelNotRequested()",
  // SecurityToken
  "error NotOwner()", "error NotAgent()", "error IsPaused()", "error Frozen()", "error NotVerified()", "error NotCompliant()",
  "error Insufficient()", "error SuccessionLocked()", "error SuccessionModuleAlreadySet()", "error CannotRemoveSuccessionModule()",
];

export const MODULE_ABI = parseAbi([
  "function caseStatus(uint256 caseId) view returns (uint8 status, uint32 consentCount, uint256 heirs, uint256 commonPool, uint256 commonDividend, uint32 proposalNonce)",
  "function consented(uint256 caseId, uint32 nonce, uint256 heirIdx) view returns (bool)",
  "function dividendHeld() view returns (uint256)",
  "function executePartition(uint256 caseId, bytes32 courtVc)",
  "function submitConsent(uint256 caseId, uint256 heirIdx, bytes sig)",
  ...ERRORS,
]);
export const TOKEN_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function isAgent(address) view returns (bool)",
  "function successionModule() view returns (address)",
  "function forcedTransfer(address from, address to, uint256 amount) returns (bool)",
  ...ERRORS,
]);

/** 選擇器 → 錯誤名 */
export function errorSelectorTable() {
  const t = {};
  for (const e of ERRORS) {
    const m = e.match(/^error (\w+)\((.*)\)$/);
    const types = m[2] ? m[2].split(",").map((x) => x.trim().split(" ")[0]) : [];
    const sig = `${m[1]}(${types.join(",")})`;
    t[keccak256(toHex(sig)).slice(0, 10)] = sig;
  }
  return t;
}
