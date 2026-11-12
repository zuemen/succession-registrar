# 圍爐 Hearthround：證券型代幣的未分割遺產狀態機
**一般證券型代幣：1 筆交易轉走 9,000 股；圍爐：少 1 人簽，0 股移動。**（ME 測試網第 5 輪實測，任何人不用金鑰可重查：常駐案件案號 3，模組 `0x2c76341dc1c347605226ef7a5d4c4c7f7d8ce694`、代幣 DEMO-P `0xb1cb0ab3c903445dd88b56c7df46aed8872eebd2`，三位繼承人只簽了兩位，9,000 股仍全在共有帳；對照組 ERC-3643 `forcedTransfer` tx `0xf59c87f9f33b01c73c7930ce9cc74d9cc54239f2017872dccd991ac5f55a4d73`；重查 `cd spike/evm && npm ci && timeout 300 node recheck.mjs`）

**一句話**：圍爐 Hearthround 讓證券型代幣在繼承人還沒全部簽好之前一股都不動——一般代幣 1 筆交易就能把已故股東的股份全轉給一個人，圍爐少 1 人簽就是 0 股移動；稅閘、代表表決、共有期間股利與 ME ID 資格，都是為了守住死亡到分割之間這一段。

**English one-liner**: Hearthround keeps a deceased shareholder's security tokens from moving until every heir has signed — where a standard forced transfer moves all 9,000 shares to one person in one transaction, Hearthround moves zero with one signature missing; the estate-tax gate, representative voting, common-account MEC dividends and ME ID eligibility all exist to protect that window between death and partition.

> 舊名：繼承過戶所 Succession Registrar（2026-11-12 改名）；網址 `succession-registrar.pages.dev`、合約名、程式識別字與程式庫名稱沿用舊名。

> 比賽：MetaEarth Hackathon 2026: BEACON 台灣站｜賽道 3 鏈上金融與交易｜交件：2026-12-06 23:59（台灣時間）｜線上體驗：https://succession-registrar.pages.dev｜影片：<補>｜指定 commit：見下方「指定 commit」
> 狀態：**v5（2026-11-12）**：共有期間狀態機（逐人 EIP-712 分割同意、推派代表只能表決、MEC 股利入共有帳同筆撥付）、ME DidInfo 中繼閘門、收股錢包規則 2b 與繼承鎖已在 ME 測試網 EVM 跑完第 5 輪（tag `testnet-r5`；98 步、78 筆交易、模擬被擋 20 項、失敗 0；9,000 股三人均分各 3,000，股利帳實一致）；另有鏈上常駐案件、對照組與遊樂場（132 步、129 筆交易、失敗 0）。收股錢包只認三種來源（ME ID 的 sub_account／鏈上公鑰是 Keccak 型的主帳戶／主帳戶自己送一筆 EVM 交易自證），證明不了就不撥、先託管。示範人物、機構與憑證都是模擬；丙公司案 4 位繼承人中，有一位是隊員本人在測試網上真實的 ME ID（KYC 二級，唯讀中繼，本人沒有簽任何交易），其餘 3 位是測試網上既有的帳號（不是真人遺產）。
> 程式資料夾名 `heirscan` 是 11/11 賽期內發想階段的代號（舊名，不是賽前既有專案），沿用未改；commit 訊息裡的舊題名詞是賽期內改題紀錄。

SettleMint 把已故股東的過戶寫成一步人工 forced transfer，BaseLots 等 90 天就轉給指定受益人。台灣法律在死亡到遺產分割之間還有一段「公同共有」，我們把這一段做成 ME Network 上證券型代幣的狀態機，只主打一件事：**少一位繼承人簽名，股份一股都不動。** 完稅閘門、推派代表只能投票、共有期間 MEC 股利進共有帳、ME ID 資格不足就託管，都是為了守住這一段的功能。

## 目標使用者
- **證券型代幣發行平台與股務代理部（經辦與覆核）**：受理、送件、提分割案（經辦）；登記共有、分割（覆核）。
- **繼承人**：用自己的錢包推派代表、簽分割同意、領回託管份額；代表在股東會表決。
- **發行公司**：委任股務代理、設停止過戶期間、存共有期間股利。
- **適用範圍**：不在集保的代幣化股份（STO、未公開發行公司股權）。**上市櫃股票以集保帳簿為準，本作品不碰。**

## 待解決問題
被繼承人過世到遺產分割完成，常常要好幾個月。這段期間依台灣法律：遺產稅沒繳清不能移轉（遺贈稅法 §8、§42）；遺產屬全體繼承人公同共有，處分要全體同意（民法 §1151、§828Ⅲ）；共有的股份要推定一人行使股東權（公司法 §160Ⅰ），遺產可互推一人管理（§1152）；而公司照樣開股東會、照樣配股利。證券型代幣標準（ERC-3643）只有「凍結」與「一步 forced transfer」，沒有這段期間的狀態：誰能投票、股利放哪、誰簽了同意、稅有沒有繳清，最後都變成「誰有 agent 權限誰說了算」。

