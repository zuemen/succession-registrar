import { useEffect, useState } from "react";
import { Registrar } from "./Registrar";
import { Heir } from "./Heir";
import { Lifetime } from "./Lifetime";

// 繼承過戶所：股務代理工作台、繼承人頁、生前指定（v2）。
// 資料來源：ME 測試網 EVM 的實測紀錄（/demo-case.json），可按「重新讀取鏈上餘額」直接查測試網。

export type Step = { step: string; ok: boolean; tx?: string; simulated?: boolean; reverted?: string };
export type PreviewRow = { heir: string; amount: string; to: string; why: string };
export type DemoCase = {
  note: string;
  generatedAt: string;
  chainId: number;
  contracts: Record<string, string>;
  addresses: Record<string, string>;
  vc: Record<string, string>;
  cases: { A: string; B: string };
  balances: Record<"tokenA" | "tokenB", Record<string, string | boolean>>;
  escrowLeft: Record<"tokenA" | "tokenB", Record<string, string>>;
  preview: { A: PreviewRow[]; B: PreviewRow[] };
  lamps: string[];
  timeline: { A: Step[]; B: Step[] };
  registerChanges: Array<{ tx: string; caseId: string; token: string; from: string; to: string; amount: string; heirDid: string; reason: number }>;
  credentialUses: Array<{ tx: string; vcHash: string; caseId: string; token: string; registrar: string }>;
};

type Tab = "registrar" | "heir" | "lifetime";

export default function App() {
  const [tab, setTab] = useState<Tab>("registrar");
  const [data, setData] = useState<DemoCase | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    fetch("/demo-case.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`讀不到實測資料（${r.status}）`))))
      .then(setData)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  return (
    <main>
      <header>
        <h1>繼承過戶所</h1>
        <p className="lead">股務代理辦繼承過戶：繼承人出示一包可驗證憑證，各家股務代理在鏈上用同一套規則驗證、依分配同意書拆分過戶，不合格者份額先託管，股東名簿即時更新。</p>
        <nav>
          <button className={tab === "registrar" ? "on" : ""} onClick={() => setTab("registrar")}>股務代理工作台</button>
          <button className={tab === "heir" ? "on" : ""} onClick={() => setTab("heir")}>繼承人頁</button>
          <button className={tab === "lifetime" ? "on" : ""} onClick={() => setTab("lifetime")}>生前指定（另一條路）</button>
        </nav>
      </header>
      {err && <p className="err">{err}</p>}
      {tab === "registrar" && data && <Registrar d={data} />}
      {tab === "heir" && data && <Heir d={data} />}
      {tab === "lifetime" && <Lifetime />}
      <footer className="note">
        ME 測試網示範：人物、憑證發行機構（戶政、國稅局、公證人）、KYC 等級都是模擬；不是正式申報或過戶，也不代表主管機關已認可。
        {data && <> 紀錄產生時間：{new Date(data.generatedAt).toLocaleString("zh-TW", { hour12: false })}（台灣時間）。</>}
      </footer>
    </main>
  );
}

export const short = (h?: string) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : "");
export const TOKEN_NAME: Record<"A" | "B", string> = { A: "甲公司普通股（股務代理 A）", B: "乙公司特別股，限專業投資人（股務代理 B）" };
export const PEOPLE: Record<string, string> = { deceased: "被繼承人（父）", spouse: "配偶（母）", child1: "長子", child2: "次子", escrow: "託管（股務代理）" };

/** 直接查測試網：balanceOf(address)。開發時走代理 /evm，避免瀏覽器混合內容。 */
export async function readBalance(token: string, holder: string): Promise<string> {
  const data = "0x70a08231" + holder.replace(/^0x/, "").toLowerCase().padStart(64, "0");
  const r = await fetch("/evm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: token, data }, "latest"] }),
  });
  const j = await r.json();
  if (!j.result) throw new Error(j.error?.message ?? "查詢失敗");
  return BigInt(j.result).toString();
}
