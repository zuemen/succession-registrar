import { TxLink } from "./TxLink";
import { useEffect, useState, type ReactNode } from "react";
import { mec, n, sDividend, short, type DemoCase, type Step } from "./data";
import { Standing, type View } from "./Standing";
import { Hero } from "./Hero";
import { Feed } from "./Feed";
import { Lifecycle } from "./Visuals";

// Demo 主線：左邊是現有做法（凍結＋一步強制過戶），右邊是圍爐 Hearthround。
// 最上方是鏈上常駐案件（Standing：即時讀鏈＋唯讀版「自己按」）；下面的故事數字全部來自丁公司案（測試網第 5b 輪實測，金額與第 5 輪相同）。
// 次子的驗證等級在本案是模擬值，ME 鏈上真實讀回的例子在丙公司案。

type Frame = {
  when: string;
  left: string;
  right: string;
  tx?: RegExp;
  blocked?: RegExp;
  pot: number; // 共有帳 MEC（以 0.01 為單位）
  sig: [boolean, boolean, boolean];
  rep: boolean;
  split: 0 | 1 | 2; // 0 未分、1 分了（次子託管）、2 次子領回
};

const FRAMES: Frame[] = [
  {
    when: "父親過世",
    left: "股份停在已故股東的地址；只有「凍結」或「一步強制轉給某人」兩種選擇。",
    right: "股務代理受理，父親的 9,000 股立即凍結。三位繼承人的身分與收股錢包登記到案。",
    tx: /受理（凍結）/,
    pot: 0, sig: [false, false, false], rep: false, split: 0,
  },
  {
    when: "公司配股利",
    left: "股利發到已故股東名下，沒有人能動，也沒人知道之後該怎麼分。",
    right: "丁公司把 0.03 MEC 股利存進共有帳，記在這個案件名下。",
    tx: /存入股利 0.03/,
    pot: 3, sig: [false, false, false], rep: false, split: 0,
  },
  {
    when: "開股東會",
    left: "這 9,000 股的表決權沒有人能行使。",
    right: "三人用自己的錢包推派母親當代表；母親就 9,000 股投票，票被計入。代表只能投票，不能動股份。",
    tx: /表決贊成/,
    pot: 3, sig: [false, false, false], rep: true, split: 0,
  },
  {
    when: "遺產稅繳清",
    left: "有管理權限的人一步就能把股份轉走：不檢查稅繳了沒，也不問其他繼承人。",
    right: "沒有完稅證明前，登記共有被合約擋下；證明到了才登記為全體繼承人共有。公司又配了 0.02 MEC，共有帳累積 0.05 MEC。",
    tx: /覆核登記公同共有/,
    blocked: /未完稅不能登記共有/,
    pot: 5, sig: [false, false, false], rep: true, split: 0,
  },
  {
    when: "簽分割同意",
    left: "沒有「誰同意了」的紀錄，最後變成誰有權限誰說了算。",
    right: "母親、長子已用錢包簽名，次子還沒簽。股務代理按「分割」：被擋下，9,000 股一股都沒動。",
    tx: /送出長子的/,
    blocked: /缺次子簽章不能分割/,
    pot: 5, sig: [true, true, false], rep: true, split: 0,
  },
  {
    when: "最後一人簽完",
    left: "沒有「分割」這個狀態：只能一步轉給某一個人，股利另外處理。",
    right: "次子簽下第三個名字，覆核按一次：同一筆交易裡，9,000 股分成每人 3,000 股，股利一起分。次子驗證等級不夠，他那份股份和股利一起先託管。",
    tx: /覆核分割/,
    pot: 0, sig: [true, true, true], rep: true, split: 1,
  },
  {
    when: "次子取得資格",
    left: "沒有「資格不夠先託管、本人才能領回」的狀態：轉了就是轉了。",
    right: "次子的驗證等級升上來後，用自己的錢包領回 3,000 股和他那份股利；股務代理不能代領。",
    tx: /自己的錢包領回/,
    blocked: /股務代理不能替次子領/,
    pot: 0, sig: [true, true, true], rep: true, split: 2,
  },
];

