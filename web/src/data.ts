// 資料層：讀 /demo-case-v5b.json（ME 測試網 EVM 第 5b 輪實測紀錄），可選擇即時讀鏈。
// 丙公司案有一格是隊員本人的 ME ID（真人）：資料檔只有代號，這裡也只用代號；不顯示號碼與位址，也不對它做即時 ME ID 查詢。
// 畫面上一律用白話；合約錯誤名、案件代號只在這裡轉換，不直接顯示。

export type Step = { step: string; ok: boolean; tx?: string; block?: string; simulated?: boolean; reverted?: string };
export type Relay = {
  did?: string;
  label?: string;
  kycLevel: number;
  active: boolean;
  subAccount?: string;
  subAccountMe?: string;
  mainKeyType: number;
  walletSource: number;
  meHeight: number;
  url?: string;
  tx: string;
  block?: string;
};
export type RHolder = {
  label: string;
  kycLevel: number;
  mainKeyType: number;
  walletSource: number;
  planWallet: string;
  shares: string;
  nativeDeltaAtPartitionWei: string | null;
  escrowedShares: string;
  escrowedDividendWei: string;
};
export type DemoCase = {
  round: number | string;
  generatedAt: string;
  chainId: number;
  rpc: string;
  meRest: string;
  stats: { steps: number; ok: number; tx: number; simulated: number; fromBlock: number; toBlock: number; finishedAt: string };
  contracts: Record<string, string>;
  relay: Record<string, Relay>;
  eip712: Record<string, { signer: string; digest: string; digestMatchesWallet: boolean }>;
  memberSlot: { label: string; kind: string; kycLevel: number; mainKeyType: number; meHeight: number; relayTx: string; outcome: RHolder };
  summary: {
    R: { holders: Record<string, RHolder> };
    S: { holders: Record<string, { address: string; shares: string; nativeWei: string; nativeDeltaAtPartitionWei: string; escrowedShares: string }> };
    moduleShares: { R: string; S: string };
  };
  timeline: { R: Step[]; S: Step[]; rule2b?: Step[]; X?: Step[] };
};

export type CaseKey = "R" | "S";

export const CASES: Record<CaseKey, { title: string; company: string; shares: number; who: string; path: string }> = {
  S: {
    title: "丁公司案：全程示範",
    company: "丁公司",
    shares: 9000,
    who: "繼承人是配偶與兩個兒子（模擬人物、模擬身分）",
    path: "三人各自用錢包簽分割同意",
  },
  R: {
    title: "丙公司案：用 ME 鏈上真實的 ME ID 資料",
    company: "丙公司",
    shares: 10000,
    who: "四位繼承人：三位是 ME 測試網上既有的 ME ID（測試帳號，不是真人），一位是隊員本人的 ME ID（真人，KYC 二級，只做唯讀查詢）；被繼承人也是測試網上既有的 ME ID",
    path: "我們沒有這些 ME ID 的私鑰（隊員也不簽任何東西），所以用模擬法院裁判書代替全體簽名",
  },
};

export const S_PEOPLE: Record<string, string> = { spouse: "配偶（母親）", child1: "長子", child2: "次子" };
/** 丙公司案：測試網上的 ME ID；1788228745701 是被繼承人。MEMBER 是隊員那一格的代號（資料檔裡的鍵），不是號碼。 */
export const MEMBER = "隊員 ME ID（真人，KYC 二級）";
// 隊員本人 11/12 自證並領回丙公司案託管（實測；第 5b 輪快照是領回前的狀態）。出處：spike/evm/out-testnet-real-me-claim.json、docs/數字出處.md
// 首頁第二屏第一列（11/18 測試網實測，spike/evm/out-testnet-lock-gap.json；人物與身分模擬）。
// G：死亡錨點已上鏈、還沒鎖 → 握著死者私鑰撤回 0.0001 MEC 成功（receipt status 0x1）＝沒有鎖時的樣子。
// H：同一流程錨定死亡＋lockOnDeath 後 → 同一把私鑰撤回被擋（receipt status 0x0，IsLocked）。
export const LOCK_GAP = {
  g: { tx: "0xb246c240cd391e1d740c172b2f0a1650d42ac951b96e7757c06e5482c30ea0ed", block: 5382819 },
  h: { tx: "0x8d053e2751a4a5ab0260187175efa17a6b519744e43bff19c4fca1d376193a58", block: 5382828 },
};

