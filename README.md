# 繼承過戶所 Succession Registrar：證券型代幣的未分割遺產狀態機（從死亡到分割）

> 比賽：MetaEarth Hackathon 2026: BEACON 台灣站｜賽道 3 鏈上金融與交易｜交件：2026-12-06 23:59（台灣時間）｜線上體驗：<部署後補>｜影片：<補>
> 狀態：**v4（2026-11-11）**：共有期間狀態機（逐人 EIP-712 分割同意、推派代表只能表決、MEC 股利入共有帳同筆撥付）與 ME DidInfo 中繼閘門已在 ME 測試網 EVM 跑完第 3 輪（91 步、75 筆交易、失敗 0）。示範人物、機構與憑證都是模擬；案件 R 的 ME ID 是測試網上真實存在的樣本（唯讀，不是真人遺產）。
> 程式資料夾名 `heirscan` 沿用舊名。

SettleMint 把已故股東的過戶寫成一步人工 forced transfer，BaseLots 等 90 天就轉給指定受益人。台灣法律在死亡到遺產分割之間還有一段「公同共有」，我們把這一段做成 ME Network 上證券型代幣的狀態機：**稅沒繳清，一股不動；全體繼承人都簽了才分割；分割前由推派的代表行使股東權；MEC 股利先進共有帳；繼承人資格看 ME ID。**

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
4. **共有期間股利進共有帳**：發行公司存入 MEC（ME EVM 原生幣），分割時和股份同一筆依比例撥付；不合格繼承人的股份與股利一起託管，取得資格後由本人錢包一起領回；收款方拒收時改待領，不卡住整筆分割。
5. **ME 原生閘門**：正式身分註冊表只收中繼照 ME 鏈上 `/metaearth/did/didInfo` 寫入的 kycLevel、狀態、sub_account，並記查詢區塊高度；**收股錢包就是該 ME ID 的 sub_account**（同一把私鑰的 EVM 位址），手動綁定與手填等級一律擋。
6. **其他閘門**：停止過戶期間只有發行公司能設、期間內不能分割或領託管（股務準則 §41，類推）；經辦與覆核分開；同一被繼承人不能重複開案；鏈上 `RegisterChanged` 事件同步股東名簿（不主張法定效力）。
7. **附帶好處**：同一包憑證可在多家股務代理各自受理（`CredentialUsed` 留紀錄）；這不是主打，日本みらいたすく、英國 Death Notification Service 在鏈下已經做通報與送件。
8. **附錄：生前指定路徑（v2）**：本人生前有登記傳承計畫時，走 CosmWasm 生前授權合約（authz 代轉 MEC）。外觀接近加密遺囑，不放主線。

## 法律定位（重要）
- 本作品是股務代理用的工具，**不取代股務代理、不代替遺產稅申報**；合約只執行「憑證齊全＋規則通過＋覆核核准」後的決定。
- 鏈上名簿的法定效力在股東名簿（公司法 §165Ⅰ、股務準則 §30）；本作品定位為股務代理維護的名簿電子化載體，或與法定名簿同步，**要主管機關認可，不宣稱已有效力**。
- 台灣 STO 規範在本次讀到的範圍內**沒有繼承條文**；本作品是依股務準則 §24、集保帳簿劃撥作業辦法 §29-1 的類推設計，要在沙盒或函釋中認可。
- 印鑑與簽名（股務準則 §11、§19）改用 ME ID＋皮夾簽章，需要主管機關認可電子簽章。
- 不是「首創 forced transfer 繼承」：ERC-3643 已有 forcedTransfer，SettleMint 手冊已列「已故持有人轉給受益人」為標準用途，BaseLots 做過死亡觸發轉指定受益人；Bron 做過錢包層級「全體受益人核准每筆交易」。本作品的差異在死亡到分割之間的共有狀態（完稅閘門、分割同意對整份遺產逐人簽一次並綁定應繼分與錢包、代表只能表決、股利共有帳同筆撥付、依 ME ID 託管）；正式新穎度查核相似度 2／5，只說「就我們查到的範圍沒有人做過」。
- EIP-712 分割同意能否取代紙本分割協議與印鑑，要主管機關認可；推派代表門檻是參數，不主張全體或多數決何者為定論。
- v2 生前指定的鏈上計畫**不是遺囑**，是死因贈與契約的鏈上履行機制（民法 §1189）。

