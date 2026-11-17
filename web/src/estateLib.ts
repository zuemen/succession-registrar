// 圍爐 Hearthround：整份遺產金庫（W-C）、生前設定（W-D）、鏈上即時動態（W-F）、交易查詢（W-G）共用的讀鏈邏輯。
// 純函式＋注入 rpc（瀏覽器用 data.ts 的 rpc＝/api/evm；node --test 用假 rpc），不碰 DOM。
import { decodeEventLog, decodeFunctionResult, encodeFunctionData, sha256, toHex, type Abi } from "viem";
import { ERC20_ABI, ERC721_ABI, MODULE_ABI, VAULT_ABI } from "./estateAbi.ts";

export type Rpc = (method: string, params: unknown[]) => Promise<any>;

export type EstateStep = { step: string; tx?: string; block?: number | string; from?: string; simulated?: boolean };
export type EstateData = {
  chainId: number;
  vault: string;
  module: string;
  dusd: string;
  dart: string;
  fromBlock: number;
  logFromBlock: number;
  try: { token: string; symbol: string; dusd: string; dart: string; minter: string };
  F: {
    caseId: string; planId: string; token: string; nftIds: number[]; shares: number; bps: number[]; nftAlloc: number[];
    deceased: string; heirs: string[]; allocationHash: string; planHash: string;
    snapshot: { at: string; block: number; vaultMec: string; vaultDusd: string; nftOwners: Record<string, string>; sharesInModule: string; moduleConsents: number; vaultConsents: number; heirs: number };
    steps: EstateStep[];
  };
  E: {
    caseId: string; planId: string; token: string; nftIds: number[]; bps: number[]; nftAlloc: number[]; deceased: string; heirs: string[];
    steps: EstateStep[];
  };
  ours: string[];
};

export const MEC_WEI = 10n ** 16n; // ME EVM：1 MEC＝1e16 wei（實測）
export const fmtMec = (wei: bigint) => (Number(wei) / 1e16).toLocaleString("zh-TW", { maximumFractionDigits: 6 });
export const fmt18 = (v: bigint, digits = 4) => (Number(v) / 1e18).toLocaleString("zh-TW", { maximumFractionDigits: digits });
export const nftIdOf = (addr: string) => BigInt(addr);
export const shortId = (id: bigint | string) => {
  const s = BigInt(id).toString();
  return s.length > 8 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;
};
/** 繼承人 ME ID 雜湊：和正式身分註冊表、引擎的 didRef("did:me:<號碼>") 相同（sha256(utf8)），號碼本身不上鏈。
 *  （M3 修正：原本少了 "did:me:" 前綴，算出來的雜湊對不上註冊表的 ME ID 雜湊。） */
export const didHint = (id: string) => sha256(toHex(`did:me:${id.trim()}`));

const hex = (n: number | bigint) => "0x" + BigInt(n).toString(16);

export async function call<T = any>(rpc: Rpc, to: string, abi: Abi | readonly unknown[], functionName: string, args: unknown[] = [], tag: string = "latest"): Promise<T> {
  const data = encodeFunctionData({ abi: abi as Abi, functionName, args } as any);
  const out = await rpc("eth_call", [{ to, data }, tag]);
  return decodeFunctionResult({ abi: abi as Abi, functionName, data: out } as any) as T;
}

// ---------------- 整份遺產：常駐案件 F（停在 2/3） ----------------
export type EstateView = {
  live: boolean; block: number; at: string; error?: string;
  vaultMec: bigint; vaultDusd: bigint; nftOwners: Record<string, string>; sharesInModule: bigint;
  caseStatus: number; moduleConsents: number; heirs: number; moduleSigned: boolean[]; vaultConsents: number; vaultSigned: boolean[];
  heirShares: bigint[]; heirDusd: bigint[]; locked: boolean;
};

export function estateFromSnapshot(d: EstateData, error?: string): EstateView {
  const s = d.F.snapshot;
  return {
    live: false, block: s.block, at: s.at, error,
    vaultMec: BigInt(s.vaultMec), vaultDusd: BigInt(s.vaultDusd), nftOwners: s.nftOwners, sharesInModule: BigInt(s.sharesInModule),
    caseStatus: 3, moduleConsents: s.moduleConsents, heirs: s.heirs, moduleSigned: [true, true, false], vaultConsents: s.vaultConsents, vaultSigned: [true, true, false],
    heirShares: [0n, 0n, 0n], heirDusd: [0n, 0n, 0n], locked: true,
  };
}