## 核心功能（狀態機）
`Opened`（受理、凍結）→ `Planned`（繼承系統表到齊，共有期間開始）→ `HeldInCommon`（完稅後登記公同共有）→ `Executed`（分割）
1. **稅沒繳清一股不動**：沒有有效完稅／免稅／同意移轉證明，不能登記共有、不能分割；撥轉前重新驗證，期間被撤銷或發行方被移出信任清單也擋。
2. **全體逐人簽才分割**：股務代理提出分割案後，每位繼承人用自己的錢包簽 EIP-712 `PartitionConsent`（含案號、代幣、被繼承人與繼承人 ME ID、分割內容雜湊、提案序號；domain 含 chainId 與合約位址）。簽章人必須是該繼承人登記的錢包，缺一人就留在共有；重送、冒名、跨案、換鏈、換提案、可塑簽章都擋。法院裁判書錨點可替代全體同意。
3. **推派代表只能表決**：繼承人用錢包推派，門檻是參數（以人數計，預設全體同意；實務對全體或多數決見解分歧）；代表 `castVote` 每議案一票、事件帶共有股數；合約沒有任何讓代表移轉、領取、分割股份的路徑。
4. **共有期間股利進共有帳**：發行公司存入 MEC（ME EVM 原生幣），分割時和股份同一筆依比例撥付（比例用「份數」寫，分母是全部份數相加：應繼分各 1/3 寫 `[1,1,1]`，9,000 股就是各 3,000 股；除不盡的餘數給最後一位份數不是 0 的人）；不合格繼承人的股份與股利一起託管，取得資格後由本人錢包一起領回；收款方拒收時改待領，不卡住整筆分割。
5. **ME 原生閘門**：正式身分註冊表只收中繼照 ME 鏈上 `/metaearth/did/didInfo` 寫入的 kycLevel、狀態、sub_account，連同同一高度讀到的主帳戶 auth 帳戶公鑰型別，並記查詢區塊高度；手動綁定與手填等級一律擋。**收股錢包規則 2b（只認三種來源，證明不了就不撥、先託管）**：① 該 ME ID 有 sub_account → 用 sub_account；② 沒有 sub_account、主帳戶鏈上公鑰是 Keccak 型（ethsecp256k1）→ 主帳戶的 0x 位址就是 EVM 錢包；③ 主帳戶公鑰還沒上鏈 → 主帳戶自己送一筆 EVM 交易 `proveMainAccount` 自證後才用。為什麼：Cosmos 型（secp256k1）主帳戶的位址沒有對應的 EVM 私鑰，股份撥過去會永遠動不了；而 Keccak 型主帳戶依鏈上規則建不了子帳戶（見 `tools/bind-subaccount/README.md`），也有 ME ID 根本沒有子帳戶（R 案隊員本人那一格就是；ME Pass 建的帳戶是哪一型，我們在鏈上還沒能證明），只認 sub_account 會把這些人全擋在外面。
6. **其他閘門**：停止過戶期間只有發行公司能設、期間內不能分割或領託管（股務準則 §41，類推）；經辦與覆核分開；同一被繼承人不能重複開案；鏈上 `RegisterChanged` 事件同步股東名簿（不主張法定效力）。
7. **憑證使用紀錄**：每次受理用到的憑證都留 `CredentialUsed` 事件，可追查哪份憑證用在哪一案。
8. **附錄：生前指定路徑（v2）**：本人生前有登記傳承計畫時，走 CosmWasm 生前授權合約（authz 代轉 MEC）。外觀接近加密遺囑，不放主線。

## 法律定位（重要）
- 本作品是股務代理用的工具，**不取代股務代理、不代替遺產稅申報**；合約只執行「憑證齊全＋規則通過＋覆核核准」後的決定。
- 鏈上名簿的法定效力在股東名簿（公司法 §165Ⅰ、股務準則 §30）；本作品定位為股務代理維護的名簿電子化載體，或與法定名簿同步，**要主管機關認可，不宣稱已有效力**。
- 台灣 STO 規範在本次讀到的範圍內**沒有繼承條文**；本作品是依股務處理準則 §24、§41 的類推設計，要在沙盒或函釋中認可。
- 印鑑與簽名（股務準則 §11、§19）改用繼承人登記錢包（ME ID 的子帳戶或主帳戶，見規則 2b）的 EIP-712 簽章，需要主管機關認可電子簽章。（本作品沒有做憑證皮夾。）
- 用 forced transfer 處理繼承不是新東西：ERC-3643 已有 forcedTransfer，SettleMint 手冊已列「已故持有人轉給受益人」為標準用途，BaseLots 做過死亡觸發轉指定受益人；Bron 做過錢包層級「全體受益人核准每筆交易」。本作品的差異在死亡到分割之間的共有狀態（完稅閘門、分割同意對整份遺產逐人簽一次並綁定應繼分與錢包、代表只能表決、股利共有帳同筆撥付、依 ME ID 託管）；正式新穎度查核相似度 2／5，只說「就我們查到的範圍沒有人做過」。
- EIP-712 分割同意能否取代紙本分割協議與印鑑，要主管機關認可；推派代表門檻是參數，不主張全體或多數決何者為定論。
- v2 生前指定的鏈上計畫**不是遺囑**，是死因贈與契約的鏈上履行機制（民法沒有死因贈與專條，實務多類推遺贈規定）。

