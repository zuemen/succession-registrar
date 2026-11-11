// 資料層：讀 /demo-case-v4.json（ME 測試網 EVM 第 4 輪實測紀錄），可選擇即時讀鏈。
// 畫面上一律用白話；合約錯誤名、案件代號只在這裡轉換，不直接顯示。

export type Step = { step: string; ok: boolean; tx?: string; block?: string; simulated?: boolean; reverted?: string };
export type Relay = {
  did: string;
  kycLevel: number;
  active: boolean;
  subAccount: string;
  subAccountMe: string;
  meHeight: number;
  url: string;
  tx: string;
};
export type DemoCase = {
  round: number;
  generatedAt: string;
  chainId: number;
  rpc: string;
  meRest: string;
  stats: { steps: number; ok: number; tx: number; simulated: number; fromBlock: number; toBlock: number; finishedAt: string };
  contracts: Record<string, string>;
  relay: Record<string, Relay>;
  eip712: Record<string, { signer: string; digest: string; digestMatchesWallet: boolean }>;
  summary: {
    R: { holders: Record<string, { kycLevel: number; subAccount: string; shares: string; nativeWei: string; escrowedShares: string; escrowedDividendWei: string }> };
    S: { holders: Record<string, { address: string; shares: string; nativeWei: string; escrowedShares: string }> };
    moduleShares: { R: string; S: string };
  };
  nativeBeforePartition: { S: Record<string, string> };
  timeline: { R: Step[]; S: Step[] };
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
    who: "被繼承人與三位繼承人都是 ME 測試網上既有的 ME ID 紀錄（測試帳號，不是真人）",
    path: "我們沒有這些 ME ID 的私鑰，所以用模擬法院裁判書代替全體簽名",
  },
};

export const S_PEOPLE: Record<string, string> = { spouse: "配偶（母親）", child1: "長子", child2: "次子" };
/** 丙公司案：測試網上的 ME ID；1788228745701 是被繼承人 */
export const R_DECEASED = "1788228745701";
export const R_HEIRS = ["1788228745702", "1788228745703", "2602273538161"];
export const R_LABEL: Record<string, string> = {
  "1788228745701": "被繼承人",
  "1788228745702": "繼承人一",
  "1788228745703": "繼承人二",
  "2602273538161": "繼承人三",
};

/** 合約回覆的錯誤 → 白話 */
const REVERT: Record<string, string> = {
  TaxClearanceMissing: "沒有完稅證明",
  ConsentsIncomplete: "簽名還沒到齊",
  AlreadyConsented: "這個人已經簽過",
  BadSignature: "簽名的人不是這位繼承人",
  WrongStatus: "案件不在這個階段",
  NotRepresentative: "不是推派出來的代表",
  NotOperator: "只有經辦能提分割案",
  NotApprover: "只有覆核能執行分割",
  NothingEscrowed: "這個人沒有託管份額可領",
  NotEligible: "還沒取得收股資格",
  ManualIdentityDisabled: "不能手動登記身分",
  StaleMeHeight: "不能用較舊的 ME 鏈上資料覆蓋",
};
export const plainRevert = (r?: string) => (r ? REVERT[r] ?? "合約拒絕" : "");

/** 實測紀錄的步驟名 → 白話（去掉案件代號與英文術語） */
export function plainStep(s: string): string {
  return s
    .replace(/^S 的簽章拿去 R 案被擋（R 已分割）/, "丁公司案的簽名拿去丙公司案被擋（丙公司案已分割）")
    .replace(/^[RS] /, "")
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
  if (/替次子領|未取得資格/.test(t)) return "託管";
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

async function rpc(method: string, params: unknown[]) {
  const r = await fetch("/api/evm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`讀鏈代理回 ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message ?? "讀鏈失敗");
  return j.result;
}

async function balanceOf(token: string, holder: string): Promise<string> {
  const data = "0x70a08231" + holder.replace(/^0x/, "").toLowerCase().padStart(64, "0");
  return BigInt(await rpc("eth_call", [{ to: token, data }, "latest"])).toString();
}

async function didInfo(did: string) {
  const r = await fetch(`/api/me/metaearth/did/didInfo?did=${did}`, { signal: AbortSignal.timeout(10000) });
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
    ...pick("R", /中繼|覆核登記|存入共有期間股利|覆核分割/),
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
    ...R_HEIRS.slice(0, 2).map((x) => [d.contracts.tokenR, d.relay[x].subAccount] as [string, string]),
    [d.contracts.tokenR, d.contracts.module],
  ];
  for (const [t, h] of holders) {
    tasks.push(balanceOf(t, h).then((v) => void (out.balances[`${t}:${h}`.toLowerCase()] = v)));
  }
  for (const did of [R_DECEASED, ...R_HEIRS]) {
    tasks.push(didInfo(did).then((v) => void (out.did[did] = v)));
  }
  const res = await Promise.allSettled(tasks);
  const failed = res.filter((r) => r.status === "rejected").length;
  out.ok = failed === 0;
  if (failed) out.error = `${failed} 項沒讀到，那幾項顯示的是實測快照`;
  return out;
}

export const balKey = (t: string, h: string) => `${t}:${h}`.toLowerCase();
