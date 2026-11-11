import { useState } from "react";

// 生前指定（v2）：本人生前在 ME 上登記傳承計畫並授權合約代轉。這裡保留「用 ME ID 查身分與子帳戶」的唯讀查詢。
type DidInfo = { did: string; address: string; status: string; kycLevel: string; sub_account: string };

export function Lifetime() {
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
    <section>
      <article>
        <h2>有生前計畫的人走這條路</h2>
        <p>本人生前用 ME ID 登記傳承計畫、授權合約代轉（不託管、隨時可撤）；過世後經死亡證明、見證與時間鎖，合約把 MEC 分給已允受的家人。這條路已在 ME 測試網跑完一輪（登記與授權、見證、分配）。</p>
        <p>沒有生前計畫、而遺產是證券型代幣時，走「股務代理工作台」的繼承過戶。</p>
      </article>
      <article>
        <h3>用 ME ID 查身分與子帳戶（測試網，唯讀）</h3>
        <div className="row">
          <input value={did} onChange={(e) => setDid(e.target.value)} placeholder="ME ID 號碼（測試網）" inputMode="numeric" />
          <button onClick={scan} disabled={!did.trim()}>查詢</button>
        </div>
        {err && <p className="err">{err}</p>}
        {info && (
          <table>
            <tbody>
              <tr><th>主位址</th><td>{info.address}</td></tr>
              <tr><th>子帳戶</th><td>{info.sub_account || "沒有"}</td></tr>
              <tr><th>驗證等級</th><td>{info.kycLevel}</td></tr>
            </tbody>
          </table>
        )}
      </article>
    </section>
  );
}
