import { useEffect, useState } from "react";
import { ME_WALLET, makeBurner, type Detected } from "./wallet";

// 錢包三選一（「自己簽一次」「生前設定」共用）。說法照 11/17 ME Pass 連線研究結論：
// - ME Pass／ME Wallet 目前沒有 EIP-1193／WalletConnect；ME Pass 只在 App 內小程式用 JSBridge sendAuthSign 簽 Cosmos／CosmWasm 交易（要上架審核）。
// - Meta Earth Wallet 的 Chrome 擴充注入 window.meWallet（CosmWasm 交易），沒有官方文件；CosmWasm 版簽署由另一位隊員在做（web/src/MeWallet.tsx），這裡只留入口。
// - 官方 me-docs 建議網頁 dApp 用 MetaMask；ME Pass 4.6.x 可建 EVM 型地址／EVM 子帳戶。

export function WalletChoice({ wallets, onConnect, burnerLabel }: { wallets: Detected[]; onConnect: (d: Detected) => void; burnerLabel: string }) {
  const [meExt, setMeExt] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMeExt(!!(window as any).meWallet), 500);
    return () => clearTimeout(t);
  }, []);
  const evm = wallets.filter((w) => w.kind !== "burner");
  const meEvm = evm.some((w) => ME_WALLET.test(w.name));

  return (
    <>
      <div className="wallets" role="group" aria-label="選一種錢包">
        <div className="wopt soon">
          <h4>ME 錢包（Chrome 擴充，桌機）<span className="badge-soon">開發中</span></h4>
          <p>ME 錢包擴充簽的是 ME 鏈原生（CosmWasm）交易，和這頁用的 EVM 簽名不同；對應的簽署流程正在做，完成後在這裡直接連。</p>
          <p className="hint">{meExt ? "這個瀏覽器已偵測到 ME 錢包擴充。" : "這個瀏覽器沒有偵測到 ME 錢包擴充。"}ME Pass 手機 App 目前沒有提供網頁連線。</p>
          <div className="btns"><button disabled aria-disabled="true">即將支援</button></div>
        </div>

        <div className="wopt rec">
          <h4>MetaMask<span className="badge-rec">建議</span></h4>
          <p>ME Pass 4.6 起可以建 EVM 型地址，匯入 MetaMask 就能用同一個地址。連上後會請你加入「ME 測試網 EVM（鏈編號 400）」。</p>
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

        <div className="wopt">
          <h4>一次性測試錢包</h4>
          <p>沒有錢包也能試：瀏覽器當場產生一把拋棄鑰，只存在這個分頁的記憶體，關掉就沒了。簽名一樣是真的、交易一樣上鏈。</p>
          <div className="btns">
            <button className={evm.length ? "" : "primary"} onClick={async () => onConnect(await makeBurner())}>{burnerLabel}</button>
          </div>
        </div>
      </div>
    </>
  );
}
