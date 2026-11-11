// 繼承過戶所 Succession Registrar：鏈下引擎（v3，2026-11-11 新寫）
// - 把驗過的繼承憑證轉成 EVM 錨點參數（CredentialAnchor.anchor）
// - 算出和合約完全相同的內容綁定雜湊：sha256(abi.encode(bytes32[]))、sha256(abi.encode(bytes32[], uint16[]))
// - 憑證包檢查（工作台的燈號）與過戶預覽（和 SuccessionModule._distribute 同一套進位規則）
// 只用 Node 內建 crypto，不依賴外部套件。

import { createHash } from "node:crypto";
import { verifyPresentation, type Kind, type StatusCheck, type TrustedIssuer, type VerifyResult } from "./vc.ts";
import { statutoryShares, type Heirs } from "./shares.ts";

const sha256hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** 合約 CredentialAnchor 的種類代碼 */
export const EVM_KIND: Partial<Record<Kind, number>> = { Death: 1, Heirship: 2, TaxClearance: 3, Partition: 4 };
export const COURT_RULING = 5;
export const BPS = 10_000;

/** ME ID（號碼或 DID 字串）→ 鏈上代碼 bytes32（sha256；鏈上不放明碼） */
export const didRef = (did: string) => "0x" + sha256hex(Buffer.from(did, "utf8"));

const word = (hexOrNum: string | number | bigint) => {
  const v = typeof hexOrNum === "string" ? hexOrNum.replace(/^0x/, "") : BigInt(hexOrNum).toString(16);
  if (v.length > 64) throw new Error("超過 32 bytes");
  return v.padStart(64, "0");
};

/** abi.encode(bytes32[]) */
export function abiEncodeBytes32Array(xs: string[]): Buffer {
  return Buffer.from(word(32) + word(xs.length) + xs.map(word).join(""), "hex");
}

/** abi.encode(bytes32[], uint16[], address[]) */
export function abiEncodePartition(xs: string[], ys: number[], ws: string[]): Buffer {
  const a = word(xs.length) + xs.map(word).join("");
  const b = word(ys.length) + ys.map((y) => word(y)).join("");
  const c = word(ws.length) + ws.map((w) => word(w.toLowerCase())).join("");
  const offA = 96;
  const offB = offA + a.length / 2;
  const offC = offB + b.length / 2;
  return Buffer.from(word(offA) + word(offB) + word(offC) + a + b + c, "hex");
}

/** 繼承系統表的內容綁定：sha256(abi.encode(heirDidRefs)) */
export const heirshipClaimHash = (heirDids: string[]) => "0x" + sha256hex(abiEncodeBytes32Array(heirDids.map(didRef)));

/** 分配同意書的內容綁定：sha256(abi.encode(heirDidRefs, bps, wallets))；受領錢包也由全體繼承人同意（審查 v3 P1-2） */
export function partitionClaimHash(heirDids: string[], bps: number[], wallets: string[]) {
  checkBps(bps, heirDids.length);
  if (wallets.length !== heirDids.length || wallets.some((w) => !/^0x[0-9a-fA-F]{40}$/.test(w))) throw new Error("受領錢包格式錯誤或數量不符");
  return "0x" + sha256hex(abiEncodePartition(heirDids.map(didRef), bps, wallets));
}

/**
 * 比例用「份數」寫：每人拿 份數／全部份數相加（和合約 proposePartition 相同）。
 * 應繼分各 1/3 寫 [1,1,1]；舊的萬分比（加總 10000）仍然合法。全部是 0 不合法。
 */
export function checkBps(bps: number[], n: number) {
  if (bps.length !== n) throw new Error("比例數量和繼承人數不同");
  if (bps.some((b) => !Number.isInteger(b) || b < 0 || b > 65535)) throw new Error("份數必須是 0～65535 的整數");
  if (bps.reduce((a, b) => a + b, 0) === 0) throw new Error("份數不能全部是 0");
}