export const MEMBER_CLAIM = {
  date: "11/12",
  proveTx: "0x69017219a067bbd04222339e396a3485340876a405972f871425367290860152",
  proveBlock: 5283342,
  tx: "0xac5fb4543100aa8dae972449a5660b151a9f2c939aaaeba21bee980f01953d1f",
  block: 5283343,
};
export const R_DECEASED = "1788228745701";
export const R_HEIRS = ["1788228745702", "1788228745703", MEMBER, "2602273538161"];
export const R_LABEL: Record<string, string> = {
  "1788228745701": "被繼承人",
  "1788228745702": "繼承人一",
  "1788228745703": "繼承人二",
  [MEMBER]: "繼承人三（隊員）",
  "2602273538161": "繼承人四",
};
/** 只有測試網上既有的測試帳號才即時查 ME ID 資料；隊員那一格一律不查 */
export const isTestDid = (id: string) => /^\d+$/.test(id);
/** 合約的收股錢包來源（規則 2b） */
export const WALLET_SOURCE: Record<number, string> = {
  1: "子帳戶",
  2: "主帳戶．鏈上公鑰",
  3: "主帳戶．自證",
  0: "無錢包．託管",
};
/** 丁公司案共有期間股利：0.03＋0.02 MEC（wei） */
export const S_DIVIDEND_TOTAL = 500_000_000_000_000n;
/** 丁公司案每人分到的股利（wei）：母親、長子是分割當下的到帳；次子先託管、後領回，等於總額減另兩人（第 5、5b 輪實測皆 166,680,000,000,000） */
export function sDividend(d: DemoCase, k: string): bigint {
  const H = d.summary.S.holders;
  if (k !== "child2") return BigInt(H[k].nativeDeltaAtPartitionWei);
  return S_DIVIDEND_TOTAL - BigInt(H.spouse.nativeDeltaAtPartitionWei) - BigInt(H.child1.nativeDeltaAtPartitionWei);
}

/** 合約回覆的錯誤 → 白話 */
const REVERT: Record<string, string> = {
  TaxClearanceMissing: "沒有完稅證明",
  ConsentsIncomplete: "簽名還沒到齊",
  AlreadyConsented: "這個人已經簽過",
  BadSignature: "簽名的人不是這位繼承人",
  WrongStatus: "案件不在這個階段",
  NotRepresentative: "不是推派出來的代表",
  NotOperator: "不是這件案件受理當時的經辦",
  NotApprover: "不是這件案件受理當時的覆核",
  CancelNotRequested: "經辦還沒提出撤件申請，覆核不能自己撤件",
  NothingEscrowed: "這個人沒有託管份額可領",
  NotEligible: "還沒取得收股資格",
  ManualIdentityDisabled: "不能手動登記身分",
  StaleMeHeight: "不能用較舊的 ME 鏈上資料覆蓋",
  NotMainAccount: "不是這個 ME ID 的主帳戶本人",
  NotAgent: "發行公司已不是代幣管理者，不能強制過戶",
  SuccessionLocked: "案件進行中只有過戶模組能動股份",
};
export const plainRevert = (r?: string) => (r ? REVERT[r] ?? "合約拒絕" : "");

/** 實測紀錄的步驟名 → 白話（去掉案件代號與英文術語） */
export function plainStep(s: string): string {
  return s
    .replace(/^S 的簽章拿去 R 案被擋（R 已分割）/, "丁公司案的簽名拿去丙公司案被擋（丙公司案已分割）")
    .replace(/^[RS] /, "")
    .replace(/^ME 中繼 DidInfo 隊員 ME ID/, "從 ME 鏈上讀隊員 ME ID（真人）的資料寫進身分註冊表（只讀，不簽任何東西）")
    .replace(/bindToken/, "合規模組綁定代幣")
    .replace(/addAgent self/, "發行公司暫時把自己設成代幣管理者")
    .replace(/setSuccessionModule（模組成為 agent，之後不能移除）/, "設定繼承模組（之後不能移除；案件進行中發行公司加回管理權限也強轉不了）")
    .replace(/removeAgent self（發行公司不能繞過閘門）/, "發行公司移除自己的管理權限（不能繞過閘門）")
    .replace(/removeAgent self/, "發行公司移除自己的管理權限")
    .replace(/發行公司（已不是 agent）不能強制過戶/, "發行公司（已不是管理者）不能強制過戶")
    .replace(/受領錢包＝中繼依規則 2b 算出/, "收股錢包由合約依 ME 鏈上資料判定")
    .replace(/份數 \[1,1,1,1\]/, "四人各 1 份")
    .replace(/KYC 升到 (\d)/, "驗證等級升到 $1 級")
    .replace(/EIP-712 簽章/g, "錢包簽名")
    .replace(/簽章/g, "簽名")
    .replace(/ME 中繼 DidInfo (\d+)/, (_, d) => `從 ME 鏈上讀 ${R_LABEL[d] ?? ""} ME ID ${d} 的資料寫進身分註冊表`)
    .replace(/sub_account/g, "ME ID 子帳戶錢包")
    .replace(/錨定 Death/, "模擬戶政錨定死亡證明")
    .replace(/錨定 Heirship/, "模擬戶政錨定繼承系統表")
    .replace(/錨定 TaxClearance/, "模擬國稅局錨定完稅證明")
    .replace(/示範註冊表登記 (\w+)（模擬身分）/, (_, p) => `登記${who(p)}的模擬身分`)
    .replace(/示範 KYC (\w+)=(\d)（模擬）/, (_, p, n) => `${who(p)}驗證等級設為 ${n} 級（模擬值）`)
    .replace(/KYC (\d)/g, "驗證等級 $1 級")
    .replace(/KYC 一級/g, "驗證等級 1 級")
    .replace(/(\d) 個真 ME ID/, "$1 個 ME 鏈上既有的 ME ID");
}
const who = (p: string) => ({ deceased: "被繼承人", spouse: "配偶", child1: "長子", child2: "次子" } as Record<string, string>)[p] ?? p;

