# 圍爐 Hearthround：證券型代幣的未分割遺產狀態機
**缺 1 人簽 → 0 股移動**（ME 測試網第 4 輪實測：三位繼承人只簽了兩位，分割被合約擋下 `ConsentsIncomplete`，9,000 股一股未動） （第 4 輪以模擬呼叫確認；第 5 輪改成鏈上常駐案件，可自行重查）

**一句話**：圍爐 Hearthround 讓證券型代幣在繼承人還沒全部簽好之前一股都不動——少 1 人簽，就是 0 股移動；稅閘、代表表決、共有期間股利與 ME ID 資格，都是為了守住死亡到分割之間這一段。

> 舊名：繼承過戶所 Succession Registrar（2026-11-12 改名）；網址 `succession-registrar.pages.dev`、合約名、程式識別字與程式庫名稱沿用舊名。

> 比賽：MetaEarth Hackathon 2026: BEACON 台灣站｜賽道 3 鏈上金融與交易｜交件：2026-12-06 23:59（台灣時間）｜線上體驗：https://succession-registrar.pages.dev｜影片：<補>｜指定 commit：見下方「指定 commit」
> 狀態：**v4（2026-11-11）**：共有期間狀態機（逐人 EIP-712 分割同意、推派代表只能表決、MEC 股利入共有帳同筆撥付）與 ME DidInfo 中繼閘門已在 ME 測試網 EVM 跑完第 4 輪（審查修正後重新部署；89 步、73 筆交易、失敗 0；9,000 股三人均分各 3,000）。示範人物、機構與憑證都是模擬；丙公司案 的 ME ID 是測試網上真實存在的樣本（唯讀，不是真人遺產）。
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
5. **ME 原生閘門**：正式身分註冊表只收中繼照 ME 鏈上 `/metaearth/did/didInfo` 寫入的 kycLevel、狀態、sub_account，並記查詢區塊高度；**收股錢包就是該 ME ID 的 sub_account**（同一把私鑰的 EVM 位址），手動綁定與手填等級一律擋。
6. **其他閘門**：停止過戶期間只有發行公司能設、期間內不能分割或領託管（股務準則 §41，類推）；經辦與覆核分開；同一被繼承人不能重複開案；鏈上 `RegisterChanged` 事件同步股東名簿（不主張法定效力）。
7. **憑證使用紀錄**：每次受理用到的憑證都留 `CredentialUsed` 事件，可追查哪份憑證用在哪一案。
8. **附錄：生前指定路徑（v2）**：本人生前有登記傳承計畫時，走 CosmWasm 生前授權合約（authz 代轉 MEC）。外觀接近加密遺囑，不放主線。

## 法律定位（重要）
- 本作品是股務代理用的工具，**不取代股務代理、不代替遺產稅申報**；合約只執行「憑證齊全＋規則通過＋覆核核准」後的決定。
- 鏈上名簿的法定效力在股東名簿（公司法 §165Ⅰ、股務準則 §30）；本作品定位為股務代理維護的名簿電子化載體，或與法定名簿同步，**要主管機關認可，不宣稱已有效力**。
- 台灣 STO 規範在本次讀到的範圍內**沒有繼承條文**；本作品是依股務處理準則 §24、§41 的類推設計，要在沙盒或函釋中認可。
- 印鑑與簽名（股務準則 §11、§19）改用 ME ID 子帳戶錢包的 EIP-712 簽章，需要主管機關認可電子簽章。（本作品沒有做憑證皮夾。）
- 用 forced transfer 處理繼承不是新東西：ERC-3643 已有 forcedTransfer，SettleMint 手冊已列「已故持有人轉給受益人」為標準用途，BaseLots 做過死亡觸發轉指定受益人；Bron 做過錢包層級「全體受益人核准每筆交易」。本作品的差異在死亡到分割之間的共有狀態（完稅閘門、分割同意對整份遺產逐人簽一次並綁定應繼分與錢包、代表只能表決、股利共有帳同筆撥付、依 ME ID 託管）；正式新穎度查核相似度 2／5，只說「就我們查到的範圍沒有人做過」。
- EIP-712 分割同意能否取代紙本分割協議與印鑑，要主管機關認可；推派代表門檻是參數，不主張全體或多數決何者為定論。
- v2 生前指定的鏈上計畫**不是遺囑**，是死因贈與契約的鏈上履行機制（民法沒有死因贈與專條，實務多類推遺贈規定）。