## ME 使用方式
- **ME 測試網 EVM（chain id 400）**：繼承過戶模組、證券型代幣、身分註冊表、憑證錨點都部署在 ME 測試網 EVM，完整一輪的交易與常駐案件都在測試網（見「ME 使用證據」）。
- **ME ID（DidInfo 中繼）**：中繼程式 `engine/src/relay.ts` 讀 ME 測試網 REST `/metaearth/did/didInfo?did=<號碼>` 與主帳戶的 `/cosmos/auth/v1beta1/accounts/<位址>`（同一個區塊高度），把 kycLevel（TWO→2、ONE→1）、狀態、sub_account（bech32 解碼成 EVM 位址）、主帳戶與鏈上公鑰型別（驗過公鑰推得出主帳戶位址），連同區塊高度原樣寫進 `IdentityRegistry.relayDidInfo`。任何人可用同一網址與高度複核。收股錢包由合約依規則 2b 算（sub_account／Keccak 型主帳戶／主帳戶自證，三者都不成立就沒有錢包、份額託管）；KYC 等級 ≥ 2 且有可驗證錢包才能收股，不到就託管。**以前自己填、現在讀鏈上**：v3 由 oracle 直接寫模擬等級；v4 起正式註冊表（`manualIdentityAllowed=false`）手動登記與手填等級都會被擋。
- **限制**：測試網是 me-hub v2.0.16-7，EVM 合約不能直接讀 ME ID（#1491 未上），所以仍是鏈下中繼轉寫；升到 v2.0.18 後可改 WASM 直接查（選做）。
- **MEC**：共有期間股利用 MEC 結算（發行公司存進共有帳、分割時同筆撥付）；也是測試網手續費（注意：EVM 端 1 MEC＝10^16 wei，最小單位 1e10 wei，股利只收 1e10 的倍數，實測）。
- **ME 測試網 CosmWasm＋authz（v2 生前指定）**：生前授權合約 code id 15、`MsgExec` 分配已實測。

## 體驗方式
- **線上**：https://succession-registrar.pages.dev（Cloudflare Pages 靜態站＋唯讀讀鏈代理，讀鏈經 Vercel 備援代理；部署與架構 `docs/部署_Cloudflare_Pages.md`）。不用錢包、不用登入：
  1. **常駐案件即時狀態**（Demo 頁最上方，進頁面就自動讀鏈，標「即時」與區塊高度；讀不到標「快照」）：一行並排「一般證券型代幣：1 筆交易轉走 9,000 股｜圍爐：少 1 人簽，0 股移動」，下面三格簽名（兩格已簽、第三格未簽）與每人名下股數、共有帳 9,000 股。常駐案件是案號 3，第三位繼承人的私鑰產生後就丟了，永遠湊不齊 3/3。
  2. **自己按（唯讀）**：三個按鈕都只送模擬呼叫（eth_call），不送交易、不改任何狀態，鏈回什麼錯誤就當場顯示——「按分割」（覆核在只有 2/3 簽名時按分割 → `ConsentsIncomplete(2,3)`）、「發行公司硬轉 9,000 股」（發行公司把自己加回 agent 後強制轉共有帳 → `SuccessionLocked`）、「冒充第三位繼承人簽名」（非繼承人的簽章 → `BadSignature`）。
  3. **一分鐘看懂**：按「自動播放」，左邊現有做法、右邊本作品在測試網的實測，第 5 步看「缺一人簽，9,000 股一股都沒動」，第 6 步看「最後一人簽完，股份和股利同筆分好」。
  4. **股務代理工作台**：兩個案件 × 8 個關卡（受理、稅閘、共有、推派代表、逐人簽署、分割、託管、領回），每步附交易雜湊；丙公司案列出 4 位繼承人從 ME 鏈上讀回的驗證等級、收股錢包來源與結果（隊員那一格只顯示代號與結果）。
  5. **繼承人頁**：選一位繼承人，看份額、簽署狀態、推派的代表、股利共有帳、ME ID。
  6. **即時讀鏈**：從 ME 測試網讀回主要交易收據、持股與 ME ID 資料；測試網連不上時退回實測快照並標示。