export type EvmAnchor = { vcHash: string; kind: number; subject: string; claimHash: string };

/** 驗證通過的憑證 → CredentialAnchor.anchor 參數（由發行方位址自己送） */
export function toEvmAnchor(r: VerifyResult): EvmAnchor {
  if (!r.ok || !r.kind || !r.claims) throw new Error("未通過驗證不能上鏈");
  const kind = EVM_KIND[r.kind];
  if (!kind) throw new Error(`${r.kind} 不是繼承過戶用的憑證`);
  const c = r.claims;
  let claimHash = "0x" + "0".repeat(64);
  if (r.kind === "Heirship") claimHash = heirshipClaimHash(asStrings(c.heirs));
  if (r.kind === "Partition") claimHash = partitionClaimHash(asStrings(c.heirs), asNumbers(c.bps), c.wallets as string[]);
  if (r.kind === "TaxClearance") {
    if (!["cleared", "exempt", "excluded", "consent"].includes(String(c.certType))) throw new Error("完稅證明種類只能是 cleared／exempt／excluded／consent");
    claimHash = "0x" + sha256hex(`tax:${c.certType}`);
  }
  return { vcHash: "0x" + r.vcHash!, kind, subject: didRef(r.subjectDid!), claimHash };
}

const asStrings = (x: unknown): string[] => {
  if (!Array.isArray(x) || x.length === 0 || x.some((v) => typeof v !== "string")) throw new Error("繼承人清單格式錯誤");
  if (new Set(x).size !== x.length) throw new Error("繼承人清單有重複");
  return x as string[];
};
const asNumbers = (x: unknown): number[] => {
  if (!Array.isArray(x) || x.some((v) => typeof v !== "number")) throw new Error("比例格式錯誤");
  return x as number[];
};

/**
 * 依民法應繼分算「份數」（精確，不經過萬分比）：配偶＋兩名子女 → [1,1,1]；配偶＋兩名兄弟姊妹 → [2,1,1]。
 * v4 分割提案用這個；9,000 股三人均分才會是各 3,000 股（獨立審查 v4：萬分比會分成 3000／2999／3001）。
 */
export function statutoryWeights(h: Heirs): number[] {
  const parts = statutoryShares(h).shares.flatMap((s) => Array.from({ length: s.count }, () => s.each));
  if (parts.length === 0) return [];
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const lcm = parts.reduce((l, p) => (l / gcd(l, p.den)) * p.den, 1);
  const w = parts.map((p) => (lcm / p.den) * p.num);
  const g = w.reduce((a, b) => gcd(a, b));
  const out = w.map((x) => x / g);
  if (out.some((x) => x > 65535)) throw new Error("份數超過 uint16");
  return out;
}

/** 依民法應繼分算萬分比（v3 第 2 輪用；有進位誤差，v4 改用 statutoryWeights） */
export function statutoryBps(h: Heirs): number[] {
  const parts = statutoryShares(h).shares.flatMap((s) => Array.from({ length: s.count }, () => s.each));
  const out = parts.map((p) => Math.floor((BPS * p.num) / p.den));
  let left = BPS - out.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % out.length, left--) out[i]++;
  return out;
}

// ---------------- 憑證包檢查（工作台燈號） ----------------

export type Lamp = "green" | "red" | "grey";
export type PackageCheck = {
  lamps: Array<{ kind: Kind; label: string; lamp: Lamp; reason: string }>;
  heirs?: string[];
  bps?: number[];
  wallets?: string[];
  canExecute: boolean;
  route: "依分配書過戶" | "共有託管（未分割）" | "不能撥轉";
  blockers: string[];
};

const LABEL: Partial<Record<Kind, string>> = {
  Death: "死亡證明",
  Heirship: "繼承系統表",
  TaxClearance: "遺產稅完稅／免稅證明",
  Partition: "股份分配同意書",
};

