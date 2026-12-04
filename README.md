# 圍爐 Hearthround：整份鏈上遺產的未分割狀態機
**一份遺產、所有資產，少一人簽，一樣都不動。**

**要解決的問題：一個 ME ID 綁定的地址，持有人過世後，私鑰還在，但握著私鑰的人已經沒有權利動它。** 圍爐把「全體繼承人都簽了才能動」做成 ME Network 上的合約：死亡證明上鏈就鎖住同一位被繼承人放進金庫的 MEC、代幣、NFT（延伸到證券型代幣股份），握著死者私鑰的人也撤不回；全部繼承人用自己的錢包簽完，才依應繼分分出。

> **狀態（2026-12-04）**：功能 11/22 凍結；交件指定 tag `submission-BEACON2026-1125`（commit `8af38c9`，見「指定 commit」；tag 裡的 README 是 11/25 當時的文字，重查以 main 的這份 README 為準）；倉庫 2026-12-01 起公開；正式站 https://succession-registrar.pages.dev 上線中（12/04 實測體驗服務開放、名額剩 51／80）。外部錢包真簽 0 次、外部使用者用自己的 ME ID 參加 0 人（照實寫，計數公開：`/api/try/stats`、`/api/try/meid-stats`）。
> 比賽：MetaEarth Hackathon 2026: BEACON 台灣站｜賽道 3 鏈上金融與交易｜交件：2026-12-06 23:59（台灣時間）｜影片：交件包 `Demo影片.mp4`（3 分 38 秒，全程字幕、無旁白；製作腳本 `docs/video_1125/`）

**第一眼數字**（ME 測試網與正式站實測）：
- 整份遺產金庫常駐案件 F 卡在 2/3：MEC、dUSD、NFT、9,000 股都在原處；金庫已鎖定，握死者私鑰撤回會被擋（`IsLocked`）。
- 一般證券型代幣 1 筆交易就轉走 9,000 股；圍爐少 1 人簽，0 股移動。
- 評審自己簽一次：正式站開案 16.8 秒、簽名到分割 9.1 秒，3,000 股進簽名人的錢包（11/22 凍結版實測；其他日期的秒數見文末「附錄：歷次正式站實測秒數」）。

**先驗這一條**（任何人，不用金鑰、不送交易；2026-12-04 重查結果如註解）：
```bash
# 1. 整份遺產常駐案件 F（模組案號 49）：狀態 3（公同共有中）、已簽 2、繼承人 3、共有帳 9000 股；金庫計畫 2 已鎖定
cast call 0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b "caseStatus(uint256)(uint8,uint32,uint256,uint256,uint256,uint32)" 49 --rpc-url http://118.175.0.249:8545
cast call 0x37cac322c2b83e0fc242413e9b54319420294ae4 "isLocked(uint256)(bool)" 2 --rpc-url http://118.175.0.249:8545
# 2. ME 原生合約直接查 KYC：沒有 ME ID 的人送同意，被 heir-consent v0.2（CosmWasm，code id 24）拒絕 → height 5382988、code 5「KYC 等級不足」
curl --max-time 20 http://118.175.0.249:1317/cosmos/tx/v1beta1/txs/0BC761E92341B3501AFD024530B8D0F2714052D4EAE0C7F13F4CD8302B1865E0
```
整批重查見「啟動步驟」最後一段（`recheck.mjs`、`TAG=93ab011 verify-round.mjs`）。

---

### 背景：為什麼是 ME ID 的問題
為什麼這是 ME ID 才有的問題（說法出自 ME 白皮書 V1.5；白皮書只寫「設計」的功能，我們不寫成已經用了）：
- **一人一號、綁一個地址**：白皮書寫每個 ME ID 是一個唯一 DID；完成 KYC 後，一枚公開的靈魂綁定代幣（SBT）綁在錢包地址上，只證明「通過 KYC、是唯一個人」，質押獎勵也直接發到這個地址（白皮書〈Identity Credential Model〉）。
- **私鑰在用戶自己的裝置上**：（白皮書〈ME Pass Product Positioning〉）人過世了，手機還在；家人解得開，就能一個人把地址裡的資產轉走。
- **白皮書沒寫持有人過世怎麼辦**：KYC 用戶權益頁只寫永久質押 1 MEC 與每月 0.01 MEC 分紅；也沒寫私鑰遺失怎麼救回、地址能不能換綁、社交恢復或多簽（我們搜過白皮書目錄列出的全部頁面，https://meta-earth.gitbook.io/white-paper/tokenomics/the-rights-of-kyc-users）。
- **可是法律上他沒有權利**：遺產在分割前屬全體繼承人公同共有（民法 §1151），處分要全體同意（§828Ⅲ）。鏈上只認私鑰、不認這件事——圍爐補的就是這一步。

**一句話**：圍爐 Hearthround 處理 ME ID 持有人過世之後的那一段：他生前放進遺產金庫的 MEC、代幣、NFT（延伸到證券型代幣股份），死亡證明上鏈後就鎖在同一個案件裡，握著死者私鑰的人也撤不回；繼承人還沒全部用自己的錢包簽好，一樣都不動；全部簽完，依應繼分分到每個人自己的錢包，資格不足的人先託管。

**第一眼數字的鏈上位址**：一般證券型代幣 1 筆交易就轉走 9,000 股；圍爐少 1 人簽，0 股移動。（ME 測試網第 5b 輪實測，任何人不用金鑰可重查：常駐案件案號 4，模組 `0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b`、代幣 DEMO-P `0x5908b49c63d2b859aaf1c0c13599569ce68eb752`，三位繼承人只簽了兩位，9,000 股仍全在共有帳；對照組 ERC-3643 `forcedTransfer` tx `0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c`；重查 `cd spike/evm && npm ci && timeout 300 node recheck.mjs`。整份遺產版：金庫常駐案件 F 卡在 2/3，MEC、代幣、NFT、9,000 股都在原處，見第三章）

**English one-liner**: One estate, every asset — with one heir's signature missing, nothing moves. When an ME ID holder dies, the private key still exists, but whoever holds it no longer has the right to move the assets. Hearthround locks what the holder put into an estate vault (MEC, tokens, NFTs, and by extension security-token shares) once the death record is anchored on chain, so even the key holder cannot withdraw; nothing moves until every heir signs from their own wallet, then each heir receives their share, and heirs who are not yet eligible have theirs held in escrow.

> 舊名：繼承過戶所 Succession Registrar（2026-11-12 改名）；網址 `succession-registrar.pages.dev`、合約名、程式識別字與程式庫名稱沿用舊名。

### 實測紀錄摘要（2026-11-12～13 起，全部是 ME 測試網 EVM chain id 400）
- **股份主線（第 5b 輪，tag `testnet-r5b`，合約 commit `93ab011`）**：共有期間狀態機（逐人 EIP-712 分割同意、推派代表只能表決、MEC 股利入共有帳同筆撥付）、ME DidInfo 中繼閘門、收股錢包規則 2b、繼承鎖、案件受理當下綁定經辦與覆核、撤件兩段式；主輪 121 步、93 筆交易、模擬被擋 28 項（15 種錯誤）、失敗 0；常駐案件、對照組與遊樂場 126 步、123 筆交易、失敗 0。
- **整份遺產金庫 EstateVault（W-C，11/12）**：同一位被繼承人的 MEC、ERC-20、ERC-721 鎖在金庫、綁模組同一個案號；案件 E 跑完一輪（115 步、103 筆交易、模擬被擋 12、失敗 0；全體簽完後股份 1 筆＋金庫 1 筆分出），常駐案件 F 卡在 2/3 給評審查。模組沒改、沒重新部署。
- **隊員本人真實的 ME ID 自證並領回（W-B，11/12）**：主帳戶自己送 `proveMainAccount`、再送 `claimEscrow`，丙公司案託管的 2,500 股＋0.0075 MEC 回到本人錢包。
- **評審自己簽一次（W-A，正式站，11/13）**：評審用自己的錢包當第 3 位繼承人簽最後一個名，伺服器代付手續費，3,000 股真的進評審錢包（11/22 凍結版正式站實測：開案 16.8 秒、簽名到分割 9.1 秒；改由 Vercel 執行）。
- 示範人物、機構與憑證都是模擬；丙公司案 4 位繼承人中，有一位是隊員本人真實的 ME ID（KYC 二級），其餘 3 位是測試網上既有的帳號（不是真人遺產）。

程式資料夾名 `heirscan` 是 11/11 賽期內發想階段的代號（舊名，不是賽前既有專案），沿用未改；commit 訊息裡的舊題名詞是賽期內改題紀錄。

本 README 的章節和專案說明書（白話版、專業版）五章對應：一、使用場景　二、架構　三、怎麼上鏈與證據　四、優勢與必要性　五、限制與下一步；之後是體驗方式與啟動步驟。

