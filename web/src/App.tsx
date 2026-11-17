import { useEffect, useRef, useState } from "react";
import { Demo } from "./Demo";
import { Registrar } from "./Registrar";
import { Heir } from "./Heir";
import { Try } from "./Try";
import { Estate } from "./Estate";
import { Plan } from "./Plan";
import { TxLookup } from "./TxLookup";
import { MeIdJoin } from "./MeId";
import { readLive, revertKinds, type DemoCase, type Live } from "./data";

// 圍爐 Hearthround（舊名繼承過戶所）：Demo 主線、股務代理工作台、繼承人頁。
// 資料：ME 測試網 EVM 第 5b 輪實測紀錄（/demo-case-v5b.json；第 4、5 輪的舊檔保留不刪）；按「即時讀鏈」從測試網讀回，讀不到就退回快照並標示。
// Demo 頁最上方的常駐案件另讀 /standing.json，進頁面就自動讀鏈（見 Standing.tsx）。

type Tab = "demo" | "estate" | "plan" | "registrar" | "heir" | "try" | "tx";
const TABS: Array<[Tab, string]> = [
  ["demo", "一分鐘看懂"],
  ["estate", "整份遺產"],
  ["plan", "生前設定（自己的錢包）"],
  ["registrar", "股務代理工作台"],
  ["heir", "繼承人頁"],
  ["try", "▶ 自己簽一次（真交易）"],
  ["tx", "交易查詢"],
];

// #tx/<雜湊> → 交易查詢頁並帶入雜湊
function tabFromHash(): Tab {
  const h = location.hash.replace("#", "").split("/")[0];
  return (TABS.find(([k]) => k === h)?.[0] ?? "demo") as Tab;
}
const txFromHash = () => location.hash.match(/^#tx\/(0x[0-9a-fA-F]+)/)?.[1] ?? "";

export default function App() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [txq, setTxq] = useState(txFromHash);
  const [d, setD] = useState<DemoCase | null>(null);
  const [err, setErr] = useState("");
  const [live, setLive] = useState<Live | null>(null);
  const [busy, setBusy] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  // 手機導覽列是單列左右滑：切頁時把目前這頁的膠囊捲到中間（只捲導覽列，不捲頁面）
  useEffect(() => {
    const nav = navRef.current;
    const a = nav?.querySelector<HTMLElement>("a.on");
    if (nav && a && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = a.offsetLeft - nav.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2;
  }, [tab]);

  useEffect(() => {
    fetch("/demo-case-v5b.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`讀不到實測資料（${r.status}）`))))
      .then(setD)
      .catch((e) => setErr(String(e.message ?? e)));
    const on = () => {
      setTab(tabFromHash());
      setTxq(txFromHash());
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  async function goLive() {
    if (!d) return;
    setBusy(true);
    try {
      setLive(await readLive(d));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="top">
        <div className="wrap">
          <div className="brand">
            <span className="mark" aria-hidden>爐</span>
            <div>
              <h1>圍爐 Hearthround</h1>
              <p className="sub">ME ID 持有人過世後，鏈上遺產要全體繼承人簽同一份分割才動得了</p>
            </div>
          </div>
          <nav aria-label="頁面" ref={navRef}>
            {TABS.map(([k, label]) => (
              <a key={k} href={`#${k}`} className={[tab === k ? "on" : "", k === "try" ? "go" : ""].join(" ").trim() || undefined} aria-current={tab === k ? "page" : undefined}>
                {label}
              </a>
            ))}
          </nav>
        </div>
      </header>

      <div className="wrap">
        {["registrar", "heir"].includes(tab) && <LiveBar d={d} live={live} busy={busy} onRead={goLive} />}
        {err && <p className="err">{err}</p>}
        {d && tab === "demo" && <Demo d={d} liveBar={<LiveBar d={d} live={live} busy={busy} onRead={goLive} />} />}
        {d && tab === "registrar" && <Registrar d={d} live={live} />}
        {d && tab === "heir" && <Heir d={d} live={live} />}
        {tab === "try" && <Try />}
        {tab === "try" && <MeIdJoin />}
        {tab === "estate" && <Estate />}
        {tab === "plan" && <Plan />}
        {tab === "tx" && <TxLookup hash={txq} />}

        <footer className="foot">
          <p>
            這是 ME 測試網上的示範，不是正式申報或過戶。示範人物、戶政、國稅局、法院都是模擬；丙公司案的 ME ID 除了隊員那一格（真人，只做唯讀查詢、不顯示號碼）以外，都是測試網上既有的測試帳號，不是真人。
            鏈上的股東名簿是同步用的副本，法定名簿仍是公司或股務代理的名簿；本作品不代表主管機關已認可。
            舊名：繼承過戶所 Succession Registrar（網址沿用舊名）。
          </p>
          {d && (
            <p>
              實測時間 {new Date(d.stats.finishedAt).toLocaleString("zh-TW", { hour12: false })}（台灣時間）｜ME 測試網 EVM（鏈編號 {d.chainId}）區塊 {d.stats.fromBlock.toLocaleString()}～{d.stats.toBlock.toLocaleString()}｜{d.stats.tx} 筆交易成功、{d.stats.simulated} 項違規動作（{revertKinds(d)} 種錯誤）被合約擋下
            </p>
          )}
        </footer>
      </div>
    </>
  );
}

function LiveBar({ d, live, busy, onRead }: { d: DemoCase | null; live: Live | null; busy: boolean; onRead: () => void }) {
  let state: "snap" | "ok" | "part" | "fail" = "snap";
  if (live) state = live.ok ? "ok" : live.chainId ? "part" : "fail";
  return (
    <div className={`livebar ${state}`} role="status">
      <span className="dot" aria-hidden />
      <span className="msg">
        {state === "snap" && "這一段顯示 11/12 在 ME 測試網上的實測紀錄（快照）。按右邊按鈕，可直接從 ME 測試網讀回這些交易、持股與 ME ID 資料。"}
        {state === "ok" && `已從 ME 測試網即時讀回（目前區塊 ${live!.block?.toLocaleString()}，${new Date(live!.at).toLocaleTimeString("zh-TW", { hour12: false })}）。標「鏈上讀回」的數字是剛剛查到的。`}
        {state === "part" && `部分讀回（區塊 ${live!.block?.toLocaleString()}）：${live!.error}。`}
        {state === "fail" && `讀鏈失敗（${live!.error}），以下仍是測試網實測快照。`}
      </span>
      <button onClick={onRead} disabled={!d || busy}>{busy ? "讀取中…" : live ? "再讀一次" : "即時讀鏈"}</button>
    </div>
  );
}
