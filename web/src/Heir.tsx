import { useState } from "react";
import { TOKEN_NAME, short, type DemoCase } from "./App";

const CREDS = [
  { name: "死亡證明", issuer: "模擬戶政", shows: "被繼承人 ME ID", hides: "死亡日期" },
  { name: "繼承系統表", issuer: "模擬戶政", shows: "法定繼承人 ME ID 清單", hides: "姓名" },
  { name: "遺產稅完稅證明", issuer: "模擬國稅局", shows: "繳清", hides: "案號、稅額" },
  { name: "股份分配同意書", issuer: "模擬公證人", shows: "全體繼承人、比例（各 1/3）與各自的受領錢包", hides: "—" },
];

export function Heir({ d }: { d: DemoCase }) {
  const [shown, setShown] = useState(false);
  const status = (k: "A" | "B") => {
    const tl = d.timeline[k];
    const has = (re: RegExp) => tl.some((s) => re.test(s.step) && s.ok && !s.simulated);
    const blocked = (re: RegExp) => tl.some((s) => re.test(s.step) && s.simulated);
    return [
      { label: "受理（凍結）", ok: has(/受理/) },
      { label: "送件（憑證通過）", ok: has(/送件|補件/) },
      { label: k === "A" ? "完稅閘門（先擋、補件後通過）" : "停止過戶期間（期間內受理、到期後才過戶）", ok: k === "A" ? blocked(/未完稅/) && has(/補件/) : blocked(/停止過戶期間撥轉/) && has(/期間結束/) },
      { label: "過戶完成", ok: has(/撥轉/) },
    ];
  };
  const tok = { A: "tokenA", B: "tokenB" } as const;
  const uses = new Set(d.credentialUses.map((u) => u.token.toLowerCase()));

  return (
    <section>
      <article>
        <h2>一次出示憑證</h2>
        <p>你只出示一次憑證包。每家股務代理各自在鏈上驗證，不用每家交一套紙本與印鑑證明。（示範：憑證由模擬機構發行，這裡用按鈕代替手機皮夾。）</p>
        <table>
          <thead>
            <tr><th>憑證</th><th>發行</th><th>出示的內容</th><th>不出示</th></tr>
          </thead>
          <tbody>
            {CREDS.map((c) => (
              <tr key={c.name}><td>{c.name}</td><td>{c.issuer}</td><td>{c.shows}</td><td>{c.hides}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="row">
          <button onClick={() => setShown(true)} disabled={shown}>{shown ? "已出示給 2 家股務代理" : "出示給所有持股公司的股務代理"}</button>
        </div>
      </article>

      {shown && (
        <article>
          <h2>各機構進度</h2>
          <p>同一包憑證在 {uses.size} 家發行公司的案件被使用（鏈上留有 {d.credentialUses.length} 筆使用紀錄）。</p>
          <table>
            <thead>
              <tr><th>機構</th>{status("A").map((s, i) => <th key={i}>步驟 {i + 1}</th>)}<th>你名下（長子）</th></tr>
            </thead>
            <tbody>
              {(["A", "B"] as const).map((k) => (
                <tr key={k}>
                  <td>{TOKEN_NAME[k]}</td>
                  {status(k).map((s) => (
                    <td key={s.label} className={s.ok ? "sure" : "muted"}>{s.ok ? "完成" : "未完成"}<br /><small>{s.label}</small></td>
                  ))}
                  <td>
                    {Number(d.balances[tok[k]].child1).toLocaleString()} 股
                    {d.escrowLeft[tok[k]].child1 !== "0" && <><br /><small className="warn">另 {Number(d.escrowLeft[tok[k]].child1).toLocaleString()} 股託管中：乙檔限專業投資人，取得資格後撥付</small></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>股東名簿異動（鏈上事件）</h3>
          <table>
            <thead><tr><th>檔</th><th>股數</th><th>去向</th><th>交易</th></tr></thead>
            <tbody>
              {d.registerChanges.map((r, i) => (
                <tr key={i}>
                  <td>{r.token.toLowerCase() === d.contracts.tokenA.toLowerCase() ? "甲" : "乙"}</td>
                  <td className="num">{Number(r.amount).toLocaleString()}</td>
                  <td>{["", "過戶給繼承人", "轉入共有託管", "不合格，轉入託管", "繼承人領回託管"][r.reason]}{r.to.toLowerCase() !== d.contracts.module.toLowerCase() ? `（${short(r.to)}）` : ""}</td>
                  <td><code title={r.tx}>{short(r.tx)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      )}
    </section>
  );
}