## 體驗方式（先看這裡）
- **線上**：https://succession-registrar.pages.dev（Cloudflare Pages 靜態站＋唯讀讀鏈代理，讀鏈經 Vercel 備援代理；「自己簽一次」的寫入 API 在 Vercel；部署與架構 `docs/部署_Cloudflare_Pages.md`）。不用登入：
  1. **自己簽一次（真交易，主線）**（頁首「親自試」，`#try`）：連錢包優先 ME ID（11/25 起）：三張卡的第一張永遠是「ME ID／ME 錢包」（偵測到 ME 錢包擴充時主按鈕是「用 ME 錢包簽（測試網）」，簽的是 ME 鏈原生 CosmWasm 的另一件迷你案件；沒偵測到時給「用 ME ID 參加」與安裝擴充連結）；這一條 EVM 主線用 MetaMask 或「一次性測試錢包」（沒有 ME ID 也能試；偵測到 MetaMask 時它排在一次性測試錢包前面）當一件遺產案的第 3 位繼承人。
     連錢包時會請你加入「ME 測試網 EVM（鏈編號 400）」→ 按「開案」（伺服器在示範身分註冊表把你的位址登記成模擬 ME ID、送件、代送前兩位的簽章，停在 2/3）
     → 按「用錢包簽名」（eth_signTypedData_v4，只是鏈下簽名，不花錢）→ 伺服器先用鏈上案件內容重算、確認簽名人就是第 3 位繼承人，才代送你的簽章並覆核分割，**3,000 股真的撥到你的錢包**，頁面從鏈上讀回持股並附交易雜湊，可按「把代幣加到錢包」。
     你不用準備 MEC（手續費由圍爐以 MEC 代付）；每個位址限 1 次、全站 24 小時上限 20 件（11/18 由 50 調降，見 `docs/穩定度檢查_2026-11-18.md`；以鏈上事件數計，跨伺服器執行個體有效）；換錢包簽會被拒絕（403）、同一位址再玩會被拒絕（409）。頁首顯示「外部錢包真簽 N 次／N 個不同位址」（從鏈上 ConsentGiven 事件數，排除伺服器的拋棄鑰與本站自測錢包 `web/public/self-test-addresses.json`，並寫出已排除幾個自測位址）與**體驗名額：還剩 N 件**（逐件讀鏈上 caseStatus；剩 0 件顯示「已用完」並停用開案鈕）。
  2. **常駐案件即時狀態**（「案例」→「股份案例（延伸）」`#cases` 最上方，首頁第二段「延伸：證券型代幣股份」那一列是同一組數字；首頁第二段第一列是金庫主線：案件 G 錨點後未鎖、握私鑰撤回成功 vs 案件 H 鎖定後撤回被擋 IsLocked；進頁面就自動讀鏈，標「即時」與區塊高度；讀不到標「快照」）：一行並排「一般證券型代幣：1 筆交易轉走 9,000 股｜圍爐：少 1 人簽，0 股移動」，下面三格簽名（兩格已簽、第三格未簽）與每人名下股數、共有帳 9,000 股。常駐案件是案號 4（第 5b 輪），第三位繼承人的私鑰產生後就丟了，永遠湊不齊 3/3。
  3. **自己按（唯讀）**：三個按鈕都只送模擬呼叫（eth_call），不送交易——「按分割」→ `ConsentsIncomplete(2,3)`、「發行公司硬轉 9,000 股」→ `SuccessionLocked`、「冒充第三位繼承人簽名」→ `BadSignature`。
  4. **一分鐘看懂**（「案例」→「股份案例（延伸）」`#cases`）：按「自動播放」，左邊現有做法、右邊本作品在測試網的實測，第 5 步看缺一人簽 9,000 股一股都沒動，第 6 步看最後一人簽完、股份和股利同筆分好。
  5. **股務代理工作台**（「案例」→ `#registrar`）：兩個案件 × 8 個關卡（受理、稅閘、共有、推派代表、逐人簽署、分割、託管、領回），每步附交易雜湊；丙公司案列出 4 位繼承人從 ME 鏈上讀回的驗證等級、收股錢包來源與結果（隊員那一格只顯示代號與結果）。
  6. **繼承人頁**（「案例」→ `#heir`）：選一位繼承人，看份額、簽署狀態、推派的代表、股利共有帳、ME ID。丙公司案隊員那格的快照是領回前狀態，頁面加註 11/12 已自證並領回（區塊 5,283,343，連交易查詢）。
  7. **即時讀鏈**：從 ME 測試網讀回主要交易收據、持股與 ME ID 資料；測試網連不上時退回實測快照並標示。
  8. **用你的 ME ID 參加**（「親自試」頁下半 `#try/meid`，首頁有直達連結，M1～M4）：輸入 ME ID 號碼（例：測試網測試帳號 1788228745704）→ 伺服器讀 ME 鏈上公開的 DidInfo 與主帳戶公鑰型別（同一高度），資料和正式身分註冊表不同才由 tryRelay 寫入，顯示 KYC 等級與分到股份會撥到哪個錢包；用該 ME ID 綁定的錢包連線可再開一件「真 ME ID 案件」自己簽（錢包不對會被拒；頁面不教匯入私鑰：ME Pass 4.6 起可建 EVM 型地址，能否匯出私鑰未實測）。頁上顯示正式註冊表裡的真 ME ID 數與真 ME ID 案件剩餘名額。照實說法：正式身分註冊表有 7 個真 ME ID，全是 ME 測試網上的帳號——隊員本人 1 個，其餘 6 個是測試網既有的測試帳號與服務帳號（其中 2 個是本隊在這一頁輸入測試帳號寫入）；外部使用者用自己的 ME ID 參加 0 人（2026-12-04 `GET /api/try/meid-stats` 實測：meIds 7、viaSite 2、realCasesDone 0）。
  9. **整份遺產**（頁首「案例」預設打開這頁 `#estate`，ME ID 持有人過世的金庫案件；W-C 畫面）：進頁面即時讀常駐整份遺產案件 F（模組案號 49、金庫計畫 2）——金庫裡 0.01 MEC、300 dUSD、NFT #3 #4，共有帳 9,000 股，模組分割同意與金庫 NFT 歸屬同意都停在 2/3、金庫已鎖定，**少 1 人簽，一樣都不動**；下方對照案件 E（案號 48）全體簽完後股份＋金庫一筆分出、託管與領回的鏈上事件。讀不到鏈才顯示快照並標「快照」。
  10. **生前設定（自己的錢包）**（「親自試」→ `#plan`，W-D＋M3）：連 MetaMask（或一次性測試錢包）→「領示範資產」（本站鑄 100 dUSD、1 枚 dART、代付 0.0005 MEC 當 gas，每位址 1 次）→「用我的錢包建立計畫」（`setupPlan`，可填最多 3 位繼承人的 ME ID，只上鏈雜湊 sha256("did:me:號碼")）→ 存入 dUSD（approve＋depositERC20）、NFT、MEC → 「我的計畫」鏈上讀回 → 在世時撤回（`withdraw`）。每筆交易都是你的錢包自己簽、自己送。
  11. **鏈上即時動態**（「股份案例（延伸）」常駐案件下方，W-F）：一次 `eth_getLogs` 查過戶模組＋金庫最近一段區塊（每段 ≤ 9,999 塊，節點上限 10,000），列最新 10 筆事件；評審等外部錢包做的標「外部錢包」；本站自測錢包（`web/public/self-test-addresses.json`）標灰色「本站測試」，不算外部。
  12. **交易查詢**（頁首「交易查詢」`#tx`，W-G）：ME 測試網沒有公開的 EVM 區塊瀏覽器，全站每個交易雜湊都連到這頁（`#tx/<雜湊>`），經唯讀代理讀收據、交易與區塊時間，用合約 ABI 解出事件。
  **正式站實測秒數**：主要數字是 11/22 凍結版（tag `submission-BEACON2026-freeze1122`）開案 16.8 秒、簽名到分割 9.1 秒、3,000 股；其他日期（11/13、11/17、11/18）的秒數、交易雜湊與紀錄檔見文末「附錄：歷次正式站實測秒數」。
- 截圖：`docs/screenshots/live/full1117_*`（11/17 完整版正式站全流程，13 張）；`docs/screenshots/try/`（自己簽一次，正式站 Vercel 執行版）；`docs/screenshots/live/r5b_*`（第 5b 輪正式站畫面，桌機 1440＋手機 390，26 張）；第 5 輪 `docs/screenshots/live/r5_*` 與 `docs/screenshots/r5/`、舊版 `docs/screenshots/`（2026-11-11）保留。
- 本機：見「啟動步驟」；本機示範模式（在遊樂場案件上按最後一個簽名結案）只在開發伺服器出現。

## 一、使用場景
### 待解決問題
**一個 ME ID 綁定的地址，持有人過世後，私鑰還在，但握著私鑰的人已經沒有權利動它。** ME ID 的私鑰存在用戶自己的裝置上，人過世後家人可能解得開，但握私鑰的人沒有權利一個人動；ME 白皮書沒寫持有人過世怎麼辦（見開頭）。以下是法律上的這一段：被繼承人過世到遺產分割完成，常常要好幾個月。這段期間依台灣法律：遺產稅沒繳清不能移轉（遺贈稅法 §8、§42）；遺產屬全體繼承人公同共有，處分要全體同意（民法 §1151、§828Ⅲ）；共有的股份要推定一人行使股東權（公司法 §160Ⅰ），遺產可互推一人管理（§1152）；而公司照樣開股東會、照樣配股利。放在鏈上的資產，只要有人握有管理權限或私鑰，1 筆交易就能轉走：證券型代幣標準（ERC-3643）只有「凍結」與「一步 forced transfer」，MEC、代幣、NFT 則是誰有私鑰誰就能動。SettleMint 把已故股東的過戶寫成一步人工 forced transfer，BaseLots 等 90 天就轉給指定受益人。圍爐把「死亡到分割」這一段做成 ME Network 上的狀態機：在全體繼承人都簽好之前，整份遺產一樣都不動。

### 目標使用者
- **過世 ME ID 持有人的繼承人（主）**：每人用自己的錢包簽分割同意、領回託管份額。
- **ME ID 持有人本人（主）**：生前用自己的錢包把 MEC、代幣、NFT 放進整份遺產金庫並記下繼承人提示，生前隨時可撤回。
- 延伸——**證券型代幣發行平台與股務代理部（經辦與覆核）**：受理、送件、提分割案（經辦）；登記共有、分割（覆核）。
- 延伸——**股份案的繼承人**：用自己的錢包推派代表；代表在股東會表決。
- 延伸——**發行公司**：委任股務代理、設停止過戶期間、存共有期間股利。
- **適用範圍**：不在集保的代幣化股份（STO、未公開發行公司股權）＋同一位被繼承人名下的 MEC、ERC-20、ERC-721。**上市櫃股票以集保帳簿為準，本作品不碰。**

### 三個場景（對應說明書第一章；11/17 起主場景是 B，A、C 是延伸）
| 場景 | 誰 | 測試網證據（實測） |
|---|---|---|
| A（延伸）未上市公司股東過世 | 林家 9,000 股，三位繼承人（故事人物虛構；流程照第 5b 輪「丁公司案」S） | 缺一人簽分割被擋 `ConsentsIncomplete(2,3)`、0 股移動；最後一人簽完三人各 3,000 股＋兩次股利同筆分好（區塊 5,282,118）；資格不足者後來自己領回（區塊 5,282,120） |
| B（主場景）ME ID 持有人過世：私鑰還在、握私鑰的人沒權利動 | 生前存入 MEC、示範代幣 dUSD、NFT，另持 9,000 股；三位繼承人，份數 [2,1,1]（模擬身分） | 金庫案件 E：鎖定後用死者私鑰撤回被擋 `IsLocked`（模擬呼叫）；2/3 時 MEC、代幣、NFT、9,000 股一樣都沒動（讀回）；全體簽完股份 1 筆（區塊 5,283,645）＋金庫 1 筆（區塊 5,283,647）分出；資格不足者領回（區塊 5,283,652、5,283,653） |
| C（延伸）評審自己簽最後一個名 | 任何人用自己的錢包 | 正式站案號 17（11/13）：3,000 股進評審錢包（區塊 5,291,249、5,291,250）；凍結版 11/22 實測開案 16.8 秒、簽名到分割 9.1 秒（歷次秒數見附錄） |

## 二、架構
**架構正本：[`docs/架構_2026-11-17.md`](docs/架構_2026-11-17.md)**（逐元件位址、狀態、鏈上實測證據、信任假設、鑰匙角色、三條資料流、部署狀態）；圖：`docs/架構圖_2026-11-17.png`。以下是摘要，有出入以正本為準。

三條路：① **EVM 主線**（股份過戶／整份遺產金庫，EIP-712 逐人簽）② **ME 錢包路線**（ME 鏈本體 CosmWasm `heir-consent`，ME 原生錢包親簽同意）③ **ME ID 中繼**（ME 鏈上 DidInfo 原樣轉寫進 EVM 正式註冊表）。ME Network 有兩半：EVM 這一半跑主線合約；ME 鏈本體記 ME ID、MEC 質押，也跑 CosmWasm。測試網 EVM 合約讀不到 ME ID，所以由中繼轉寫（第五章）。