- 截圖：`docs/screenshots/r5/`（第 5 輪，桌機＋手機，Playwright 真實瀏覽器）；舊版 `docs/screenshots/`（2026-11-11）。
- 本機：見「啟動步驟」；本機示範模式（真的在遊樂場案件上按最後一個簽名結案）只在開發伺服器出現。

## 啟動步驟
```bash
# 需要 Node 23.6 以上（引擎直接跑 .ts）、Foundry（forge）；Rust 測試用 Docker
git clone <倉庫連結> succession-registrar && cd succession-registrar
cd engine && node --test                                  # 50 項：憑證、憑證包檢查、拆分預覽、應繼分（份數）、特留分、ME DidInfo 中繼（含規則 2b 公鑰型別）

cd ../contracts/succession-evm && forge test              # 77 項：單元 65＋模糊 2＋不變量 10
#   Docker 版：docker run --rm -e FOUNDRY_OFFLINE=false -v "$PWD":/w -w /w --entrypoint forge ghcr.io/foundry-rs/foundry:v1.0.0 test

cd ../heir-vault && docker run --rm -v "$PWD":/code -w /code rust:1.81 cargo test   # v2 生前授權合約 14 項

cd ../../web && npm install && npm run dev                # 前端 http://localhost:5173（開發代理接測試網，三頁、常駐案件、「自己按」與「即時讀鏈」都可用）
#   本機示範模式：開發伺服器才有「按最後一個簽名（本機示範）」，真的在遊樂場案件 Q2／Q3 上送第 3 個簽名並分割（每件只能一次；常駐案件 P 一律拒絕）。
#   要 .secrets 裡的拋棄式測試鑰；正式建置（npm run build）不含這一段。本機 anvil 演練：EVM_RPC=http://127.0.0.1:8646 HEARTH_LOCAL_OUT=out-local-v5-standing-p4.json npm run dev
npm test                                                  # 12 項：讀鏈代理（只放行唯讀方法）、錯誤選擇器與 caseStatus 解碼、呼叫編碼、standing.json 不含金鑰、本機示範端點只收遊樂場
npm run build && npx wrangler@4 pages dev dist            # 和線上相同的環境（含讀鏈代理、安全標頭）http://127.0.0.1:8788

# 重查第 5 輪（任何人，不用金鑰、不送交易）
cd ../spike/evm && npm ci
timeout 300 node recheck.mjs                                         # 常駐案件 P 與對照組 C：16 項
timeout 300 node verify-round.mjs out-testnet-evm-v5.json            # 第 5 輪主輪：收據、位元組碼對 tag testnet-r5、R／S 股數與股利（30 項；要 forge）
timeout 300 node verify-round.mjs out-testnet-evm-v5-standing.json   # 常駐案件紀錄檔：收據、位元組碼、P／C／Q1、模組帳實（20 項；要 forge）

# 重跑測試網（要 .secrets 裡的拋棄式測試鑰；會花少量測試幣；可續跑，已完成的步驟會跳過，另跑一輪請給新的 OUT）
cd ../../contracts/succession-evm && forge build
cd ../../spike/evm && timeout 540 node flow-v5.mjs                   # 第 5 輪主輪 → out-testnet-evm-v5.json；node export-web.mjs --v5 產生 web/public/demo-case-v5.json
timeout 540 node standing-v5.mjs                                     # 常駐案件 P、對照組 C、遊樂場 Q1～Q3 → out-testnet-evm-v5-standing.json；node export-web.mjs --standing 產生 web/public/standing.json
#   本機演練：anvil --chain-id 400 --port 8645，然後 LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8645 OUT=out-local-v5.json node flow-v5.mjs
#   舊輪腳本（flow-v4.mjs、flow.mjs）對應舊合約，只留作紀錄。
```

## ME 使用證據
完整紀錄：`spike/結果_2026-11-12.md`（「第 5 輪」兩段）、`spike/evm/out-testnet-evm-v5.json`（主輪）、`spike/evm/out-testnet-evm-v5-standing.json`（常駐案件、對照組、遊樂場）；唯讀複核輸出 `spike/evm/verify-v5.json`、`spike/evm/verify-v5-standing.json`。ME 測試網 EVM 目前沒有找到公開區塊瀏覽器，請用 RPC 查：`cast receipt <交易雜湊> --rpc-url http://118.175.0.249:8545`，或用上面「啟動步驟」的 `recheck.mjs`、`verify-round.mjs`（不用金鑰）。

