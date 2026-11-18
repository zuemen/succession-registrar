import { useEffect, useState } from "react";
import type { useStanding } from "./Standing";
import { Gather } from "./Visuals";
import { TxLink } from "./TxLink";
import { n } from "./data";

// 首頁（11/17 第二次改版：一屏一件事）：首屏一句話＋線條示意圖 → 唯一的證據 → 親自試。
// 數字照實：常駐案件＝讀鏈（useStanding）；外部真簽＝/api/try/stats（已排除本站自測錢包）；名額＝/api/try/info。
// 一分鐘故事、鏈上動態在「案例」（#cases）；六步流程、架構、ME ID 在「原理」（#how）。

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

  const moved = v ? v.heirBalances.reduce((a, b) => a + BigInt(b), 0n) : null;
  const missing = v ? v.heirs - v.consentCount : null;
  const where = v ? (v.live ? `即時讀鏈・區塊 ${v.block.toLocaleString()}` : `快照・區塊 ${v.block.toLocaleString()}`) : "正在讀 ME 測試網…";
  const C = s?.control;

  return (
    <div className="home">
      <section className="first" aria-labelledby="problem-h">
        <div className="first-text">
          <h1 id="problem-h" data-testid="problem">
            <span>持有人走了，私鑰還在。</span>
            <span className="soft">但誰都不該一個人動它。</span>
          </h1>
          <p className="say">圍爐把 ME ID 用戶的鏈上遺產鎖在一起：繼承人全部用自己的錢包簽完才分出去，少一人簽，一樣都不動。</p>
          <div className="acts">
            <a className="btn" href="#try" data-testid="hero-cta">
              親自簽一次
            </a>
            <a className="btn2" href="#cases">看鏈上實例</a>
          </div>
          <p className="fine-note">約 2 分鐘，不用 MEC</p>
        </div>
        <div className="first-fig" data-testid="hero-standing">
          <Gather
            animate
            signed={v ? v.consented : [true, true, false]}
            caption={v ? `${v.consentCount}/${v.heirs}・${n(moved!.toString())} 股移動` : "讀鏈中…"}
            sub={v ? `常駐案件，${where}` : where}
          />
        </div>
      </section>

      <section className="proof" aria-labelledby="proof-h">
        <h2 id="proof-h">
          一般證券型代幣，1 筆交易就轉走 9,000 股；
          <br className="wide" />
          圍爐少 1 人簽，0 股移動。
        </h2>
        <div className="duel">
          <div>
            <p className="num bad">{C ? `${n(C.measures.sharesMoved)} 股` : "9,000 股"}<span>・{C ? C.measures.transactions : 1} 筆交易</span></p>
            <p className="what">一般證券型代幣（對照組）：發行方一筆強制轉移就搬走。</p>
            {C && <p className="src">交易 <TxLink h={C.tx} n={8} />・區塊 {Number(C.block).toLocaleString()}</p>}
          </div>
          <div>
            <p className="num good">{moved !== null ? `${n(moved.toString())} 股` : "— 股"}<span>・少 {missing ?? 1} 人簽</span></p>
            <p className="what">圍爐常駐案件：三位繼承人只簽了兩位，分割、硬轉、冒簽都被擋。</p>
            <p className="src">{v ? `簽名 ${v.consentCount}/${v.heirs}・${where}` : where}</p>
          </div>
        </div>
        <p className="recheck-link">
          <a href="#cases/recheck">自己重查（不用金鑰）</a>
        </p>
      </section>

      <section className="tryit" aria-labelledby="try-h">
        <h2 id="try-h">你來簽最後一個名。</h2>
        <p className="say">前兩位繼承人已經簽好。你一簽，9,000 股在測試網上分成三份，3,000 股進你的錢包。</p>
        <ol className="stepline">
          <li><b>連錢包</b><span>MetaMask 或一次性測試錢包</span></li>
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