### 鏈上合約
| 合約 | 位址 | 狀態 | 責任 |
|---|---|---|---|
| SuccessionModule（狀態機） | `0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b`（22,229 B） | EVM 測試網 | 案件狀態機、繼承鎖、股利共有帳、託管 |
| EstateVault（整份遺產金庫） | `0x37cac322c2b83e0fc242413e9b54319420294ae4`（24,061 B） | EVM 測試網 | 收 MEC、ERC-20、ERC-721，綁模組同一案號；沒有 owner／admin |
| IdentityRegistry（正式） | `0x2d718c1a62421a7efbcd5cdbe5954e083d4fce5e` | EVM 測試網 | 只收 ME DidInfo 中繼；手動登記關閉 |
| IdentityRegistry（示範） | `0xd223cb128ab284aa66ffc308d23aa98e425ae2cf` | EVM 測試網 | 模擬身分（S、P、Q、X、E、F、自己簽一次） |
| CredentialAnchor | `0x638187cb0a4e43447f646ab693425af7366be9d7` | EVM 測試網 | 憑證雜湊錨點與撤銷 |
| SecurityToken（ERC-3643 最小實作） | 各案示範股與 TRY-HEIR、TRY-MEID，見正本 2.1 | EVM 測試網 | 代幣化股份；`setSuccessionModule` 只能設一次 |
| 示範資產 dUSD／dART | 金庫案例與生前設定體驗各一組，見正本 2.1 | EVM 測試網 | 示範 ERC-20／ERC-721，沒有價值 |
| heir-consent v0.2（CosmWasm） | `me1yd6hfm2ws7sq4jwe5eam0vzz5rgfzphvlj9nxde05xzre9r43sgsh90lr8`（code id 24，admin 空；11/19 起正式站體驗用） | ME 鏈本體測試網 | ME 錢包親簽同意；可設 KYC 門檻（合約直接查 ME ID）；全體齊了當場撥付 |
| heir-consent v0.1（CosmWasm） | `me1kd3mza5ev6f5ur0sl3dmq4f2jhpcupsjwjvucpc8ey58a0dr2spqvlxat3`（code id 23，admin 空；11/17～18 體驗用） | ME 鏈本體測試網 | 同上，沒有 KYC 門檻 |
| heir-vault（CosmWasm，附錄） | `me1uvt40rsp68wtas0y75w34qdn5h0g5eyefy5gmvzftdnupyv7q7vqgdwhzx`（code id 15，**admin＝部署者、可遷移**） | ME 鏈本體測試網 | v2 生前指定（authz 代轉 MEC）；主線與網站不用 |

### 鏈下元件
| 元件 | 位置 | 責任 |
|---|---|---|
| 網站 | `web/`（Cloudflare Pages；頁首 4 個入口：親自試、案例、原理、交易查詢） | 靜態站＋即時讀鏈；錢包三選一（ME 錢包／MetaMask／一次性） |
| 讀鏈代理 | `web/functions` → `web/server/proxy.js`；`proxy-vercel/api/evm.js`、`api/me` | 15 個唯讀方法、條件式 getLogs；公開送交易只放行使用者已簽、收件為金庫或體驗示範資產的交易；REST 只開 didInfo 與 evmtx |
| 體驗 API | `proxy-vercel/api/try/{start,sign,info,stats,faucet,meid,meid-case,meid-sign,meid-stats,me-consent}.js`（Vercel；Pages `/api/try/*` 白名單轉送） | 開案、驗簽、代付手續費、示範資產、真 ME ID 參加、ME 錢包迷你案件；金鑰只存雲端設定，不寫進程式碼與回應。改由 Vercel 執行是因為 Cloudflare 每次呼叫 50 個子請求上限造成正式站開案失敗（實測根因）。**`me-consent` 11/17 起已部署並設定金鑰（`?status=1` 回 `configured:true`），網站顯示「體驗服務已開放」；真擴充親簽未實測** |
| DidInfo 中繼（兩條） | `engine/src/relay.ts`（批次，oracle 鑰）；`web/server/try-meid.js`（線上「用 ME ID 參加」，tryRelay 鑰） | 讀 ME 鏈上 DidInfo 與主帳戶公鑰型別，連同 ME 區塊高度寫進正式註冊表 |

### 核心功能（狀態機）
`Opened`（受理、凍結）→ `Planned`（繼承系統表到齊，共有期間開始）→ `HeldInCommon`（完稅後登記公同共有）→ `Executed`（分割）
1. **全體逐人簽才分割（主線）**：股務代理提出分割案後，每位繼承人用自己的錢包簽 EIP-712 `PartitionConsent`（含案號、代幣、被繼承人與繼承人 ME ID、分割內容雜湊、提案序號；domain 含 chainId 與合約位址）。簽章人必須是該繼承人登記的錢包，缺一人就留在共有；重送、冒名、跨案、換鏈、換提案、可塑簽章都擋。法院裁判書錨點可替代全體同意。
2. **整份遺產一起鎖、一起分（EstateVault）**：資產出金庫只有四條路——①生前本人撤回（未鎖定時）②模組案件已分割後任何人 `distribute`（沒有裁量）③案件撤銷且死亡錨點已失效 → `refund` 退回設定者本人 ④資格不足者的託管由該 ME ID 目前綁定的錢包 `claimEscrow`。死亡錨點有效就能 `lockOnDeath`，鎖住後連持有死者私鑰的人也撤不回（`IsLocked`）。MEC／ERC-20 依模組裡全體簽過的同一份份數分；NFT 不可分割，經辦登記歸屬表，每位繼承人另簽 EIP-712 `EstateConsent`（綁案號、提案序號、planHash、NFT 清單與歸屬）。
3. **稅沒繳清一股不動**：沒有有效完稅／免稅／同意移轉證明，不能登記共有、不能分割；撥轉前重新驗證，期間被撤銷或發行方被移出信任清單也擋。
4. **推派代表只能表決**：繼承人用錢包推派，門檻是參數（以人數計，預設全體同意；實務對全體或多數決見解分歧）；代表 `castVote` 每議案一票、事件帶共有股數；合約沒有任何讓代表移轉、領取、分割股份的路徑。
5. **共有期間股利進共有帳**：發行公司存入 MEC（ME EVM 原生幣），分割時和股份同一筆依比例撥付（比例用「份數」寫，分母是全部份數相加：應繼分各 1/3 寫 `[1,1,1]`，9,000 股就是各 3,000 股；除不盡的餘數給最後一位份數不是 0 的人）；不合格繼承人的股份與股利一起託管，取得資格後由本人錢包一起領回；收款方拒收時改待領，不卡住整筆分割。
6. **ME 原生閘門**：正式身分註冊表只收中繼照 ME 鏈上 `/metaearth/did/didInfo` 寫入的 kycLevel、狀態、sub_account，連同同一高度讀到的主帳戶 auth 帳戶公鑰型別，並記查詢區塊高度；手動綁定與手填等級一律擋。**收股錢包規則 2b（只認三種來源，證明不了就不撥、先託管）**：① 該 ME ID 有 sub_account → 用 sub_account；② 沒有 sub_account、主帳戶鏈上公鑰是 Keccak 型（ethsecp256k1）→ 主帳戶的 0x 位址就是 EVM 錢包；③ 主帳戶公鑰還沒上鏈 → 主帳戶自己送一筆 EVM 交易 `proveMainAccount` 自證後才用。為什麼：Cosmos 型（secp256k1）主帳戶的位址沒有對應的 EVM 私鑰，股份撥過去會永遠動不了；而 Keccak 型主帳戶依鏈上規則建不了子帳戶（見 `tools/bind-subaccount/README.md`），也有 ME ID 根本沒有子帳戶，只認 sub_account 會把這些人全擋在外面。隊員本人真實的 ME ID 就是走第 ③ 條領回的（第三章）。
7. **其他閘門**：停止過戶期間只有發行公司能設、期間內不能分割或領託管（股務準則 §41，類推）；經辦與覆核分開，且**案件受理當下就綁定當時的經辦與覆核**（之後改派股務代理只影響新案件）；撤件兩段式（經辦 `requestCancel` 申請、受理當時的覆核 `cancelCase` 核准，缺申請回 `CancelNotRequested`）；同一被繼承人不能重複開案；鏈上 `RegisterChanged` 事件同步股東名簿（不主張法定效力）；每次受理用到的憑證都留 `CredentialUsed` 事件。
8. **附錄：生前指定路徑（v2）**：本人生前有登記傳承計畫時，走 CosmWasm 生前授權合約（authz 代轉 MEC）。外觀接近加密遺囑，不放主線。

## 三、怎麼上鏈與證據
### ME 使用方式
- **ME 測試網 EVM（chain id 400）**：繼承過戶模組、整份遺產金庫、證券型代幣、身分註冊表、憑證錨點都部署在 ME 測試網 EVM，完整一輪的交易、常駐案件與評審真簽都在測試網。
- **ME ID（DidInfo 中繼）**：中繼程式 `engine/src/relay.ts` 讀 ME 測試網 REST `/metaearth/did/didInfo?did=<號碼>` 與主帳戶的 `/cosmos/auth/v1beta1/accounts/<位址>`（同一個區塊高度），把 kycLevel（TWO→2、ONE→1）、狀態、sub_account（bech32 解碼成 EVM 位址）、主帳戶與鏈上公鑰型別（驗過公鑰推得出主帳戶位址），連同區塊高度原樣寫進 `IdentityRegistry.relayDidInfo`。任何人可用同一網址與高度複核。收股錢包由合約依規則 2b 算；KYC 等級 ≥ 2 且有可驗證錢包才能收股，不到就託管。**以前自己填、現在讀鏈上**：v3 由 oracle 直接寫模擬等級；v4 起正式註冊表（`manualIdentityAllowed=false`）手動登記與手填等級都會被擋。
- **限制與 11/18 進度**：EVM 合約讀不到 ME 模組，EVM 主線的 KYC 等級仍是鏈下中繼轉寫。測試網 11/18 已是 me-hub v2.0.18（node_info 實測 v2.0.18-1-gabc64c60，含 #1491），CosmWasm 合約可直接查：heir-consent v0.2（code 24、`me1yd6hfm2ws7sq4jwe5eam0vzz5rgfzphvlj9nxde05xzre9r43sgsh90lr8`）開案可設最低 KYC，同意時合約自己讀簽名人等級，測試網實測讀值與 REST 一致、沒有 ME ID 者被拒（`docs/ME錢包簽署_CosmWasm.md` 四之二）；正式站 ME 錢包體驗 11/19 起改用 v0.2（code 24；體驗門檻 0，因模擬繼承人沒有 ME ID）。
- **MEC**：共有期間股利用 MEC 結算（發行公司存進共有帳、分割時同筆撥付）；MEC 本身也是遺產的一部分（存進金庫、依份數分出）；也是測試網手續費（EVM 端 1 MEC＝10^16 wei，最小單位 1e10 wei，股利與金庫存入只收 1e10 的倍數，實測）。
- **ME 測試網 CosmWasm＋authz（v2 生前指定，附錄）**：生前授權合約 heir-vault code id 15、`MsgExec` 分配已實測；admin 是部署者（可遷移），只當附錄，網站與 API 都不用。
- **ME 錢包親簽（ME 原生路線，2026-11-17）**：ME Pass／Meta Earth Wallet 不支援 EIP-1193／EIP-712／WalletConnect，簽不了 EVM 主線的同意。另做 CosmWasm 合約 `contracts/heir-consent`（測試網 code id 23、合約 `me1kd3mza5ev6f5ur0sl3dmq4f2jhpcupsjwjvucpc8ey58a0dr2spqvlxat3`）：每位繼承人用自己的 ME 錢包送「同意」，誰同意由交易簽名人決定、不能冒名；全體齊了合約當場撥示範 MEC，少一人一樣都不動。拋棄式位址完整一輪與體驗端點（本機直呼 handler）已在測試網實測；網站錢包三選一的「ME 錢包」卡已接上，正式站 11/17 起已開放（`/api/try/me-consent?status=1` 回 `configured:true`，卡片顯示「體驗服務已開放」）；11/19 起正式站體驗改用 v0.2（code 24，`me1yd6hf…90lr8`；體驗案件 KYC 門檻設 0，因為另兩位是沒有 ME ID 的模擬繼承人；門檻 >0 時沒有 ME ID 會被合約拒絕，鏈上實例 `0BC761E9…65E0`；切換前測試網用拋棄式評審鑰走完一輪，撥付 tx `4213FF27…13D7`）。桌機用 Chrome 擴充 Meta Earth Wallet 的 `window.meWallet` 簽（**這個介面 ME 沒有官方文件，格式照擴充 v3.5.10 原始碼，擴充改版可能變動**；真擴充按簽署尚待實測）；ME Pass 小程式可用 `sendAuthSign` 呼叫同一合約，需上開放平台審核。詳見 `docs/ME錢包簽署_CosmWasm.md`。

