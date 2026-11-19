// 「用你自己的 ME 錢包簽」——ME 原生路線（heir-consent CosmWasm）。2026-11-17 起由 WalletChoice 的「ME 錢包」卡展開。
// 照實顯示：先 GET ?status=1 問體驗服務有沒有設定測試網金鑰；沒設定（或正式站尚未部署這個端點）就顯示
//   「體驗服務尚未開放（本機與測試網已實測）」並停用開案鈕，不假裝可用。
// 用法：<MeWallet />（打同源 /api/try/me-consent，由 Pages Functions 轉送 Vercel；正式站 CSP 是 connect-src 'self'，
//   所以不要把 apiBase 設成 Vercel 網址——瀏覽器會擋。apiBase 只留給本機測試。）
// 流程：偵測 window.meWallet → 連線取得 me1 位址 → 伺服器開一件體驗案件（另兩位模擬繼承人先同意，2/3）
//      → 你在錢包視窗簽最後一票（ContractExecution）→ 合約當場照比例撥付 → 顯示交易雜湊與 3/3。
import { useEffect, useState } from "react";
import {
  ME_CONSENT, ME_WALLET_STORE_URL, MeWalletError, explainMeError, meConnect, meSignConsent, meTxRestUrl, waitForMeWallet, type MeWalletApi,
} from "./meWalletLib.ts";

type Heir = { address: string; shareBps: number; consented: boolean; height: number | null };
type CaseView = { caseId: string; status: string; planHash: string; planPreimage: string; consentCount: number; needed: number; heirs: Heir[]; escrow: { denom: string; amount: string }[] };

/** heir-consent v0.2（code 24）鏈上拒絕實例：門檻 2、簽名人沒有 ME ID → 合約當場拒絕。全站只在這裡定義（原理頁也引用）。 */
export const KYC_REJECT_TX = "0BC761E92341B3501AFD024530B8D0F2714052D4EAE0C7F13F4CD8302B1865E0";

/** v0.2 KYC 門檻說明：MeWallet 卡內、以及沒偵測到 ME 錢包擴充時（WalletChoice 的附註下）都顯示 */
export function MeKycNote() {
  return (
    <p className="muted" data-testid="me-kyc-note">
      合約 v0.2 可以在開案時設 ME ID 的 KYC 門檻，同意時當場查簽名人自己的 ME ID，不夠就拒絕（鏈上拒絕實例：
      <a href={meTxRestUrl(KYC_REJECT_TX)} target="_blank" rel="noreferrer">{KYC_REJECT_TX.slice(0, 8)}…</a>，門檻 2、簽名人沒有 ME ID）。
      這裡的體驗案件門檻設 0：另兩位是模擬繼承人，沒有 ME ID，設了門檻體驗就走不完。
    </p>
  );
}

const shortAddr = (a: string) => (a.length > 18 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a);
const mec = (umec: string | number) => (Number(umec) / 1e8).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");

