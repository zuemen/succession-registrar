import { TxLink } from "./TxLink";
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { RpcError, n, rpc, short } from "./data";
import { Gather } from "./Visuals";
import {
  STATUS_TEXT, decodeBool, decodeCaseStatus, decodeRevert, decodeUint, encodeBalanceOf, encodeCaseStatus, encodeConsented, errorLabel,
  type DecodedError,
} from "./chain";

// 常駐案件 P（ME 測試網上卡在 2/3 簽名、永遠不結案）：Demo 頁最上方，進頁面就即時讀鏈；讀不到就退回 standing.json 的快照並標「快照」。
//
// 唯讀版「自己按」：三個按鈕都只是瀏覽器經現有唯讀代理（/api/evm，白名單只放讀的方法）送 eth_call（帶 from），把鏈回的錯誤當場顯示。
// 為什麼這樣做：零金鑰（瀏覽器與伺服器都不需要任何私鑰）、零狀態改變（eth_call 不上鏈）、不會被刷壞（沒有寫入端點可濫用），
// 而且常駐案件不會因為有人按而結案——任何時候來按，都看得到同一個「少一位簽名，一股都不動」。
// 「按最後一個簽名」會真的結案，只在本機示範模式（開發伺服器）出現，見 LocalDemo.tsx。

const LocalDemo = import.meta.env.DEV ? lazy(() => import("./LocalDemo")) : null;

type Sim = { to: string; from: string; fn: string; calldata: string; expected: string };
export type StandingData = {
  round: number | string;
  chainId: number;
  rpc: string;
  module: string;
  stock: string; // 示範代幣合約位址
  caseId: string;
  proposalNonce: number;
  shares: number;
  addresses: { issuer: string; operator: string; approver: string; deceased: string; heirs: string[]; impostor: string };
  consentTxs: Array<{ signer: string; tx: string; block: string }>;
  simulations: Record<"executePartition" | "forcedTransferByIssuer" | "impostorConsent", Sim>;
  errorSelectors: Record<string, string>;
  snapshot: {
    block: number; at: string; status: number; consentCount: number; heirs: number; commonPool: string; commonDividendWei: string;
    proposalNonce: number; consented: boolean[]; heirBalances: string[]; moduleBalance: string; deceasedBalance: string;
  };
  control: { stock: string; tx: string; block: string; measures: { transactions: number; sharesMoved: number }; balancesAfter: { heir1: string; deceased: string } };
  recheck: { rpc: string; cast: string[]; curl: string[]; script: string };
};

export type View = {
  live: boolean;
  block: number;
  at: string;
  status: number;
  consentCount: number;
  heirs: number;
  commonPool: string;
  consented: boolean[];
  heirBalances: string[];
  error?: string;
};

const hex = (b: number) => "0x" + b.toString(16);
const fmtTime = (iso: string) => new Date(iso).toLocaleString("zh-TW", { hour12: false });

function fromSnapshot(s: StandingData, error?: string): View {
  const p = s.snapshot;
  return {
    live: false, block: p.block, at: p.at, status: p.status, consentCount: p.consentCount, heirs: p.heirs,
    commonPool: p.commonPool, consented: p.consented, heirBalances: p.heirBalances, error,
  };
}

/** 同一個區塊高度讀：狀態、三格簽章、三位繼承人名下股數 */
async function readStanding(s: StandingData): Promise<View> {
  const block = Number(await rpc("eth_blockNumber", []));
  const tag = hex(block);
  const call = (to: string, data: string) => rpc("eth_call", [{ to, data }, tag]) as Promise<string>;
  const [cs, ...rest] = await Promise.all([
    call(s.module, encodeCaseStatus(s.caseId)),
    ...[0, 1, 2].map((i) => call(s.module, encodeConsented(s.caseId, s.proposalNonce, i))),
    ...s.addresses.heirs.map((h) => call(s.stock, encodeBalanceOf(h))),
  ]);
  const st = decodeCaseStatus(cs);
  return {
    live: true, block, at: new Date().toISOString(), status: st.status, consentCount: st.consentCount, heirs: st.heirs,
    commonPool: st.commonPool.toString(), consented: rest.slice(0, 3).map(decodeBool), heirBalances: rest.slice(3).map((x) => decodeUint(x).toString()),
  };
}