## ME 使用方式
- **ME 測試網 EVM（chain id 400）**：繼承過戶模組、證券型代幣、身分註冊表、憑證錨點都部署在 ME 測試網 EVM，完整一輪的交易都在測試網（見「ME 使用證據」）。
- **ME ID（DidInfo 中繼）**：中繼程式 `engine/src/relay.ts` 讀 ME 測試網 REST `/metaearth/did/didInfo?did=<號碼>`，把 kycLevel（TWO→2、ONE→1）、狀態、sub_account（bech32 解碼成 EVM 位址）與回應標頭的區塊高度，原樣寫進 `IdentityRegistry.relayDidInfo`。任何人可用同一網址與高度複核。收股錢包＝sub_account；KYC 等級 ≥ 2 才能收股，不到就託管。**以前自己填、現在讀鏈上**：v3 由 oracle 直接寫模擬等級；v4 正式註冊表（`manualIdentityAllowed=false`）手動登記與手填等級都會被擋。
- **限制**：測試網是 me-hub v2.0.16-7，EVM 合約不能直接讀 ME ID（#1491 未上），所以仍是鏈下中繼轉寫；升到 v2.0.18 後可改 WASM 直接查（選做）。
- **MEC**：共有期間股利用 MEC 結算（發行公司存進共有帳、分割時同筆撥付）；也是測試網手續費（注意：EVM 端 1 MEC＝10^16 wei，實測）。
- **ME 測試網 CosmWasm＋authz（v2 生前指定）**：生前授權合約 code id 15、`MsgExec` 分配已實測。

## 體驗方式
- **線上**：https://succession-registrar.pages.dev（Cloudflare Pages 靜態站＋唯讀讀鏈代理，讀鏈經 Vercel 備援代理；部署與架構 `docs/部署_Cloudflare_Pages.md`）。不用錢包、不用登入：
  1. **一分鐘看懂**：按「自動播放」，左邊現有做法、右邊本作品在測試網的實測，第 5 步看「缺一人簽，9,000 股一股都沒動」，第 6 步看「最後一人簽完，股份和股利同筆分好」。
  2. **股務代理工作台**：兩個案件 × 8 個關卡（受理、稅閘、共有、推派代表、逐人簽署、分割、託管、領回），每步附交易雜湊；丙公司案列出從 ME 鏈上讀回的驗證等級與子帳戶錢包。
  3. **繼承人頁**：選一位繼承人，看份額、簽署狀態、推派的代表、股利共有帳、ME ID。
  4. **即時讀鏈**：從 ME 測試網讀回主要交易收據、持股與 ME ID 資料；測試網連不上時退回實測快照並標示。
- 截圖：`docs/screenshots/`（桌機與手機各 6 張，2026-11-11）。
- 本機：見「啟動步驟」。