## ME 使用方式
- **ME 測試網 EVM（chain id 400）**：繼承過戶模組、證券型代幣、身分註冊表、憑證錨點都部署在 ME 測試網 EVM，完整一輪的交易都在測試網（見「ME 使用證據」）。
- **ME ID（DidInfo 中繼）**：中繼程式 `engine/src/relay.ts` 讀 ME 測試網 REST `/metaearth/did/didInfo?did=<號碼>`，把 kycLevel（TWO→2、ONE→1）、狀態、sub_account（bech32 解碼成 EVM 位址）與回應標頭的區塊高度，原樣寫進 `IdentityRegistry.relayDidInfo`。任何人可用同一網址與高度複核。收股錢包＝sub_account；KYC 等級 ≥ 2 才能收股，不到就託管。**以前自己填、現在讀鏈上**：v3 由 oracle 直接寫模擬等級；v4 正式註冊表（`manualIdentityAllowed=false`）手動登記與手填等級都會被擋。
- **限制**：測試網是 me-hub v2.0.16-7，EVM 合約不能直接讀 ME ID（#1491 未上），所以仍是鏈下中繼轉寫；升到 v2.0.18 後可改 WASM 直接查（選做）。
- **MEC**：共有期間股利用 MEC 結算（發行公司存進共有帳、分割時同筆撥付）；也是測試網手續費（注意：EVM 端 1 MEC＝10^16 wei，實測）。
- **ME 測試網 CosmWasm＋authz（v2 生前指定）**：生前授權合約 code id 15、`MsgExec` 分配已實測。

## 體驗方式
- 線上：<部署後補網址；部署時要加讀鏈代理，RPC 掛掉退回快照資料>。不用錢包：股務代理工作台按 1～4 步重播測試網實測紀錄（每步附交易雜湊），按「重新讀取鏈上餘額」直接從測試網讀回股東名簿；繼承人頁看兩家機構進度與名簿異動事件。
- 本機：見「啟動步驟」。

## 啟動步驟
```bash
# 需要 Node 23.6 以上（引擎直接跑 .ts）、Foundry（forge）；Rust 測試用 Docker
cd engine && node --test                                  # 37 項：憑證、憑證包檢查、拆分預覽、應繼分、特留分、ME DidInfo 中繼

cd ../contracts/succession-evm && forge test              # 50 項：單元 41＋模糊 1＋不變量 8
#   Docker 版：docker run --rm -e FOUNDRY_OFFLINE=false -v "$PWD":/w -w /w --entrypoint forge ghcr.io/foundry-rs/foundry:v1.0.0 test

cd ../heir-vault && docker run --rm -v "$PWD":/code -w /code rust:1.81 cargo test   # v2 生前授權合約 14 項

cd ../../web && npm install && npm run dev                # 前端 http://localhost:5173（開發代理接測試網 RPC）

# 重跑測試網一輪（要 .secrets 裡的拋棄式測試鑰；會花少量測試幣）
cd ../contracts/succession-evm && forge build
cd ../../spike/evm && npm install && node flow-v4.mjs     # v4 第 3 輪；結果寫 out-testnet-evm-v4.json（flow.mjs 是 v3 第 2 輪，對應舊合約）
#   本機演練：anvil --chain-id 400 --port 8645，然後 LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8645 OUT=out-local-v4.json node flow-v4.mjs
```

## ME 使用證據
完整紀錄：`spike/結果_2026-11-12.md`（「v4 … 第 3 輪」段落）、`spike/evm/out-testnet-evm-v4.json`。ME 測試網 EVM 目前沒有找到公開區塊瀏覽器，請用 RPC 查：`cast receipt <交易雜湊> --rpc-url http://118.175.0.249:8545`。

