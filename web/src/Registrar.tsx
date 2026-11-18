import { TxLink } from "./TxLink";
import { useState } from "react";
import {
  CASES, MEMBER, MEMBER_CLAIM, R_DECEASED, R_HEIRS, R_LABEL, S_PEOPLE, STAGES, STAGE_NOTE, WALLET_SOURCE, balKey, isTestDid, mec, n, plainRevert, plainStep, rPaid, short, stageOf,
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
      <p className="muted">{CASES[c].who}。<span className="hint">左邊是案件的每個階段，點一個看那一步上鏈的交易與被合約擋下的動作。</span></p>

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
              {c === "R" && stage === "推派代表" && "丙公司案的繼承人是測試網上別人的 ME ID 與隊員本人的 ME ID：別人的我們沒有私鑰，隊員的也沒有參與分割簽名，所以這一案沒有推派代表與錢包簽名，改走法院裁判書。推派與簽名請看丁公司案。"}
              {c === "R" && stage === "領回" && <MemberClaimNote />}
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
            區塊 {Number(s.block).toLocaleString()}　交易 <TxLink h={s.tx} n={10} />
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
      <p className="muted">身分註冊表只收照 ME 鏈上 ME ID 資料寫入的驗證等級、狀態、子帳戶與主帳戶公鑰型別，並記下查詢時的 ME 區塊高度；手動登記、手填等級都會被合約擋下。收股錢包由合約依這些資料判定，來源寫在「收股錢包」欄。</p>
      <table className="did">
        <thead>
          <tr><th>角色／ME ID</th><th>驗證等級<small>（kycLevel）</small></th><th>收股錢包<small>（來源）</small></th><th>寫入</th></tr>
        </thead>
        <tbody>
          {[R_DECEASED, ...R_HEIRS].map((id) => {
            const r = d.relay[id];
            const member = id === MEMBER;
            const l = isTestDid(id) ? live?.did[id] : undefined;
            const same = l && l.kycLevel === r.kycLevel && l.subAccountMe === (r.subAccountMe ?? "");
            const src = WALLET_SOURCE[r.walletSource] ?? "—";
            return (
              <tr key={id}>
                <td><b>{R_LABEL[id]}</b><br />{member ? <span>{MEMBER}</span> : <code>{id}</code>}</td>
                <td>
                  {r.kycLevel} 級{r.kycLevel < 2 && <span className="warn">（不到 2 級，不能收股）</span>}
                  {l && <><br /><span className={same ? "sure" : "warn"}>鏈上讀回 {l.kycLevel} 級{same ? "，一致" : "，和寫入時不同"}</span></>}
                  {member && <><br /><small className="muted">真人帳號：只在實測時唯讀查詢一次，頁面不即時查</small></>}
                </td>
                <td>
                  <span className={r.walletSource === 0 ? "warn" : "sure"}>{src}</span>
                  {r.walletSource === 1 && r.subAccount && <><br /><code>{short(r.subAccount)}</code></>}
                  {member && <><br /><small className="muted">主帳戶公鑰還沒上鏈，看不出帳戶型別 → 先託管，等這個 ME ID 綁定的錢包確定後由該錢包自己領</small></>}
                  {!member && r.walletSource === 0 && id !== R_DECEASED && <><br /><small className="muted">沒有子帳戶錢包</small></>}
                </td>
                <td>
                  <small>ME 高度 {r.meHeight.toLocaleString()}<br />交易 <TxLink h={r.tx} n={8} /></small>
                  {l?.height && <><br /><small className="sure">現在 ME 高度 {l.height.toLocaleString()}</small></>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">任何人都可以用同一個網址查回測試帳號的資料：<code>{d.meRest}/metaearth/did/didInfo?did=&lt;ME ID&gt;</code>（隊員那一格不公開號碼）</p>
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
  const lv = live?.balances[balKey(d.contracts.tokenR, d.contracts.module)];
  const esc = R_HEIRS.filter((x) => d.summary.R.holders[x].escrowedShares !== "0");
  return (
    <div className="card">
      <h3>丙公司案的託管（{esc.length} 位）</h3>
      <table>
        <thead><tr><th>繼承人</th><th className="num">託管股份</th><th className="num">託管股利</th><th>為什麼託管</th></tr></thead>
        <tbody>
          {esc.map((x) => {
            const h = d.summary.R.holders[x];
            return (
              <tr key={x}>
                <td>{R_LABEL[x]}</td>
                <td className="num">{n(h.escrowedShares)} 股</td>
                <td className="num">{mec(h.escrowedDividendWei)} MEC</td>
                <td>{x === MEMBER ? <>主帳戶公鑰還沒上鏈，帳戶型別證明不了（無錢包．託管）。<b className="sure">{MEMBER_CLAIM.date} 已由本人自證並領回</b>（區塊 {MEMBER_CLAIM.block.toLocaleString()}，<TxLink h={MEMBER_CLAIM.tx} n={8} />）</> : "驗證等級 1 級、沒有子帳戶錢包（無錢包．託管）"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">託管帳戶持有 {n(d.summary.moduleShares.R)} 股（實測快照，隊員領回前）{lv !== undefined && <span className="sure">　鏈上讀回 {n(lv)} 股</span>}。10,000 股四人各 1 份，剛好每人 2,500 股；0.03 MEC 股利每人 0.0075 MEC。</p>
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
          ...rPaid(d).map((id) => ({ label: `${R_LABEL[id]}（${id}）`, addr: d.summary.R.holders[id].planWallet, snap: d.summary.R.holders[id].shares })),
          { label: "託管帳戶（快照是隊員領回前：繼承人三（隊員）與繼承人四的份額）", addr: d.contracts.module, snap: d.summary.moduleShares.R },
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

// 丙公司案「領回」：第 5b 輪快照是領回前的狀態；隊員那格 11/12 已由本人自證並領回（實測），繼承人四仍在託管
function MemberClaimNote() {
  return (
    <span data-testid="member-claim">
      快照（第 5b 輪）是領回前的狀態：兩格都在託管。<b>繼承人三（隊員）那格已在 {MEMBER_CLAIM.date} 由本人自證並領回</b>——主帳戶先送一筆自證（區塊 {MEMBER_CLAIM.proveBlock.toLocaleString()}，<TxLink h={MEMBER_CLAIM.proveTx} n={8} />），再由同一個錢包自己送領回（區塊 {MEMBER_CLAIM.block.toLocaleString()}，<TxLink h={MEMBER_CLAIM.tx} n={8} />），2,500 股與 0.0075 MEC 回到本人錢包；股務代理沒有代領。繼承人四的 ME ID 驗證等級 1 級、沒有子帳戶錢包，仍在託管，要等他建好子帳戶、升到 2 級（這是測試網上別人的帳號，不由我們操作）。
    </span>
  );
}