| 類 | 內容（ME 測試網 EVM，chain id 400；2026-11-12 第 5 輪，tag `testnet-r5`） |
|---|---|
| 主輪 | 98 步、成功 98、失敗 0；78 筆交易（含 3 筆撥測試幣）；eth_call 模擬被擋 20 項（14 種錯誤）；區塊 5277284～5277389 |
| 常駐案件紀錄 | 132 步、成功 132、失敗 0；129 筆交易（含 10 筆撥測試幣）；模擬被擋 3 種；區塊 5277601～5277793；之後 Q1 結案 2 筆（區塊 5277799、5277801） |
| SuccessionModule（1e10 精度＋繼承鎖） | `0x2c76341dc1c347605226ef7a5d4c4c7f7d8ce694` |
| 正式身分註冊表（只收 ME DidInfo 中繼） | `0x12292d65805fa937175255ff8dcc5a69f6a04a46` |
| 示範身分註冊表（模擬身分：S 案、常駐案件、規則 2b 示範） | `0xc1955cdb8aea6d83a7012de0950cf7628f62e7b5` |
| 憑證錨點 | `0x805e1162775c2028e4f98803d7d8276cddce6b69` |
| 丙公司代幣 DEMO-R（ME 原生身分）／丁公司代幣 DEMO-S（狀態機全套） | `0x1f91cbf3231055f2ee25aa907ad1cfe52efa2817`／`0xe0e0f0f116549e14b7d36b996a51c12b1c3b2a4a` |
| **常駐案件 P（案號 3；少 1 人簽，0 股移動）** | 代幣 DEMO-P `0xb1cb0ab3c903445dd88b56c7df46aed8872eebd2`；提案 `0x745129c82c64f3f8afaf1c7f50c69211214fbddc4c596faad2a0157c5edd5bae`；繼承人一、二的 EIP-712 簽章 `0x2b9751e2180dc70e18eb3a3ae8695e935ee20827a107d6d8f3efa28054744e6d`、`0x128933b3873137e5ea5afaf2cbe3560f8e22c748fbc60e0825882371601a4f53`；發行公司把自己加回 agent `0xc6d5a6543b3e83aeefc2fe7074b41cafd995321a6e07d6ef7bf862f534480050`（建立完成區塊 5277648）。讀回：狀態 HeldInCommon、簽章 2/3、共有帳 9,000 股＋300,000,000,000,000 wei、三位繼承人 0／0／0 股。第三位繼承人的私鑰產生後即丟棄 |
| 常駐案件上的三個模擬呼叫（不送交易） | 覆核在 2/3 時按分割 → `ConsentsIncomplete(2,3)`；發行公司（已加回 agent）強制轉共有帳 → `SuccessionLocked`；非繼承人冒簽第三格 → `BadSignature` |
| **對照組 C（一般 ERC-3643 forcedTransfer，不設繼承模組）** | 代幣 DEMO-C `0x357c608431a35a1c99a5f6d6a307eed0b6fd4a15`；agent 呼叫 `forcedTransfer` **1 筆交易轉走 9,000 股**：tx `0xf59c87f9f33b01c73c7930ce9cc74d9cc54239f2017872dccd991ac5f55a4d73`（區塊 5277663，gasUsed 77,958）；需要的其他繼承人簽章 0、檢查的憑證 0 |
| ME 中繼 DidInfo（1788228745701／702／703／2602273538161，ME 高度 5277309／5277311／5277312／5277316） | `0xc2c33b2cca6a986991873cde0ef9be05f65300a256ab1872c32523a6325a006f`、`0x13d9cd95f3971bf6ea41a7a16957ac309ffcc958e105527808a203a19a13ecf0`、`0xbee8ff0c220e72f5aee9fce6b9aa3d89065311b85bbcb0e016147cecc96f21d1`、`0x375f7e752c8bfd53312c869fe6a7255c0fa7ae328aa5572e9fbf59f309ec4c35`；隊員 ME ID 那一筆的號碼、位址與 tx 見 spike 結果檔 |
| 丙、丁公司 setSuccessionModule（繼承鎖生效） | `0xb90c22ddd32fdbb7d0818284ff4f04ab9b199182a4e179cb558c636aa0ab40e5`、`0x8b815a7d318428ae3c3746ec587e0d0613d637a50cfb7446ae177cb7204bf1ab` |
| R 案（丙公司 10,000 股＋0.03 MEC，4 位繼承人，份數 [1,1,1,1]）：法院裁判書替代全體同意 → 覆核分割 | `0x865b266168f8fd531bf695941bb947101bcf0f3a38941f9679d5e692ff7a8d9c`（區塊 5277339）。1788228745702、703：sub_account 各收 2,500 股＋75,000,000,000,000 wei；**隊員本人的真實 ME ID**（KYC 二級，唯讀中繼，本人沒有簽任何交易）：主帳戶公鑰沒上鏈、帳戶型別鏈上證明不了 → 2,500 股＋75,000,000,000,000 wei **託管**，只有主帳戶自己送 `proveMainAccount` 自證後才能領；2602273538161（KYC 一級、沒有子帳戶）→ 2,500 股＋75,000,000,000,000 wei 託管 |
| S 案（丁公司 9,000 股；股利 0.03＋0.02 MEC；模擬身分）：全體推派配偶、代表表決、三人 EIP-712 簽章 | 推派到齊 `0x45fc5670e0851b4f829d2adf2c5e3492daa3a2eb7d7623de781f53966a8c6adf`；表決 `0x5c82b83fa0aeff7e563a1d339aa60998050e553099b47ec0ed1f6b7d960e2135`；簽章 `0x4ee24da74eb426fec0b89c2ba62ee08f73dd23be4288197b591d45054bd7b7b4`、`0x04eda2c21918f26d1ed420dc238e4b0e7d62ce7a7334963a5f108deeade2370a`、`0xfb2dd8e85240f23f7069d7609e2cba461a34d4aadeb1db43785f5513771854ca` |
| S 案：全體到齊 → 9,000 股分成 **3,000／3,000／3,000**＋0.05 MEC 同筆撥付、次子託管 | `0x905f506d65c628cc60fd40f1c53104de67e709c2017496edf35a343e750670d6`（區塊 5277382） |
| S 案：次子取得資格後自己領回 3,000 股＋股利 | `0xb951fcea202d0c3c05f398a3c2f4314128c660e07921b1aec8e677b1c4d3912d`（區塊 5277385） |
| S 案股利精度核對 | 配偶、長子分割前後餘額差各 166,660,000,000,000 wei＝事件記的金額；次子託管與領回各 166,680,000,000,000 wei；R、S 結束後模組 MEC 餘額 150,000,000,000,000＝`dividendHeld` 150,000,000,000,000（帳實一致；已被第 5 輪取代的第 4 輪曾少 1e10 wei，本輪沒有再出現）。加上常駐案件與遊樂場後現為 1,050,000,000,000,000＝1,050,000,000,000,000 |
| 遊樂場 Q1（案號 4）結案 | 第 3 位簽章 `0xad2198220415ff1acc227405b6328bb4c1da0bd57f3b8899d804482ca1658514`（區塊 5277799）→ 覆核分割 `0xa8b5514bb4f96b5c4f86d95d62e87810dfbf68d41c11361057ddca81abb55d36`（區塊 5277801）：三人各 3,000 股＋100,000,000,000,000 wei。Q2、Q3（案號 5、6）留在簽章 2/3 給影片與外部試用 |
| 規則 2b 示範（**模擬**：示範註冊表、模擬 DidInfo、拋棄鑰） | K1 主帳戶公鑰 Keccak 型 → 來源 2 `0x914e197beecda91e509f24498543f6594f16223e749269acb99e4e6440f043b9`；K2 公鑰未登記 → 沒有錢包 `0x7500452701d7ab408edc613355eb0d6b9e5051a4ff993211ade0e04bb6f09403`；K2 自己送 `proveMainAccount` → 來源 3 `0x948051fda013278f0d03e21073004e32a7d14eaa6d904f9bd00c15734f6c10e4`；陌生位址替 K2 自證 → `NotMainAccount`（模擬呼叫） |
| 被擋下的動作（主輪 20 項，eth_call 模擬，未上鏈） | 手動綁定／手填等級 `ManualIdentityDisabled`、舊高度 `StaleMeHeight`、陌生位址替隊員或 K2 自證 `NotMainAccount`、已移除 agent 的發行公司強制過戶 `NotAgent`、未完稅登記共有 `TaxClearanceMissing`、缺簽分割 `ConsentsIncomplete`、重送 `AlreadyConsented`、冒名 `BadSignature`、跨案 `WrongStatus`、2/3 時表決與非代表表決 `NotRepresentative`、代表提分割 `NotOperator`、代表分割 `NotApprover`、代領 `NothingEscrowed`、未合格領 `NotEligible` |

