import { TxLink } from "./TxLink";
import { KycGate } from "./MeId";
import { useState } from "react";
import { MEMBER, MEMBER_CLAIM, R_HEIRS, R_LABEL, S_PEOPLE, WALLET_SOURCE, balKey, isTestDid, mec, n, sDividend, short, type DemoCase, type Live, type Step } from "./data";

type Who = { c: "S" | "R"; k: string };
const PEOPLE: Array<Who & { label: string }> = [
  ...Object.entries(S_PEOPLE).map(([k, label]) => ({ c: "S" as const, k, label: `丁公司案｜${label}` })),
  ...R_HEIRS.map((k) => ({ c: "R" as const, k, label: `丙公司案｜${R_LABEL[k]}` })),
];
const SIGN_RE: Record<string, RegExp> = { spouse: /送出配偶的/, child1: /送出長子的/, child2: /送出次子的/ };
const NOM_RE: Record<string, RegExp> = { spouse: /配偶推派配偶/, child1: /長子推派配偶/, child2: /次子推派配偶/ };

export function Heir({ d, live }: { d: DemoCase; live: Live | null }) {
  const [who, setWho] = useState<Who>({ c: "S", k: "child2" });
  const tl = d.timeline[who.c];
  const find = (re: RegExp): Step | undefined => tl.find((s) => re.test(s.step));
  const isMember = who.c === "R" && who.k === MEMBER;
  const name = who.c === "S" ? S_PEOPLE[who.k] : isMember ? `${R_LABEL[who.k]}：${MEMBER}` : `${R_LABEL[who.k]}（ME ID ${who.k}）`;

  // 份額與股利
  let shares = "", wallet = "", div = "", divState = "", state = "";
  let escrowed = false;
  if (who.c === "S") {
    const h = d.summary.S.holders[who.k];
    shares = h.shares;
    wallet = h.address;
    div = mec(sDividend(d, who.k));
    escrowed = who.k === "child2";
    divState = escrowed ? "分割時先託管，取得資格後和股份同一筆領回" : "分割時和股份同一筆撥到我的錢包";
    state = escrowed ? "已領回（原本託管）" : "已撥到我的錢包";
  } else {
    const h = d.summary.R.holders[who.k];
    escrowed = h.escrowedShares !== "0";
    shares = escrowed ? h.escrowedShares : h.shares;
    wallet = escrowed ? "" : h.planWallet;
    div = mec(escrowed ? h.escrowedDividendWei : h.nativeDeltaAtPartitionWei ?? "0");
    divState = !escrowed ? "分割時和股份同一筆撥到我的子帳戶錢包" : isMember ? `分割時先託管，${MEMBER_CLAIM.date} 和股份同一筆領回` : "和股份一起託管中";
    state = !escrowed ? "已撥到我的子帳戶錢包" : isMember ? `快照時託管中（主帳戶公鑰還沒上鏈）；${MEMBER_CLAIM.date} 已由本人自證並領回` : "託管中（驗證等級 1 級、沒有子帳戶錢包）";
  }
  const source = who.c === "R" ? WALLET_SOURCE[d.summary.R.holders[who.k].walletSource] : "示範錢包（模擬身分）";
  const liveBal = wallet && (who.c === "S" || !escrowed) ? live?.balances[balKey(who.c === "S" ? d.contracts.tokenS : d.contracts.tokenR, wallet)] : undefined;
  const sign = who.c === "S" ? find(SIGN_RE[who.k]) : undefined;
  const nom = who.c === "S" ? find(NOM_RE[who.k]) : undefined;
  const eip = who.c === "S" ? d.eip712[who.k] : undefined;
  const deposits = tl.filter((s) => /存入.*股利|再存股利/.test(s.step) && s.tx);
  const total = who.c === "S" ? "0.05" : "0.03";

  return (
    <section className="heir">
      <label className="pick">
        <span>我是</span>
        <select value={`${who.c}:${who.k}`} onChange={(e) => { const [c, k] = e.target.value.split(":"); setWho({ c: c as "S" | "R", k }); }}>
          {PEOPLE.map((p) => <option key={`${p.c}:${p.k}`} value={`${p.c}:${p.k}`}>{p.label}</option>)}
        </select>
      </label>

      <h2 style={{ marginTop: 20 }}>{name}</h2>

      <div className="grid">
        <div className="card">
          <h3>我的份額</h3>
          <p className="huge">{n(shares)} <small>股</small></p>
          <div className="share-bar" role="img" aria-label={`應繼分 ${who.c === "S" ? "1/3" : "1/4"}`}>
            {Array.from({ length: who.c === "S" ? 3 : 4 }, (_, i) => (
              <i key={i} className={i === (who.c === "S" ? Object.keys(S_PEOPLE).indexOf(who.k) : R_HEIRS.indexOf(who.k)) ? "me" : ""} style={{ flex: 1 }} />
            ))}
          </div>
          <p>應繼分 {who.c === "S" ? "1/3（全部份數 3 份中的 1 份）" : "1/4（全部份數 4 份中的 1 份）"}｜{state}</p>
          {isMember && <p className="sure" data-testid="member-claim">已在 {MEMBER_CLAIM.date} 自證並領回（區塊 {MEMBER_CLAIM.block.toLocaleString()}，交易 <TxLink h={MEMBER_CLAIM.tx} n={8} />）：本人主帳戶先送自證（區塊 {MEMBER_CLAIM.proveBlock.toLocaleString()}），再自己送領回，2,500 股與 0.0075 MEC 回到本人錢包。上面的格子是第 5b 輪領回前的快照。</p>}
          <p className="hint">收股錢包：{source}{wallet && <>　<code>{short(wallet)}</code></>}{liveBal !== undefined && <span className="sure">　鏈上讀回持有 {n(liveBal)} 股</span>}</p>
        </div>

        <div className="card">
          <h3>簽署狀態</h3>
          {who.c === "S" ? (
            <>
              <p className="sure"><b>已用自己的錢包簽分割同意</b></p>
              <p className="hint">簽的內容包含案號、這檔股票、被繼承人與我的身分、分割內容與提案序號；同一張簽名重送、拿去別的案件、拿來冒充別人，都會被合約擋下。錢包算出的摘要和合約一致：{eip?.digestMatchesWallet ? "是" : "否"}</p>
              {sign?.tx && <p className="hint">交易 <TxLink h={sign.tx} n={10} />（區塊 {Number(sign.block).toLocaleString()}）</p>}
            </>
          ) : (
            <p>{isMember ? `這一案用模擬法院裁判書代替全體簽名：隊員沒有簽分割同意。${MEMBER_CLAIM.date} 隊員本人用自己的主帳戶送了自證與領回兩筆交易（本站不經手、不代送）。` : "這一案用模擬法院裁判書代替全體簽名：這些是測試網上別人的 ME ID，我們沒有私鑰，不能替他們簽。"}</p>
          )}
        </div>

        <div className="card">
          <h3>推派的代表</h3>
          {who.c === "S" ? (
            <>
              <p>我推派了 <b>母親</b>。三人都推派後她才成為代表，替這 9,000 股在股東會投票；她不能移轉、領取或分割股份。</p>
              {nom?.tx && <p className="hint">我的推派交易 <TxLink h={nom.tx} n={10} /></p>}
            </>
          ) : (
            <p className="muted">本案沒有推派代表（同上，這一案不用任何繼承人的錢包簽名）。</p>
          )}
        </div>

        <div className="card">
          <h3>股利共有帳</h3>
          <p>共有期間公司存進來的股利共 <b>{total} MEC</b>：</p>
          <ul className="plain">
            {deposits.map((s) => (
              <li key={s.tx}>{s.step.replace(/^[RS] /, "")}<br /><small>交易 <TxLink h={s.tx} n={8} /></small></li>
            ))}
          </ul>
          <p>我的那一份：<b>{div} MEC</b>｜{divState}</p>
          {who.c === "S" && <p className="hint">0.05 MEC 三人分不整除：合約依 ME 原生幣最小單位整數分配，母親、長子各 0.016666 MEC，尾數給最後一位（次子 0.016668 MEC）；事件金額＝實際到帳（第 5、5b 輪實測，金額相同）。</p>}
        </div>

        <div className="card">
          <h3>我的 ME ID</h3>
          {who.c === "R" ? (
            <>
              <p>驗證等級 <b>{d.relay[who.k].kycLevel} 級</b>（kycLevel）{isTestDid(who.k) && live?.did[who.k] && <span className="sure">　鏈上讀回 {live.did[who.k].kycLevel} 級</span>}</p>
              <p>子帳戶錢包（sub_account）：{d.relay[who.k].subAccountMe ? <code>{short(d.relay[who.k].subAccountMe, 10)}</code> : <span className="warn">沒有</span>}</p>
              <p>收股錢包來源：<b>{source}</b></p>
              <p className="hint">
                從 ME 鏈上讀回的資料（ME 高度 {d.relay[who.k].meHeight.toLocaleString()}）。
                {isMember ? "隊員本人的 ME ID（真人）：本站只做唯讀查詢，頁面不顯示號碼與位址、也不即時查詢。" : "測試網上既有的測試帳號，不是真人。"}
              </p>
            </>
          ) : (
            <p>模擬身分，驗證等級{who.k === "child2" ? " 1 級，分割後升到 2 級" : " 2 級"}（模擬值）。</p>
          )}
          {escrowed && <p className="warn">份額託管中或曾經託管：只有本人錢包能領回，股務代理不能代領。</p>}
        </div>
      </div>
      <KycGate />
    </section>
  );
}