| 類 | 內容（ME 測試網 EVM，chain id 400；2026-11-11 第 3 輪：91 步、75 筆交易、模擬被擋 16 種、失敗 0） |
|---|---|
| SuccessionModule v4 | `0x92ce7050ce1ad23d4d6f747c9c574cf42918206b` |
| 正式身分註冊表（只收 ME DidInfo 中繼） | `0x5f7aa36f58e58ee0e6c5131d6b8f526fd31de54c` |
| 示範身分註冊表（案件 S 模擬身分） | `0xa5e3f4cb02865132eb8042cb922d56a173ad74d2` |
| 憑證錨點 | `0x0d9fdc414c5b7cc4d803bc665a76da18b39ee8b5` |
| 丙公司代幣 DEMO-R（ME 原生身分）／丁公司代幣 DEMO-S | `0x9673f77684feb29a5fef438afd37d3aee7eecbee`／`0x248aa076e5a9a2ad13a7ee209cc31136f30927b0` |
| ME 中繼 DidInfo（1788228745701／702／703／2602273538161，ME 高度 5263407～5263410） | `0xdc452bd8651e391f65f842161655bdcf42e6afbd9290cd8a49ebbbe844e1d5b8`、`0xbb41a068ab1b8b2fe79b7b74850a043af254aa9d9f3be3075bd679d8d2e3dcff`、`0xceb755f74dbf30ad79afcde928c0a176158c79eb8d4c4b5f2f1b161d4d0fe8e9`、`0x301b6d856a3617c1a73fdf492db0688c7e967a4cc2755b47a08275d3710f85db` |
| R：完稅後登記公同共有 | `0xc825e23a88592b1572b3eff512fed561f1ebadab67cea6cca8bdf82ddc8f1594` |
| R：丙公司存共有期間股利 0.03 MEC | `0x7c9e0428fcf610aa2c793ec5e3579d5d96ff3b2ade8e956407537c44108fcef9` |
| R：法院裁判書替代同意 → 股份＋股利同筆撥到 sub_account、KYC 一級者託管 | `0x4735a58ce5b5904f3cdeb80a973649b49cc2e07a3d03f40e660aaff9e2669e71` |
| S：全體推派代表成立（第三人） | `0x37d3e3d23e55bb9f36cf679c48537873831f9c9753e24d19c965b37321887c89` |
| S：代表就 9,000 股表決 | `0x17c67b70ce7eb4b20e5fff7e17583b79b9d01d1c8e6c91f1e719f4d3c7bd7805` |
| S：三人 EIP-712 簽章送出 | `0xbb2626b21623bd3ba9d2f94e404f9e585785f3cd8cd8c3edf6a1b2393798e646`、`0x7d3a5524c492c3b0dd772adc1b57951a8f38d7d3dea2fae6de51c2564010b4b7`、`0x830430f2f464edc2ca66605bebe5cfa2757072f21f391bdbe8dddc73ce42831b` |
| S：全體到齊 → 9,000 股＋0.05 MEC 同筆撥付、次子託管 | `0x0613615840192862ff71ad44b1c96c57a7a2a72318da078a21951511337276c4` |
| S：次子取得資格後自己領回股份＋股利 | `0x794a24d8053cbe57f805e4bd8622f609ea800223fadb5687aea8a70f3ea56440` |
| 被擋下的動作（eth_call 模擬，未上鏈） | 手動綁定／手填等級 `ManualIdentityDisabled`、舊高度 `StaleMeHeight`、未完稅登記共有 `TaxClearanceMissing`、缺簽分割 `ConsentsIncomplete`、重送 `AlreadyConsented`、冒名 `BadSignature`、2/3 時表決與非代表表決 `NotRepresentative`、代表提分割 `NotOperator`、代表分割 `NotApprover`、代領 `NothingEscrowed`、未合格領 `NotEligible` |

誠實界線：案件 R 的身分是真鏈上資料，但我們沒有那些 ME ID 的私鑰，所以 R 走法院裁判書；案件 S 能示範逐人簽與代表，但身分是模擬。要合一需隊員用自己的 ME ID 建子帳戶當繼承人。