### ME 使用證據
完整紀錄：`spike/結果_2026-11-12.md`（「第 5b 輪（補 P1-1）」「本人真 ME ID 領回」「整份遺產金庫（W-C）」「質押中的 MEC」各節）、`spike/evm/out-testnet-evm-v5b.json`（主輪）、`spike/evm/out-testnet-evm-v5b-standing.json`（常駐案件、對照組、遊樂場）、`spike/evm/out-testnet-estate.json`（金庫）、`spike/evm/out-testnet-real-me-claim.json`（本人領回，不含私鑰）、`spike/evm/out-testnet-evm-try-e2e.json`（正式站自己簽一次）；唯讀複核輸出 `spike/evm/verify-v5b.json`、`spike/evm/verify-v5b-standing.json`。ME 測試網 EVM 目前沒有找到公開區塊瀏覽器，請用 RPC 查：`cast receipt <交易雜湊> --rpc-url http://118.175.0.249:8545`，或用「啟動步驟」的 `recheck.mjs`、`verify-round.mjs`（不用金鑰）。

| 類 | 內容（ME 測試網 EVM，chain id 400） |
|---|---|
| 主輪（第 5b 輪，11/12，tag `testnet-r5b`，合約 commit `93ab011`） | 121 步、成功 121、失敗 0；93 筆交易（含 2 筆撥測試幣）；eth_call 模擬被擋 28 項（15 種錯誤）；區塊 5282019～5282150。另有 1 筆中斷重送前已上鏈的「X 委任股務代理」交易不在紀錄檔內（同參數冪等，見結果檔） |
| 常駐案件紀錄 | 126 步、成功 126、失敗 0；123 筆交易（含 4 筆撥測試幣）；模擬被擋 3 種；區塊 5282159～5282319；之後 Q1 結案 2 筆（區塊 5282324、5282326） |
| SuccessionModule（1e10 精度＋繼承鎖＋案件綁定經辦／覆核＋撤件兩段式） | `0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b`（部署 tx `0xef312ea59d9707e7e120ae2a57aec185ce66c78caa3cb30b6b51102706368038`，區塊 5282024） |
| 正式身分註冊表（只收 ME DidInfo 中繼） | `0x2d718c1a62421a7efbcd5cdbe5954e083d4fce5e` |
| 示範身分註冊表（模擬身分：S 案、撤件小案 X、常駐案件、規則 2b 示範、金庫案件 E／F、自己簽一次） | `0xd223cb128ab284aa66ffc308d23aa98e425ae2cf` |
| 憑證錨點 | `0x638187cb0a4e43447f646ab693425af7366be9d7` |
| 丙公司代幣 DEMO-R（ME 原生身分）／丁公司代幣 DEMO-S（狀態機全套）／庚公司代幣 DEMO-X（撤件小案） | `0xd0f1e98b2dd081b7c5b1f8875b8106ae73f6d38d`／`0xfa98601b34e693eacffe6e43c2b5af32aaa91f69`／`0x11f6bcd1b41ecab9d82fa7a7926d03938ec3d062` |
| **常駐案件 P（案號 4；少 1 人簽，0 股移動）** | 代幣 DEMO-P `0x5908b49c63d2b859aaf1c0c13599569ce68eb752`；提案 `0x4d56f3c00665e72332ba64b293d19757d5900fec7ea1093d510b01ef273cf93b`；繼承人一、二的 EIP-712 簽章 `0x8ccf7c2f917e5d029ec10a98d73ad675630d0cefc99f3d089489ca03dc9a8f1c`、`0x587148617621dbfa153fbb071900a6afaa716d386ebfc9d21539a43f0c969ad6`；發行公司把自己加回 agent `0x06cd7b6b6a6ac8b2c236a8eae8a51d8b61fb0cda454369aeb5b8a65938f29076`（建立完成區塊 5282196）。讀回：狀態 HeldInCommon、簽章 2/3、共有帳 9,000 股＋300,000,000,000,000 wei、三位繼承人 0／0／0 股。第三位繼承人的私鑰產生後即丟棄 |
| 常駐案件上的三個模擬呼叫（不送交易） | 覆核在 2/3 時按分割 → `ConsentsIncomplete(2,3)`；發行公司（已加回 agent）強制轉共有帳 → `SuccessionLocked`；非繼承人冒簽第三格 → `BadSignature` |
| **對照組 C（一般 ERC-3643 forcedTransfer，不設繼承模組）** | 代幣 DEMO-C `0x793680f434797ae150f5aaa88072d80bc60129aa`；agent 呼叫 `forcedTransfer` **1 筆交易轉走 9,000 股**：tx `0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c`（區塊 5282209，gasUsed 77,958）；需要的其他繼承人簽章 0、檢查的憑證 0 |
| **整份遺產金庫 EstateVault（W-C，11/12 23:37–23:49）** | 金庫 `0x37cac322c2b83e0fc242413e9b54319420294ae4`（部署 tx `0x034f83892b28ab13f45b165590fe0ceba361bdf75e5552b2f7017fa0a773ee79`，區塊 5283565，24,061 B）；示範美元 dUSD `0x887e364d795ff896ff3cb50f2631b62ef69ccba3`（不是真錢）、示範收藏品 dART `0x8cf78f6c8cb04852901a080fdbe1f8cda0645400`；案件 E 代幣 DEMO-E `0x96e9eaa042fb4d78e2cf3fbc460638f978966c99`、案件 F 代幣 DEMO-F `0xead128e32437c2c24152326bf7b5c564ec13d9e1`；腳本 `spike/evm/flow-estate.mjs`：115 步、103 筆交易、模擬被擋 12、失敗 0（模擬身分） |
| **金庫案件 E（計畫 1、模組案號 48）：整份遺產一輪** | 生前 setupPlan `0x779c76f2bcf2b18e6111acf3f26002a5de02010f326ca7cc69ba45195673dfa4`（區塊 5283608），存入 0.02 MEC＋1,000.000000000000000001 dUSD＋NFT #1、#2；死亡錨點有效 → `lockOnDeath` `0xcdee3122c09b6c7d92bc6d37975367a89384afdc1af2562c45f679f5d1792bd6`（區塊 5283624）；受理、綁同一案號（區塊 5283626／5283628）；提分割案 [2,1,1]、NFT 歸屬 #1→繼承人 2、#2→繼承人 3。**2/3 時讀回**：金庫 MEC 200,000,000,000,000 wei＝`mecHeld`、dUSD 與 NFT 都在金庫、共有帳 9,000 股，一樣都沒動；模擬：分割 `ConsentsIncomplete(2,3)`、`distribute` `WrongCaseStatus`、經辦／覆核／發行公司提領 `NotOwner`、私鑰持有人撤回 `IsLocked`。**最後一人簽完**：股份 `executePartition` `0xef72591b7d0a281a881651c64b9c4d8713dfe8674d8ad26482faa5ca737b0ef9`（區塊 5283645）＋金庫 `distribute` 一筆分出 MEC＋dUSD＋NFT `0xd8229559f2307da1b536c6dae89f3fde70e5c977327947a733c3f60af879c88d`（區塊 5283647，gasUsed 505,493）；繼承人 3（KYC 1）那份 MEC、dUSD、NFT #2、2,250 股先託管，取得資格後自己的錢包領回 `0x60c30dfadbfcdb012a9e8ca8f60b0eadd63482296a1f6ba63156275a752b790e`（區塊 5283652）、`0xc1e7989b2ba65d59026ec8534db88e5b7e1770d7b92e8c7ed3736d0a58bf2a76`（區塊 5283653）；冒領 → `NotHeirWallet` |
| **金庫常駐案件 F（計畫 2、模組案號 49）：卡在 2/3** | 金庫 0.01 MEC＋300 dUSD＋NFT #3、#4，共有帳 9,000 股；模組與金庫的同意都只有 2/3，第 3 位繼承人的私鑰產生後即丟棄 → 永遠湊不齊。重查：`cast call 0x37cac322c2b83e0fc242413e9b54319420294ae4 "planInfo(uint256)(address,address,bytes32,uint8,uint256,bytes32,uint256)" 2 --rpc-url http://118.175.0.249:8545` |
| **隊員本人真實的 ME ID 自證並領回（W-B，11/12）** | 前提：第 5b 輪中繼已把本人 ME ID 寫進正式註冊表（KYC 2、無 sub_account），丙公司案因帳戶型別證明不了而託管 2,500 股＋0.0075 MEC。本人主帳戶送 `IdentityRegistry.proveMainAccount` `0x69017219a067bbd04222339e396a3485340876a405972f871425367290860152`（區塊 5283342）→ `walletOf` 讀回來源 3（主帳戶自證）；再送 `SuccessionModule.claimEscrow(1)` `0xac5fb4543100aa8dae972449a5660b151a9f2c939aaaeba21bee980f01953d1f`（區塊 5283343）→ R 案本人託管 2,500 股與 75,000,000,000,000 wei 歸 0，主帳戶丙公司持股 0 → 2,500；模組 dividendHeld 1,050,000,000,000,000 → 975,000,000,000,000。號碼與位址只在 spike 結果檔 |
| **評審真簽流程（W-A，本站自測錢包，正式站 11/13 10:10）** | 案號 17、代幣 TRY-HEIR；簽章 `0x1fb4734b8b8bae2d2831bd5dc6026a631a3e3ca6db53d1117c833a3cb53262d7`（區塊 5291249）、分割 `0x94e7bfaa9bb628b5e84e7433439529aca991b66192d2d7d5423e89f3e90c85aa`（區塊 5291250）；自測評審錢包（Playwright 注入，不是外部評審）持股 0 → 3,000（當天秒數見附錄「歷次正式站實測秒數」）；換人簽 403、同位址 409（實測） |
| **受理後改派股務代理（第 5b 輪新攻擊，S 案）** | 丁公司在 S 登記公同共有後改派股務代理 tx `0xbbc849057d8694d636dff2a9aa5a633537a8d3793bc0c20cd02fc1396d17d310`（區塊 5282109）；之後新覆核分割 → `NotApprover`、新經辦提分割案 → `NotOperator`、新經辦申請撤件 → `NotOperator`、新覆核撤件 → `NotApprover`（4 個動作全擋，eth_call 模擬）；`getCase(2)` 讀回經辦／覆核仍是受理當時的人，S 由原覆核分割完成 |
| **撤件兩段式（小案 X，案號 3，DEMO-X 1,000 股，模擬身分）** | 受理 `0x512c01e3c1a3a95030fcf6a589cbf80e356a9cbb4448147bd7556449bc774a56`；經辦還沒申請時覆核撤不了 `CancelNotRequested`、經辦自己核准 `NotApprover`、覆核代提 `NotOperator`；經辦申請 `0x33f6b34ed343a8369fc9930c0b34e00c4041e343fa7c5d5e8b42689e2593e0fe`（讀回仍是已受理、仍凍結）→ 申請後改派股務代理 `0x2b59daae1f0deba97dd67c84a190c5a06ae862f8841aeea11991a5e03d2d81eb`、新覆核核准被擋 `NotApprover` → 受理當時的覆核核准 `0x37140377a786e2827ae754e879f6d6642e70ec5beff6fb951ffcb3aafecd81b3`（區塊 5282145；狀態 5 已撤件、解凍、1,000 股不動） |
| ME 中繼 DidInfo（1788228745701／702／703／2602273538161，ME 高度 5282039／5282040／5282043／5282045） | `0x2a9c01903dde5e0f9c586ff2ad11230519135eb1478a3744c8b34519c1486163`、`0xc53511575bb7b654ee8c33cc033cceb1a0fb1f0bed9b81e5a7a4a46b76877a0f`、`0x42ab55cc7c8b63ff15d988cb25d25a60c0c9fbac81d91eaf8170f0600192fe63`、`0x6962add28bc385275bf98dcbfef1eba9b97c04ddc271f440180a88d0e6c2d1c8`；隊員 ME ID 那一筆的號碼、位址與 tx 見 spike 結果檔 |
| 丙、丁公司 setSuccessionModule（繼承鎖生效） | `0xc8a216598e7e8629e91023235591548dab4fa67aaa7f39b5d109d61dc6992236`、`0x3e1f9562c1246029d0c04fce6c492d23806b9c4efdcc1e06a29ccb678d880845` |
| R 案（丙公司 10,000 股＋0.03 MEC，4 位繼承人，份數 [1,1,1,1]）：法院裁判書替代全體同意 → 覆核分割 | `0x1a43edd3547132c6674329e148592c4d37d31eb8ad9376540a04d0fe0087c883`（區塊 5282071）。1788228745702、703：sub_account 各收 2,500 股＋75,000,000,000,000 wei；**隊員本人真實的 ME ID**（KYC 二級）：當時主帳戶公鑰沒上鏈、帳戶型別鏈上證明不了 → 2,500 股＋75,000,000,000,000 wei **託管**（11/12 已由本人主帳戶自證並領回，見上方 W-B 列）；2602273538161（KYC 一級、沒有子帳戶）→ 2,500 股＋75,000,000,000,000 wei 託管 |
| S 案（丁公司 9,000 股；股利 0.03＋0.02 MEC；模擬身分）：全體推派配偶、代表表決、三人 EIP-712 簽章 | 推派到齊 `0x2f132c54eb360c8f566afd9187eac5abae1da3e08ec5702fc06abe886621de79`；表決 `0xcfe52bc951eaa8bb2d7fa51422c8c30e371a804fedf14f0629568da1d97d4c8e`；簽章 `0xf30a434eed11b15e9c33d355e262294757cba4d9b89665c047d50d136247f23b`、`0x179781ac10985a387f1159edc9c26e3a883f85b4f30662fe33b8465db6633b57`、`0x37aad2ec2e923b776347e8321a5234d66109912808864e59d4a16e7251548b6a` |
| S 案：全體到齊 → 9,000 股分成 **3,000／3,000／3,000**＋0.05 MEC 同筆撥付、次子託管（由受理當時的覆核執行；改派後的新覆核被擋） | `0x9d01bc945e682c45355ca71012a3c66293efb6628b7f1fee83e08ee8be8ce14f`（區塊 5282118） |
| S 案：次子取得資格後自己領回 3,000 股＋股利 | `0xf43a95ba920fec469e27b676f97e9c9298add2f9b358f0d31c568b9b17caa10f`（區塊 5282120） |
| S 案股利精度核對 | 配偶、長子分割前後餘額差各 166,660,000,000,000 wei＝事件記的金額；次子託管與領回各 166,680,000,000,000 wei；R、S 結束後模組 MEC 餘額 150,000,000,000,000＝`dividendHeld` 150,000,000,000,000（帳實一致）。加上常駐案件與遊樂場後為 1,050,000,000,000,000＝1,050,000,000,000,000；本人領回後 dividendHeld 為 975,000,000,000,000 |
| 遊樂場 Q1（案號 5）結案 | 第 3 位簽章 `0xc0d3d96f0eb204c36ecb23ba51311f10924c69d9f5d934833875fb5884ded108`（區塊 5282324）→ 覆核分割 `0x2bddb20e0669ed195141600a265f8bcc1ad0e07118f616684c1df1e8ea52dd94`（區塊 5282326）：三人各 3,000 股＋100,000,000,000,000 wei。Q2、Q3（案號 6、7）留在簽章 2/3 給影片與本機示範 |
| 規則 2b 示範（**模擬**：示範註冊表、模擬 DidInfo、拋棄鑰） | K1 主帳戶公鑰 Keccak 型 → 來源 2 `0x62746229fa564e4637df259f5ce6de2b34e10e331de29ecd6228f3aaa56a4954`；K2 公鑰未登記 → 沒有錢包 `0xca50f65587a5d9e78d5c8144af3714a0e85069c402d6cd1a8b84dad5fc8fe1d1`；K2 自己送 `proveMainAccount` → 來源 3 `0xaccf4e6a87ad6c6a3b337f182b5e181ce82ea0d9a4924ea60f3bff790c5bf2d4`；陌生位址替 K2 自證 → `NotMainAccount`（模擬呼叫） |
| 被擋下的動作（主輪 28 項／15 種，eth_call 模擬，未上鏈） | 手動綁定／手填等級 `ManualIdentityDisabled`、舊高度 `StaleMeHeight`、陌生位址替隊員或 K2 自證 `NotMainAccount`、已移除 agent 的發行公司強制過戶 `NotAgent`、未完稅登記共有 `TaxClearanceMissing`、缺簽分割 `ConsentsIncomplete`、重送 `AlreadyConsented`、冒名 `BadSignature`、跨案 `WrongStatus`、2/3 時表決與非代表表決 `NotRepresentative`、代表提分割與改派後的新經辦提分割／申請撤件、經辦代覆核 `NotOperator`、代表分割與改派後的新覆核分割／撤件、經辦自己核准撤件 `NotApprover`、經辦還沒申請就撤件 `CancelNotRequested`、代領 `NothingEscrowed`、未合格領 `NotEligible` |