誠實界線：
- R 案的 4 位繼承人中，只有隊員那一格是真人（隊員本人在測試網上的 ME ID，唯讀中繼，本人沒有簽任何交易、沒有任何資產或交易進他的帳號：主帳戶 EVM nonce 0、DEMO-R 餘額 0）；1788228745701～703 是連號的測試帳號，2602273538161 是交易很頻繁的服務帳號（KYC 一級、沒有子帳戶），都不是真人遺產。我們沒有這些 ME ID 的私鑰，所以 R 案走法院裁判書。
- 隊員帳戶型別在鏈上**未能證明**（主帳戶公鑰沒上鏈），所以那一格是託管；第 5 輪沒有示範隊員本人自證與領回（實測狀態：託管中）。
- 規則 2b 的來源 2（Keccak 主帳戶）與來源 3（主帳戶自證）在測試網上**只有模擬身分示範**（K1、K2 是拋棄鑰，DidInfo 是 oracle 寫入的模擬值，meHeight 填 1，不是 ME 鏈高度），沒有真 ME ID 走過這兩條路。
- S 案、常駐案件 P、對照組 C、遊樂場 Q 都用示範註冊表（可手動登記、KYC 由 oracle 寫入），身分都是模擬；對照組用的是本 repo 的 ERC-3643 最小實作（forcedTransfer 語意對齊 EIP-3643 原文），不是 T-REX 官方部署，只證明這個標準介面允許 agent 一筆轉走，不是指控任何產品。
- 我們仍持有常駐案件 P 的經辦、覆核與模擬法院的測試鑰，理論上能走裁判書路徑結案或重新提案；我們承諾不動 P，任何變動都會在鏈上留下事件，`recheck.mjs` 會一併檢查提案序號仍是 1、狀態仍是共有、簽章仍是 2。
- 第 4 輪（tag `testnet-r4`，模組 `0x7d90626e9ed475ee3865c6c57dd173a3b7b7d0e4`）已被第 5 輪取代；紀錄保留在 `spike/evm/out-testnet-evm-v4-r4.json` 與結果檔第 4 輪段落，不當作證據。