v3 第 2 輪（舊合約：一包憑證跨兩家股務代理、停止過戶期間 240 秒）紀錄仍在 `spike/evm/out-testnet-evm.json` 與結果檔第 2 輪段落，模組 `0x32dca192a4a05bda38a389442ca4490a5a1c48b8`。
第 1 輪（審查前版本）的合約與交易保留在 `spike/evm/out-testnet-evm_第1輪_已被取代.json`，不當作證據。

## 指定 commit
<交件時補：commit 雜湊與 tag `submission-BEACON2026-<日期>`>

## 11 月新增
本作品在賽期內（2026-11-11 起）開始寫。起手骨架 commit 打 tag `beacon-start`；`git log beacon-start..` 可看完整新增紀錄。

| 部分 | 新寫或既有 | 說明 |
|---|---|---|
| v3 繼承過戶模組 `contracts/succession-evm`（SuccessionModule、CredentialAnchor、IdentityRegistry、Compliance、SecurityToken）＋Foundry 測試 | 新寫（2026-11-11） | ERC-3643 的函式與事件名稱對齊 EIP-3643 原文；不是完整 T-REX（ONCHAINID、工廠、代理合約沒做） |
| v3 憑證包檢查與拆分預覽 `engine/src/succession.ts`、`vc.ts` 新增三種憑證 | 新寫 | 只用 Node 內建 crypto |
| v3 測試網流程 `spike/evm/flow.mjs`、前端工作台與繼承人頁 | 新寫 | — |
| v4 共有期間狀態機（EIP-712 逐人同意、推派代表與表決、MEC 股利共有帳）、ME DidInfo 中繼閘門 `engine/src/relay.ts`、`MeGate.t.sol`、`spike/evm/flow-v4.mjs` | 新寫（2026-11-11） | — |
| v2 生前授權合約 heir-vault、應繼分與特留分、清點引擎 | 新寫 | 11 月起 |
| SD-JWT 選擇性揭露與驗證流程的設計 | **既有（設計參考，未搬程式碼）** | 作者先前作品 ChainTrust 的 issuer-verifier |
| 撤銷「只有發行方能撤」的規則 | **既有（概念移植）** | ChainTrust 的 RevocationRegistry；本作品重寫 |
| `contracts/succession-evm/lib/forge-std` | 第三方（MIT／Apache-2.0） | Foundry 測試函式庫 v1.11.0 |

## 限制與下一步
- **信任假設**：發行公司鑄完股後移除自己的 agent 身分，只留過戶模組當 agent；若發行公司保留 agent，可以直接強制過戶、繞過所有閘門（標準 ERC-3643 的特性）。
- 「被擋下」的動作是用 eth_call 模擬呼叫驗證合約會拒絕，沒有上鏈的失敗交易。
- 憑證發行方（戶政、國稅局、公證人）都是模擬；人物與 KYC 等級是模擬值。
- 合約不能直接讀 ME ID：KYC 等級與 sub_account 由中繼照 ME 鏈上 DidInfo 轉寫（中心化的一環，每筆寫入有事件與 ME 查詢高度，可複核）。
- 表決是最小介面（每議案一票、事件帶股數），沒有做股東會議案登錄與計票；推派代表門檻以人數計，沒有做「人數＋應有部分」雙重門檻。
- 完稅證明沒有綁到「哪幾檔股票」；已撥轉後的更正（繼承系統表錯）沒有做成功能。
- 前端仍讀第 2 輪資料，還沒改接 v4 流程。
- 鏈上公開繼承人人數、比例、錢包位址與過戶紀錄（隱私代價）；姓名、日期、證號、案號不上鏈。
- 前端目前重播測試網紀錄並即時讀餘額，不從瀏覽器送交易。
- AI 不觸發任何過戶或分配。

## 致謝與授權
- 本作品授權：見 LICENSE.md（待本人確認，預設 MIT）
- 第三方：見 docs/第三方素材與授權.md
- AI 工具使用：見 docs/AI使用聲明.md

## 出處
見 docs/數字出處.md。