誠實界線：
- R 案的 4 位繼承人中，只有隊員那一格是真人（隊員本人真實的 ME ID）；1788228745701～703 是連號的測試帳號，2602273538161 是交易很頻繁的服務帳號（KYC 一級、沒有子帳戶），都不是真人遺產。我們沒有這些 ME ID 的私鑰，所以 R 案走法院裁判書。隊員本人在第 5b 輪只被唯讀中繼、沒有簽交易；11/12 才由本人主帳戶自己送 `proveMainAccount` 與 `claimEscrow` 兩筆交易領回（本人主帳戶的私鑰只用來送這兩筆）。
- 本人送完兩筆 EVM 交易後，ME 鏈上 auth 帳戶仍是 `pub_key: null`（實測）：EVM 交易不會把公鑰登記到 auth 帳戶，所以證明靠「這個位址送得出 EVM 交易」本身，這正是規則 2b 第 ③ 條存在的理由。規則 2b 的來源 2（Keccak 型主帳戶）在測試網上**只有模擬身分示範**（K1 是拋棄鑰，DidInfo 是 oracle 寫入的模擬值，meHeight 填 1），沒有真 ME ID 走過。
- S 案、常駐案件 P、對照組 C、遊樂場 Q、金庫案件 E／F、自己簽一次都用示範註冊表（可手動登記、KYC 由 oracle 寫入），身分都是模擬；對照組用的是本 repo 的 ERC-3643 最小實作（forcedTransfer 語意對齊 EIP-3643 原文），不是 T-REX 官方部署，只證明這個標準介面允許 agent 一筆轉走，不是指控任何產品。
- 「自己簽一次」頁首的外部真簽計數，截至 11/25 外部使用者 0；鏈上 22 次簽名全是本站自測錢包（22 個位址，Playwright 注入／一次性錢包；自測清單 46 個位址；11/25 重新部署後 `GET /api/try/stats` 實測），網站計數已排除（清單 `web/public/self-test-addresses.json`）。
- 我們仍持有常駐案件 P 的經辦、覆核與模擬法院的測試鑰，理論上能走裁判書路徑結案或重新提案；我們承諾不動 P，任何變動都會在鏈上留下事件，`recheck.mjs` 會一併檢查提案序號仍是 1、狀態仍是共有、簽章仍是 2。金庫常駐案件 F 同樣承諾不動。
- 第 5 輪（tag `testnet-r5`，commit `2afdfab`，模組 `0x2c76341dc1c347605226ef7a5d4c4c7f7d8ce694`，常駐案件當時是案號 3）已被第 5b 輪取代：合約補上「案件綁定受理當時的經辦／覆核、撤件兩段式」後重新部署；紀錄保留在 `spike/evm/out-testnet-evm-v5.json`、`out-testnet-evm-v5-standing.json` 與結果檔第 5 輪段落，不再當作目前證據（第 5 輪的常駐案件 P 仍卡在 2/3，可用 `node recheck.mjs out-testnet-evm-v5-standing.json` 重查）。
- 第 4 輪（tag `testnet-r4`，模組 `0x7d90626e9ed475ee3865c6c57dd173a3b7b7d0e4`）已被取代；紀錄保留在 `spike/evm/out-testnet-evm-v4-r4.json` 與結果檔第 4 輪段落，不當作證據。第 3 輪（tag `testnet-r3`，模組 `0x92ce7050ce1ad23d4d6f747c9c574cf42918206b`）、v3 第 2 輪（模組 `0x32dca192a4a05bda38a389442ca4490a5a1c48b8`，`spike/evm/out-testnet-evm.json`）與第 1 輪（`spike/evm/out-testnet-evm_第1輪_已被取代.json`）也都已被取代。

### 任何人都能重查（不用金鑰、不送交易）
- `cd spike/evm && npm ci && timeout 300 node recheck.mjs`：常駐案件 P 與對照組 C 共 16 項。
- `TAG=93ab011 timeout 300 node verify-round.mjs out-testnet-evm-v5b.json`：第 5b 輪主輪 37 項（收據、位元組碼對 commit、股數與股利、改派後新人仍被擋）；2026-12-02、12-04 重跑都是 37 項過 35，位元組碼對 93ab011 的 10 項全過，沒過的 2 項檢查的是 11/12 那一輪當時的帳戶狀態（見「啟動步驟」註記）。
- `cast receipt <交易雜湊> --rpc-url http://118.175.0.249:8545`；金庫：`cast call 0x37cac322c2b83e0fc242413e9b54319420294ae4 "planInfo(uint256)(address,address,bytes32,uint8,uint256,bytes32,uint256)" 2 --rpc-url http://118.175.0.249:8545`、`cast balance 0x37cac322c2b83e0fc242413e9b54319420294ae4 --rpc-url http://118.175.0.249:8545`。
- 網站「即時讀鏈」按鈕直接從測試網讀回持股與收據。

## 四、優勢與必要性
### 對照組：同樣的股份，兩種結果（實測）
| | 對照組 C（不設繼承模組） | 常駐案件 P（案號 4，設繼承模組） |
|---|---|---|
| 移轉已故股東 9,000 股 | agent `forcedTransfer` **1 筆**（區塊 5282209） | 覆核在 2/3 按分割 → `ConsentsIncomplete(2,3)`，**0 股移動** |
| 需要的其他繼承人簽章／檢查的憑證 | 0／0 | 全體簽章＋有效完稅證明 |
| 發行公司把自己加回 agent 後硬轉 | — | 加回 agent 成功，強制轉共有帳 → `SuccessionLocked` |

整份遺產版（金庫常駐案件 F）：MEC、代幣、NFT、9,000 股都在原處，模擬分割與撥付都被擋（實測）。

