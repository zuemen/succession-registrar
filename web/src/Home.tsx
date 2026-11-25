import { useEffect, useState } from "react";
import type { useStanding } from "./Standing";
import { Gather } from "./Visuals";
import { TxLink } from "./TxLink";
import { LOCK_GAP, n, rpc } from "./data";
import { useEstateData } from "./Estate";
import { estateFromSnapshot, readEstateF, type EstateView } from "./estateLib";

// 首頁（11/17 第二次改版：一屏一件事）：首屏一句話＋線條示意圖 → 唯一的證據 → 親自試。
// 數字照實：常駐案件＝讀鏈（useStanding）；外部真簽＝/api/try/stats（已排除本站自測錢包）；名額＝/api/try/info。
// 案例頁預設是整份遺產（#estate）；一分鐘股份故事（延伸）、鏈上動態在 #cases；六步流程、架構、ME ID 在「原理」（#how）。

type Stats = { signatures: number; addresses: number; selfTest?: { signatures: number; addresses: number; listed: number } };
type Info = { poolLeft: number | null; poolSize: number; usedToday: number; dailyLimit: number };

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`/api/try/${path}`, { signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.ok) throw new Error(j?.error ?? `伺服器回 ${r.status}`);
  return j as T;
}

export function Home({ st }: { st: ReturnType<typeof useStanding> }) {
  // 常駐案件讀鏈結果由 App 讀一次後傳進來（頁首膠囊共用同一份，不重複讀）
  const { s, v } = st;
  const [stats, setStats] = useState<Stats | null | "fail">(null);
  const [info, setInfo] = useState<Info | null | "fail">(null);
  useEffect(() => {
    get<Stats>("stats").then(setStats, () => setStats("fail"));
    get<Info>("info").then(setInfo, () => setInfo("fail"));
  }, []);

  // 下方「延伸：股份」對照仍讀股份常駐案件（useStanding）
  const moved = v ? v.heirBalances.reduce((a, b) => a + BigInt(b), 0n) : null;
  const missing = v ? v.heirs - v.consentCount : null;
  const swhere = v ? (v.live ? `即時讀鏈・區塊 ${v.block.toLocaleString()}` : `快照・區塊 ${v.block.toLocaleString()}`) : "正在讀 ME 測試網…";
  // 首屏（B2，11/19）：讀整份遺產常駐案件 F（與 #estate 同一份讀鏈：先放快照，再讀鏈；讀不到就留快照並標示）
  const { d: ed, err: edErr } = useEstateData();
  const [ev, setEv] = useState<EstateView | null>(null);
  useEffect(() => {
    if (!ed) return;
    setEv(estateFromSnapshot(ed));
    readEstateF(rpc, ed).then(setEv, (x) => setEv(estateFromSnapshot(ed, x instanceof Error ? x.message : String(x))));
  }, [ed]);
  // 「都沒動」由鏈上狀態推得：案件還沒分割（狀態不是 Executed＝4、也不是撤件 5），而且繼承人名下沒有任何股份、dUSD、NFT
  const untouched = ev
    ? ev.caseStatus < 4 &&
      ev.heirShares.every((x) => x === 0n) &&
      ev.heirDusd.every((x) => x === 0n) &&
      !Object.values(ev.nftOwners).some((o) => ed!.F.heirs.some((h) => h.toLowerCase() === o.toLowerCase()))
    : false;
  const where = ev ? (ev.live ? `即時讀鏈・區塊 ${ev.block.toLocaleString()}` : `快照・區塊 ${ev.block.toLocaleString()}`) : "正在讀 ME 測試網…";
  const payoutTx = ed?.E.steps.find((x) => x.step.startsWith("金庫一筆撥付"))?.tx;
  const C = s?.control;

  return (
    <div className="home">
      <section className="first" aria-labelledby="problem-h">
        <div className="first-text">
          <h1 id="problem-h" data-testid="problem">
            <span>持有人走了，私鑰還在。</span>
            <span className="soft">但誰都不該一個人動它。</span>
          </h1>
          <p className="say">ME ID 持有人生前放進圍爐金庫的遺產（MEC、NFT，延伸到股份），死亡證明上鏈後就鎖住：繼承人全部用自己的錢包簽完才分出去，少一人簽，一樣都不動。</p>
          <div className="acts">
            <a className="btn" href="#try" data-testid="hero-cta">
              親自簽一次
            </a>
            <a className="btn2" href="#estate">看鏈上實例</a>
          </div>
          <p className="fine-note">約 2 分鐘，你不用準備 MEC（手續費由圍爐以 MEC 代付）</p>
          <p className="fine-note" data-testid="mec-use">
            MEC 在圍爐的用途：金庫裡的遺產、手續費
            {payoutTx ? <>（案件 E 金庫撥出 MEC：<span style={{ whiteSpace: "nowrap" }}><TxLink h={payoutTx} n={8} />）</span></> : null}
          </p>
        </div>
        <div className="first-fig" data-testid="hero-standing">
          <Gather
            animate
            signed={ev ? ev.vaultSigned : [true, true, false]}
            caption={ev ? `${ev.vaultConsents}/${ev.heirs}・${untouched ? "MEC、dUSD、NFT、股份都沒動" : "案件已分割"}` : edErr ? "讀不到整份遺產資料" : "讀鏈中…"}
            sub={ev ? `整份遺產常駐案件，${where}` : where}
          />
        </div>
      </section>

      <section className="proof" aria-labelledby="proof-h">
        <h2 id="proof-h">
          握著死者的私鑰，1 筆就能撤走金庫裡的遺產；
          <br className="wide" />
          圍爐鎖定之後，握著私鑰也撤不回。
        </h2>
        <p className="row-tag">過世持有人放進金庫的 MEC、代幣、NFT</p>
        <div className="duel duel-main" data-testid="vault-duel">
          <div>
            <p className="num bad">撤走<span>・1 筆交易</span></p>
            <p className="what">沒有鎖：死亡錨點已上鏈、還沒鎖定時，握著死者私鑰送出撤回，金庫裡的 0.0001 MEC 被領走（案件 G）。</p>
            <p className="src">交易 <TxLink h={LOCK_GAP.g.tx} n={8} />・區塊 {LOCK_GAP.g.block.toLocaleString()}・成功</p>
          </div>
          <div>
            <p className="num good">撤不回<span>・IsLocked</span></p>
            <p className="what">圍爐：死亡錨點上鏈並鎖定後，握著死者私鑰送出同樣的撤回，被合約擋下、鏈上回滾（案件 H）。</p>
            <p className="src">交易 <TxLink h={LOCK_GAP.h.tx} n={8} />・區塊 {LOCK_GAP.h.block.toLocaleString()}・reverted</p>
          </div>
        </div>
        <p className="fine-note">案件 G、H 的人物與身分是模擬；ME 測試網實測（11/18）。圍爐只鎖得住生前放進金庫的資產。</p>

        <p className="row-tag row-ext">延伸：證券型代幣股份</p>
        <div className="duel duel-ext" data-testid="shares-duel">
          <div>
            <p className="num bad">{C ? `${n(C.measures.sharesMoved)} 股` : "9,000 股"}<span>・{C ? C.measures.transactions : 1} 筆交易</span></p>
            <p className="what">一般證券型代幣（對照組）：發行方一筆強制轉移就搬走。</p>
            {C && <p className="src">交易 <TxLink h={C.tx} n={8} />・區塊 {Number(C.block).toLocaleString()}</p>}
          </div>
          <div>
            <p className="num good">{moved !== null ? `${n(moved.toString())} 股` : "— 股"}<span>・少 {missing ?? 1} 人簽</span></p>
            <p className="what">圍爐常駐案件：三位繼承人只簽了兩位，分割、硬轉、冒簽都被擋。</p>
            <p className="src">{v ? `簽名 ${v.consentCount}/${v.heirs}・${swhere}` : swhere}</p>
          </div>
        </div>
        <p className="recheck-link">
          <a href="#cases/recheck">自己重查（不用金鑰）</a>
        </p>
      </section>

      <section className="tryit" aria-labelledby="try-h">
        <h2 id="try-h">你來簽最後一個名。</h2>
        <p className="say">你當一件遺產案的第 3 位繼承人，簽最後一個名。前兩位已經簽好；你一簽，案件在測試網上分割，示範股份 3,000 股進你的錢包。</p>
        <ol className="stepline">
          <li><b>連錢包</b><span>ME ID／ME 錢包優先；MetaMask 或一次性測試錢包也能試</span></li>
          <li><b>開案</b><span>伺服器代付手續費，停在 2/3</span></li>
          <li><b>簽最後一個名</b><span>合約一筆分出，你拿 3,000 股</span></li>
        </ol>
        <p className="fine-note" data-testid="me-links">
          <a href="#try/meid">有 ME ID？用你的 ME ID 參加 →</a>　<a href="#try/me-wallet">有 ME 錢包擴充：走 ME 鏈原生合約，三人簽齊當場撥 MEC →</a>
        </p>
        <a className="btn" href="#try">親自簽一次</a>
        <p className="count">
          外部錢包真簽{" "}
          {stats === null && "讀取中"}
          {stats === "fail" && "目前讀不到"}
          {stats && stats !== "fail" && <b data-testid="hero-external">{stats.signatures} 次</b>}
          （已排除本站自測）・體驗名額剩{" "}
          {info === null && "讀取中"}
          {info === "fail" && "目前讀不到"}
          {info && info !== "fail" && <b data-testid="hero-pool">{info.poolLeft ?? "?"} 件</b>}
        </p>
      </section>
    </div>
  );
}