## 啟動步驟
```bash
# 需要 Node 23.6 以上（引擎直接跑 .ts）、Foundry（forge）；Rust 測試用 Docker
git clone <倉庫連結> succession-registrar && cd succession-registrar
cd engine && node --test                                  # 39 項：憑證、憑證包檢查、拆分預覽、應繼分（份數）、特留分、ME DidInfo 中繼

cd ../contracts/succession-evm && forge test              # 58 項：單元 47＋模糊 2＋不變量 9
#   Docker 版：docker run --rm -e FOUNDRY_OFFLINE=false -v "$PWD":/w -w /w --entrypoint forge ghcr.io/foundry-rs/foundry:v1.0.0 test

cd ../heir-vault && docker run --rm -v "$PWD":/code -w /code rust:1.81 cargo test   # v2 生前授權合約 14 項

cd ../../web && npm install && npm run dev                # 前端 http://localhost:5173（開發代理接測試網，三頁與「即時讀鏈」都可用）
npm test                                                  # 讀鏈代理 5 項（只放行唯讀方法）
npm run build && npx wrangler@4 pages dev dist            # 和線上相同的環境（含讀鏈代理、安全標頭）http://127.0.0.1:8788

# 重跑測試網一輪（要 .secrets 裡的拋棄式測試鑰；會花少量測試幣）
cd ../contracts/succession-evm && forge build
cd ../../spike/evm && npm install && OUT=out-testnet-evm-v4-r4.json node flow-v4.mjs     # v4 第 4 輪（預設檔名是第 3 輪紀錄，不帶 OUT 會整輪跳過）；node export-web.mjs --v4 out-testnet-evm-v4-r4.json 4 產生 web/public/demo-case-v4.json（flow.mjs 是 v3 第 2 輪，對應舊合約）
#   本機演練：anvil --chain-id 400 --port 8645，然後 LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8645 OUT=out-local-v4.json node flow-v4.mjs
```

## ME 使用證據
完整紀錄：`spike/結果_2026-11-12.md`（「第 4 輪（v4 審查修正後）」段落）、`spike/evm/out-testnet-evm-v4-r4.json`。ME 測試網 EVM 目前沒有找到公開區塊瀏覽器，請用 RPC 查：`cast receipt <交易雜湊> --rpc-url http://118.175.0.249:8545`。

| 類 | 內容（ME 測試網 EVM，chain id 400；2026-11-11 第 4 輪，tag `testnet-r4`：89 步、73 筆交易、模擬被擋 16 項（12 種錯誤）、失敗 0；區塊 5264096～5264169） |
|---|---|
| SuccessionModule v4（份數版） | `0x7d90626e9ed475ee3865c6c57dd173a3b7b7d0e4` |
| 正式身分註冊表（只收 ME DidInfo 中繼） | `0xdbe994f24debb5ed3cf80b9e8274428a50942301` |
| 示範身分註冊表（丁公司案模擬身分） | `0x55b689976fa0a0cb234980d0bfa113843d274c94` |
| 憑證錨點 | `0x0b175dbfc2f7a8b6d33123cb964aedb82f8deb3c` |
| 丙公司代幣 DEMO-R（ME 原生身分）／丁公司代幣 DEMO-S | `0x97475c829dce0783d5b5fd9bad0d1dbe25eafe5d`／`0x5935fed2cf037f63aba919b9c040061381fa1fee` |
| ME 中繼 DidInfo（1788228745701／702／703／2602273538161，ME 高度 5264111～5264114） | `0x7173e767cd9978c2499d512687174e1a0e0dadbb2f3a979f94d6415b3fa95a20`、`0xe3cec7ff9f4e04203c74543ea55156db47a551e41d20c1dcf61aab23add4f0f7`、`0x1becbc2e4751c8ce34444a03ff5c94c2fd7ea445fb63eb5d89b980e9adfdd59b`、`0x4b3a957e59b243e2f78954c1ba7d8a586080a4de8ae362d4045125adb10d4258` |
| 丙公司案：完稅後登記公同共有 | `0x97697fac8dd4903129f9b04afbcaa681ac348ca023ae23b2107fc6f1d073df64` |
| 丙公司案：丙公司存共有期間股利 0.03 MEC | `0x63cf448726b6f7df4a0955838d21705f2e2b671e7debcb91cdca01b039c22b0a` |
| 丙公司案：法院裁判書替代同意 → 10,000 股分成 3,333／3,333／3,334（餘數給最後一位）、股利各 0.01 MEC 同筆撥到 sub_account、KYC 一級者託管 | `0x60256e78f967217acf170e19ef06c4b9a524f929c11378df0df41d90a9ba72de` |
| 丁公司案：全體推派配偶為代表（三人到齊才成立） | `0x3d6da5558c96a2d95e0a5789beedb9ed60d9e9fd4b87a4bf24db0a21326b0313` |
| 丁公司案：代表就 9,000 股表決 | `0x7bbec86d23d2d13c2b341353e50db2ba62c6e86266667e0bfdea8e16ecf5abc9` |
| 丁公司案：三人 EIP-712 簽章送出 | `0x7d7e4123324c07d08186f78f609a62c95c1c1efe3bdfad880755a315f05757ea`、`0xba5cc798acea7707711c903139832597a510496019a6bd0b5b2f32bc4a3ebf97`、`0x0665af7b57ef0b2132d6ebebf37e6c54da76c99b228ac76f86e78dbaca8a319e` |
| 丁公司案：全體到齊 → 9,000 股分成 **3,000／3,000／3,000**＋0.05 MEC 同筆撥付、次子託管 | `0x4a8a5f322b8d38247aeb16cdafe8318c53871ab75c805586805d42dcac0f8296` |
| 丁公司案：次子取得資格後自己領回股份＋股利 | `0x5e8a213104b56c98ce426c58b3f229ab939bee73b56125436cb2170151d0c611` |
| 被擋下的動作（eth_call 模擬，未上鏈） | 手動綁定／手填等級 `ManualIdentityDisabled`、舊高度 `StaleMeHeight`、未完稅登記共有 `TaxClearanceMissing`、缺簽分割 `ConsentsIncomplete`、重送 `AlreadyConsented`、冒名 `BadSignature`、跨案 `WrongStatus`、2/3 時表決與非代表表決 `NotRepresentative`、代表提分割 `NotOperator`、代表分割 `NotApprover`、代領 `NothingEscrowed`、未合格領 `NotEligible` |

