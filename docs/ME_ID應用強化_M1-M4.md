# ME ID 應用強化 M1～M4（2026-11-13 寫成；2026-11-17 併入 main 並部署正式站）

依據：`00_發想/ME_ID應用強化_2026-11-13.md`。本包做 M1～M4；M5、M6 不做。

## 做了什麼

| # | 內容 | 位置 |
|---|---|---|
| M1 | 「用你的 ME ID 參加」：輸入號碼 → 伺服器讀 ME REST didInfo＋主帳戶 auth 帳戶（同一高度）→ 資料和正式註冊表不同就由 tryRelay 呼叫 `relayDidInfo` 寫入 → 顯示等級、收股錢包來源、交易。有 EVM 錢包就用它參加一件「真 ME ID 案件」（以正式註冊表判資格，1 位繼承人＝該 ME ID）。 | `web/server/try-meid.js`（Vercel 複本 `proxy-vercel/lib/try-meid.js`）、`web/src/MeId.tsx`、端點 `POST /api/try/meid`、`/meid-case`、`/meid-sign` |
| M2 | ME ID 參與計數：正式註冊表 `MeDidInfoRelayed` 事件的不同 ME ID 數（排除 meHeight＝1），另列經本站寫入數與真 ME ID 案件完成數；讀不到就說讀不到。首頁與「自己簽一次」頁顯示。 | `GET /api/try/meid-stats`、`MeIdCount`；engine `countMeIds` |
| M3 | 生前計畫用 ME ID 指定繼承人：EstateVault 已支援 `setupPlan(token, heirHints)`（ME ID 雜湊清單），沒改合約；Plan 頁改說明（只填號碼、分配時撥給該 ME ID 當下綁定的錢包、資格不足先託管）。**修了一個錯**：前端 `didHint` 少了 `did:me:` 前綴，算出的雜湊對不上註冊表。 | `web/src/Plan.tsx`、`web/src/estateLib.ts` |
| M4 | KYC 等級閘門白話規則（二級直接收；一級或沒有可驗錢包先託管；補齊後本人錢包領回）放在整份遺產、生前設定、繼承人、用你的 ME ID 參加四頁。 | `KycGate`（`web/src/MeId.tsx`） |

## 信任模型變更（已上鏈，可收回）

正式身分註冊表 `0x2d71…ce5e` 的 `relayDidInfo` 只收「主題 1 的信任發行方」，原本只有 oracle；owner＝deployer 可用 `setTrustedIssuer` 增加，**合約不用改**。

1. `setTrustedIssuer(1, tryRelay, true)`（tx `0x77594df2c5502d3684d7a8e9278767a1a42b7af20b1fff06b75e502d205b255f`）：tryRelay 成為第二把 DidInfo 中繼鑰。合約本來就是「信任中繼照 ME 鏈上回應寫」，不驗 ME 鏈證明，所以這把放在 Vercel env 的熱鑰外洩時，可以寫入假的 KYC 等級。緩解：伺服器只原樣轉送 ME REST 讀到的值、每筆附 ME 高度供回查；每個 ME ID 每天 1 次、全站每天上限。收回：deployer 送 `setTrustedIssuer(1, tryRelay, false)`。
2. 錨點合約 `setIssuer(tryRelay, 只有繼承系統表)`（tx `0x265dc4e62aeac87898cb714a259a1d731357f59aafc7dee1d94c9cd64bfaeeba`）：真 ME ID 案件的繼承系統表要列來參加者的 ME ID，事前不知道是誰，所以由 tryRelay 當場錨定（體驗用模擬戶政）。錨點本身不動資產，只有該代幣的經辦（tryOp）送件會引用；其他代幣的經辦不是 tryOp，不受影響。

## 真 ME ID 案件池

`spike/evm/make-meid-pool.mjs`：2 枚綁正式註冊表的示範股 TRY-MEID（`0x7eb0…a45c`、`0xe04b…8abb`），被繼承人是測試帳號 1788228745701～703（第 5b 輪已中繼，不是真人遺產），各 1,000 股，共 6 件（案號 50～55），停在已受理。紀錄 `spike/evm/out-testnet-evm-meid.json`；匯出 `web/server/try-meid.json`（含 proxy-vercel 複本）。
現有「自己簽一次」池不能直接用：那些代幣綁示範註冊表，評審錢包是當場登記成模擬 ME ID。

## 實測（ME 測試網，本機呼叫同一份伺服器程式；紀錄 `spike/evm/out-testnet-meid-try.json`）

- 1788228745704：寫入 `0x64a167fbb2c8f828ea64cae2c646bd2633b607420545bf66c9482a98f8a5df06`（KYC 2、子帳戶）；再按一次 → 不寫（資料一致）。
- 1788228745705（經本機 wrangler＝Cloudflare Functions 路徑、瀏覽器按鈕）：寫入 `0xfc6ea434e834414ae056967e359ab4c94c0f7d10cb30c90476a639ed548a7e72`。
- 2602273538161：KYC 1、Cosmos 主帳戶、沒有子帳戶 → 來源「沒有可驗證的錢包」、下一步「none」，不寫（已一致）。
- 號碼格式錯 → 400；查無號碼 → 404。
- 1788228745702 開真 ME ID 案件（案號 50）：錨定繼承系統表 `0xc6c1…0e49`、送件 `0xd2d7…716d`、補完稅 `0xda92…a2d`、提分割案 `0x29fa…3db9`、登記公同共有 `0xf868…242b`；錯錢包 → 403；接續 → 同一件；別人簽 → 403 NOT_HEIR。我們沒有測試帳號的私鑰，所以案號 50 停在「等簽」。
- 簽名到分割（二級直接撥、一級進託管）只在本機 anvil 全流程測過（`web/test/try-meid.test.mjs`），測試網尚未有真人簽。

## 已知限制

- ME ID 持有人要把子帳戶／主帳戶私鑰匯入 MetaMask 才能簽；ME 官方錢包目前看不到 EIP-1193 介面。
- 「資料已舊」定義為：ME 鏈上欄位（等級、狀態、子帳戶、主帳戶、公鑰型別）和註冊表不同；欄位相同不重寫（不為了刷新高度而花交易）。
- 計數含 ME 測試網既有測試帳號與隊員本人（都是 ME 鏈上真實存在的 ME ID，不是模擬身分），頁面只顯示數字。
- 每日額度：11/17 起改數鏈上最近 24 小時事件（`web/server/try-quota.js`），跨執行個體有效。
- 上線需要重新部署 Vercel（新增 4 個 api/try 檔、`includeFiles` 改成 `lib/try-*.json`）與 Cloudflare Pages（轉送白名單加 4 個端點）。沒有新的 secret；可選 env：`TRY_MEID_DAILY`（預設 100）、`TRY_MEID_CASE_DAILY`（預設 20）、`ME_REST`。
