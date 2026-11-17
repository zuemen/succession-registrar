import { useCallback, useEffect, useState } from "react";
import { rpc, short } from "./data";
import { TxLink } from "./TxLink";
import { actorOf, blockTimes, describe, isOurs, readFeed, type EstateData, type Ev } from "./estateLib";
import { useEstateData } from "./Estate";

// 鏈上即時動態（W-F）：首頁一區，讀過戶模組＋整份遺產金庫最近的事件（簽名、分割、撥付、領回、生前設定、存入…），列最新 10 筆。
// 一次 eth_getLogs 查一段範圍（最多 20,000 塊），不逐塊；只對要顯示的區塊讀時間。
// 「外部錢包」＝事件裡的錢包（簽名人、設定者、存入者、領回錢包；沒有就用交易送件人）不在我們自己的位址清單（伺服器拋棄鑰、deployer、模擬角色），
// 也不在本站自測錢包清單（/self-test-addresses.json：我們端到端測試用的拋棄式錢包，標「本站測試」灰色，不算外部）。

/** 本站自測錢包清單；讀不到就回 null（這時不標任何「外部錢包」，寧可少標也不誤標） */
export async function loadSelfTest(): Promise<Set<string> | null> {
  try {
    const r = await fetch("/self-test-addresses.json", { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    const j = (await r.json()) as { addresses: { address: string }[] };
    return new Set(j.addresses.map((x) => x.address.toLowerCase()));
  } catch {
    return null;
  }
}

const fmtTime = (ms: number) => (ms ? new Date(ms).toLocaleString("zh-TW", { hour12: false }) : "");

export function Feed() {
  const { d, err } = useEstateData();
  const [rows, setRows] = useState<{ block: number; events: Ev[]; times: Record<number, number>; at: string } | null>(null);
  const [fail, setFail] = useState("");
  const [busy, setBusy] = useState(false);
  const [self, setSelf] = useState<Set<string> | null | undefined>(undefined);
  useEffect(() => {
    void loadSelfTest().then(setSelf);
  }, []);

  const load = useCallback(async (data: EstateData) => {
    setBusy(true);
    setFail("");
    try {
      const f = await readFeed(rpc, data, 10);
      const times = await blockTimes(rpc, f.events.map((e) => e.block)).catch(() => ({}));
      setRows({ block: f.block, events: f.events, times, at: new Date().toISOString() });
    } catch (e) {
      setFail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (d) void load(d);
  }, [d, load]);

  if (err) return null;
  return (
    <section className="card feed" data-testid="feed" aria-label="鏈上即時動態">
      <div className="feedhead">
        <h3>鏈上即時動態</h3>
        <button onClick={() => d && load(d)} disabled={!d || busy}>{busy ? "讀取中…" : "重讀"}</button>
      </div>
      <p className="hint">
        過戶模組與整份遺產金庫最近 10 筆事件，剛剛從 ME 測試網讀回{rows ? `（到區塊 ${rows.block.toLocaleString()}）` : ""}。
      </p>
      <details className="fine">
        <summary>標籤怎麼判斷</summary>
        <p>
        標 <span className="ext">外部錢包</span> 的是我們伺服器、部署者與本站自測錢包以外的錢包做的（例如評審在「自己簽一次」簽的名）；
        標 <span className="selftest">本站測試</span> 的是我們自己端到端測試用的拋棄式錢包，不算外部使用者
        {self ? `（已排除本站自測 ${self.size} 個位址，清單見 /self-test-addresses.json）` : self === null ? "（自測清單讀不到，這次不標外部錢包）" : ""}。
        </p>
      </details>
      {!rows && !fail && <p className="muted">讀取中…</p>}
      {fail && <p className="warn">讀不到測試網（{fail}），這一區不顯示舊資料。</p>}
      {rows && d && (
        <ol className="feedlist" data-testid="feed-list">
          {rows.events.map((e) => {
            const who = actorOf(e);
            const mine = !!who && !!self && self.has(who.toLowerCase());
            const ext = !!who && !!self && !mine && !isOurs(d, who);
            return (
              <li key={`${e.tx}-${e.logIndex}`} className={ext ? "is-ext" : ""}>
                <span className="when">區塊 {e.block.toLocaleString()}<small>{fmtTime(rows.times[e.block])}</small></span>
                <span className="what">
                  {describe(e, d)}
                  {ext && <span className="ext">外部錢包 {short(who, 6)}</span>}
                  {mine && <span className="selftest">本站測試 {short(who, 6)}</span>}
                </span>
                <TxLink h={e.tx} n={8} />
              </li>
            );
          })}
          {!rows.events.length && <li className="muted">這段區塊沒有事件。</li>}
        </ol>
      )}
    </section>
  );
}