### 為什麼一定要上鏈
- 資產本來就在鏈上：證券型代幣、MEC、NFT 的移轉只看鏈上規則；把同意寫在紙上，擋不住有權限的人 1 筆交易轉走。
- 同意要可以驗：每位繼承人的簽名綁定案號、分割內容、自己的錢包，換案、重送、冒名都會被合約擋，任何人都能事後驗證。
- 法律本來就要求全體同意與完稅，只是鏈上沒有對應的狀態（法律定位見下）。

### 為什麼在 ME
- 問題本身是 ME ID 的：一人一號綁一個地址、私鑰存在用戶自己的裝置上、白皮書沒寫持有人過世（見開頭；白皮書全部頁面搜尋，見 `docs/數字出處.md`）。
- ME ID 讓每位繼承人是「通過 KYC 的唯一個人」：白皮書寫公開 SBT 只證明這一點。收款門檻（二級）讀的是 ME 鏈上 DidInfo 的驗證等級，由中繼連同區塊高度轉寫，不是我們自己填，也不是合約直接讀（測試網除隊員本人與 3 個既有測試帳號外，其餘身分是模擬）。
- 沒用到的（照實）：VC 的隱私欄位、零知識證明、選擇性揭露在白皮書是設計；給 DApp 的 ME ID Protocol SDK（隱私分級授權）在官方路線圖 2027 年第一季，上線後改成直接驗繼承人出示的 VC。
- MEC 有真的用途：MEC 本身就是遺產；共有期間的股利用 MEC 結算。
- 官方公告原句：「能為 MEC 創造實際使用場景，或有效帶動 MetaEarth 850 萬用戶參與及活躍的應用，將優先獲得評審青睞」「評審以實際使用為準」（MetaEarth Dev Community，2026-10-21 BEACON 公告）。850 萬是官方的 ME ID 用戶數，不是我們的市場。

### 法律定位（重要）
- 本作品是股務代理用的工具，**不取代股務代理、不代替遺產稅申報**；合約只執行「憑證齊全＋規則通過＋覆核核准」後的決定。
- 鏈上名簿的法定效力在股東名簿（公司法 §165Ⅰ、股務準則 §30）；本作品定位為股務代理維護的名簿電子化載體，或與法定名簿同步，**要主管機關認可，不宣稱已有效力**。
- 台灣 STO 規範在本次讀到的範圍內**沒有繼承條文**；本作品是依股務處理準則 §24、§41 的類推設計，要在沙盒或函釋中認可。
- 印鑑與簽名（股務準則 §11、§19）改用繼承人登記錢包（ME ID 的子帳戶或主帳戶，見規則 2b）的 EIP-712 簽章，需要主管機關認可電子簽章。（本作品沒有做憑證皮夾。）
- EIP-712 分割同意能否取代紙本分割協議與印鑑，要主管機關認可；推派代表門檻是參數，不主張全體或多數決何者為定論。
- 整份遺產金庫的生前計畫與 v2 生前指定的鏈上計畫都**不是遺囑**；金庫只在法定繼承人全體簽完（或法院裁判書）後依應繼分撥付。

### 和既有做法差在哪（只講事實）
用 forced transfer 處理繼承不是新東西：ERC-3643 已有 forcedTransfer，SettleMint 手冊已列「已故持有人轉給受益人」為標準用途，BaseLots 做過死亡觸發轉指定受益人；Bron 做過錢包層級「全體受益人核准每筆交易」。本作品的差異在死亡到分割之間的共有狀態（完稅閘門、分割同意對整份遺產逐人簽一次並綁定應繼分與錢包、代表只能表決、股利共有帳同筆撥付、依 ME ID 託管），並把同一套「全體簽完才動」擴到 MEC、代幣、NFT；正式新穎度查核相似度 2／5，只說「就我們查到的範圍沒有人同時做到」。出處：docs.settlemint.com（forced-transfer）、eips.ethereum.org/EIPS/eip-3643、hackquest.io/en/projects/BaseLots、support.bron.org（inheritance）。

## 五、限制與下一步
- **只鎖得住放進金庫的資產**：留在 ME ID 地址本身的資產，合約擋不住握私鑰的人（這正是要解的問題）；地址本身的鎖定或換綁要 ME 協定層支援，白皮書沒寫換綁或社交恢復。
- **直接驗 ME ID 憑證**：目前中繼轉寫；ME ID Protocol SDK（隱私分級授權）依官方路線圖 2027 年第一季上線；上線後改成直接驗繼承人出示的 VC，中繼只留作備援。
- **可延伸、沒做**：持有人生前失能、受監護宣告時（受監護宣告之人無行為能力，民法 §15），私鑰同樣還在、本人卻不能處分，同一套「憑證錨點上鏈就鎖」可以延伸過去；目前合約與測試都沒有做，不宣稱已支援。
- **信任假設（股份，第 5b 輪）**：代幣設了繼承模組（`setSuccessionModule`，只能設一次，模組也不能被移除 agent）之後，案件進行中被繼承人位址與共有帳（含託管）的股份只有模組能動；發行公司就算把自己加回 agent、強制過戶也會被 `SuccessionLocked` 擋（常駐案件 P 實測）。案件在受理當下綁定經辦與覆核，發行公司之後改派股務代理，新的人不能分割、提分割案、申請或核准撤件（第 5b 輪實測 4 個動作全擋）。**要繞過這道鎖，在登記公同共有之前至少要三方配合**：受理時綁定的經辦申請撤件、同一案綁定的覆核核准撤件、發行公司再把自己加回 agent 強制過戶（推論，依合約邏輯；本輪沒有實際串通演練）；登記公同共有之後沒有撤件路徑，只剩全體簽章或法院裁判書錨點。**這句話有兩個前提**：① 保護從受理那一刻開始——受理之前股份是一般持股，agent 照樣能 `forcedTransfer`；② 受理時綁定的經辦與覆核彼此獨立——同一人或同一家公司同時握有兩把鑰匙，「三方」就退化成兩方。agent 的 `mint`（增發稀釋）也不在繼承鎖範圍。沒設繼承模組的代幣與一般 ERC-3643 相同，agent 一筆 forcedTransfer 就能單方過戶（對照組）。
- **信任假設：要信任誰**
  - **錢包重新綁定**：託管份額領回時，合約看的是「這個錢包目前在身分註冊表綁的是哪個 ME ID」（`claimEscrow` 以 `identityRegistry().identity(msg.sender)` 查），不是送件時記下的錢包。所以要信任：身分註冊表擁有者（決定信任哪個中繼、示範註冊表還可手動登記）與中繼照實轉寫 ME 鏈上 DidInfo；中繼或註冊表被控制，就能把某位繼承人的託管份額導向別的錢包。金庫的 `claimEscrow` 同樣依註冊表。
  - **法院裁判書路徑**：`executePartition` 帶裁判書錨點時不需要全體簽章，由受理時綁定的覆核送出；合約只檢查該錨點由信任清單內的「法院」發行方錨定、未撤銷、內容雜湊與分割內容相符（不符 `ContentMismatch`）；「這份裁判書是真的」合約驗不了。
  - 其他：憑證發行方（戶政、國稅局、公證人，目前都是模擬）；我們仍持有常駐案件的經辦、覆核與模擬法院測試鑰（見第三章誠實界線）。
  - **「用你的 ME ID 參加」的兩項鏈上授權（11/13 已上測試網，可收回）**：① 正式身分註冊表 `setTrustedIssuer(1, tryRelay, true)`（tx `0x77594df2c5502d3684d7a8e9278767a1a42b7af20b1fff06b75e502d205b255f`）：放在 Vercel env 的 tryRelay 成為第二把 DidInfo 中繼鑰；合約不驗 ME 鏈證明，這把熱鑰外洩就能寫入假的 KYC 等級。緩解：伺服器只原樣轉送 ME REST 讀到的值、每筆附 ME 高度供回查、同一個 ME ID 24 小時內最多寫 1 次、全站 24 小時上限（以鏈上事件計）。② 錨點合約 `setIssuer(tryRelay, 只有繼承系統表)`（tx `0x265dc4e62aeac87898cb714a259a1d731357f59aafc7dee1d94c9cd64bfaeeba`）：真 ME ID 案件的繼承系統表由 tryRelay 當場錨定（體驗用模擬戶政）；只有體驗代幣的經辦會引用，其他代幣不受影響。
    **收回指令**（deployer 送，鑰在 `.secrets/`，不印）：`cast send 0x2d718c1a62421a7efbcd5cdbe5954e083d4fce5e "setTrustedIssuer(uint256,address,bool)" 1 0xA9e655F12EB14bF3c116DE05cec04c1E13280399 false` 與 `cast send 0x638187cb0a4e43447f646ab693425af7366be9d7 "setIssuer(address,uint256)" 0xA9e655F12EB14bF3c116DE05cec04c1E13280399 0`（皆加 `--rpc-url http://118.175.0.249:8545 --legacy --private-key <deployer>`）。收回後「用你的 ME ID 參加」的寫入與真 ME ID 案件會停用，其他功能不受影響。