/** 同一個區塊讀：金庫裡的 MEC、dUSD、NFT 擁有者、模組共有帳股數、兩份同意（模組 PartitionConsent、金庫 EstateConsent）、繼承人名下 */
export async function readEstateF(rpc: Rpc, d: EstateData): Promise<EstateView> {
  const block = Number(await rpc("eth_blockNumber", []));
  const tag = hex(block);
  const F = d.F;
  const pid = BigInt(F.planId);
  const cid = BigInt(F.caseId);
  const [info, dusd, cs, vc, locked, ...rest] = await Promise.all([
    call<any[]>(rpc, d.vault, VAULT_ABI, "planInfo", [pid], tag),
    call<bigint>(rpc, d.vault, VAULT_ABI, "erc20Of", [pid, d.dusd], tag),
    call<any[]>(rpc, d.module, MODULE_ABI, "caseStatus", [cid], tag),
    call<bigint>(rpc, d.vault, VAULT_ABI, "estateConsentCount", [F.allocationHash], tag),
    call<boolean>(rpc, d.vault, VAULT_ABI, "isLocked", [pid], tag),
    ...F.nftIds.map((id) => call<string>(rpc, d.dart, ERC721_ABI, "ownerOf", [BigInt(id)], tag)),
    ...[0, 1, 2].map((i) => call<boolean>(rpc, d.vault, VAULT_ABI, "estateConsented", [F.allocationHash, BigInt(i)], tag)),
    ...F.heirs.map((h) => call<bigint>(rpc, F.token, ERC20_ABI, "balanceOf", [h], tag)),
    ...F.heirs.map((h) => call<bigint>(rpc, d.dusd, ERC20_ABI, "balanceOf", [h], tag)),
  ]);
  const k = F.nftIds.length;
  const nonce = Number(cs[5]);
  const moduleSigned = await Promise.all([0, 1, 2].map((i) => call<boolean>(rpc, d.module, MODULE_ABI, "consented", [cid, nonce, BigInt(i)], tag)));
  return {
    live: true, block, at: new Date().toISOString(),
    vaultMec: BigInt(info[6]), vaultDusd: dusd,
    nftOwners: Object.fromEntries(F.nftIds.map((id, i) => [`#${id}`, rest[i] as string])),
    sharesInModule: BigInt(cs[3]), caseStatus: Number(cs[0]), moduleConsents: Number(cs[1]), heirs: Number(cs[2]), moduleSigned,
    vaultConsents: Number(vc), vaultSigned: rest.slice(k, k + 3) as boolean[],
    heirShares: rest.slice(k + 3, k + 6) as bigint[], heirDusd: rest.slice(k + 6, k + 9) as bigint[], locked,
  };
}

// ---------------- 事件解碼（動態牆、案件 E 歷程、交易查詢共用） ----------------
export type RawLog = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
export type Ev = { name: string; args: Record<string, any>; address: string; block: number; tx: string; logIndex: number; source: "vault" | "module" | "erc20" | "erc721" | "other"; sender?: string };

const ABIS: Array<[Ev["source"], Abi]> = [
  ["vault", VAULT_ABI as unknown as Abi],
  ["module", MODULE_ABI as unknown as Abi],
  ["erc20", ERC20_ABI as unknown as Abi],
  ["erc721", ERC721_ABI as unknown as Abi],
];

export function decodeLog(l: RawLog, d?: Pick<EstateData, "vault" | "module">): Ev {
  const base = { address: l.address, block: Number(l.blockNumber), tx: l.transactionHash, logIndex: Number(l.logIndex) };
  // 有位址就先用對應的 ABI（金庫與模組都有 Escrowed，參數不同；ERC-20 與 ERC-721 的 Transfer 選擇器相同、indexed 數不同）
  const a = l.address.toLowerCase();
  const order = d && a === d.vault.toLowerCase() ? ABIS : d && a === d.module.toLowerCase() ? [ABIS[1], ABIS[0], ABIS[2], ABIS[3]] : [ABIS[2], ABIS[3], ABIS[0], ABIS[1]];
  for (const [source, abi] of order) {
    try {
      const r = decodeEventLog({ abi, data: l.data as `0x${string}`, topics: l.topics as [`0x${string}`, ...`0x${string}`[]], strict: true }) as any;
      return { ...base, name: r.eventName, args: r.args ?? {}, source };
    } catch {
      /* 試下一個 */
    }
  }
  return { ...base, name: l.topics[0]?.slice(0, 10) ?? "?", args: {}, source: "other" };
}