第 3 輪（tag `testnet-r3`，模組 `0x92ce7050ce1ad23d4d6f747c9c574cf42918206b`）、v3 第 2 輪（模組 `0x32dca192a4a05bda38a389442ca4490a5a1c48b8`，`spike/evm/out-testnet-evm.json`）與第 1 輪（`spike/evm/out-testnet-evm_第1輪_已被取代.json`）都已被取代，不當作證據。

## 指定 commit
<交件時補：commit 雜湊與 tag `submission-BEACON2026-<日期>`；評審請以這個 commit 為準>

開發中的版本點：`beacon-start`（起手）→ `testnet-r3`（第 3 輪，已被取代）→ `testnet-r4`（第 4 輪，已被第 5 輪取代）→ `testnet-r5`（commit `fec0e06`，第 5 輪主輪與常駐案件的合約版本；tag 之後合約沒有再改）→ 前端接第 5 輪（常駐案件即時讀鏈、唯讀版「自己按」、R 案 4 位繼承人，11/12）。

## 11 月新增
本作品在賽期內（2026-11-11 起）開始寫。起手骨架 commit 打 tag `beacon-start`；`git log beacon-start..` 可看完整新增紀錄。

| 部分 | 新寫或既有 | 說明 |
|---|---|---|
| v3 繼承過戶模組 `contracts/succession-evm`（SuccessionModule、CredentialAnchor、IdentityRegistry、Compliance、SecurityToken）＋Foundry 測試 | 新寫（2026-11-11） | ERC-3643 的函式與事件名稱對齊 EIP-3643 原文；不是完整 T-REX（ONCHAINID、工廠、代理合約沒做） |
| v3 憑證包檢查與拆分預覽 `engine/src/succession.ts`、`vc.ts` 新增三種憑證 | 新寫 | 只用 Node 內建 crypto |
| v3 測試網流程 `spike/evm/flow.mjs`、前端工作台與繼承人頁 | 新寫 | — |
| v4 共有期間狀態機（EIP-712 逐人同意、推派代表與表決、MEC 股利共有帳）、ME DidInfo 中繼閘門 `engine/src/relay.ts`、`MeGate.t.sol`、`spike/evm/flow-v4.mjs` | 新寫（2026-11-11） | — |
| v4 前端（一分鐘看懂、股務代理工作台、繼承人頁；當時讀第 4 輪實測資料，已被第 5 輪取代）、唯讀讀鏈代理 `web/functions`、`web/server/proxy.js` | 新寫（2026-11-11） | Cloudflare Pages Functions；只放行唯讀 RPC 與 ME ID 資料查詢 |
| v5 收股錢包規則 2b、繼承鎖、股利 1e10 精度（合約與 `MeGate.t.sol`、`SuccessionLock.t.sol`）、中繼讀主帳戶公鑰型別、`spike/evm/flow-v5.mjs`、`standing-v5.mjs`、`recheck.mjs`、`verify-round.mjs`；前端常駐案件與唯讀「自己按」、本機示範模式 | 新寫（2026-11-12） | — |
| v2 生前授權合約 heir-vault、應繼分與特留分、清點引擎 | 新寫 | 11 月起 |
| 撤銷「只有發行方能撤」的規則 | **既有（概念移植）** | ChainTrust 的 RevocationRegistry；本作品重寫 |
| `contracts/succession-evm/lib/forge-std` | 第三方（MIT／Apache-2.0） | Foundry 測試函式庫 v1.11.0 |

