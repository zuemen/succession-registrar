import { Lifecycle } from "./Visuals";
import { TxLink } from "./TxLink";
import { MEMBER_CLAIM, revertKinds, type DemoCase } from "./data";
import { KYC_REJECT_TX } from "./MeWallet";
import { meTxRestUrl } from "./meWalletLib.ts";

// 原理頁（11/17 從首頁移過來）：問題與解法、六步流程、架構三條路、ME ID 怎麼接。內容出自 README「一、二」章，只縮短不新增說法。

export function How({ d }: { d: DemoCase | null }) {
  return (
    <div className="how">
      <section className="sec" aria-labelledby="why-h">
        <h2 id="why-h">鏈上只認私鑰，法律要全體同意</h2>
        <p className="prose">
          ME ID 的私鑰存在持有人自己的裝置上。人過世後，家人可能解得開，但遺產在分割前屬全體繼承人<b>公同共有</b>，處分要全體同意（民法 §1151、§828Ⅲ），遺產稅沒繳清也不能移轉。
        </p>
        <p className="prose">
          鏈上只要有人握著私鑰或管理權限，1 筆交易就能轉走。圍爐補上中間這一步：死亡證明上鏈後資產鎖住，全體繼承人各自用錢包簽同一份分割，合約才一筆撥出。
        </p>
      </section>

      <section className="sec" aria-labelledby="flow-h">
        <h2 id="flow-h">一件遺產案走六步</h2>
        <Lifecycle />
      </section>

      <section className="sec" aria-labelledby="arch-h">
        <h2 id="arch-h">三條路接上 ME Network</h2>
        <dl className="rows">
          <div>
            <dt>EVM 主線</dt>
            <dd>股份過戶與整份遺產金庫。每位繼承人用 EIP-712 簽同一份分割；簽的人必須是登記的錢包，重送、冒名、跨案都擋。</dd>
          </div>
          <div>
            <dt>ME 錢包路線</dt>
            <dd>
              ME 鏈本體上的 CosmWasm 合約，讓 ME 原生錢包親簽同意。v0.2（code 24）在同意時由合約當場查簽名人 ME ID 的 KYC 等級，不夠就整筆拒絕（鏈上拒絕實例：
              <a href={meTxRestUrl(KYC_REJECT_TX)} target="_blank" rel="noreferrer" data-testid="how-kyc-reject">{KYC_REJECT_TX.slice(0, 8)}…</a>）。
            </dd>
          </div>
          <div>
            <dt>ME ID 中繼</dt>
            <dd>測試網的 EVM 合約讀不到 ME ID，所以由中繼讀 ME 鏈上的 DidInfo（KYC 等級、子帳戶），連同區塊高度原樣寫進身分註冊表；手填等級一律擋。</dd>
          </div>
        </dl>
      </section>

      <section className="sec" aria-labelledby="meid-h">
        <h2 id="meid-h">股份撥到哪個錢包</h2>
        <p className="prose">全體同意要成立，得確認每個簽名的人是不同的真人；ME ID 的 KYC 等級提供這一點。股份只撥到三種能證明的錢包：ME ID 的子帳戶；主帳戶的鏈上公鑰是 Keccak 型時的主帳戶（Keccak 型就是和以太坊同一種帳戶，能直接收、動用 EVM 代幣；Cosmos 型的位址沒有對應的 EVM 私鑰，撥過去會動不了）；或主帳戶自己送一筆交易自證。證明不了就先託管，等本人領回，股務代理不能代領。</p>
        <p className="prose">隊員本人真實的 ME ID 就是走第三條：{MEMBER_CLAIM.date} 用主帳戶自證後，自己領回託管的 2,500 股與 0.0075 MEC（區塊 {MEMBER_CLAIM.block.toLocaleString()}，<TxLink h={MEMBER_CLAIM.tx} n={8} />）。</p>
      </section>

      {d && (
        <p className="hint" data-testid="how-measured">
          實測：ME 測試網 EVM（鏈編號 {d.chainId}）區塊 {d.stats.fromBlock.toLocaleString()}～{d.stats.toBlock.toLocaleString()}，{d.stats.tx} 筆交易成功、{d.stats.simulated} 項違規動作（{revertKinds(d)} 種錯誤）被合約擋下。
        </p>
      )}
    </div>
  );
}