/** 事件 → 白話 */
export const EVENT_TEXT: Record<string, string> = {
  ConsentGiven: "繼承人用錢包簽分割同意（模組）",
  EstateConsentGiven: "繼承人簽 NFT 歸屬同意（金庫）",
  Partitioned: "覆核分割：股份依份數撥出",
  Distributed: "金庫撥付給繼承人",
  DistributionDone: "金庫一筆撥付完成",
  Claimed: "繼承人用自己錢包領回金庫託管",
  EscrowReleased: "繼承人領回模組託管股份",
  PlanSet: "生前設定遺產計畫（本人錢包）",
  Deposited: "存入金庫",
  Withdrawn: "在世時撤回",
  Locked: "死亡證明有效 → 金庫鎖定",
  CaseBound: "金庫綁定繼承案號",
  NftAllocationSet: "提出 NFT 歸屬表",
  Escrowed: "資格不足 → 份額進託管",
  Refunded: "撤件 → 退回本人",
  CaseOpened: "受理繼承案件（凍結）",
  PlanSubmitted: "經辦送件",
  TaxClearanceAttached: "補完稅證明",
  HeldInCommon: "登記公同共有",
  PartitionProposed: "提出分割案",
  CaseCancelled: "撤件",
  CancelRequested: "提出撤件",
  RegisterChanged: "股東名簿變更",
  CredentialUsed: "使用鏈上憑證錨點",
  RepresentativeNominated: "推派代表",
  RepresentativeChanged: "代表變更",
  RepresentativeVoted: "推派投票",
  DividendDeposited: "存入股利",
  DividendPaid: "股利撥付",
  DividendUnpaid: "股利待領",
  RegistrarAppointed: "委任股務代理",
  Unpaid: "撥付被拒收 → 待領",
  Transfer: "代幣移轉",
  Approval: "授權",
};
const KIND = ["MEC", "ERC-20", "NFT"];

/** 誰做的（事件參數裡的錢包）：簽名人、設定者、存入者、領回錢包… */
export function actorOf(e: Ev): string | undefined {
  const a = e.args;
  return a.signer ?? a.owner ?? a.from ?? a.wallet ?? a.approver ?? a.by ?? a.registrar ?? e.sender;
}

export function describe(e: Ev, d?: Pick<EstateData, "dusd" | "dart" | "try">): string {
  const a = e.args;
  const base = EVENT_TEXT[e.name] ?? e.name;
  const assetName = (x?: string) => {
    const s = String(x ?? "").toLowerCase();
    if (!d) return "";
    if (s === d.dusd.toLowerCase() || s === d.try.dusd.toLowerCase()) return "dUSD";
    if (s === d.dart.toLowerCase() || s === d.try.dart.toLowerCase()) return "dART";
    return "";
  };
  const amt = (kind: number, asset: string, v: bigint) =>
    kind === 0 ? `${fmtMec(v)} MEC` : kind === 1 ? `${fmt18(v)} ${assetName(asset) || "ERC-20"}` : `${assetName(asset) || "NFT"} #${shortId(v)}`;
  if (a.caseId !== undefined && a.planId === undefined) return `${base}（案號 ${a.caseId}）`;
  if (a.planId !== undefined && a.kind !== undefined && a.amountOrId !== undefined) return `${base}：${amt(Number(a.kind), a.asset, BigInt(a.amountOrId))}（計畫 ${a.planId}）`;
  if (a.planId !== undefined) return `${base}（計畫 ${a.planId}${a.caseId !== undefined ? `、案號 ${a.caseId}` : ""}）`;
  if (e.name === "Unpaid") return `${base}：${KIND[Number(a.kind)] ?? ""}`;
  return base;
}

export const isOurs = (d: Pick<EstateData, "ours">, addr?: string) => !!addr && d.ours.includes(addr.toLowerCase());

// ---------------- 鏈上即時動態（W-F） ----------------
// 模組＋金庫一次 eth_getLogs（範圍上限 10,000 塊＝節點上限，代理也這樣擋）；不夠 n 筆再往前一段，最多 maxCalls 次，不逐塊查。
export const FEED_SPAN = 9_999; // ME 測試網節點上限：from～to 距離 ≤ 10,000（2026-11-17 實測錯誤訊息 "maximum [from, to] blocks distance: 10000"）
export const FEED_EVENTS = new Set(Object.keys(EVENT_TEXT).filter((x) => x !== "Transfer" && x !== "Approval" && x !== "RegisterChanged" && x !== "CredentialUsed"));