/** 狀態機各關卡：用步驟名歸類 */
export const STAGES = ["受理", "稅閘", "共有", "推派代表", "逐人簽署", "分割", "託管", "領回"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_NOTE: Record<Stage, string> = {
  受理: "股務代理受理，被繼承人的持股立即凍結；繼承人身分從 ME 鏈上讀回。",
  稅閘: "沒有完稅證明，一股都不能動。補上證明後才往下走。",
  共有: "完稅後登記為全體繼承人公同共有；這段期間公司發的股利先進共有帳。",
  推派代表: "繼承人用自己的錢包推派一人行使股東權。代表只能投票，不能動股份。",
  逐人簽署: "股務代理提出分割案，每位繼承人用自己的錢包簽名。少一人，就留在共有。",
  分割: "全體簽齊（或法院裁判書），覆核按一次：股份和股利同一筆交易分給每個人。",
  託管: "驗證等級不夠或沒有子帳戶錢包的人，股份和股利一起先託管，記在他的 ME ID 名下。",
  領回: "取得資格後，只有本人錢包能領回；股務代理不能代領。",
};
export function stageOf(c: CaseKey, s: Step): Stage {
  const t = s.step;
  if (/領回|升到/.test(t)) return "領回";
  if (/替次子領|未取得資格|替隊員/.test(t)) return "託管";
  if (/覆核分割|裁判書/.test(t)) return "分割";
  if (/提出分割|EIP-712|缺次子|重送|冒充|拿去|沒有全體簽章/.test(t)) return "逐人簽署";
  if (/推派|表決|代表/.test(t)) return "推派代表";
  if (/未完稅|TaxClearance|補完稅/.test(t)) return "稅閘";
  if (/公同共有|股利/.test(t)) return "共有";
  void c;
  return "受理";
}

export const short = (h?: string, n = 8) => (h ? `${h.slice(0, n + 2)}…${h.slice(-6)}` : "");
/** EVM 端 1 MEC = 10^16 wei（第 2 輪起實測） */
export const mec = (wei: string | bigint, digits = 6) => {
  const v = typeof wei === "bigint" ? wei : BigInt(wei);
  const whole = Number(v) / 1e16;
  return whole.toLocaleString("zh-TW", { maximumFractionDigits: digits });
};
export const n = (x: string | number) => Number(x).toLocaleString("zh-TW");

// ---------------- 即時讀鏈 ----------------
// 瀏覽器不直接打測試網（那是 http，正式站會被混合內容擋）：開發時走 Vite 代理，正式站走 /api 讀鏈代理。
// rpc() 會把節點回的錯誤資料（eth_call 失敗時的 error.data）掛在丟出的錯誤上，「自己按」用它解出合約錯誤名。

export type Live = {
  ok: boolean;
  at: string;
  error?: string;
  chainId?: number;
  block?: number;
  receipts: Record<string, { ok: boolean; block: number }>;
  balances: Record<string, string>; // key: token:holder
  did: Record<string, { kycLevel: number; active: boolean; subAccountMe: string; height?: number }>;
};

export class RpcError extends Error {
  constructor(message: string, public code?: number, public data?: string) {
    super(message);
  }
}

export async function rpc(method: string, params: unknown[]) {
  const r = await fetch("/api/evm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10000),
  }).catch((e) => {
    // 11/18：逾時／斷線改成白話（原本畫面會出現英文 "signal timed out"）
    throw new RpcError(e?.name === "TimeoutError" || e?.name === "AbortError" ? "測試網 10 秒沒有回應（逾時）" : "連不上讀鏈代理（網路中斷？）");
  });
  // 節點對 eth_call 失敗回 HTTP 200＋error；代理掛掉回 502 也帶 JSON。先試著讀 JSON 裡的 error。
  const j = await r.json().catch(() => null);
  if (j?.error) throw new RpcError(j.error.message ?? "讀鏈失敗", j.error.code, typeof j.error.data === "string" ? j.error.data : undefined);
  if (!r.ok || !j) throw new RpcError(`讀鏈代理回 ${r.status}`);
  return j.result;
}

