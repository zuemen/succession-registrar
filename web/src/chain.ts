// 圍爐 Hearthround：常駐案件用的純函式（ABI 編碼與解碼）。不碰 DOM、不匯入其他檔，node --test 可以直接匯入。
// 選擇器用 `cast sig` 算出：caseStatus(uint256)＝0xffaad7f2、consented(uint256,uint32,uint256)＝0x2a225b63、balanceOf(address)＝0x70a08231。

export const word = (x: bigint | number | string) => BigInt(x).toString(16).padStart(64, "0");
export const addrWord = (a: string) => a.replace(/^0x/, "").toLowerCase().padStart(64, "0");

export const encodeCaseStatus = (caseId: string | number) => "0xffaad7f2" + word(caseId);
export const encodeConsented = (caseId: string | number, nonce: number, idx: number) => "0x2a225b63" + word(caseId) + word(nonce) + word(idx);
export const encodeBalanceOf = (holder: string) => "0x70a08231" + addrWord(holder);

export type CaseStatus = { status: number; consentCount: number; heirs: number; commonPool: bigint; commonDividend: bigint; proposalNonce: number };

/** caseStatus 回傳：六個 32 bytes 欄位（狀態、簽章數、繼承人數、共有帳股數、共有帳股利、提案序號） */
export function decodeCaseStatus(hex: string): CaseStatus {
  const h = hex.replace(/^0x/, "");
  if (h.length < 64 * 6) throw new Error("caseStatus 回傳長度不對");
  const f = (i: number) => BigInt("0x" + h.slice(i * 64, (i + 1) * 64));
  return {
    status: Number(f(0)),
    consentCount: Number(f(1)),
    heirs: Number(f(2)),
    commonPool: f(3),
    commonDividend: f(4),
    proposalNonce: Number(f(5)),
  };
}
export const decodeBool = (hex: string) => BigInt(hex === "0x" ? 0 : hex) !== 0n;
export const decodeUint = (hex: string) => BigInt(hex === "0x" ? 0 : hex);

/** 案件狀態碼 → 白話 */
export const STATUS_TEXT: Record<number, string> = { 0: "不存在", 1: "已受理（凍結）", 2: "已送件（未分割）", 3: "公同共有中", 4: "已分割", 5: "已撤銷" };

/** 錯誤名 → 白話（三個「自己按」按鈕會遇到的，加上常見的幾個） */
export const ERROR_PLAIN: Record<string, string> = {
  ConsentsIncomplete: "少一位繼承人的簽名",
  SuccessionLocked: "案件進行中只有過戶模組能動股份",
  BadSignature: "簽章不是這位繼承人的錢包簽的",
  AlreadyConsented: "這位繼承人已經簽過",
  WrongStatus: "案件不在這個階段",
  NotApprover: "不是這件案件受理當時的覆核（登記共有、分割、核准撤件只認他；之後改派的股務代理也不行）",
  NotOperator: "不是這件案件受理當時的經辦（送件、補完稅、提分割案、提出撤件只認他；之後改派的股務代理也不行）",
  CancelNotRequested: "經辦還沒提出撤件申請（或申請後案件又被推進而失效），覆核不能自己撤件",
  NotRepresentative: "不是推派出來的代表",
  TaxClearanceMissing: "沒有完稅證明",
  NotAgent: "不是代幣管理者",
};

export type DecodedError = { selector: string; name: string; signature: string; args: bigint[]; plain: string };

/**
 * 把節點回的 revert 資料（error.data：0x＋4 bytes 選擇器＋ABI 參數）對選擇器表解成錯誤名。
 * table 來自 standing.json 的 errorSelectors（例 {"0x09aa3c6f":"ConsentsIncomplete(uint256,uint256)"}）。
 * 只解靜態的 uint 參數（本合約的自訂錯誤只有 uint 參數）；查不到選擇器時 name 是空字串。
 */
export function decodeRevert(data: string | undefined, table: Record<string, string>): DecodedError | null {
  if (!data || !/^0x[0-9a-fA-F]{8}/.test(data)) return null;
  const selector = data.slice(0, 10).toLowerCase();
  const signature = table[selector] ?? "";
  const name = signature.replace(/\(.*$/, "");
  const types = signature.match(/\((.*)\)/)?.[1] ?? "";
  const n = types ? types.split(",").length : 0;
  const body = data.slice(10);
  const args: bigint[] = [];
  for (let i = 0; i < n && body.length >= (i + 1) * 64; i++) args.push(BigInt("0x" + body.slice(i * 64, (i + 1) * 64)));
  const plain = ERROR_PLAIN[name] ?? (name ? "合約拒絕" : "合約拒絕（選擇器不在對照表）");
  return { selector, name, signature, args, plain };
}

/** 顯示用：ConsentsIncomplete(2,3) */
export const errorLabel = (e: DecodedError) => (e.name ? `${e.name}${e.args.length ? `(${e.args.join(",")})` : ""}` : e.selector);