export async function readFeed(rpc: Rpc, d: EstateData, n = 10, maxCalls = 4): Promise<{ block: number; events: Ev[]; scanned: [number, number] }> {
  const latest = Number(await rpc("eth_blockNumber", []));
  const floor = d.logFromBlock;
  let to = latest;
  const got: Ev[] = [];
  let calls = 0;
  let from = to;
  while (calls < maxCalls && to >= floor && got.length < n) {
    from = Math.max(floor, to - FEED_SPAN);
    const logs: RawLog[] = await rpc("eth_getLogs", [{ address: [d.module, d.vault], fromBlock: hex(from), toBlock: hex(to) }]);
    calls++;
    const evs = logs.map((l) => decodeLog(l, d)).filter((e) => FEED_EVENTS.has(e.name));
    got.unshift(...evs);
    to = from - 1;
  }
  got.sort((x, y) => y.block - x.block || y.logIndex - x.logIndex);
  const events = got.slice(0, n);
  // 事件參數沒有錢包的（送件、補完稅…），讀那筆交易的送件人（只讀要顯示的這幾筆，同一筆交易只讀一次）
  const need = [...new Set(events.filter((e) => !actorOf(e)).map((e) => e.tx))];
  const senders = Object.fromEntries(await Promise.all(need.map((h) => rpc("eth_getTransactionByHash", [h]).then((t: any) => [h, t?.from] as const, () => [h, undefined] as const))));
  for (const e of events) if (!actorOf(e) && senders[e.tx]) e.sender = senders[e.tx];
  return { block: latest, events, scanned: [from, latest] };
}

/** 區塊時間（只讀要顯示的那幾個區塊） */
export async function blockTimes(rpc: Rpc, blocks: number[]): Promise<Record<number, number>> {
  const uniq = [...new Set(blocks)].slice(0, 12);
  const res = await Promise.all(uniq.map((b) => rpc("eth_getBlockByNumber", [hex(b), false]).then((x: any) => [b, Number(x?.timestamp ?? 0) * 1000] as const, () => [b, 0] as const)));
  return Object.fromEntries(res);
}

// ---------------- 案件 E：分割＋撥付＋託管領回（從鏈上事件讀回） ----------------
export async function readEstateE(rpc: Rpc, d: EstateData) {
  const blocks = d.E.steps.filter((s) => s.block).map((s) => Number(s.block));
  const from = Math.min(...blocks);
  const to = Math.max(...blocks);
  const pid = BigInt(d.E.planId);
  const [logs, info, ...owners] = await Promise.all([
    rpc("eth_getLogs", [{ address: [d.module, d.vault], fromBlock: hex(from), toBlock: hex(to) }]) as Promise<RawLog[]>,
    call<any[]>(rpc, d.vault, VAULT_ABI, "planInfo", [pid]),
    ...d.E.nftIds.map((id) => call<string>(rpc, d.dart, ERC721_ABI, "ownerOf", [BigInt(id)])),
  ]);
  const evs = logs.map((l) => decodeLog(l, d)).filter((e) => (e.args.planId !== undefined ? String(e.args.planId) === d.E.planId : String(e.args.caseId) === d.E.caseId));
  return { status: Number(info[3]), caseId: String(info[4]), nftOwners: Object.fromEntries(d.E.nftIds.map((id, i) => [`#${id}`, owners[i]])), events: evs };
}

// ---------------- 交易查詢（W-G） ----------------
export async function lookupTx(rpc: Rpc, hash: string, d?: EstateData) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("交易雜湊格式不對（要 0x 加 64 個十六進位字元）");
  const [rc, tx] = await Promise.all([rpc("eth_getTransactionReceipt", [hash]), rpc("eth_getTransactionByHash", [hash])]);
  if (!rc && !tx) return null;
  const block = rc?.blockNumber ? Number(rc.blockNumber) : tx?.blockNumber ? Number(tx.blockNumber) : null;
  const ts = block !== null ? (await blockTimes(rpc, [block]))[block] : 0;
  return {
    hash,
    pending: !rc,
    ok: rc ? rc.status === "0x1" : null,
    block,
    time: ts,
    from: tx?.from ?? rc?.from,
    to: tx?.to ?? rc?.to ?? null,
    created: rc?.contractAddress ?? null,
    value: tx?.value ? BigInt(tx.value) : 0n,
    gasUsed: rc?.gasUsed ? BigInt(rc.gasUsed) : null,
    events: ((rc?.logs ?? []) as RawLog[]).map((l) => decodeLog(l, d)),
  };
}
