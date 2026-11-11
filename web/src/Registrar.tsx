import { useState } from "react";
import { PEOPLE, TOKEN_NAME, readBalance, short, type DemoCase, type Step } from "./App";

const LAMPS = [
  { key: "死亡證明", why: "股務準則第 24 條第 2 項第 2 款（戶口名簿詳細記事）", issuer: "模擬戶政" },
  { key: "繼承系統表", why: "股務準則第 24 條第 2 項第 1 款", issuer: "模擬戶政" },
  { key: "遺產稅完稅／免稅證明", why: "遺產及贈與稅法第 8、41、42 條", issuer: "模擬國稅局" },
  { key: "股份分配同意書", why: "股務準則第 24 條第 2 項第 4 款", issuer: "模擬公證人" },
];

const STAGES = ["受理", "憑證檢查", "過戶預覽", "覆核核准"] as const;

export function Registrar({ d }: { d: DemoCase }) {
  const [which, setWhich] = useState<"A" | "B">("A");
  const [stage, setStage] = useState(0);
  const [live, setLive] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const tl = d.timeline[which];
  const tokKey = which === "A" ? "tokenA" : "tokenB";
  const find = (re: RegExp) => tl.find((s) => re.test(s.step));
  const lampOf = (k: string) => d.lamps.find((l) => l.startsWith(k))?.endsWith("green");

  async function refresh() {
    setBusy(true);
    setErr("");
    try {
      const out: Record<string, string> = {};
      for (const p of Object.keys(PEOPLE)) {
        const addr = p === "escrow" ? d.contracts.module : d.addresses[p];
        out[p] = await readBalance(d.contracts[tokKey], addr);
      }
      setLive(out);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="row">
        {(["A", "B"] as const).map((k) => (
          <button key={k} className={which === k ? "on" : ""} onClick={() => { setWhich(k); setStage(0); setLive(null); }}>
            案件 {d.cases[k]}：{TOKEN_NAME[k]}
          </button>
        ))}
      </div>

      <ol className="stages">
        {STAGES.map((s, i) => (
          <li key={s} className={i <= stage ? "done" : ""}>
            <button onClick={() => setStage(i)}>{i + 1}. {s}</button>
          </li>
        ))}
      </ol>
      <p className="hint">按每一步看這一步在測試網上的實測結果（重播紀錄，不會重送交易）。「被擋下」是用模擬呼叫驗證合約會拒絕，沒有送出交易。</p>

      {stage >= 0 && (
        <article>
          <h2>1. 受理：凍結被繼承人地址</h2>
          <p>經辦驗死亡證明錨點後受理，被繼承人的持股地址立即凍結，不能再自行轉讓。停止過戶期間也可以受理（本作品的設計）。</p>
          <TxLine s={find(/受理/)} />
          {which === "A" && <TxLine s={find(/重複申請/)} label="同一位被繼承人再送一次" />}
          <p>被繼承人地址 {short(d.addresses.deceased)}：{d.balances[tokKey].frozenDeceased ? "已凍結" : "未凍結"}</p>
        </article>
      )}

      {stage >= 1 && (
        <article>
          <h2>2. 憑證檢查</h2>
          <ul className="lamps">
            {LAMPS.map((l) => (
              <li key={l.key}>
                <span className={`lamp ${lampOf(l.key) ? "green" : "grey"}`} aria-hidden />
                <b>{l.key}</b>：{lampOf(l.key) ? "簽章、發行機構、撤銷狀態都通過" : "未出示"}
                <small>　發行：{l.issuer}｜依據：{l.why}</small>
              </li>
            ))}
          </ul>
          <p>鏈上錨點只放憑證雜湊與比對用的雜湊；姓名、日期、證號、案號不上鏈。</p>
          {which === "A" && (
            <>
              <TxLine s={find(/尚未附完稅/)} />
              <TxLine s={find(/未完稅撥轉被擋/)} label="這時按核准" />
              <TxLine s={find(/補件/)} />
              <TxLine s={tl.find((s) => s.step.includes("股務代理不能代發"))} label="股務代理想自己代發完稅證明" />
            </>
          )}
          {which === "B" && <TxLine s={find(/送件/)} />}
        </article>
      )}

      {stage >= 2 && (
        <article>
          <h2>3. 過戶預覽</h2>
          <p>依分配同意書比例拆分（最後一位拿餘數，總數不變）；繼承人錢包要對應同一個 ME ID、驗證等級至少 2 級、符合本檔資格，否則先進託管。</p>
          <table>
            <thead>
              <tr><th>繼承人</th><th>股數</th><th>去向</th><th>原因</th></tr>
            </thead>
            <tbody>
              {d.preview[which].map((r) => (
                <tr key={r.heir}>
                  <td>{r.heir}</td>
                  <td className="num">{Number(r.amount).toLocaleString()}</td>
                  <td className={r.to === "託管" ? "warn" : "sure"}>{r.to}</td>
                  <td>{r.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      )}

      {stage >= 3 && (
        <article>
          <h2>4. 覆核核准</h2>
          <p>經辦不能自己核准（四眼原則）；停止過戶期間由發行公司設定，期間內不能撥轉、股務代理也不能自己解除。</p>
          {which === "A" && <TxLine s={find(/經辦不能/)} label="經辦按核准" />}
          {which === "B" && (
            <>
              <TxLine s={find(/設停止過戶/)} label="乙公司（發行公司）先設定停止過戶期間" />
              <TxLine s={find(/停止過戶期間撥轉被擋/)} label="停止過戶期間按核准" />
              <TxLine s={find(/不能自己設/)} label="股務代理想自己解除停止過戶期間" />
            </>
          )}
          <TxLine s={find(/撥轉成功|覆核撥轉/)} label={which === "B" ? "期間自然結束後，覆核核准" : "覆核核准"} />
          {which === "A" && <TxLine s={find(/替繼承人領/)} label="股務代理想替次子領託管" />}
          {which === "A" && <TxLine s={find(/自己領回/)} label="次子取得資格後，用自己的錢包領回託管份額" />}

          <h3>股東名簿（目前）</h3>
          <table>
            <thead>
              <tr><th>持有人</th><th>股數</th><th>託管中（記在誰名下）</th></tr>
            </thead>
            <tbody>
              {Object.entries(PEOPLE).map(([k, label]) => (
                <tr key={k}>
                  <td>{label}</td>
                  <td className="num">{Number(live?.[k] ?? d.balances[tokKey][k]).toLocaleString()}</td>
                  <td>{k in d.escrowLeft[tokKey] && d.escrowLeft[tokKey][k] !== "0" ? `${Number(d.escrowLeft[tokKey][k]).toLocaleString()} 股` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <button onClick={refresh} disabled={busy}>{busy ? "查詢中…" : "重新讀取鏈上餘額"}</button>
            {live && <span className="sure">已從測試網即時讀回</span>}
          </div>
          {err && <p className="err">{err}</p>}
        </article>
      )}
    </section>
  );
}

function TxLine({ s, label }: { s?: Step; label?: string }) {
  if (!s) return null;
  const blocked = s.simulated;
  return (
    <p className="tx">
      <span className={blocked ? "warn" : "sure"}>{blocked ? "被擋下（模擬呼叫，未上鏈）" : "已上鏈"}</span>　{label ?? s.step.replace(/^[AB] /, "")}
      {blocked && s.reverted && <small>　合約回覆：{s.reverted}</small>}
      {s.tx && <small>　交易 <code title={s.tx}>{short(s.tx)}</code></small>}
    </p>
  );
}