- **合約大小接近上限**：鏈上 `eth_getCode` 實測 SuccessionModule 22,229 bytes、**EstateVault 24,061 bytes**（EIP-170 上限 24,576，金庫只剩 515 bytes）。為了壓進上限，NFT 只支援「存入」。再加功能（議案登錄、雙重門檻）就要拆合約或改用函式庫；功能凍結（11/22）後不再加合約功能。
- **股份與金庫是 2 筆交易**：股份由模組 `executePartition`（覆核，1 筆）分出，金庫由 `distribute`（任何人，1 筆）一次分出 MEC＋ERC-20＋全部 NFT；模組不改就沒辦法在同一筆交易裡回呼金庫。撥付不需要任何人裁量，任何人都能送。下一版打算讓模組在分割時回呼金庫（要改模組並重新部署，Demo Day 後）。
- **有 NFT 要多簽一份**：模組的分割同意不含 NFT 欄位，有 NFT 時每位繼承人另簽一份 `EstateConsent`（不改模組的代價）；只有 MEC／ERC-20 時不用。
- **質押中的 MEC（11/18 測試網實測）**：拋棄式金鑰小額 `MsgDelegate` → `MsgGrant`（只授權解押與領獎勵）→ 被授權方 `MsgExec` 代解押**成功**（兩筆，解押期實際 7 天，參數寫 21 天）；代領獎勵**不通**（`no delegation distribution info`）；重測改填鏈上實際的驗證人 node2，連委託人自己領也同樣失敗，所以不是授權或驗證人填錯的問題，是 ME 測試網標準領獎勵訊息本身不可用（獎勵隨解押發放為推論）；未授權的 `MsgSend` 被鏈拒絕。解押後錢回到原地址，還要另一筆轉帳授權才能進金庫（未做）；KYC 送的 1 枚永久質押 MEC 沒測（拋棄式帳戶沒有 KYC）。見 `docs/質押MEC_authz實測_2026-11-18.md`。
- **死亡到鎖定之間的空窗**：死亡錨點上鏈後要有人送 `lockOnDeath`（或受理）才鎖；之前持有死者私鑰的人仍可撤回金庫資產（11/18 測試網實測確認）。補法（不重新部署）：寫死亡錨點的流程用連續 nonce 緊接 `lockOnDeath`（實測兩筆同一區塊、之後撤回 revert）＋`tools/death-lock-gap.mjs` 掃描「有錨點未鎖」＋`spike/evm/lock-gap.mjs --keeper` 補鎖＋健康檢查列故障；同區塊搶先仍是本質限制。見 `docs/死亡錨點鎖定空窗_2026-11-18.md`。撤件後死亡錨點仍有效時，資產留在金庫等新案件；永遠不重新受理就一直鎖著。惡意 ERC-20／NFT 若耗盡 gas 可能拖垮撥付。
- **讀碼發現、未修（11/18 審查，讀碼）**：① EstateVault 領回與退回時，單一 NFT 轉帳失敗會讓同一筆的 MEC 與 ERC-20 一起回滾（SC-7）；② heir-consent 沒有撤案或逾期退款，湊不齊時開案存入的資產沒有取回路徑（SC-8）；③ 測試網用單一熱鑰兼出資、示範註冊表登記、dUSD 鑄幣與 DidInfo 中繼（SEC-6），正式環境要拆權限。
- **生前設定頁（W-D）用示範資產**：體驗者用自己的錢包 setupPlan、存入、撤回都是真交易，但存的是本站鑄給你的示範 dUSD／dART 與 0.0005 MEC（每位址 1 次）；計畫綁的是體驗代幣 TRY-HEIR，沒有人會替你的計畫送死亡證明，所以頁面上看不到「鎖定」那一段（鎖定與分割看「整份遺產」頁的常駐案件 F）。
- **體驗名額**：「自己簽一次」的案件要事先在鏈上備好（`spike/evm/make-try-pool.mjs`，要 deployer、模擬戶政、模擬國稅局的鑰，不放上雲），所以伺服器不會自動補；頁面顯示剩餘件數（逐件讀 `caseStatus`），剩 0 件就顯示「已用完」並停用開案鈕。剩不到 10 件時由我們在本機跑 `make-try-pool.mjs <新總數>` 補，並重新部署（11/22 補到 80 件；剩餘以 `GET /api/try/info` 的 poolLeft 為準，11/22 晚實測 poolSize 80、poolLeft 53）。
- **評審真簽的身分是模擬**：「自己簽一次」把評審位址登記在示範註冊表（模擬 ME ID、KYC 由 oracle 寫入），不是讀評審真的 ME ID（要用真 ME ID 請走「用你的 ME ID 參加」）；伺服器的拋棄式測試鑰代付手續費、代送前兩位的簽章。每個位址限 1 次、全站 24 小時上限 20 件（11/18 由 50 調降），中繼鑰餘額不足就停。
- **每日額度以鏈上事件數計（11/17 起）**：Vercel 每個執行個體記憶體各自獨立，所以額度改數鏈上「最近 24 小時」的事件（自己簽一次＝體驗案件的 `PlanSubmitted`、ME ID 寫入＝`MeDidInfoRelayed` 且 relayer＝tryRelay、真 ME ID 案件＝其案件的 `PlanSubmitted`、領示範資產＝dART 鑄造），跨執行個體有效、不需要 KV 或新服務（`web/server/try-quota.js`）。24 小時用區塊數換算（ME 測試網約 4.9 秒一塊，多算 5%）；讀不到鏈時退回單一執行個體的記憶體計數。
- **真實使用者數**：截至 11/25 外部使用者 0；鏈上 22 次簽名全是本站自測錢包（22 個位址，Playwright 注入／一次性錢包；自測清單 46 個位址；11/25 重新部署後 `GET /api/try/stats` 實測），網站計數已排除（清單 `web/public/self-test-addresses.json`）；要在官方 TG 與校園社團發試用連結，只算非隊員位址。
- 規則 2b 的來源 2（Keccak 型主帳戶）在測試網上只有模擬身分示範，沒有真 ME ID 走過；來源 3 已由隊員本人真實的 ME ID 走過（11/12）。
- 合約不能直接讀 ME ID：KYC 等級、sub_account 與主帳戶公鑰型別由中繼照 ME 鏈上 DidInfo 與 auth 帳戶轉寫（中心化的一環，每筆寫入有事件與 ME 查詢高度，可複核）。
- 「被擋下」的動作是用 eth_call 模擬呼叫驗證合約會拒絕，沒有上鏈的失敗交易。
- 憑證發行方（戶政、國稅局、公證人）都是模擬；人物與 KYC 等級是模擬值（R 案隊員那一格與 3 個測試網既有帳號除外，它們的 KYC 等級讀自 ME 鏈上）。
- 表決是最小介面（每議案一票、事件帶股數），沒有做股東會議案登錄與計票；推派代表門檻以人數計，沒有做「人數＋應有部分」雙重門檻。
- 完稅證明沒有綁到「哪幾檔股票」；已撥轉後的更正（繼承系統表錯）沒有做成功能。
- 收股錢包在送件時依規則 2b 算定：送件時三種來源都不成立的繼承人不能簽分割同意、也不能推派代表（這種案件目前只能走法院裁判書）；他的份額會託管，之後補上可驗證錢包且等級夠了，可以自己領回。
- 已存進共有帳的股利沒有退回發行公司的路徑；分割後才發的股利、託管中的股份之後的股利都沒有處理。
- 鏈上公開繼承人人數、比例、錢包位址與過戶紀錄（隱私代價）；姓名、日期、證號、案號不上鏈。
- 測試網沒有公開的 EVM 區塊瀏覽器：全站交易雜湊連到本站「交易查詢」頁（`#tx/<雜湊>`，經唯讀代理讀收據與事件解碼），也可用 RPC 或重查腳本查；日後有官方瀏覽器只要改 `web/src/TxLink.tsx` 的 `txUrl`。
- AI 不觸發任何過戶或分配。
- **下一步**（web3 強化計畫剩下的工作包）：W-E 質押中的 MEC 已於 11/18 測試網實測（見上）；W-D／W-F／W-G 與 M1～M4 已上線（11/17）；11/22 功能凍結。

## 依賴與設定

**依賴**

| 用途 | 需要 | 版本 |
|---|---|---|
| 引擎測試、網站、體驗 API | Node.js＋npm | 23.6 以上（引擎直接跑 .ts） |
| EVM 合約測試 | Foundry（forge） | v1.0.0（或用下方 Docker 指令） |
| ME 原生合約（CosmWasm）測試 | Docker（Rust 工具鏈在容器內） | — |
| 重查鏈上證據 | curl、jq、base64 | 任一近期版本 |

網站前端套件見 `web/package.json`（React 18.3.1、viem 2.21.45、Vite），體驗 API 見 `proxy-vercel/package.json`；`npm ci` 會照 lock 檔裝固定版本。

**設定**

- **只讀重查（評審用）不需要任何設定或金鑰**：腳本預設連 ME 測試網公開節點（EVM `http://118.175.0.249:8545`、ME REST `http://118.175.0.249:1317`，鏈編號 400）。
- 可用環境變數覆寫：`EVM_RPC`、`ME_REST`、`CHAIN_ID`；本機 anvil 演練加 `LOCAL_ANVIL=1`（指令見下方）。
- **自己架體驗 API 才需要的設定**（Vercel 環境變數，值不在倉庫裡）：`EVM_RPC`、`ME_REST`、`RELAY_TOKEN`，以及 `TRY_*` 系列（體驗用的拋棄式測試鑰、每日上限、ME 原生合約地址等，名稱見 `proxy-vercel/api/try/` 與 `web/server/`）。全部只用於 ME 測試網。
- 重跑測試網流程要 `.secrets` 裡的拋棄式測試鑰（不在倉庫）；只讀重查用不到。

## 啟動步驟
```bash
# 需要 Node 23.6 以上（引擎直接跑 .ts）、Foundry（forge）；Rust 測試用 Docker
git clone https://github.com/zuemen/succession-registrar.git succession-registrar && cd succession-registrar   # 公開倉庫（2026-12-01 起），不用登入
cd engine && node --test                                  # 51 項（2026-11-18 實測）：憑證、憑證包檢查、拆分預覽、應繼分（份數）、特留分、ME DidInfo 中繼（含規則 2b 公鑰型別）

cd ../contracts/succession-evm && forge test              # 113 項（7 個測試檔；單元 96＋模糊 5＋不變量 12，2026-11-13 實測、11/18 重跑 113 全過；含 EstateVault.t.sol 26 項）
#   Docker 版：docker run --rm -e FOUNDRY_OFFLINE=false -v "$PWD":/w -w /w --entrypoint forge ghcr.io/foundry-rs/foundry:v1.0.0 test

cd ../heir-vault && docker run --rm -v "$PWD":/code -w /code rust:1.81 cargo test   # v2 生前授權合約 14 項（11/18 WSL cargo 重跑 14 過）
cd ../heir-consent && cargo test                         # ME 錢包同意合約 v0.2：11 項（11/18 WSL cargo 實測；含合約直接查 KYC 3 項）

cd ../../web && npm install && npm run dev                # 前端 http://localhost:5173（開發代理接測試網，4 個入口、常駐案件、「自己按」與「即時讀鏈」都可用）
#   本機示範模式：開發伺服器才有「按最後一個簽名（本機示範）」，真的在遊樂場案件 Q2／Q3 上送第 3 個簽名並分割（每件只能一次；常駐案件 P 一律拒絕）。
#   要 .secrets 裡的拋棄式測試鑰；正式建置（npm run build）不含這一段。本機 anvil 演練：EVM_RPC=http://127.0.0.1:8646 HEARTH_LOCAL_OUT=out-local-v5-standing-p4.json npm run dev
(cd ../proxy-vercel && npm ci) && npm test                # 74 項（指定 tag 版本，2026-11-25 實測全過；main 最新是 75 項，多的 1 項是計時顯示測試；測試會載入 proxy-vercel 的 API 程式，所以先在 proxy-vercel 裝依賴；含「自己簽一次」「用你的 ME ID 參加」「ME 錢包」API）：讀鏈代理（只放行唯讀方法）、錯誤選擇器與 caseStatus 解碼、呼叫編碼、standing.json 不含金鑰、本機示範端點只收遊樂場、體驗案件清單沒有私鑰欄位
npm run build && npx wrangler@4 pages dev dist            # 和線上相同的環境（含讀鏈代理、安全標頭）http://127.0.0.1:8788
#   「自己簽一次」的寫入 API 在 proxy-vercel/（Vercel），部署前要設 secret，見 docs/部署_Cloudflare_Pages.md

# 重查第 5b 輪（任何人，不用金鑰、不送交易）
cd ../spike/evm && npm ci
timeout 300 node recheck.mjs                                         # 常駐案件 P 與對照組 C：16 項（預設讀 5b；查第 5 輪加參數 out-testnet-evm-v5-standing.json）
TAG=93ab011 timeout 300 node verify-round.mjs out-testnet-evm-v5b.json            # 第 5b 輪主輪：收據、位元組碼對 commit 93ab011、R／S 股數與股利、改派後新人仍被擋（37 項；要 forge）
TAG=93ab011 timeout 300 node verify-round.mjs out-testnet-evm-v5b-standing.json   # 常駐案件紀錄檔：收據、位元組碼、P／C／Q1、模組帳實（20 項；要 forge）
# 2026-12-02、12-04 重跑主輪：37 項過 35；位元組碼對 93ab011 的 10 項全過。沒過的 2 項檢查的是 11/12 當時的帳戶狀態（隊員 ME ID 託管股數、隊員主帳戶 nonce 0），之後鏈上狀態已變（託管 0、nonce 2）

# 重跑測試網（要 .secrets 裡的拋棄式測試鑰；會花少量測試幣；可續跑，已完成的步驟會跳過，另跑一輪請給新的 OUT）
cd ../../contracts/succession-evm && forge build
cd ../../spike/evm && ROUND=5b OUT=out-testnet-evm-v5b.json timeout 570 node flow-v5.mjs   # 第 5b 輪主輪；node export-web.mjs --v5 out-testnet-evm-v5b.json demo-case-v5b.json 產生 web/public/demo-case-v5b.json
ROUND=5b BASE_FILE=out-testnet-evm-v5b.json BASE_TAG=testnet-r5b OUT=out-testnet-evm-v5b-standing.json timeout 900 node standing-v5.mjs   # 常駐案件 P、對照組 C、遊樂場 Q1～Q3；node export-web.mjs --standing 產生 web/public/standing.json
OUT=out-testnet-estate.json timeout 870 node flow-estate.mjs           # 整份遺產金庫：部署 EstateVault、案件 E 一輪、常駐案件 F
#   本機演練：anvil --chain-id 400 --port 8645，然後 LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8645 OUT=out-local-v5.json node flow-v5.mjs
#   舊輪腳本（flow-v4.mjs、flow.mjs）對應舊合約，只留作紀錄。
```