export function MeWallet({ apiBase = "", contract = ME_CONSENT.contract }: { apiBase?: string; contract?: string }) {
  const [api, setApi] = useState<MeWalletApi | null>(null);
  const [detecting, setDetecting] = useState(true);
  const [address, setAddress] = useState("");
  const [cs, setCs] = useState<CaseView | null>(null);
  const [tx, setTx] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [service, setService] = useState<"checking" | "open" | "closed">("checking");

  useEffect(() => {
    let alive = true;
    waitForMeWallet(1500).then((w) => {
      if (!alive) return;
      setApi(w);
      setDetecting(false);
      w?.on?.("accountsChanged", (list) => setAddress((cur) => (list.includes(cur) ? cur : list[0] ?? "")));
    });
    return () => {
      alive = false;
    };
  }, []);

  const endpoint = `${apiBase.replace(/\/$/, "")}/api/try/me-consent`;
  useEffect(() => {
    let alive = true;
    fetch(`${endpoint}?status=1`, { signal: AbortSignal.timeout(15_000) })
      .then((r) => r.json())
      .then((j) => alive && setService(j?.ok && j.configured ? "open" : "closed"))
      .catch(() => alive && setService("closed"));
    return () => {
      alive = false;
    };
  }, [endpoint]);
  const closedNote = (
    <p className="hint" role="status">
      體驗服務尚未開放（本機與測試網已實測）：正式站還沒設定 ME 測試網的體驗金鑰，所以現在不能從這裡開案。合約與流程的測試網紀錄見 GitHub 的 docs/ME錢包簽署_CosmWasm.md。
    </p>
  );
  const openNote = (
    <p className="hint sure" role="status" data-testid="me-service-open">
      體驗服務已開放（ME 測試網）：連上 Meta Earth Wallet 後可以開一件體驗案件，你簽完第三份同意，合約當場撥 MEC。
    </p>
  );
  // 11/19 起體驗用 heir-consent v0.2（code 24）：門檻是整件案件一個值；體驗案件的兩位模擬繼承人沒有 ME ID，所以這裡開案門檻設 0
  const kycNote = <MeKycNote />;
  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label);
    setErr("");
    try {
      await f();
    } catch (e) {
      setErr(e instanceof MeWalletError ? e.message : String((e as Error)?.message ?? e));
    } finally {
      setBusy("");
    }
  };

  const connect = () => run("等你在錢包視窗按確認…", async () => {
    if (!api) throw new MeWalletError("NO_WALLET", explainMeError("NO_WALLET"));
    const list = await meConnect(api);
    setAddress(list[0]);
  });

  const openCase = () => run("建立體驗案件中（約 20–30 秒：開案、另兩位繼承人先簽）…", async () => {
    const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }), signal: AbortSignal.timeout(90_000) }).catch((e) => {
      // 11/18：加逾時，網路斷或伺服器卡住時不會一直轉圈
      throw new Error(e?.name === "TimeoutError" ? "體驗服務 90 秒沒有回應，請稍後再按一次（會接續同一件）。" : "連不上體驗服務，請稍後再試。");
    });
    const j = await r.json().catch(() => ({}));
    if (j.code === "NOT_CONFIGURED" || j.code === "NOT_FOUND" || r.status === 404) {
      setService("closed");
      return;
    }
    if (!j.ok) throw new Error(j.error || `體驗服務錯誤（HTTP ${r.status}）`);
    setCs(j.case);
    setTx("");
  });

  const refresh = async (caseId: string) => {
    const r = await fetch(`${endpoint}?case=${encodeURIComponent(caseId)}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (j?.ok) setCs(j.case);
  };

  const sign = () => run("等你在錢包視窗確認簽署…", async () => {
    if (!api || !cs) return;
    const h = await meSignConsent(api, { address, caseId: cs.caseId, planHash: cs.planHash, contract });
    setTx(h);
    // 區塊約數秒：稍等再讀回案件
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      await refresh(cs.caseId);
    }
  });

  if (detecting) return <section className="mewallet"><p>正在偵測 Meta Earth Wallet…</p></section>;

  if (!api)
    return (
      <section className="mewallet">
        <h3>用你自己的 ME 錢包簽</h3>
        <p>這一步要用 Meta Earth 官方的瀏覽器錢包「Meta Earth Wallet」（Chrome 擴充，桌機）。這個瀏覽器還沒有安裝。</p>
        <ol>
          <li>
            到 Chrome 線上應用程式商店安裝：{" "}
            <a href={ME_WALLET_STORE_URL} target="_blank" rel="noreferrer">Meta Earth Wallet</a>
          </li>
          <li>建立或匯入錢包，並在錢包設定把網路切到 <b>Testnet（{ME_CONSENT.chainId}）</b>。</li>
          <li>回到這一頁重新整理。手續費不用自己準備：錢包餘額不夠時，體驗服務會先補一點測試幣。</li>
        </ol>
        {service === "closed" && closedNote}
        {service === "open" && openNote}
        {kycNote}
        <p className="muted">說明：ME Pass App 與這個擴充不支援 MetaMask 那套（EIP-1193／EIP-712／WalletConnect），所以這條路線用 ME 原生的 CosmWasm 合約；你簽的是一筆 ME 鏈上交易，不是鏈下簽名。</p>
      </section>
    );

  const mine = cs?.heirs.find((h) => h.address === address);
  return (
    <section className="mewallet">
      <h3>用你自己的 ME 錢包簽</h3>
      <p className="muted">合約 <code title={contract}>{shortAddr(contract)}</code>（ME 測試網 {ME_CONSENT.chainId}，code id {ME_CONSENT.codeId}）。誰同意＝交易簽名人，別人無法替你簽。</p>
      {kycNote}

      {!address ? (
        <button onClick={connect} disabled={!!busy}>連線 Meta Earth Wallet</button>
      ) : (
        <p>已連線：<code title={address}>{shortAddr(address)}</code></p>
      )}

      {service === "closed" && closedNote}
      {service === "open" && !cs && openNote}
      {address && !cs && service !== "closed" && (
        <button onClick={openCase} disabled={!!busy || service !== "open"}>
          {service === "checking" ? "確認體驗服務中…" : "開一件體驗案件（你是第三位繼承人）"}
        </button>
      )}

      {cs && (
        <div className="mewallet-case">
          <p>
            案件 <code>{cs.caseId}</code>：已同意 <b>{cs.consentCount}／{cs.needed}</b>
            {cs.status === "released" ? "（全體同意，已撥付）" : "（少一人，一樣都不動）"}
          </p>
          <ul>
            {cs.heirs.map((h) => (
              <li key={h.address}>
                {h.consented ? "✔ 已同意" : "… 等待中"}　<code title={h.address}>{shortAddr(h.address)}</code>
                {h.address === address ? "（你）" : "（模擬繼承人）"}　應得 {(h.shareBps / 100).toFixed(2)}%
                {cs.escrow[0] ? `＝${mec(String((BigInt(cs.escrow[0].amount) * BigInt(h.shareBps)) / 10000n))} MEC` : ""}
              </li>
            ))}
          </ul>
          <p className="muted">
            你要簽的分割方案雜湊：<code title={cs.planPreimage}>{cs.planHash.slice(0, 16)}…</code>（滑過看原文，可自行 sha256 重算）
          </p>
          {cs.status === "open" && mine && !mine.consented && (
            <button onClick={sign} disabled={!!busy}>用 Meta Earth Wallet 簽「同意」</button>
          )}
        </div>
      )}

      {tx && (
        <p>
          交易雜湊：<code>{tx}</code>{" "}
          <a href={meTxRestUrl(tx)} target="_blank" rel="noreferrer">鏈上原始紀錄</a>
        </p>
      )}
      {busy && <p role="status">{busy}</p>}
      {err && <p role="alert" className="error">{err}</p>}
    </section>
  );
}

export default MeWallet;
