import { useState } from "react";
import {
  CASES, R_DECEASED, R_HEIRS, R_LABEL, S_PEOPLE, STAGES, STAGE_NOTE, balKey, mec, n, plainRevert, plainStep, short, stageOf,
  type CaseKey, type DemoCase, type Live, type Stage, type Step,
} from "./data";

export function Registrar({ d, live }: { d: DemoCase; live: Live | null }) {
  const [c, setC] = useState<CaseKey>("S");
  const [stage, setStage] = useState<Stage>("受理");
  const steps = d.timeline[c];
  const by = (s: Stage) => steps.filter((x) => stageOf(c, x) === s);
  const cur = by(stage);

  return (
    <section className="registrar">
      <div className="cases" role="tablist" aria-label="案件">
        {(["S", "R"] as CaseKey[]).map((k) => (
          <button key={k} role="tab" aria-selected={c === k} className={c === k ? "on" : ""} onClick={() => { setC(k); setStage("受理"); }}>
            <b>{CASES[k].title}</b>
            <small>{CASES[k].company} {n(CASES[k].shares)} 股｜{CASES[k].path}</small>
          </button>
        ))}
      </div>
      <p className="muted">{CASES[c].who}。</p>

      <div className="machine">
        <ol className="rail" aria-label="案件狀態">
          {STAGES.map((s) => {
            const list = by(s);
            const has = list.length > 0 || (c === "R" && s === "託管");
            return (
              <li key={s} className={`${s === stage ? "now" : ""} ${has ? "" : "empty"}`}>
                <button onClick={() => setStage(s)} aria-current={s === stage ? "step" : undefined}>
                  <span className="name">{s}</span>
                  <span className="cnt">{list.filter((x) => x.tx).length ? `${list.filter((x) => x.tx).length} 筆上鏈` : has ? "" : "本案沒有"}{list.some((x) => x.simulated) ? `｜擋下 ${list.filter((x) => x.simulated).length}` : ""}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="detail">
          <h2>{stage}</h2>
          <p className="note">{STAGE_NOTE[stage]}</p>
          {stage === "受理" && <Identity d={d} c={c} live={live} />}
          {cur.length === 0 && stage !== "託管" && (
            <p className="muted">
              {c === "R" && stage === "推派代表" && "丙公司案的繼承人是測試網上別人的 ME ID，我們沒有私鑰，所以這一案沒有推派代表與錢包簽名，改走法院裁判書。推派與簽名請看丁公司案。"}
              {c === "R" && stage === "領回" && "繼承人三的 ME ID 驗證等級 1 級、沒有子帳戶錢包，他那份還在託管；要等他建好子帳戶、升到 2 級才能自己領回（這是測試網上別人的帳號，不由我們操作）。"}
            </p>
          )}
          <ul className="steps">
            {cur.map((s, k) => <StepRow key={k} s={s} live={live} />)}
          </ul>
          {stage === "託管" && <Escrow d={d} c={c} live={live} />}
          {(stage === "分割" || stage === "領回") && <Register d={d} c={c} live={live} />}
        </div>
      </div>
    </section>
  );
}

function StepRow({ s, live }: { s: Step; live: Live | null }) {
  const r = s.tx ? live?.receipts[s.tx] : undefined;
  return (
    <li className={s.simulated ? "blocked" : "onchain"}>
      <span className="badge">{s.simulated ? "擋下" : "上鏈"}</span>
      <div>
        <p>{plainStep(s.step)}</p>
        {s.simulated ? (
          <small>合約拒絕：{plainRevert(s.reverted)}（模擬呼叫驗證，沒有送出交易）</small>
        ) : (
          <small>
            區塊 {Number(s.block).toLocaleString()}　交易 <code title={s.tx}>{short(s.tx, 10)}</code>
            {r && <span className="sure">　鏈上讀回：{r.ok ? "成功" : "失敗"}（區塊 {r.block.toLocaleString()}）</span>}
          </small>
        )}
      </div>
    </li>
  );
}

function Identity({ d, c, live }: { d: DemoCase; c: CaseKey; live: Live | null }) {
  if (c === "S") {
    return (
      <div className="card">
        <h3>繼承人身分（模擬）</h3>
        <p className="muted">這一案要示範每個人用自己的錢包簽名，所以用我們自己產生的測試錢包與模擬身分，驗證等級是模擬值。真實 ME ID 資料的例子在丙公司案。</p>
        <table>
          <thead><tr><th>繼承人</th><th>收股錢包</th><th>驗證等級</th></tr></thead>
          <tbody>
            {Object.entries(S_PEOPLE).map(([k, label]) => (
              <tr key={k}>
                <td>{label}</td>
                <td><code>{short(d.summary.S.holders[k].address)}</code></td>
                <td>{k === "child2" ? "1 級 → 後來升到 2 級（模擬值）" : "2 級（模擬值）"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="card">
      <h3>從 ME 鏈上讀回的 ME ID 資料</h3>
      <p className="muted">身分註冊表只收照 ME 鏈上 ME ID 資料寫入的驗證等級、狀態與子帳戶錢包，並記下查詢時的 ME 區塊高度；手動登記、手填等級都會被合約擋下。收股錢包就是該 ME ID 的子帳戶錢包。</p>
      <table className="did">
        <thead>
          <tr><th>角色／ME ID</th><th>驗證等級<small>（kycLevel）</small></th><th>子帳戶錢包<small>（sub_account）</small></th><th>寫入</th></tr>
        </thead>
        <tbody>
          {[R_DECEASED, ...R_HEIRS].map((id) => {
            const r = d.relay[id];
            const l = live?.did[id];
            const same = l && l.kycLevel === r.kycLevel && l.subAccountMe === r.subAccountMe;
            return (
              <tr key={id}>
                <td><b>{R_LABEL[id]}</b><br /><code>{id}</code></td>
                <td>
                  {r.kycLevel} 級{r.kycLevel < 2 && <span className="warn">（不到 2 級，不能收股）</span>}
                  {l && <><br /><span className={same ? "sure" : "warn"}>鏈上讀回 {l.kycLevel} 級{same ? "，一致" : "，和寫入時不同"}</span></>}
                </td>
                <td>{r.subAccountMe ? <code>{short(r.subAccountMe, 10)}</code> : <span className="warn">沒有子帳戶</span>}</td>
                <td>
                  <small>ME 高度 {r.meHeight.toLocaleString()}<br />交易 <code title={r.tx}>{short(r.tx)}</code></small>
                  {l?.height && <><br /><small className="sure">現在 ME 高度 {l.height.toLocaleString()}</small></>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">任何人都可以用同一個網址查回這些資料：<code>{d.meRest}/metaearth/did/didInfo?did=&lt;ME ID&gt;</code></p>
    </div>
  );
}

function Escrow({ d, c, live }: { d: DemoCase; c: CaseKey; live: Live | null }) {
  if (c === "S") {
    return (
      <div className="card">
        <h3>次子的託管</h3>
        <p>分割當下次子驗證等級 1 級（模擬值），他的 3,000 股與那份股利一起進託管，記在他的 ME ID 名下。股務代理想替他領、他自己在升級前領，都被合約擋下（上面兩筆）。</p>
      </div>
    );
  }
  const h = d.summary.R.holders["2602273538161"];
  const lv = live?.balances[balKey(d.contracts.tokenR, d.contracts.module)];
  return (
    <div className="card">
      <h3>繼承人三的託管（ME 鏈上驗證等級 1 級、沒有子帳戶錢包）</h3>
      <table>
        <tbody>
          <tr><td>託管股份</td><td className="num">{n(h.escrowedShares)} 股{lv !== undefined && <span className="sure">（鏈上讀回託管帳戶持有 {n(lv)} 股）</span>}</td></tr>
          <tr><td>託管股利</td><td className="num">{mec(h.escrowedDividendWei)} MEC</td></tr>
          <tr><td>為什麼是 3,334 股</td><td>10,000 股三人均分除不盡，餘數 1 股給最後一位</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function Register({ d, c, live }: { d: DemoCase; c: CaseKey; live: Live | null }) {
  const rows: Array<{ label: string; addr: string; snap: string; esc?: string }> =
    c === "S"
      ? [
          ...Object.entries(S_PEOPLE).map(([k, label]) => ({ label, addr: d.summary.S.holders[k].address, snap: d.summary.S.holders[k].shares })),
          { label: "託管帳戶", addr: d.contracts.module, snap: d.summary.moduleShares.S },
        ]
      : [
          ...R_HEIRS.slice(0, 2).map((id) => ({ label: `${R_LABEL[id]}（${id}）`, addr: d.relay[id].subAccount, snap: d.summary.R.holders[id].shares })),
          { label: "託管帳戶（繼承人三的份額）", addr: d.contracts.module, snap: d.summary.moduleShares.R },
        ];
  const tok = c === "S" ? d.contracts.tokenS : d.contracts.tokenR;
  return (
    <div className="card">
      <h3>股東名簿（鏈上同步副本）</h3>
      <table>
        <thead><tr><th>持有人</th><th>錢包</th><th className="num">股數</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const v = live?.balances[balKey(tok, r.addr)];
            return (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td><code>{short(r.addr)}</code></td>
                <td className="num">{n(v ?? r.snap)} 股{v !== undefined ? <small className="sure">　鏈上讀回</small> : <small className="muted">　實測快照</small>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">被繼承人的地址在受理時已凍結，分割後持股為 0。</p>
    </div>
  );
}
