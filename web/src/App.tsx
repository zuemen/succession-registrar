import { useEffect, useRef, useState } from "react";
import { Demo } from "./Demo";
import { Registrar } from "./Registrar";
import { Heir } from "./Heir";
import { Try } from "./Try";
import { Estate } from "./Estate";
import { Plan } from "./Plan";
import { TxLookup } from "./TxLookup";
import { MeIdJoin } from "./MeId";
import { Home } from "./Home";
import { How } from "./How";
import { BrandMark } from "./Visuals";
import { readLive, type DemoCase, type Live } from "./data";
import { useStanding } from "./Standing";
import { ErrorBoundary } from "./ErrorBoundary";

// 圍爐 Hearthround（舊名繼承過戶所）：Demo 主線、股務代理工作台、繼承人頁。
// 資料：ME 測試網 EVM 第 5b 輪實測紀錄（/demo-case-v5b.json；第 4、5 輪的舊檔保留不刪）；按「即時讀鏈」從測試網讀回，讀不到就退回快照並標示。
// Demo 頁最上方的常駐案件另讀 /standing.json，進頁面就自動讀鏈（見 Standing.tsx）。

type Tab = "demo" | "cases" | "how" | "estate" | "plan" | "registrar" | "heir" | "try" | "tx";
const TABS: Array<[Tab, string]> = [
  ["demo", "首頁"],
  ["try", "自己簽一次"],
  ["plan", "生前設定"],
  ["estate", "整份遺產"],
  ["cases", "股份案例（延伸）"],
  ["registrar", "股務代理工作台"],
  ["heir", "繼承人頁"],
  ["how", "原理"],
  ["tx", "交易查詢"],
];
// 頁首只留 4 個入口；其他頁收在入口底下，用頁內第二排連結切換（路由不變）
const NAV: Array<{ label: string; tabs: Tab[] }> = [
  { label: "親自試", tabs: ["try", "plan"] },
  { label: "案例", tabs: ["estate", "cases", "registrar", "heir"] },
  { label: "原理", tabs: ["how"] },
  { label: "交易查詢", tabs: ["tx"] },
];
const LABEL = Object.fromEntries(TABS) as Record<Tab, string>;