## 限制與下一步
- **信任假設（現況）**：代幣設了繼承模組（`setSuccessionModule`，只能設一次，模組也不能被移除 agent）之後，案件進行中被繼承人位址與共有帳（含託管）的股份只有模組能動；發行公司就算把自己加回 agent、強制過戶也會被 `SuccessionLocked` 擋（常駐案件 P 實測：加回 agent 的交易成功，強制轉共有帳的模擬呼叫被擋）。**這道鎖的邊界**：登記公同共有（`HeldInCommon`）之後沒有撤件路徑，發行公司改派股務代理、加回 agent 都動不了共有帳，只剩全體簽章或法院裁判書錨點兩條路；但在 `Opened`／`Planned`（股份還在被繼承人位址）時，現任經辦或覆核可以 `cancelCase` 撤件、撤件後解鎖，而 `appointRegistrar` 沒有檢查案件狀態、發行公司隨時可以改派股務代理——所以登記共有之前，「改派股務代理 → 撤件 → 加回 agent → `forcedTransfer`」這條路合約沒有硬擋，靠的是股務代理獨立與鏈上事件留痕。agent 的 `mint`（增發稀釋）也不在繼承鎖範圍。下一步：有進行中案件時禁止改派股務代理、撤件改成經辦與覆核兩步。仍然存在的信任：身分註冊表擁有者（決定信任哪個中繼與憑證發行方；示範註冊表可手動登記）、中繼（鏈下程式照 DidInfo 轉寫）、憑證發行方（戶政、國稅局、法院、公證人，目前都是模擬）；我們仍持有常駐案件的經辦、覆核與模擬法院測試鑰（見「ME 使用證據」誠實界線）。沒設繼承模組的代幣與一般 ERC-3643 相同，agent 一筆 forcedTransfer 就能單方過戶（對照組）。
- 「被擋下」的動作是用 eth_call 模擬呼叫驗證合約會拒絕，沒有上鏈的失敗交易。
- 憑證發行方（戶政、國稅局、公證人）都是模擬；人物與 KYC 等級是模擬值（R 案隊員那一格與 3 個測試網既有帳號除外，它們的 KYC 等級讀自 ME 鏈上）。
- 合約不能直接讀 ME ID：KYC 等級、sub_account 與主帳戶公鑰型別由中繼照 ME 鏈上 DidInfo 與 auth 帳戶轉寫（中心化的一環，每筆寫入有事件與 ME 查詢高度，可複核）。
- 隊員本人的帳戶型別在鏈上未能證明（主帳戶公鑰沒上鏈），所以 R 案那一格是託管、不是直接撥付；要等他用主帳戶送一筆 `proveMainAccount` 自證才能領回，第 5 輪沒有做這一步。
- 規則 2b 的來源 2（Keccak 型主帳戶）與來源 3（主帳戶自證）在測試網上只有模擬身分示範，沒有真 ME ID 走過。
- 沒有公開的寫入互動：線上網站只讀鏈，「自己按」三個按鈕都是模擬呼叫。原因是寫入要有人出手續費與持有金鑰，放在公開網頁上會被濫用，也可能誤動常駐案件；真的按最後一個簽名只在本機示範模式（開發伺服器、遊樂場案件、每件一次）。
- 表決是最小介面（每議案一票、事件帶股數），沒有做股東會議案登錄與計票；推派代表門檻以人數計，沒有做「人數＋應有部分」雙重門檻。
- 完稅證明沒有綁到「哪幾檔股票」；已撥轉後的更正（繼承系統表錯）沒有做成功能。
- 收股錢包在送件時依規則 2b 算定：送件時三種來源都不成立的繼承人不能簽分割同意、也不能推派代表（這種案件目前只能走法院裁判書）；他的份額會託管，之後補上可驗證錢包（建子帳戶，或用主帳戶自證）且等級夠了，可以自己領回。
- 已存進共有帳的股利沒有退回發行公司的路徑（案件卡在未完稅時會一直留在共有帳）；分割後才發的股利、託管中的股份之後的股利都沒有處理。
- 鏈上公開繼承人人數、比例、錢包位址與過戶紀錄（隱私代價）；姓名、日期、證號、案號不上鏈。
- 前端重播測試網紀錄並即時讀鏈，不從瀏覽器送交易。
- AI 不觸發任何過戶或分配。

## 致謝與授權
- 本作品授權：見 LICENSE.md（待本人確認，預設 MIT）
- 第三方：見 docs/第三方素材與授權.md
- AI 工具使用：見 docs/AI使用聲明.md

## 出處
見 docs/數字出處.md。
