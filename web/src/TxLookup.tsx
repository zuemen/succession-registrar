import { useEffect, useState } from "react";
import { rpc } from "./data";
import { describe, fmtMec, isOurs, lookupTx, type EstateData } from "./estateLib";
import { useEstateData } from "./Estate";
import { txUrl } from "./TxLink";

// 交易查詢（W-G）：ME 測試網查不到公開的 EVM 區塊瀏覽器，所以本站自己做一個最小版——輸入交易雜湊，經 /api/evm 唯讀代理讀收據、交易與區塊時間，
// 用過戶模組、整份遺產金庫、示範代幣的 ABI 解出事件。全站的交易雜湊都連到這裡（#tx/<雜湊>）。

type Res = Awaited<ReturnType<typeof lookupTx>>;
const fmtArg = (v: unknown): string => (typeof v === "bigint" ? v.toString() : Array.isArray(v) ? `[${v.map(fmtArg).join(", ")}]` : String(v));

export function TxLookup({ hash }: { hash: string }) {
  const { d } = useEstateData();
  const [q, setQ] = useState(hash);
  const [r, setR] = useState<Res | undefined>(undefined);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setQ(hash);
    if (hash) void run(hash, d ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, d]);

  async function run(h: string, data?: EstateData) {
    setBusy(true);
    setErr("");
    setR(undefined);
    try {
      setR(await lookupTx(rpc, h.trim(), data));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="txlookup" data-testid="txlookup">
      <form
        className="txform"
        onSubmit={(e) => {
          e.preventDefault();
          location.hash = txUrl(q.trim());
        }}
      >
        <label htmlFor="txq">交易雜湊</label>
        <input id="txq" value={q} onChange={(e) => setQ(e.target.value)} placeholder="0x…（64 個十六進位字元）" spellCheck={false} autoComplete="off" />
        <button className="primary" type="submit" disabled={busy}>{busy ? "查詢中…" : "查詢"}</button>
      </form>
      {err && <p className="err" role="alert">查不到：{err}</p>}
      {!q.trim() && r === undefined && !busy && (
        <div className="empty"><b>還沒有輸入交易雜湊</b>本站每一筆交易雜湊都可以點，會直接帶到這裡查。</div>
      )}
      {busy && <div aria-busy="true"><span className="skel" /><span className="skel" style={{ width: "50%" }} /></div>}
      {r === null && <p className="warn">ME 測試網查不到這筆交易（雜湊打錯，或是別條鏈的交易）。</p>}
      {r && (
        <div className="card" data-testid="txresult">
          <p>
            狀態：{r.pending ? <b className="warn">還沒上鏈</b> : r.ok ? <b className="sure" data-testid="txstatus">成功</b> : <b className="err" data-testid="txstatus">失敗（revert）</b>}
            {r.block !== null && <>｜區塊 <b>{r.block.toLocaleString()}</b>{r.time ? `（${new Date(r.time).toLocaleString("zh-TW", { hour12: false })}）` : ""}</>}
          </p>
          <p>送件人 <code>{r.from}</code>{d && isOurs(d, r.from) ? <span className="hint">（本作品的伺服器或部署者）</span> : null}</p>
          <p>收件合約 <code>{r.to ?? (r.created ? `（部署合約）${r.created}` : "—")}</code>{d && r.to ? <span className="hint">{label(d, r.to)}</span> : null}</p>
          <p className="hint">金額 {fmtMec(r.value)} MEC｜gas 用量 {r.gasUsed?.toLocaleString() ?? "—"}｜交易 <code>{r.hash}</code></p>
          <h3>事件（{r.events.length}）</h3>
          <ol className="evlist">
            {r.events.map((e) => (
              <li key={e.logIndex}>
                <b>{e.name}</b>　{d ? describe(e, d) : ""}
                <small>
                  合約 <code>{e.address}</code>{d ? label(d, e.address) : ""}
                  {Object.keys(e.args).length ? <><br />{Object.entries(e.args).map(([k, v]) => `${k}=${fmtArg(v)}`).join("　")}</> : null}
                </small>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function label(d: EstateData, a: string) {
  const s = a.toLowerCase();
  const m: Record<string, string> = {
    [d.vault.toLowerCase()]: "整份遺產金庫 EstateVault",
    [d.module.toLowerCase()]: "過戶模組 SuccessionModule",
    [d.dusd.toLowerCase()]: "示範 dUSD（案件 E／F）",
    [d.dart.toLowerCase()]: "示範 dART NFT（案件 E／F）",
    [d.try.dusd.toLowerCase()]: "體驗用示範 dUSD",
    [d.try.dart.toLowerCase()]: "體驗用示範 dART NFT",
    [d.try.token.toLowerCase()]: `證券型代幣 ${d.try.symbol}`,
    [d.F.token.toLowerCase()]: "證券型代幣（案件 F）",
    [d.E.token.toLowerCase()]: "證券型代幣（案件 E）",
  };
  return m[s] ? `（${m[s]}）` : "";
}
