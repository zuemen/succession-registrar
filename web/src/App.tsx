import { useState } from "react";

// 起手骨架：輸入死者 ME ID 號碼 → 讀測試網 didInfo（L1 第一步）。免錢包；簽署頁之後再加。
type DidInfo = { did: string; address: string; status: string; kycLevel: string; sub_account: string };

export default function App() {
  const [did, setDid] = useState("");
  const [info, setInfo] = useState<DidInfo | null>(null);
  const [err, setErr] = useState("");

  async function scan() {
    setErr("");
    setInfo(null);
    try {
      const r = await fetch(`/me/metaearth/did/didInfo?did=${encodeURIComponent(did.trim())}`);
      if (!r.ok) throw new Error(`查不到（${r.status}）`);
      setInfo((await r.json()).info);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  return (
    <main>
      <h1>身後清點</h1>
      <p className="lead">輸入家人的 ME ID 號碼，清點他在鏈上的資產。每一筆都標證據強度，不需要助記詞。</p>
      <div className="row">
        <input value={did} onChange={(e) => setDid(e.target.value)} placeholder="ME ID 號碼（測試網）" inputMode="numeric" />
        <button onClick={scan} disabled={!did.trim()}>開始清點</button>
      </div>
      {err && <p className="err">{err}</p>}
      {info && (
        <table>
          <tbody>
            <tr><th>主位址</th><td>{info.address}</td><td className="sure">確定</td></tr>
            <tr><th>子帳戶</th><td>{info.sub_account || "沒有"}</td><td className="sure">確定</td></tr>
            <tr><th>驗證等級</th><td>{info.kycLevel}</td><td /></tr>
          </tbody>
        </table>
      )}
      <p className="note">這是測試網示範，資料為模擬；遺產稅與清冊只出草稿，不代替正式申報。</p>
    </main>
  );
}
