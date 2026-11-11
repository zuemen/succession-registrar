// HeirScan 憑證層（v2，2026-11-11 新寫；本人指示，BEACON 例外納入 SSI 元素）。
// 最小 SD-JWT VC 實作：ES256K（secp256k1，和 ME 位址同曲線）、選擇性揭露、狀態（撤銷）檢查、轉成合約錨點。
// 只用 Node 內建 crypto，不依賴外部套件。
// 設計參考（既有，未搬程式碼）：ChainTrust packages/issuer-verifier/src/sdjwt.ts（es256kSigner、verifyES256K、presentKycMinimal、
// verifySdJwtPresentation）、verifier.ts（checkTrustAndRevocation 的 fail-closed 規則）。
// 尚未做：Key Binding JWT（持有者綁定，spike 後補，屆時若改寫自 ChainTrust 要在檔頭標「既有」）。
//
// 鏈上放：vc_hash（簽名輸入 header.payload 的 SHA-256）、status_idx、issuer_did、subject_did、related_did（ME ID）、claim_code（關係代碼或旗標）；
// 不放姓名、日期、證號、憑證本體。注意：ME ID 與關係代碼本身在鏈上公開（隱私代價，見 04 深化 §9.4.4）。
// 2026-11-11 依獨立審查修：雜湊不含簽章（防換簽章重錨）、拒絕 high-S 簽章、沒有狀態索引就不放行、主體綁定必填、重複揭露拒絕。

import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type JsonWebKey, type KeyObject } from "node:crypto";

// v3（2026-11-11）新增繼承過戶所用的三種：繼承系統表（Heirship）、遺產稅完稅／免稅／同意移轉證明（TaxClearance）、
// 全體繼承人股份分配同意書（Partition）。主體（sub）一律是被繼承人的 ME ID；鏈上錨點見 succession.ts 的 toEvmAnchor。
export type Kind = "Death" | "Kinship" | "Role" | "Heirship" | "TaxClearance" | "Partition";
export const VCT: Record<Kind, string> = {
  Death: "HeirScanDeathCredential",
  Kinship: "HeirScanKinshipCredential",
  Role: "HeirScanRoleCredential",
  Heirship: "SuccessionHeirshipCredential",
  TaxClearance: "SuccessionTaxClearanceCredential",
  Partition: "SuccessionPartitionCredential",
};
/** 每種憑證「一定要揭露」的欄位（合約需要的最少資訊） */
export const REQUIRED: Record<Kind, string[]> = {
  Death: ["deathAfterNewReserveLaw"],
  Kinship: ["relation", "relativeOfDid"],
  Role: ["role", "forGranterDid"],
  Heirship: ["heirs"], // 法定繼承人 ME ID 清單（順序即鏈上順序）
  TaxClearance: ["certType"], // cleared 繳清｜exempt 免稅｜excluded 不計入遺產總額｜consent 同意移轉（遺贈稅法 §41）
  Partition: ["heirs", "bps", "wallets"], // 全體繼承人同意的分配比例（萬分比，加總 10000）與受領錢包
};

export type Issuer = { did: string; name: string; privateKey: KeyObject; publicJwk: JsonWebKey };
export type TrustedIssuer = { did: string; kinds: Kind[] };
export type StatusCheck = (issuerDid: string, statusIdx: number) => Promise<boolean> | boolean; // true＝已撤銷

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");
const sha256 = (s: string) => createHash("sha256").update(s).digest();

// secp256k1 群階 n；簽章一律用 low-S（s ≤ n/2），驗章拒絕 high-S，避免同一張憑證有兩個合法簽章
const N = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
const toLowS = (sig: Buffer): Buffer => {
  const s = BigInt("0x" + sig.subarray(32).toString("hex"));
  if (s <= N / 2n) return sig;
  return Buffer.concat([sig.subarray(0, 32), Buffer.from((N - s).toString(16).padStart(64, "0"), "hex")]);
};
const isLowS = (sig: Buffer) => sig.length === 64 && BigInt("0x" + sig.subarray(32).toString("hex")) <= N / 2n;

/** 測試網模擬機構（畫面標「模擬機構」）：did:jwk（secp256k1 公鑰直接編在 DID 裡，免解析服務）。 */
export function makeMockIssuer(name: string): Issuer {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
  const publicJwk = publicKey.export({ format: "jwk" });
  const did = `did:jwk:${b64u(JSON.stringify({ kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y }))}`;
  return { did, name, privateKey, publicJwk };
}