## 指定 commit
交件指定：tag `submission-BEACON2026-1125`＝commit `8af38c946727695d401d2ae158cde03745c81456`（2026-11-25 版：連錢包優先 ME ID；這個 commit＝正式站上線版，評審請以這個 commit 為準。這個 commit 之後 main 上的 commit 只有：指定版本說明（`a3e4107`，純文件）、自測清單追加 1 個位址＋Demo 影片製作腳本＋文件（`f6b83b4`）、一處按鈕計時顯示修正＋測試 1 項（`7c9ec99`：「自己簽一次」按簽名後「處理中…（N 秒）」改成從 0 開始算），以及之後的純文件 commit；合約、體驗 API 的開案與簽名流程沒有變）。**指定 tag 裡的 README 是 11/25 當時的文字**（那時倉庫還是私有、commit 編號是 11/29 改寫歷史前的舊編號）；重查請以 main 的 README（這一份）為準，並使用 `TAG=93ab011`。歷史 tag 都保留不動：`submission-BEACON2026-freeze1122`（`5ad2cef`，11/22 功能凍結版；之後只改了錢包選擇的排序與文案，合約、體驗 API 的開案與簽名流程沒動）、`submission-BEACON2026-final`（`3ad8323`）、`submission-BEACON2026-1117`（`a44c478`）。

開發中的版本點：`beacon-start`（起手）→ `testnet-r3`（第 3 輪，已被取代）→ `testnet-r4`（第 4 輪，已被第 5 輪取代）→ `testnet-r5`（commit `2afdfab`，第 5 輪，已被 5b 取代）→ `testnet-r5b`（合約 commit `93ab011`：案件綁定經辦／覆核、撤件兩段式；第 5b 輪主輪、常駐案件與網站快照，11/12，**股份主線的證據**）→ 本人真 ME ID 領回（11/12）→ 整份遺產金庫 W-C（commit `b68364a`，11/12）→ 正式站「自己簽一次」改由 Vercel 執行並實測（`10e7a46`、`695a433`，11/13）→ 11/17 完整版（M1～M4、整份遺產／生前設定／動態／交易查詢頁上線、額度改鏈上計數，`d781c51`）。

## 11 月新增
本作品在賽期內（2026-11-11 起）開始寫。起手骨架 commit 打 tag `beacon-start`；`git log beacon-start..` 可看完整新增紀錄。

| 部分 | 新寫或既有 | 說明 |
|---|---|---|
| v3 繼承過戶模組 `contracts/succession-evm`（SuccessionModule、CredentialAnchor、IdentityRegistry、Compliance、SecurityToken）＋Foundry 測試 | 新寫（2026-11-11） | ERC-3643 的函式與事件名稱對齊 EIP-3643 原文；不是完整 T-REX（ONCHAINID、工廠、代理合約沒做） |
| v3 憑證包檢查與拆分預覽 `engine/src/succession.ts`、`vc.ts` 新增三種憑證 | 新寫 | 只用 Node 內建 crypto |
| v3 測試網流程 `spike/evm/flow.mjs`、前端工作台與繼承人頁 | 新寫 | — |
| v4 共有期間狀態機（EIP-712 逐人同意、推派代表與表決、MEC 股利共有帳）、ME DidInfo 中繼閘門 `engine/src/relay.ts`、`MeGate.t.sol`、`spike/evm/flow-v4.mjs` | 新寫（2026-11-11） | — |
| v4 前端（一分鐘看懂、股務代理工作台、繼承人頁）、唯讀讀鏈代理 `web/functions`、`web/server/proxy.js` | 新寫（2026-11-11） | Cloudflare Pages Functions；只放行唯讀 RPC 與 ME ID 資料查詢 |
| v5 收股錢包規則 2b、繼承鎖、股利 1e10 精度、中繼讀主帳戶公鑰型別、`flow-v5.mjs`、`standing-v5.mjs`、`recheck.mjs`、`verify-round.mjs`；前端常駐案件與唯讀「自己按」、本機示範模式 | 新寫（2026-11-12） | — |
| v5b 案件綁定受理當時的經辦／覆核、撤件兩段式（`requestCancel`／`cancelCase`）、`CaseBoundRegistrar.t.sol` | 新寫（2026-11-12） | — |
| W-B 本人真 ME ID 自證與領回 `spike/evm/real-me-claim.mjs` | 新寫（2026-11-12） | 只連 chain id 400；私鑰只在記憶體，紀錄不含私鑰 |
| W-C 整份遺產金庫 `contracts/succession-evm/src/EstateVault.sol`、`EstateVault.t.sol`、`spike/evm/flow-estate.mjs` | 新寫（2026-11-12） | 模組沒改 |
| W-A 「自己簽一次」頁 `web/src/Try.tsx`、體驗 API `proxy-vercel/api/try/`、`web/test/try.test.mjs` | 新寫（2026-11-12～13） | 改由 Vercel 執行（11/13） |
| M1～M4「用你的 ME ID 參加」`web/src/MeId.tsx`、`web/server/try-meid.js`；整份遺產 `Estate.tsx`、生前設定 `Plan.tsx`、鏈上動態 `Feed.tsx`、交易查詢 `TxLookup.tsx`、示範資產 faucet `try-estate.js`；鏈上計數額度 `try-quota.js`；`web/test/try-meid.test.mjs`、`quota-estate.test.mjs`、`e2e_full1117.py` | 新寫（2026-11-13～17） | 11/17 上線；說明 `docs/ME_ID應用強化_M1-M4.md` |
| ME 原生路線 `contracts/heir-consent`（CosmWasm）、`web/src/MeWallet.tsx`＋`meWalletLib.ts`、體驗端點 `/api/try/me-consent`（`proxy-vercel/api/try/[action].js` 分派到 `lib/try-meconsent.js`）、`spike/mewallet/`、`web/test/me-wallet.test.mjs` | 新寫（2026-11-17） | `window.meWallet` 參數格式讀自 Meta Earth Wallet 擴充原始碼（非公開介面） |
| v2 生前授權合約 heir-vault、應繼分與特留分、清點引擎 | 新寫 | 11 月起 |
| 撤銷「只有發行方能撤」的規則 | **既有（概念移植）** | ChainTrust 的 RevocationRegistry；本作品重寫 |
| `contracts/succession-evm/lib/forge-std` | 第三方（MIT／Apache-2.0） | Foundry 測試函式庫 v1.11.0 |

## 致謝與授權
- 本作品授權：MIT（見 LICENSE；本人 2026-11-17 確認）。第三方素材依各自授權，不在 MIT 範圍內。
- 第三方：見 docs/第三方素材與授權.md
- AI 工具使用：見 docs/AI使用聲明.md


## 附錄：歷次正式站實測秒數
主要數字只用 11/22 凍結版（開案 16.8 秒、簽名到分割 9.1 秒）。以下是其他日期的實測，依日期排列，留作紀錄；秒數會隨測試網出塊與伺服器冷啟動變動。

- **正式站實測（2026-11-13 10:10，Playwright 注入拋棄鑰錢包）**：案號 17、代幣 TRY-HEIR；開案 19.5 秒、簽名到分割 13.5 秒；簽章 tx `0x1fb4734b8b8bae2d2831bd5dc6026a631a3e3ca6db53d1117c833a3cb53262d7`（區塊 5,291,249）、分割 tx `0x94e7bfaa9bb628b5e84e7433439529aca991b66192d2d7d5423e89f3e90c85aa`（區塊 5,291,250）；評審位址鏈上持股 0 → 3,000；10 筆收據全部成功；一次性錢包流程也過；手機 390 寬無橫捲。紀錄 `spike/evm/out-testnet-evm-try-e2e.json`、截圖 `docs/screenshots/try/`。
- **正式站全流程實測（2026-11-17 12:2x，Playwright 注入拋棄鑰錢包，`web/test/e2e_full1117.py`）**：自己簽一次開案 23.6 秒、簽名到分割 14.3 秒，評審位址鏈上持股 0 → 3,000（簽章 tx `0xddc7d7d63d2ee10698024c8fbfce5dabc4f82a96099ef4f4f86a7a4fc52f9fa3` 區塊 5,363,234、分割 tx `0x601e13abdeceae2b59ce4308eb9de2ed1e07915aba57cfc36dffc275a53e94d0` 區塊 5,363,235）；用你的 ME ID 參加 1788228745704 → KYC 2、子帳戶、資料一致不重寫；生前設定計畫 4：setupPlan tx `0xaea330e7d6550d264f1bda289049ae19420db8febe764a5aad034b4686fb6071`（區塊 5,363,244），存入後 0.0001 MEC／50 dUSD／1 枚 dART，撤回後全部歸零，12 筆收據全部成功；整份遺產頁即時讀回 2/3、2/3；交易查詢頁從雜湊連結打開成功；7 頁 × 桌機 1280／手機 390 無橫捲、最小字 15px、console 0 錯誤。紀錄固定版本 `git show 5bd6914:spike/evm/out-testnet-e2e-full1117-live.json`（startSeconds 23.6、signSeconds 14.3；現存檔已被後來重跑覆寫）（本機版 `-local.json`）、截圖 `docs/screenshots/live/full1117_*`。
- **11/18 上線版再測（同一支腳本 `--part A/B`）**：開案 21.0 秒、簽名到分割 13.8 秒、3,000 股；ME ID 測試帳號 200；生前設定計畫 6 存入再撤回 12 筆收據；整份遺產 2/3、2/3；工作台「領回」、繼承人頁隊員格、原理頁三處都寫 11/12 自證並領回（區塊 5,283,343）；頁首膠囊「ME 測試網・即時・區塊 N」；ME 錢包卡顯示「體驗服務已開放」；9 頁 × 桌機 1440／手機 390 無橫捲、最小字 15px、console 0 錯誤。紀錄固定版本 `git show 3ad8323:spike/evm/out-testnet-e2e-full1117-live-A.json`（21.0／13.8）／`-B.json`、截圖 `docs/screenshots/live/final1118_*`。11/18 部署後再測：開案 24.1 秒、簽名到分割 13.8 秒（現存檔 `spike/evm/out-testnet-e2e-full1117-live-A.json`）。
- **11/22 凍結版再測（同一支腳本 `--part A/B`，tag `submission-BEACON2026-freeze1122`）**：開案 16.8 秒、簽名到分割 9.1 秒、3,000 股；9 頁 × 1440／390 無橫捲、最小字 15px、console 0；截圖 `docs/screenshots/live/freeze1122_*`，紀錄 `spike/evm/out-testnet-e2e-full1117-live-A.json`／`-B.json`。

## 出處
見 docs/數字出處.md。
