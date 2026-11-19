import { useEffect, useState } from "react";
import type { View } from "./Standing";
import { SignatureRing, RingLegend } from "./Visuals";

// 首頁首屏（11/17 改版）：左邊一句題目＋一句解法＋大按鈕；右邊是鏈上常駐案件的圍坐簽名環（2/3，即時讀鏈）；下面一條三格即時數字。
// 數字照實：常駐案件＝Standing 讀鏈結果；外部使用者＝/api/try/stats（排除本站自測錢包，見 /self-test-addresses.json）；體驗名額＝/api/try/info。

type Stats = { signatures: number; addresses: number; selfTest?: { signatures: number; addresses: number; listed: number } };
type Info = { poolLeft: number | null; poolSize: number; usedToday: number; dailyLimit: number };

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`/api/try/${path}`, { signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.ok) throw new Error(j?.error ?? `伺服器回 ${r.status}`);
  return j as T;
}

export const PROBLEM = "一個 ME ID 綁定的地址，持有人過世後，私鑰還在，但握著私鑰的人已經沒有權利動它。";

export function Hero({ standing }: { standing: View | null }) {
  const [stats, setStats] = useState<Stats | null | "fail">(null);
  const [info, setInfo] = useState<Info | null | "fail">(null);
  useEffect(() => {
    get<Stats>("stats").then(setStats, () => setStats("fail"));
    get<Info>("info").then(setInfo, () => setInfo("fail"));
  }, []);

  const missing = standing ? standing.heirs - standing.consentCount : null;
  const moved = standing ? standing.heirBalances.reduce((a, b) => a + BigInt(b), 0n) : null;
  const seats = standing
    ? standing.consented.map((ok, i) => ({ label: `繼承人 ${i + 1}`, signed: ok }))
    : [0, 1, 2].map((i) => ({ label: `繼承人 ${i + 1}`, signed: false }));

  return (
    <>
      <section className="hero" aria-labelledby="hero-q">
        <div>
          <p className="eyebrow">
            <span className="pill"><span className="dot" aria-hidden />ME 測試網上可直接操作</span>
            <span>MetaEarth BEACON 台灣站參賽作品</span>
          </p>
          <h2 id="hero-q" className="hero-q" data-testid="problem">
            一個 ME ID 綁定的地址，持有人過世後，<em>私鑰還在，但握著私鑰的人已經沒有權利動它。</em>
          </h2>
          <p className="hero-a">
            圍爐把遺產鎖成<b>全體繼承人共有</b>：每位繼承人用<b>自己的錢包</b>簽同一份分割才撥得出去。
            <b>少一人簽，一樣都不動</b>，握著舊私鑰的人也搬不走。
          </p>
          <div className="hero-cta">
            <a className="cta" href="#try" data-testid="hero-cta">用你的錢包親自試<small>約 2 分鐘，你不用準備 MEC（手續費由圍爐以 MEC 代付）</small></a>
            <a className="cta2" href="#standing">看鏈上實例 ↓</a>
          </div>
        </div>

        <div className="hero-ring">
          <SignatureRing
            seats={seats}
            label={standing ? `常駐案件：${standing.consentCount}/${standing.heirs} 位繼承人已簽，${moved} 股移動` : "常駐案件讀取中"}
            center={
              standing ? (
                <>
                  <span className="big">{standing.consentCount}/{standing.heirs}</span>
                  <span className="lbl">已簽</span>
                  <span className={`lock ${moved ? "free" : ""}`}>{moved ? `${moved.toLocaleString()} 股已撥` : "9,000 股鎖住"}</span>
                </>
              ) : (
                <span className="lbl">讀鏈中…</span>
              )
            }
          />
          <RingLegend seats={seats} />
          <p className="cap">{standing ? (standing.live ? `ME 測試網即時讀回・區塊 ${standing.block.toLocaleString()}` : "快照（目前讀不到鏈）") : "正在讀 ME 測試網…"}</p>
        </div>
      </section>

      <ul className="hero-stats" aria-label="即時數字">
        <li>
          <span className="k">常駐案件（即時讀鏈）</span>
          {standing ? (
            <span className="v" data-testid="hero-standing">
              簽名 <b>{standing.consentCount}/{standing.heirs}</b>，移動 <b>{moved!.toLocaleString()}</b> 股
              <small>{standing.live ? `區塊 ${standing.block.toLocaleString()}` : "快照（讀不到鏈）"}{missing ? `｜還差 ${missing} 人` : ""}</small>
            </span>
          ) : (
            <span className="v muted">讀鏈中…</span>
          )}
        </li>
        <li>
          <span className="k">外部使用者真簽</span>
          {stats === null && <span className="v muted">讀鏈中…</span>}
          {stats === "fail" && <span className="v muted">目前讀不到鏈，不顯示數字</span>}
          {stats && stats !== "fail" && (
            <span className="v" data-testid="hero-external">
              <b>{stats.signatures}</b> 次／<b>{stats.addresses}</b> 個錢包
              <small>照實計數，已排除本站自測{stats.selfTest ? ` ${stats.selfTest.signatures} 次` : ""}{stats.signatures === 0 ? "；你可以是第一位" : ""}</small>
            </span>
          )}
        </li>
        <li>
          <span className="k">體驗名額</span>
          {info === null && <span className="v muted">讀取中…</span>}
          {info === "fail" && <span className="v muted">目前讀不到</span>}
          {info && info !== "fail" && (
            <span className="v" data-testid="hero-pool">
              還剩 <b>{info.poolLeft ?? "?"}</b> 件
              <small>共 {info.poolSize} 件｜24 小時內已用 {info.usedToday}／{info.dailyLimit}</small>
            </span>
          )}
        </li>
      </ul>
      <p className="hero-note">股份、穩定幣、NFT 都是測試網上沒有價值的示範資產，人物與身分是模擬的，不動到任何真錢。</p>
    </>
  );
}
