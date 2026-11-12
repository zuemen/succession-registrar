import { useCallback, useEffect, useState } from "react";
import { mec, n, rpc, short } from "./data";
import { decodeCaseStatus, decodeUint, encodeBalanceOf, encodeCaseStatus } from "./chain";

// 本機示範模式（只在開發伺服器出現；Standing.tsx 以 import.meta.env.DEV 動態載入，正式建置不含這個檔）。
// 在遊樂場案件（Q2、Q3…，結構同常駐案件，但第 3 位繼承人的測試鑰在本機）上按「最後一個簽名」：
// 開發伺服器的本機端點（server/local-demo.mjs）送出簽章與分割兩筆交易；這個檔不碰任何金鑰，只送案件代號、顯示 tx 與讀回的結果。

const BASE = "/__hearthround-local";
type PCase = { tag: string; caseId: string; token: string; heirs: string[]; finished: boolean };
type Finish = {
  network: string; tag: string; consentTx: string; consentBlock: string; executeTx: string; executeBlock: string;
  result: { heirs: Array<{ heir: number; wallet: string; shares: string; dividendWei: string }>; status: number };
};
type ReadBack = { block: number; status: number; consentCount: number; heirs: number; balances: string[] };

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const r = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
  const j = await r.json().catch(() => ({ error: `本機端點回 ${r.status}` }));
  if (!r.ok) throw new Error(j.error ?? `本機端點回 ${r.status}`);
  return j as T;
}

export default function LocalDemo() {
  const [network, setNetwork] = useState("");
  const [module_, setModule] = useState("");
  const [cases, setCases] = useState<PCase[]>([]);
  const [pick, setPick] = useState("");
  const [rb, setRb] = useState<ReadBack | null>(null);
  const [fin, setFin] = useState<Finish | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const c = cases.find((x) => x.tag === pick);

  const readBack = useCallback(async (mod: string, k: PCase) => {
    const block = Number(await rpc("eth_blockNumber", []));
    const tag = "0x" + block.toString(16);
    const [cs, ...bals] = await Promise.all([
      rpc("eth_call", [{ to: mod, data: encodeCaseStatus(k.caseId) }, tag]),
      ...k.heirs.map((h) => rpc("eth_call", [{ to: k.token, data: encodeBalanceOf(h) }, tag])),
    ]);
    const st = decodeCaseStatus(cs);
    setRb({ block, status: st.status, consentCount: st.consentCount, heirs: st.heirs, balances: bals.map((x: string) => decodeUint(x).toString()) });
  }, []);

  useEffect(() => {
    post<{ network: string; module: string; cases: PCase[] }>("/cases")
      .then((j) => {
        setNetwork(j.network);
        setModule(j.module);
        setCases(j.cases);
        setPick(j.cases.find((x) => !x.finished)?.tag ?? "");
      })
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  useEffect(() => {
    setRb(null);
    if (c && module_) readBack(module_, c).catch((e) => setErr(String(e.message ?? e)));
  }, [c, module_, readBack]);

  async function finish() {
    if (!c) return;
    setBusy(true);
    setErr("");
    try {
      const r = await post<Finish>("/finish", { case: c.tag });
      setFin(r);
      setCases((xs) => xs.map((x) => (x.tag === c.tag ? { ...x, finished: true } : x)));
      await readBack(module_, c);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card localdemo" data-testid="local-demo">
      <h3>按最後一個簽名（本機示範）</h3>
      <p className="hint">只在本人筆電的開發伺服器出現（正式站沒有這一塊）。連線：{network || "…"}。在遊樂場案件上替第 3 位繼承人簽名，接著覆核分割：兩筆交易。</p>
      {cases.length > 0 && (
        <label className="pick">
          <span>案件</span>
          <select value={pick} onChange={(e) => { setPick(e.target.value); setFin(null); }} data-testid="local-pick">
            {cases.map((x) => <option key={x.tag} value={x.tag}>{x.tag}（案號 {x.caseId}）{x.finished ? "：已結案" : ""}</option>)}
          </select>
        </label>
      )}
      {c && rb && (
        <p data-testid="local-state">
          {c.tag}：簽章 <b>{rb.consentCount}/{rb.heirs}</b>｜三位繼承人名下 <b>{rb.balances.map((b) => n(b)).join("／")}</b> 股
          <small className="muted">　（區塊 {rb.block.toLocaleString()} 即時讀回）</small>
        </p>
      )}
      <button className="primary" onClick={finish} disabled={!c || c.finished || busy} data-testid="local-finish">
        {busy ? "送出中…" : c?.finished ? "這一件已結案" : "按最後一個簽名"}
      </button>
      {fin && (
        <div className="press-result ok" data-testid="local-result">
          <p>✓ 第 3 位繼承人簽章 tx <code title={fin.consentTx}>{short(fin.consentTx, 10)}</code>（區塊 {Number(fin.consentBlock).toLocaleString()}）</p>
          <p>✓ 覆核分割 tx <code title={fin.executeTx}>{short(fin.executeTx, 10)}</code>（區塊 {Number(fin.executeBlock).toLocaleString()}）</p>
          <table>
            <thead><tr><th>繼承人</th><th className="num">股份（即時讀回）</th><th className="num">股利</th></tr></thead>
            <tbody>
              {fin.result.heirs.map((h, i) => (
                <tr key={h.heir}>
                  <td>繼承人 {h.heir}</td>
                  <td className="num" data-testid={`local-shares-${i}`}>{n(rb?.balances[i] ?? h.shares)} 股</td>
                  <td className="num">{mec(h.dividendWei)} MEC</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {err && <p className="err">{err}</p>}
    </div>
  );
}