誠實界線：
- 丙公司案 的身分是真鏈上資料，但我們沒有那些 ME ID 的私鑰，所以丙公司案走法院裁判書；丁公司案 能示範逐人簽與代表，但身分是模擬。要合一需隊員用自己的 ME ID 建子帳戶當繼承人。
- 丙公司案 的 4 個 ME ID 是測試網上既有的紀錄，不是真人：1788228745701～703 是連號的測試帳號（主帳戶與子帳戶在鏈上 auth 模組登記的是同一把公鑰，獨立審查 2026-11-11 唯讀複核），2602273538161 是一個交易很頻繁的服務帳號（KYC 一級、沒有子帳戶）。
- ME EVM 原生幣最小單位是 1e10 wei：S 案 0.05 MEC 三人均分時事件記 166,666,666,666,666 wei，實際到帳 166,660,000,000,000 wei，模組餘額比帳上託管股利少 1e10 wei（第 4 輪實測；原因是推論，見結果檔第 4 輪「新發現」）。**合約已修（本機測試 58／58 過，待第 5 輪上鏈驗證）**：股利存入只收 1e10 倍數，每份捨到 1e10 倍數、尾數給最後一位（不合格就連尾數託管），第 4 輪鏈上合約仍是舊版。
- 第 3 輪（tag `testnet-r3`，模組 `0x92ce7050ce1ad23d4d6f747c9c574cf42918206b`）已被第 4 輪取代：當時比例用萬分比 `[3334,3333,3333]`，S 案 9,000 股分成 3,000／2,999／3,001；紀錄保留在 `spike/evm/out-testnet-evm-v4.json` 與結果檔第 3 輪段落，不當作證據。

v3 第 2 輪（舊合約：同一套憑證在兩家股務代理各自受理、停止過戶期間 240 秒）紀錄仍在 `spike/evm/out-testnet-evm.json` 與結果檔第 2 輪段落，模組 `0x32dca192a4a05bda38a389442ca4490a5a1c48b8`。
第 1 輪（審查前版本）的合約與交易保留在 `spike/evm/out-testnet-evm_第1輪_已被取代.json`，不當作證據。

## 指定 commit
<交件時補：commit 雜湊與 tag `submission-BEACON2026-<日期>`；評審請以這個 commit 為準>

開發中的版本點：`beacon-start`（起手）→ `testnet-r3`（第 3 輪，已被取代）→ `testnet-r4`（第 4 輪證據對應的合約版本）→ 前端 v4 與讀鏈代理（11/11）。

