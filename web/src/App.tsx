import { useEffect, useRef, useState } from "react";
import { Demo } from "./Demo";
import { Registrar } from "./Registrar";
import { Heir } from "./Heir";
import { Try } from "./Try";
import { Estate } from "./Estate";
import { Plan } from "./Plan";
import { TxLookup } from "./TxLookup";
import { MeIdJoin } from "./MeId";
import { BrandMark } from "./Visuals";
import { readLive, revertKinds, type DemoCase, type Live } from "./data";

// 圍爐 Hearthround（舊名繼承過戶所）：Demo 主線、股務代理工作台、繼承人頁。
// 資料：ME 測試網 EVM 第 5b 輪實測紀錄（/demo-case-v5b.json；第 4、5 輪的舊檔保留不刪）；按「即時讀鏈」從測試網讀回，讀不到就退回快照並標示。
// Demo 頁最上方的常駐案件另讀 /standing.json，進頁面就自動讀鏈（見 Standing.tsx）。

type Tab = "demo" | "estate" | "plan" | "registrar" | "heir" | "try" | "tx";
const TABS: Array<[Tab, string]> = [
  ["demo", "首頁"],
  ["try", "自己簽一次"],
  ["plan", "生前設定"],
  ["estate", "整份遺產"],
  ["registrar", "股務代理工作台"],
  ["heir", "繼承人頁"],
  ["tx", "交易查詢"],
];
// 導覽分組：首頁｜親自試｜看案例｜工具（「自己簽一次」另外做成右邊的主按鈕）
const GROUPS: Array<{ label?: string; tabs: Tab[] }> = [
  { tabs: ["demo"] },
  { label: "親自試", tabs: ["plan"] },
  { label: "看案例", tabs: ["estate", "registrar", "heir"] },
  { label: "工具", tabs: ["tx"] },
];
const LABEL = Object.fromEntries(TABS) as Record<Tab, string>;

// 各分頁的頁首：分組、標題、一句白話
const HEAD: Partial<Record<Tab, { crumb: string; title: string; lead: string }>> = {
  try: { crumb: "親自試 · 約 2 分鐘", title: "自己簽一次", lead: "你當第 3 位繼承人。前兩位已經簽了，你一簽，9,000 股就在 ME 測試網上真的分成三份，3,000 股進你的錢包。不用 MEC。" },
  plan: { crumb: "親自試 · 生前", title: "生前設定", lead: "用你自己的錢包立一份遺產計畫：把示範資產放進金庫，在世時隨時撤回；過世後只能照全體繼承人簽的分割撥出。" },
  estate: { crumb: "看案例 · 常駐在鏈上", title: "整份遺產", lead: "股份、MEC、穩定幣、NFT 鎖在同一件案子裡。三位繼承人只簽了兩位，所以四種資產一樣都沒動。" },
  registrar: { crumb: "看案例 · 給股務代理", title: "股務代理工作台", lead: "股務代理（替公司管股東名簿的機構）從受理到撥付的每一步，和每一次被合約擋下的違規動作。" },
  heir: { crumb: "看案例 · 給繼承人", title: "繼承人頁", lead: "選一位繼承人，看他分到多少、簽了什麼、股利去哪、為什麼有人要先託管。" },
  tx: { crumb: "工具", title: "交易查詢", lead: "ME 測試網目前沒有公開的 EVM 區塊瀏覽器。貼上交易雜湊，直接從鏈上讀回收據與事件。" },
};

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
      const next = tabFromHash();
      setTab((cur) => {
        if (cur !== next && !/^#(standing|try-sign|meid)/.test(location.hash)) scrollTo({ top: 0 });
        return next;
      });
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

  const head = HEAD[tab];
  return (
    <>
      <a className="skip" href="#main">跳到主要內容</a>
      <header className="top">
        <div className="wrap">
          <a className="brand" href="#demo" aria-label="圍爐 Hearthround 首頁">
            <BrandMark size={40} />
            <span className="name">
              <span className="zh">圍爐</span>
              <span className="en">Hearthround</span>
            </span>
          </a>
          <nav className="main" aria-label="頁面" ref={navRef}>
            {GROUPS.map((g, gi) => (
              <span className="grp" key={gi}>
                {g.label && <span className="gl">{g.label}</span>}
                {g.tabs.map((k) => (
                  <a key={k} href={`#${k}`} className={tab === k ? "on" : undefined} aria-current={tab === k ? "page" : undefined}>{LABEL[k]}</a>
                ))}
              </span>
            ))}
          </nav>
          <a href="#try" className={`gobtn${tab === "try" ? " on" : ""}`} aria-current={tab === "try" ? "page" : undefined}>{LABEL.try}</a>
        </div>
      </header>

      <main className="wrap" id="main">
        {head && (
          <div className="page-head">
            <p className="crumb">{head.crumb}</p>
            <h2>{head.title}</h2>
            <p className="lead">{head.lead}</p>
          </div>
        )}
        {["registrar", "heir"].includes(tab) && <LiveBar d={d} live={live} busy={busy} onRead={goLive} />}
        {err && <p className="err" role="alert">讀不到示範資料：{err}。請重新整理；若持續發生，可能是網站正在更新。</p>}
        {!d && !err && ["demo", "registrar", "heir"].includes(tab) && <div aria-busy="true"><span className="skel" /><span className="skel" style={{ width: "70%" }} /></div>}
        {d && tab === "demo" && <Demo d={d} liveBar={<LiveBar d={d} live={live} busy={busy} onRead={goLive} />} />}
        {d && tab === "registrar" && <Registrar d={d} live={live} />}
        {d && tab === "heir" && <Heir d={d} live={live} />}
        {tab === "try" && <Try />}
        {tab === "try" && <MeIdJoin />}
        {tab === "estate" && <Estate />}
        {tab === "plan" && <Plan />}
        {tab === "tx" && <TxLookup hash={txq} />}
      </main>

      <footer className="wrap">
        <div className="foot">
          <div className="fbrand">
            <BrandMark size={32} />
            <p><b>圍爐 Hearthround</b>MetaEarth BEACON 台灣站參賽作品。舊名：繼承過戶所 Succession Registrar（網址沿用舊名）。</p>
          </div>
          <div>
            <p>
              這是 ME 測試網上的示範，不是正式申報或過戶。示範人物、戶政、國稅局、法院都是模擬；丙公司案的 ME ID 除了隊員那一格（真人，只做唯讀查詢、不顯示號碼）以外，都是測試網上既有的測試帳號，不是真人。
              鏈上的股東名簿是同步用的副本，法定名簿仍是公司或股務代理的名簿；本作品不代表主管機關已認可，也不是 MetaEarth 官方產品。
            </p>
            {d && (
              <p>
                實測時間 {new Date(d.stats.finishedAt).toLocaleString("zh-TW", { hour12: false })}（台灣時間）｜ME 測試網 EVM（鏈編號 {d.chainId}）區塊 {d.stats.fromBlock.toLocaleString()}～{d.stats.toBlock.toLocaleString()}｜{d.stats.tx} 筆交易成功、{d.stats.simulated} 項違規動作（{revertKinds(d)} 種錯誤）被合約擋下
              </p>
            )}
          </div>
        </div>
      </footer>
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