function jwkFromDid(did: string): JsonWebKey {
  if (!did.startsWith("did:jwk:")) throw new Error("只支援 did:jwk（ME ID 發行方之後接 ME REST 公鑰）");
  return JSON.parse(unb64u(did.slice("did:jwk:".length)).toString("utf8"));
}

export type IssueInput = {
  kind: Kind;
  subjectDid: string;
  /** 一定揭露的欄位 */
  visible: Record<string, unknown>;
  /** 可選擇性揭露的欄位（預設不揭露） */
  hidden: Record<string, unknown>;
  statusIdx: number;
  expSecs?: number;
  now?: number;
};

/** 發行：回傳 SD-JWT（`<簽名 JWT>~<disclosure>~…~`）。 */
export function issue(issuer: Issuer, input: IssueInput): string {
  const now = Math.floor((input.now ?? Date.now()) / 1000);
  const disclosures = Object.entries(input.hidden).map(([k, v]) => b64u(JSON.stringify([b64u(randomBytes(16)), k, v])));
  const payload = {
    iss: issuer.did,
    sub: input.subjectDid,
    vct: VCT[input.kind],
    iat: now,
    ...(input.expSecs ? { exp: now + input.expSecs } : {}),
    status: { idx: input.statusIdx },
    _sd_alg: "sha-256",
    _sd: disclosures.map((d) => b64u(sha256(d))).sort(),
    ...input.visible,
  };
  const header = { alg: "ES256K", typ: "dc+sd-jwt", kid: `${issuer.did}#0` };
  const signingInput = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const sig = toLowS(sign("sha256", Buffer.from(signingInput), { key: issuer.privateKey, dsaEncoding: "ieee-p1363" }));
  return `${signingInput}.${b64u(sig)}~${disclosures.map((d) => `${d}~`).join("")}`;
}

/** 持有者出示：只附要揭露的欄位（其餘 disclosure 不送出）。 */
export function present(sdJwt: string, reveal: string[]): string {
  const [jwt, ...rest] = sdJwt.split("~");
  const keep = rest.filter((d) => d && reveal.includes(JSON.parse(unb64u(d).toString("utf8"))[1]));
  return `${jwt}~${keep.map((d) => `${d}~`).join("")}`;
}

/** 鏈上錨點用的雜湊：簽名輸入 header.payload（不含簽章與 disclosure，所以換簽章、不同出示都對到同一個雜湊）。 */
export const vcHash = (sdJwtOrPresentation: string) => {
  const [h, p] = sdJwtOrPresentation.split("~")[0].split(".");
  return sha256(`${h}.${p}`).toString("hex");
};

export type VerifyResult = {
  ok: boolean;
  reasons: string[];
  kind?: Kind;
  issuerDid?: string;
  subjectDid?: string;
  claims?: Record<string, unknown>;
  vcHash?: string;
  statusIdx?: number;
};

