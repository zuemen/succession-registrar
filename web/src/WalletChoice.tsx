import { useEffect, useState } from "react";
import { ME_WALLET, makeBurner, type Detected } from "./wallet";
import { MeKycNote, MeWallet } from "./MeWallet";
import { ME_WALLET_STORE_URL } from "./meWalletLib.ts";

// 錢包三選一（「自己簽一次」「生前設定」共用）。說法照 11/17 ME Pass 連線研究結論：
// - ME Pass／ME Wallet 目前沒有 EIP-1193／WalletConnect；ME Pass 只在 App 內小程式用 JSBridge sendAuthSign 簽 Cosmos／CosmWasm 交易（要上架審核）。
// - Meta Earth Wallet 的 Chrome 擴充注入 window.meWallet（CosmWasm 交易），沒有官方文件（格式照擴充 v3.5.10 原始碼）。
//   偵測到時「ME 錢包」卡可展開 MeWallet.tsx（heir-consent 迷你案件，ME 原生路線，和本頁 EVM 主線分開）；
//   體驗服務沒設定測試網金鑰時，MeWallet 會照實顯示「體驗服務尚未開放（本機與測試網已實測）」。
// - 官方 me-docs 建議網頁 dApp 用 MetaMask；ME Pass 4.6.x 可建 EVM 型地址／EVM 子帳戶。
// 11/18（R1118-05）：依偵測結果排序。沒偵測到任何 EVM 錢包（手機與多數評審）→ 一次性測試錢包排第一、主按鈕；
// 偵測到 → MetaMask 在前。沒偵測到 ME 錢包擴充時，ME 錢包只留一行附註（保留 id="me-wallet" 錨點）。

// kycNote：只有「自己簽一次」頁有 ME 錢包體驗案件，才顯示 v0.2 KYC 門檻說明（生前設定頁不顯示）
export function WalletChoice({ wallets, onConnect, burnerLabel, kycNote = false }: { wallets: Detected[]; onConnect: (d: Detected) => void; burnerLabel: string; kycNote?: boolean }) {
  const [meExt, setMeExt] = useState(false);
  const [meOpen, setMeOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMeExt(!!(window as any).meWallet), 500);
    return () => clearTimeout(t);
  }, []);
  const evm = wallets.filter((w) => w.kind !== "burner");
  const meEvm = evm.some((w) => ME_WALLET.test(w.name));

  const meCard = meExt ? (
    <div className="wopt" id="me-wallet" key="me">
      <h4>ME 錢包（Chrome 擴充，桌機）<span className="badge-soon">ME 原生路線</span></h4>
      <p>ME 錢包擴充簽的是 ME 鏈原生（CosmWasm）交易：你在 heir-consent 合約上簽「同意」，三人到齊合約當場撥付。這是另一件迷你案件，和這頁的 EVM 主線分開。</p>
      <p className="hint">這個瀏覽器已偵測到 ME 錢包擴充。ME Pass 手機 App 目前沒有提供網頁連線。</p>
      <div className="btns">
        <button aria-expanded={meOpen} onClick={() => setMeOpen((v) => !v)}>{meOpen ? "收起 ME 錢包簽署" : "用 ME 錢包簽（測試網）"}</button>
      </div>
    </div>
  ) : null;

  const mmCard = (
    <div className={evm.length ? "wopt rec" : "wopt"} key="mm">
      <h4>MetaMask{evm.length > 0 && <span className="badge-rec">建議</span>}</h4>
      <p>用你現有的 MetaMask 位址就可以。連上後會請你加入「ME 測試網 EVM」。</p>
      {evm.length > 0 ? (
        <div className="btns">
          {evm.map((d) => (
            <button key={d.id} className="primary" onClick={() => onConnect(d)}>用 {d.name}</button>
          ))}
        </div>
      ) : (
        <p className="hint">
          這個瀏覽器沒有偵測到錢包。可以安裝 <a href="https://metamask.io/download/" target="_blank" rel="noreferrer">MetaMask</a>（電腦擴充功能，或手機 MetaMask App 內建瀏覽器），裝好後重新整理。
        </p>
      )}
      {meEvm && <p className="hint">偵測到名稱含 Meta Earth 的以太坊錢包注入；我們還沒驗證它能切到鏈 400、簽 EIP-712，不保證可用。</p>}
    </div>
  );

  const burnerCard = (
    <div className={evm.length ? "wopt" : "wopt rec"} key="burner">
      <h4>一次性測試錢包{evm.length === 0 && <span className="badge-rec">建議</span>}</h4>
      <p>沒有錢包也能試：瀏覽器當場產生一把拋棄鑰，關掉分頁就沒了。簽名一樣是真的、交易一樣上鏈。</p>
      <div className="btns">
        <button className={evm.length ? "" : "primary"} onClick={async () => onConnect(await makeBurner())}>{burnerLabel}</button>
      </div>
    </div>
  );

  const cards = evm.length ? [mmCard, meCard, burnerCard] : [burnerCard, meCard, mmCard];

  return (
    <>
      <div className={`wallets n${cards.filter(Boolean).length}`} role="group" aria-label="選一種錢包">
        {cards}
      </div>
      {!meExt && (
        <p className="hint me-note" id="me-wallet">
          ME 錢包（Chrome 擴充，桌機）：這個瀏覽器沒有偵測到；裝了擴充（<a href={ME_WALLET_STORE_URL} target="_blank" rel="noreferrer">Chrome 商店</a>）可以走 ME 鏈原生合約另簽一件迷你案件。ME Pass 手機 App 目前沒有提供網頁連線。
        </p>
      )}
      {!meExt && kycNote && <MeKycNote />}
      {meExt && meOpen && <MeWallet />}
    </>
  );
}