/**
 * 一包憑證（死亡、繼承系統表、完稅、分配書）→ 每張的燈號與能不能撥轉。
 * 規則和合約相同：缺死亡或繼承系統表不能受理；缺完稅只能受理不能撥轉（遺贈稅法 §8、§42）；缺分配書 → 共有託管（民法 §1151）。
 */
export async function checkPackage(
  pres: Partial<Record<"Death" | "Heirship" | "TaxClearance" | "Partition", string>>,
  opts: { trusted: TrustedIssuer[]; status: StatusCheck; deceasedDid: string; now?: number },
): Promise<PackageCheck> {
  const lamps: PackageCheck["lamps"] = [];
  const res: Partial<Record<Kind, VerifyResult>> = {};
  for (const k of ["Death", "Heirship", "TaxClearance", "Partition"] as const) {
    const p = pres[k];
    if (!p) {
      lamps.push({ kind: k, label: LABEL[k]!, lamp: "grey", reason: "尚未出示" });
      continue;
    }
    const r = await verifyPresentation(p, { trusted: opts.trusted, status: opts.status, expectSubjectDid: opts.deceasedDid, now: opts.now });
    if (r.ok && r.kind !== k) {
      lamps.push({ kind: k, label: LABEL[k]!, lamp: "red", reason: "憑證種類不符" });
      continue;
    }
    res[k] = r;
    lamps.push({ kind: k, label: LABEL[k]!, lamp: r.ok ? "green" : "red", reason: r.ok ? "簽章、發行方、撤銷狀態都通過" : r.reasons.join("；") });
  }
  const blockers: string[] = [];
  let heirs: string[] | undefined;
  let bps: number[] | undefined;
  let wallets: string[] | undefined;
  if (!res.Death?.ok) blockers.push("沒有有效的死亡證明：不能受理");
  if (res.Heirship?.ok) heirs = asStrings(res.Heirship.claims!.heirs);
  else blockers.push("沒有有效的繼承系統表：不能送件");
  if (!res.TaxClearance?.ok) blockers.push("沒有完稅或免稅證明：只能受理、凍結，不能撥轉（遺贈稅法 §8、§42）");
  if (res.Partition?.ok) {
    const ph = asStrings(res.Partition.claims!.heirs);
    bps = asNumbers(res.Partition.claims!.bps);
    wallets = res.Partition.claims!.wallets as string[];
    if (!heirs || ph.join("|") !== heirs.join("|")) blockers.push("分配同意書的繼承人和繼承系統表不一致");
  }
  const canExecute = blockers.length === 0;
  const route = !canExecute ? "不能撥轉" : res.Partition?.ok ? "依分配書過戶" : "共有託管（未分割）";
  return { lamps, heirs, bps, wallets, canExecute, route, blockers };
}

// ---------------- 過戶預覽（和合約同一套進位） ----------------

export type PreviewRow = { heir: string; amount: bigint; to: "繼承人" | "託管"; why: string };

/**
 * 預覽：每位繼承人拿 floor(total × 份數 ÷ 全部份數)，餘數給最後一位份數不是 0 的人（和 SuccessionModule._distribute 相同），
 * 份數 0 的人拿 0；不合格者（未登記、KYC 不足、不符本檔資格）進託管。
 */
export function previewSplit(total: bigint, heirs: string[], bps: number[], eligible: Array<boolean | string>): PreviewRow[] {
  checkBps(bps, heirs.length);
  const den = BigInt(bps.reduce((a, b) => a + b, 0));
  const last = bps.reduce((l, b, i) => (b !== 0 ? i : l), 0);
  let given = 0n;
  return heirs.map((h, i) => {
    const amt = i === last ? total - given : i > last ? 0n : (total * BigInt(bps[i])) / den;
    given += amt;
    const e = eligible[i];
    return e === true
      ? { heir: h, amount: amt, to: "繼承人", why: "身分與本檔資格都通過" }
      : { heir: h, amount: amt, to: "託管", why: typeof e === "string" ? e : "資格不符，先進託管，取得資格後撥付" };
  });
}