export async function balanceOf(token: string, holder: string): Promise<string> {
  const data = "0x70a08231" + holder.replace(/^0x/, "").toLowerCase().padStart(64, "0");
  return BigInt(await rpc("eth_call", [{ to: token, data }, "latest"])).toString();
}

async function didInfo(did: string) {
  const r = await fetch(`/api/me/metaearth/did/didInfo?did=${did}`, { signal: AbortSignal.timeout(10000) }).catch((e) => {
    throw new Error(e?.name === "TimeoutError" || e?.name === "AbortError" ? "ME 測試網 10 秒沒有回應（逾時）" : "連不上 ME 測試網代理");
  });
  if (!r.ok) throw new Error(`ME REST 回 ${r.status}`);
  const j = await r.json();
  const h = r.headers.get("grpc-metadata-x-cosmos-block-height");
  const lv = String(j.info?.kycLevel ?? "");
  return {
    kycLevel: lv.endsWith("TWO") ? 2 : lv.endsWith("ONE") ? 1 : 0,
    active: j.info?.status === "DID_STATUS_ACTIVE",
    subAccountMe: j.info?.sub_account ?? "",
    height: h ? Number(h) : undefined,
  };
}

/** 主線關鍵交易：讀收據確認還在鏈上、狀態成功 */
export function keyTxs(d: DemoCase): string[] {
  const pick = (c: CaseKey, re: RegExp) => d.timeline[c].filter((s) => s.tx && re.test(s.step)).map((s) => s.tx!);
  return [
    ...pick("S", /推派配偶（全體|表決贊成|存入股利|再存股利|覆核登記|EIP-712|覆核分割|自己的錢包領回/),
    // 隊員那一格的中繼交易不讀（收據裡有它的身分雜湊），只讀測試帳號的
    ...pick("R", /中繼|覆核登記|存入共有期間股利|覆核分割/).filter((tx) => tx !== d.memberSlot?.relayTx),
  ];
}

export async function readLive(d: DemoCase): Promise<Live> {
  const out: Live = { ok: false, at: new Date().toISOString(), receipts: {}, balances: {}, did: {} };
  try {
    out.chainId = Number(await rpc("eth_chainId", []));
    out.block = Number(await rpc("eth_blockNumber", []));
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
    return out;
  }
  const tasks: Promise<void>[] = [];
  for (const tx of keyTxs(d)) {
    tasks.push(
      rpc("eth_getTransactionReceipt", [tx]).then((r) => {
        if (r) out.receipts[tx] = { ok: r.status === "0x1", block: Number(r.blockNumber) };
      }),
    );
  }
  const holders: Array<[string, string]> = [
    ...Object.values(d.summary.S.holders).map((h) => [d.contracts.tokenS, h.address] as [string, string]),
    [d.contracts.tokenS, d.contracts.module],
    ...rPaid(d).map((x) => [d.contracts.tokenR, d.summary.R.holders[x].planWallet] as [string, string]),
    [d.contracts.tokenR, d.contracts.module],
  ];
  for (const [t, h] of holders) {
    tasks.push(balanceOf(t, h).then((v) => void (out.balances[`${t}:${h}`.toLowerCase()] = v)));
  }
  for (const did of [R_DECEASED, ...R_HEIRS].filter(isTestDid)) {
    tasks.push(didInfo(did).then((v) => void (out.did[did] = v)));
  }
  const res = await Promise.allSettled(tasks);
  const failed = res.filter((r) => r.status === "rejected").length;
  out.ok = failed === 0;
  if (failed) out.error = `${failed} 項沒讀到，那幾項顯示的是實測快照`;
  return out;
}

export const balKey = (t: string, h: string) => `${t}:${h}`.toLowerCase();
/** 丙公司案分割時直接撥付（不是託管）的繼承人 */
export const rPaid = (d: DemoCase) => R_HEIRS.filter((x) => d.summary.R.holders[x]?.escrowedShares === "0");
/** 實測紀錄裡被合約擋下的錯誤有幾種 */
export const revertKinds = (d: DemoCase) =>
  // 所有時間軸都算（第 5b 輪起含撤件小案 X，CancelNotRequested 只出現在 X）
  new Set(Object.values(d.timeline).flatMap((tl) => tl ?? []).filter((s) => s.simulated).map((s) => s.reverted)).size;