/** 驗證出示（04 深化 §9.4.5 的 5 步；任何查詢失敗一律不通過）。 */
export async function verifyPresentation(
  presentation: string,
  opts: { trusted: TrustedIssuer[]; status: StatusCheck; expectSubjectDid: string; now?: number },
): Promise<VerifyResult> {
  const fail = (...reasons: string[]): VerifyResult => ({ ok: false, reasons });
  let header: any, payload: any, jwt: string, discs: string[];
  try {
    [jwt, ...discs] = presentation.split("~");
    discs = discs.filter(Boolean);
    const [h, p] = jwt.split(".");
    header = JSON.parse(unb64u(h).toString("utf8"));
    payload = JSON.parse(unb64u(p).toString("utf8"));
  } catch {
    return fail("格式錯誤");
  }
  const kind = (Object.keys(VCT) as Kind[]).find((k) => VCT[k] === payload.vct);
  if (!kind) return fail("不認得的憑證種類");
  // 1. 信任清單
  const t = opts.trusted.find((x) => x.did === payload.iss);
  if (!t || !t.kinds.includes(kind)) return fail("發行方不在信任清單或不能發這類憑證");
  // 2. 簽章（ES256K）
  try {
    const [h, p, s] = jwt.split(".");
    const key = createPublicKey({ key: jwkFromDid(payload.iss), format: "jwk" });
    const sig = unb64u(s);
    if (header.alg !== "ES256K" || !isLowS(sig) || !verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, sig))
      return fail("簽章不符");
  } catch {
    return fail("簽章驗證失敗");
  }
  // 3. 選擇性揭露：每個 disclosure 的雜湊都要在 _sd 裡
  const claims: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) if (!["_sd", "_sd_alg", "status"].includes(k)) claims[k] = v;
  const used = new Set<string>();
  for (const d of discs) {
    const digest = b64u(sha256(d));
    if (!payload._sd?.includes(digest)) return fail("揭露欄位不是發行方簽過的");
    if (used.has(digest)) return fail("重複的揭露欄位");
    used.add(digest);
    const [, name, value] = JSON.parse(unb64u(d).toString("utf8"));
    if (name in claims) return fail("揭露欄位和公開欄位重名");
    claims[name] = value;
  }
  const missing = REQUIRED[kind].filter((k) => !(k in claims));
  if (missing.length) return fail(`缺必揭露欄位：${missing.join("、")}`);
  // 4. 效期與撤銷（fail-closed）
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (payload.exp && now > payload.exp) return fail("憑證已過期");
  const idx = payload.status?.idx;
  if (!Number.isInteger(idx) || idx < 0) return fail("沒有撤銷狀態索引（不放行）");
  try {
    if (await opts.status(payload.iss, idx)) return fail("憑證已被發行方撤銷");
  } catch {
    return fail("撤銷狀態查不到（不放行）");
  }
  // 5. 主體＝預期的 ME ID（必填）：親屬、資格憑證＝出示者本人；死亡證明＝計畫的本人。KB-JWT 持有者綁定 spike 後補
  if (!opts.expectSubjectDid || payload.sub !== opts.expectSubjectDid) return fail("憑證主體和預期的 ME ID 不符");
  return { ok: true, reasons: [], kind, issuerDid: payload.iss, subjectDid: payload.sub, claims, vcHash: vcHash(jwt), statusIdx: idx };
}

/** CosmWasm heir-vault 合約的錨點種類（snake_case，和合約 enum 一致） */
export type CwKind = "death" | "kinship" | "role";
export type AnchorMsg = {
  vc_hash: string;
  kind: CwKind;
  status_idx: number;
  issuer_did: string;
  subject_did: string;
  related_did: string;
  claim_code: string;
};

/** 驗證通過 → 合約 `AnchorCredential` 的參數（只放必要代碼）；這筆交易由發行方位址自己簽送。 */
export function toAnchor(r: VerifyResult): AnchorMsg {
  if (!r.ok || !r.kind || !r.claims) throw new Error("未通過驗證不能上鏈");
  const c = r.claims;
  if (r.kind !== "Death" && r.kind !== "Kinship" && r.kind !== "Role") throw new Error("這類憑證錨在 EVM 過戶模組，請用 succession.ts 的 toEvmAnchor");
  const kind = r.kind.toLowerCase() as CwKind; // 2026-11-11 修：合約 enum 是 snake_case
  const base = { vc_hash: r.vcHash!, kind, status_idx: r.statusIdx!, issuer_did: r.issuerDid!, subject_did: r.subjectDid! };
  if (r.kind === "Death") {
    if (typeof c.deathAfterNewReserveLaw !== "boolean") throw new Error("死亡證明的施行日旗標必須是布林值");
    return { ...base, related_did: "", claim_code: c.deathAfterNewReserveLaw ? "post_new_reserve_law" : "pre_new_reserve_law" };
  }
  if (r.kind === "Kinship") return { ...base, related_did: String(c.relativeOfDid), claim_code: String(c.relation) };
  return { ...base, related_did: String(c.forGranterDid), claim_code: String(c.role) };
}

/** 模擬發行方的撤銷清單（demo 用記憶體；正式版是發行方公開的狀態清單）。 */
export function memoryStatusList() {
  const revoked = new Set<string>();
  return {
    revoke: (issuerDid: string, idx: number) => revoked.add(`${issuerDid}#${idx}`),
    check: ((issuerDid: string, idx: number) => revoked.has(`${issuerDid}#${idx}`)) as StatusCheck,
  };
}