// 各分頁的頁首：標題＋一句白話
const HEAD: Partial<Record<Tab, { title: string; lead: string }>> = {
  try: { title: "自己簽一次", lead: "金庫和股份用同一套全體同意規則。這裡用示範股份讓你親手簽最後一個名：一簽，3,000 股撥進你的錢包（延伸：證券型代幣）。你不用準備 MEC，手續費由圍爐以 MEC 代付。" },
  plan: { title: "生前設定", lead: "用自己的錢包把示範資產放進金庫。在世時隨時撤回；過世後只能照全體繼承人簽的分割撥出。" },
  estate: { title: "整份遺產", lead: "ME ID 持有人過世，生前放進金庫的 MEC、穩定幣、NFT 和股份鎖在同一件案子裡。三位繼承人只簽了兩位，四種資產都沒動。" },
  cases: { title: "股份案例（延伸）", lead: "延伸場景：未上市公司股份的繼承分割。一件一直開著的股份案子、丁公司 9,000 股從過世走到分割的故事，和鏈上最近發生的事。" },
  registrar: { title: "股務代理工作台", lead: "股務代理（替公司管股東名簿的機構）從受理到撥付的每一步，和每一次被合約擋下的動作。" },
  heir: { title: "繼承人頁", lead: "選一位繼承人，看他分到多少、簽了什麼、股利去哪、為什麼有人要先託管。" },
  how: { title: "原理", lead: "為什麼要全體同意、一件案子怎麼走、怎麼接上 ME ID。" },
  tx: { title: "交易查詢", lead: "ME 測試網目前沒有公開的 EVM 區塊瀏覽器。貼上交易雜湊，直接從鏈上讀回收據與事件。" },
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
  // 常駐案件讀鏈（進站讀一次，不輪詢）：首頁共用這份結果；頁首膠囊也看它
  const standing = useStanding();
  const sv = standing.v;
  // 頁首膠囊照實：這次工作階段讀鏈成功（常駐案件或「即時讀鏈」）才寫「即時」，否則是快照
  const chainBlock = live?.ok && live.block ? live.block : sv?.live ? sv.block : null;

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
        if (cur !== next && !/^#(standing|try-sign|meid|cases\/recheck|try\/)/.test(location.hash)) scrollTo({ top: 0 });
        return next;
      });
      setTxq(txFromHash());
    };
    // #try/meid、#try/me-wallet：首頁小字連結 → 親自試頁的 ME ID 區塊／ME 錢包卡（等元素出現再捲）
    const jump = () => {
      const m = location.hash.match(/^#try\/(meid|me-wallet)$/);
      if (!m) return;
      let k = 0;
      const t = setInterval(() => {
        const el = document.getElementById(m[1]);
        if (el || ++k > 25) { clearInterval(t); el?.scrollIntoView({ block: "start" }); }
      }, 200);
    };
    const onHash = () => { on(); jump(); };
    jump();
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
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
  const group = NAV.find((g) => g.tabs.includes(tab));
  return (
    <>
      <a className="skip" href="#main">跳到主要內容</a>
      <p className="banner">ME 測試網示範・示範資產沒有價值・不是官方產品</p>
      <header className="top">
        <div className="wrap">
          <a className="brand" href="#demo" aria-label="圍爐 Hearthround 首頁">
            <BrandMark size={32} />
            <span className="name">
              <span className="zh">圍爐</span>
              <span className="en">Hearthround</span>
            </span>
          </a>
          <nav className="main" aria-label="頁面" ref={navRef}>
            {NAV.map((g) => {
              const on = g.tabs.includes(tab);
              return (
                <a key={g.label} href={`#${g.tabs[0]}`} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>{g.label}</a>
              );
            })}
          </nav>
          <span className={`status ${chainBlock ? "live" : "snap"}`} data-testid="chain-status" title={chainBlock ? "這次開頁已從 ME 測試網讀回" : "還沒讀到 ME 測試網，頁面數字是實測快照"}>
            <i aria-hidden />
            {chainBlock ? <>ME 測試網・即時<span className="blk">・區塊 {chainBlock.toLocaleString()}</span></> : "ME 測試網・快照"}
          </span>
        </div>
      </header>

      <main className="wrap" id="main">
        {head && (
          <div className="page-head">
            {group && group.tabs.length > 1 && (
              <nav className="subnav" aria-label={group.label}>
                {group.tabs.map((k) => (
                  <a key={k} href={`#${k}`} className={tab === k ? "on" : undefined} aria-current={tab === k ? "page" : undefined}>{LABEL[k]}</a>
                ))}
              </nav>
            )}
            <h1>{head.title}</h1>
            <p className="lead">{head.lead}</p>
          </div>
        )}
        <ErrorBoundary key={tab} where={tab}>
        {["registrar", "heir"].includes(tab) && <LiveBar d={d} live={live} busy={busy} onRead={goLive} />}
        {err && <p className="err" role="alert">讀不到示範資料：{err}。請重新整理；若持續發生，可能是網站正在更新。</p>}
        {!d && !err && ["cases", "registrar", "heir"].includes(tab) && <div aria-busy="true"><span className="skel" /><span className="skel" style={{ width: "70%" }} /></div>}
        {tab === "demo" && <Home st={standing} />}
        {d && tab === "cases" && <Demo d={d} liveBar={<LiveBar d={d} live={live} busy={busy} onRead={goLive} />} />}
        {tab === "how" && <How d={d} />}
        {d && tab === "registrar" && <Registrar d={d} live={live} />}
        {d && tab === "heir" && <Heir d={d} live={live} />}
        {tab === "try" && <Try />}
        {tab === "try" && <MeIdJoin />}
        {tab === "estate" && <Estate />}
        {tab === "plan" && <Plan />}
        {tab === "tx" && <TxLookup hash={txq} />}
        </ErrorBoundary>
      </main>

      <footer className="wrap">
        <div className="foot">
          <p data-testid="foot-note">ME 測試網上的示範，不是正式申報或過戶。示範人物、戶政、國稅局、法院是模擬；「用你的 ME ID 參加」與丙公司案讀的是 ME 鏈上真實的 ME ID（只做唯讀查詢）。不是 MetaEarth 官方產品。</p>
          <p>圍爐 Hearthround・MetaEarth BEACON 台灣站參賽作品・舊名繼承過戶所</p>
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