export function Demo({ d, liveBar }: { d: DemoCase; liveBar?: ReactNode }) {
  const [sv, setSv] = useState<View | null>(null);
  const [i, setI] = useState(0);
  const [play, setPlay] = useState(false);
  const f = FRAMES[i];
  const tl = d.timeline.S;
  const find = (re?: RegExp): Step | undefined => (re ? tl.find((s) => re.test(s.step)) : undefined);
  const tx = find(f.tx);
  const blocked = find(f.blocked);
  const S = d.summary.S.holders;
  // 每人分到的股利，丁公司案第 5b 輪實測，與第 5 輪相同（母親、長子＝分割前後錢包餘額差；次子＝託管後領回的金額）
  const got = (k: string) => sDividend(d, k);

  useEffect(() => {
    if (!play) return;
    if (i >= FRAMES.length - 1) { setPlay(false); return; }
    const t = setTimeout(() => setI((x) => x + 1), 3600);
    return () => clearTimeout(t);
  }, [play, i]);

  const heirs: Array<[string, string]> = [["spouse", "母親"], ["child1", "長子"], ["child2", "次子"]];
  const moved = f.split === 0 ? 0 : 9000;

  return (
    <section className="demo">
      <Hero standing={sv} />

      <section className="sec" aria-labelledby="how">
        <p className="kicker">怎麼解</p>
        <h2 id="how">鏈上只認私鑰，圍爐補上「全體同意」這一步</h2>
        <ol className="three">
          <li>
            <span className="n">01 問題</span>
            <h3>私鑰還在，權利不在</h3>
            <p>持有人過世，遺產在分割前屬全體繼承人<b>公同共有</b>（大家一起擁有、處分要全體同意）。但鏈上誰握私鑰誰就能轉走。</p>
          </li>
          <li>
            <span className="n">02 解法</span>
            <h3>每人用自己的錢包簽</h3>
            <p>死亡證明上鏈後資產鎖住。全體繼承人各自簽同一份分割，合約才一筆撥出；少一人，一樣都不動。</p>
          </li>
          <li>
            <span className="n">03 親自試</span>
            <h3>你來當最後一位</h3>
            <p>前兩位已簽好，你簽下第三個名字，3,000 股示範股會真的進你的錢包。<a href="#try">開始 →</a></p>
          </li>
        </ol>
        <Lifecycle />
      </section>

      <section className="sec" aria-labelledby="standing-h">
        <p className="kicker">鏈上證據</p>
        <h2 id="standing-h">一件一直開著的案子：少一人簽，一股都不動</h2>
        <p className="sub">三位繼承人只簽了兩位，第三位的私鑰產生後就丟了，所以這件永遠湊不齊。你可以自己按按看：分割、硬轉、冒簽，全都會被合約擋下。</p>
        <Standing onView={setSv} />
      </section>

      <section className="sec" aria-labelledby="story-h">
        <p className="kicker">一分鐘看懂</p>
        <h2 id="story-h" className="story-h">一件遺產，從過世到分割</h2>
        <p className="sub">父親過世，留下丁公司 9,000 股；繼承人是母親和兩個兒子，各 1/3。左邊是現在的做法，右邊是圍爐，每一步都對到 ME 測試網上的實測交易。</p>
        {liveBar}

      <ol className="timeline" aria-label="時間軸">
        {FRAMES.map((x, k) => (
          <li key={x.when} className={k < i ? "past" : k === i ? "now" : ""}>
            <button onClick={() => { setPlay(false); setI(k); }} aria-current={k === i ? "step" : undefined}>
              <span className="k">{k + 1}</span>
              <span>{x.when}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="vs">
        <div className="pane old">
          <p className="tag">現有做法：凍結，或一步強制過戶</p>
          <p className="big-text">{f.left}</p>
          <div className="meter">
            <span>股利去向</span>
            <b>{i === 0 ? "—" : "停在已故股東名下"}</b>
          </div>
          <div className="meter">
            <span>表決權</span>
            <b>{i < 2 ? "—" : "沒人能行使"}</b>
          </div>
        </div>

        <div className="pane new">
          <p className="tag">圍爐（ME 測試網實測）</p>
          <p className="big-text">{f.right}</p>

          <div className="stats">
            <div>
              <span>共有帳股利</span>
              <b className={f.pot ? "pulse" : ""} key={`p${f.pot}`}>{f.split ? "已分配" : `${(f.pot / 100).toFixed(2)} MEC`}</b>
            </div>
            <div>
              <span>已移動股數</span>
              <b className={moved ? "go" : "hold"}>{n(moved)} 股</b>
            </div>
            <div>
              <span>代表（全體推派）</span>
              <b>{f.rep ? "母親" : "尚未推派"}</b>
            </div>
          </div>

          <div className="sigs" aria-label="分割同意簽名">
            {heirs.map(([k, label], j) => (
              <div key={k} className={`sig ${f.sig[j] ? "done" : ""}`}>
                <span className="box" aria-hidden>{f.sig[j] ? "✓" : ""}</span>
                <span>{label}<small>{f.sig[j] ? "已用錢包簽名" : "未簽"}</small></span>
              </div>
            ))}
          </div>

          {f.split > 0 && (
            <table className="split">
              <thead>
                <tr><th>繼承人</th><th className="num">股份</th><th className="num">股利</th><th>去向</th></tr>
              </thead>
              <tbody>
                {heirs.map(([k, label]) => {
                  const esc = k === "child2" && f.split === 1;
                  return (
                    <tr key={k}>
                      <td>{label}</td>
                      <td className="num">{n(S[k].shares)} 股</td>
                      <td className="num">{mec(got(k), 6)} MEC{esc ? "（託管中）" : ""}</td>
                      <td className={esc ? "warn" : "sure"}>{esc ? "託管（驗證等級 1 級，模擬值）" : k === "child2" ? "已由本人錢包領回" : "已撥到本人錢包"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {blocked && (
            <p className="blocked">被合約擋下：{blocked.step.replace(/^S /, "").replace(/簽章/g, "簽名")}<small>（模擬呼叫，沒有送出交易）</small></p>
          )}
          {tx?.tx && (
            <p className="txline">
              <span className="sure">已上鏈</span> 區塊 {Number(tx.block).toLocaleString()}　交易 <TxLink h={tx.tx} n={10} />
            </p>
          )}
        </div>
      </div>

      <div className="controls">
        <button onClick={() => { setPlay(false); setI((x) => Math.max(0, x - 1)); }} disabled={i === 0}>上一步</button>
        <button className="primary" onClick={() => { if (i === FRAMES.length - 1) setI(0); setPlay((p) => !p || i === FRAMES.length - 1); }}>
          {play ? "暫停" : i === FRAMES.length - 1 ? "從頭播放" : "自動播放"}
        </button>
        <button onClick={() => { setPlay(false); setI((x) => Math.min(FRAMES.length - 1, x + 1)); }} disabled={i === FRAMES.length - 1}>下一步</button>
      </div>

      </section>

      <section className="sec" aria-label="鏈上即時動態">
        <Feed />
      </section>

      <details className="fine">
        <summary>這一頁的數字怎麼來的</summary>
        <ul>
          <li>常駐案件那一行：進頁面就從 ME 測試網即時讀回；讀不到時顯示實測快照並標「快照」。三個按鈕都是唯讀模擬呼叫，不送交易、不改任何狀態。</li>
          <li>故事的數字全部取自丁公司案在 ME 測試網 EVM 的實測紀錄（第 {d.round} 輪）。人物、戶政、國稅局都是模擬；次子的驗證等級在這一案是模擬值。從 ME 鏈上真實讀回驗證等級的例子，在「股務代理工作台」的丙公司案。</li>
          <li>股利：0.05 MEC 三人分不整除，合約依 ME 原生幣最小單位（1e10 wei）整數分配，母親與長子分割當下各到帳 0.016666 MEC（錢包餘額差＝事件金額），次子的 0.016668 MEC 先託管、領回時同一筆撥付；託管帳戶的原生幣餘額等於帳上應持有的金額（第 5、5b 輪實測，金額相同）。</li>
          <li>「現有做法」指證券型代幣常見的凍結與一步強制過戶，不指特定產品。</li>
        </ul>
      </details>
    </section>
  );
}