type PressKey = keyof StandingData["simulations"];
const PRESS: Array<{ key: PressKey; label: string; who: string }> = [
  { key: "executePartition", label: "按分割", who: "覆核在只有 2/3 簽名時按分割" },
  { key: "forcedTransferByIssuer", label: "發行公司硬轉 9,000 股", who: "發行公司（明明是代幣管理者）把共有帳 9,000 股強制轉給繼承人一" },
  { key: "impostorConsent", label: "冒充第三位繼承人簽名", who: "不是繼承人的錢包，替第三位繼承人簽分割同意" },
];
type PressResult = { block: number; at: string; err?: DecodedError; passed?: boolean; fail?: string };

/** 常駐案件資料＋即時讀鏈（首頁與案例頁共用）：先顯示快照，再讀鏈覆蓋 */
export function useStanding() {
  const [s, setS] = useState<StandingData | null>(null);
  const [v, setV] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadErr, setLoadErr] = useState("");

  const refresh = useCallback(async (data: StandingData) => {
    setBusy(true);
    try {
      setV(await readStanding(data));
    } catch (e) {
      setV(fromSnapshot(data, e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    fetch("/standing.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`讀不到常駐案件資料（${r.status}）`))))
      .then((data: StandingData) => {
        setS(data);
        setV(fromSnapshot(data));
        void refresh(data);
      })
      .catch((e) => setLoadErr(String(e.message ?? e)));
  }, [refresh]);

  return { s, v, busy, loadErr, refresh };
}

export function Standing({ onView }: { onView?: (v: View) => void } = {}) {
  const { s, v, busy, loadErr, refresh } = useStanding();
  const [press, setPress] = useState<Partial<Record<PressKey, PressResult>>>({});
  const [pressing, setPressing] = useState<PressKey | null>(null);

  useEffect(() => {
    if (v && onView) onView(v);
  }, [v, onView]);

  // #cases/recheck：從首頁「自己重查」連過來，展開重查區塊並捲到那裡
  useEffect(() => {
    if (!s || !/recheck/.test(location.hash)) return;
    const el = document.getElementById("recheck") as HTMLDetailsElement | null;
    if (el) { el.open = true; el.scrollIntoView({ block: "start" }); }
  }, [s]);

  async function doPress(k: PressKey) {
    if (!s) return;
    const sim = s.simulations[k];
    setPressing(k);
    let block = 0;
    try {
      block = Number(await rpc("eth_blockNumber", []));
      await rpc("eth_call", [{ from: sim.from, to: sim.to, data: sim.calldata }, hex(block)]);
      setPress((p) => ({ ...p, [k]: { block, at: new Date().toISOString(), passed: true } }));
    } catch (e) {
      const err = e instanceof RpcError ? decodeRevert(e.data, s.errorSelectors) : null;
      setPress((p) => ({
        ...p,
        [k]: err ? { block, at: new Date().toISOString(), err } : { block, at: new Date().toISOString(), fail: e instanceof Error ? e.message : String(e) },
      }));
    } finally {
      setPressing(null);
    }
  }

  if (loadErr) return <p className="err">{loadErr}</p>;
  if (!s || !v) return <div className="card" aria-busy="true"><p className="muted">讀取常駐案件…</p><span className="skel" /><span className="skel" style={{ width: "60%" }} /></div>;

  const heirShares = v.heirBalances.reduce((a, b) => a + BigInt(b), 0n);
  const C = s.control;

  return (
    <div className="card standing" id="standing" data-testid="standing">
      <div className="ringcol">
        <Gather
          signed={v.consented}
          caption={`${v.consentCount}/${v.heirs}・${n(heirShares.toString())} 股移動`}
          sub={`共有帳 ${n(v.commonPool)} 股｜繼承人名下 ${v.heirBalances.map((x) => n(x)).join("／")} 股`}
        />
      </div>

      <div style={{ minWidth: 0 }}>
        <div className={`stamp ${v.live ? "ok" : "snap"}`} role="status" data-testid="standing-stamp" style={{ marginTop: 0 }}>
          <span className="dot" aria-hidden />
          <span className="msg">
            {v.live ? (
              <><b>即時</b>　ME 測試網 EVM 區塊 <b data-testid="standing-block">{v.block.toLocaleString()}</b>｜讀取時間 {fmtTime(v.at)}</>
            ) : (
              <><b>快照</b>　區塊 {v.block.toLocaleString()}（{fmtTime(v.at)} 實測）{v.error ? `｜讀不到測試網：${v.error}` : busy ? "｜正在讀鏈…" : ""}</>
            )}
          </span>
          <button onClick={() => refresh(s)} disabled={busy}>{busy ? "讀取中…" : "重讀"}</button>
        </div>

        <div className="compare" data-testid="standing-line">
          <div className="old">
            <p className="k">一般證券型代幣（對照組）</p>
            <p className="v">{C.measures.transactions} 筆交易轉走 {n(C.measures.sharesMoved)} 股</p>
            <small>對照組交易 <TxLink h={C.tx} n={8} />，區塊 {Number(C.block).toLocaleString()}</small>
          </div>
          <div className="new">
            <p className="k">圍爐</p>
            <p className="v">少 {v.heirs - v.consentCount} 人簽，{n(heirShares.toString())} 股移動</p>
            <small>簽名 {v.consentCount}/{v.heirs}、共有帳 {n(v.commonPool)} 股、繼承人名下 {n(heirShares.toString())} 股</small>
          </div>
        </div>
        <p className="hint">
          案號 {s.caseId}，示範戊公司 {n(s.shares)} 股，模擬身分；目前狀態：{STATUS_TEXT[v.status] ?? `狀態 ${v.status}`}。{v.live ? "以上是剛剛從鏈上讀回的。" : "以上是實測快照。"}
        </p>

      <div className="press" aria-label="自己按：唯讀模擬呼叫">
        <p className="tag">自己按按看</p>
        <p className="hint">這三個按鈕只送「唯讀模擬呼叫」（請節點試算一次、不上鏈、不改任何狀態），所以這件案子不會被按壞。</p>
        <div className="press-btns">
          {PRESS.map((p) => (
            <button key={p.key} onClick={() => doPress(p.key)} disabled={pressing !== null} data-testid={`press-${p.key}`}>
              {pressing === p.key ? "讀鏈中…" : p.label}
            </button>
          ))}
        </div>
        {PRESS.filter((p) => press[p.key]).map((p) => {
          const r = press[p.key]!;
          return (
            <div key={p.key} className={`press-result ${r.err ? "blocked" : r.passed ? "warn" : "err"}`} data-testid={`result-${p.key}`}>
              <b>{p.label}</b>：{p.who}
              <br />
              {r.err && <>被擋下，鏈回 <code data-testid={`errname-${p.key}`}>{errorLabel(r.err)}</code>：{r.err.plain}</>}
              {r.passed && <>沒有被擋（和預期不同，請回報）</>}
              {r.fail && <>讀不到測試網：{r.fail}</>}
              <small>　ME 測試網區塊 <span data-testid={`block-${p.key}`}>{r.block ? r.block.toLocaleString() : "—"}</span>｜{fmtTime(r.at)}</small>
            </div>
          );
        })}
      </div>

      <details className="fine recheck" id="recheck">
        <summary>自己重查（不用我們的網站，也不用任何金鑰）</summary>
        <p className="hint">RPC：<code>{s.recheck.rpc}</code>（ME 測試網 EVM，鏈編號 {s.chainId}）</p>
        <p className="hint">用 cast（Foundry）：</p>
        <pre><code>{s.recheck.cast.join("\n")}</code></pre>
        <p className="hint">用 curl（JSON-RPC）：第一行讀案件狀態，第二行是「按分割」的模擬呼叫，回 error.data 開頭 0x09aa3c6f＝ConsentsIncomplete。</p>
        <pre><code>{s.recheck.curl.join("\n")}</code></pre>
        <p className="hint">整套重查腳本（16 項）：<code>{s.recheck.script}</code></p>
      </details>

      </div>
      {LocalDemo && (
        <div style={{ gridColumn: "1 / -1" }}>
          <Suspense fallback={null}>
            <LocalDemo />
          </Suspense>
        </div>
      )}
    </div>
  );
}