## 11 月新增
本作品在賽期內（2026-11-11 起）開始寫。起手骨架 commit 打 tag `beacon-start`；`git log beacon-start..` 可看完整新增紀錄。

| 部分 | 新寫或既有 | 說明 |
|---|---|---|
| v3 繼承過戶模組 `contracts/succession-evm`（SuccessionModule、CredentialAnchor、IdentityRegistry、Compliance、SecurityToken）＋Foundry 測試 | 新寫（2026-11-11） | ERC-3643 的函式與事件名稱對齊 EIP-3643 原文；不是完整 T-REX（ONCHAINID、工廠、代理合約沒做） |
| v3 憑證包檢查與拆分預覽 `engine/src/succession.ts`、`vc.ts` 新增三種憑證 | 新寫 | 只用 Node 內建 crypto |
| v3 測試網流程 `spike/evm/flow.mjs`、前端工作台與繼承人頁 | 新寫 | — |
| v4 共有期間狀態機（EIP-712 逐人同意、推派代表與表決、MEC 股利共有帳）、ME DidInfo 中繼閘門 `engine/src/relay.ts`、`MeGate.t.sol`、`spike/evm/flow-v4.mjs` | 新寫（2026-11-11） | — |
| v4 前端（一分鐘看懂、股務代理工作台、繼承人頁，讀第 4 輪實測資料）、唯讀讀鏈代理 `web/functions`、`web/server/proxy.js` | 新寫（2026-11-11） | Cloudflare Pages Functions；只放行唯讀 RPC 與 ME ID 資料查詢 |
| v2 生前授權合約 heir-vault、應繼分與特留分、清點引擎 | 新寫 | 11 月起 |
| 撤銷「只有發行方能撤」的規則 | **既有（概念移植）** | ChainTrust 的 RevocationRegistry；本作品重寫 |
| `contracts/succession-evm/lib/forge-std` | 第三方（MIT／Apache-2.0） | Foundry 測試函式庫 v1.11.0 |

## 限制與下一步
- **信任假設**：發行公司鑄完股後移除自己的 agent 身分，只留過戶模組當 agent；若發行公司保留 agent，可以直接強制過戶、繞過所有閘門（標準 ERC-3643 的特性）。
- 「被擋下」的動作是用 eth_call 模擬呼叫驗證合約會拒絕，沒有上鏈的失敗交易。
- 憑證發行方（戶政、國稅局、公證人）都是模擬；人物與 KYC 等級是模擬值。
- 合約不能直接讀 ME ID：KYC 等級與 sub_account 由中繼照 ME 鏈上 DidInfo 轉寫（中心化的一環，每筆寫入有事件與 ME 查詢高度，可複核）。
- 表決是最小介面（每議案一票、事件帶股數），沒有做股東會議案登錄與計票；推派代表門檻以人數計，沒有做「人數＋應有部分」雙重門檻。
- 完稅證明沒有綁到「哪幾檔股票」；已撥轉後的更正（繼承系統表錯）沒有做成功能。
- 繼承人的錢包在送件時就固定：送件當時沒有子帳戶的繼承人之後不能簽分割同意、也不能推派代表（這種案件目前只能走法院裁判書；他的份額會託管，建了子帳戶、等級夠了可以自己領回）。
- 已存進共有帳的股利沒有退回發行公司的路徑（案件卡在未完稅時會一直留在共有帳）；分割後才發的股利、託管中的股份之後的股利都沒有處理。
- 鏈上公開繼承人人數、比例、錢包位址與過戶紀錄（隱私代價）；姓名、日期、證號、案號不上鏈。
- 前端目前重播測試網紀錄並即時讀餘額，不從瀏覽器送交易。
- AI 不觸發任何過戶或分配。

## 致謝與授權
- 本作品授權：見 LICENSE.md（待本人確認，預設 MIT）
- 第三方：見 docs/第三方素材與授權.md
- AI 工具使用：見 docs/AI使用聲明.md

## 出處
見 docs/數字出處.md。
