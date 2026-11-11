# 繼承過戶所 Succession Registrar：鏈上股務代理的繼承過戶

> 比賽：MetaEarth Hackathon 2026: BEACON 台灣站｜賽道 3 鏈上金融與交易｜交件：2026-12-06 23:59（台灣時間）｜線上體驗：<部署後補>｜影片：<補>
> 狀態：**v3（2026-11-11）**：證券型代幣的繼承過戶模組已在 ME 測試網 EVM 跑完一輪（兩家股務代理、同一包憑證）；v2 生前指定路徑已在 ME 測試網 CosmWasm 跑完一輪。示範資料一律是模擬人物、模擬機構與拋棄式測試鑰。
> 程式資料夾名 `heirscan` 沿用舊名（身後清點 HeirScan，v2 生前指定那條路）。

## 目標使用者
- **股務代理機構的股務代理部（經辦與覆核）**：依《公開發行股票公司股務處理準則》§3 受發行公司委任辦理股務，今天繼承過戶要人工逐檔審紙本。
- **繼承人**：被繼承人持有多檔股票（或證券型代幣），每一檔都要各交一套文件。
- **證券型代幣發行公司**：要一個合規、可稽核的繼承過戶流程與即時股東名簿。

## 待解決問題
繼承過戶依股務準則 §24 要檢附繼承系統表、戶口名簿、身分證明、全體繼承人股份分配同意書、遺產稅完稅或免稅證明，**每一檔股票各一套，持有 50 檔就要 50 份**（工商時報 2024-04-13 引述律師，見 docs/數字出處.md）。集保 e 櫃台已把股務線上化，但「繼承」仍在規劃中。證券型代幣的標準（ERC-3643）能強制過戶，卻沒有「繼承證據怎麼進來、怎麼依比例拆、繼承人不合格怎麼辦」。

## 核心功能
1. **受理與凍結**：股務代理經辦驗死亡證明憑證錨點後受理，被繼承人持股地址立即凍結。同一檔、同一被繼承人重複申請會被擋。
2. **憑證包檢查**：四種可驗證憑證（SD-JWT VC）——死亡證明、繼承系統表、遺產稅完稅／免稅證明、全體繼承人股份分配同意書（或法院裁判書）；鏈上錨點綁定「繼承人清單」與「分配比例」的雜湊，送件內容對不上就擋。
3. **規則閘門（寫在合約裡）**：沒有完稅證明不撥轉（遺贈稅法 §8、§42）；停止過戶期間由發行公司設定、股務代理不能解除，期間內只受理（設計）不撥轉（股務準則 §41）；沒有分配同意書前整筆進共有託管（民法 §1151；代管地址是設計，不改變公同共有權屬）；經辦不能自己核准（四眼原則）。
4. **依比例批次過戶＋不合格者託管**：覆核核准後依同意書比例 forcedTransfer；受領錢包由分配同意書綁定（經辦不能改），而且要對應同一個 ME ID、驗證等級 ≥ 2、符合本檔資格（例：限專業投資人），否則份額進託管、記在該繼承人名下，取得資格後由繼承人自己的錢包領回。
5. **一包憑證跨發行方共用**：同一包憑證在多家股務代理各自受理，鏈上 `CredentialUsed` 事件留下每家機構的使用紀錄；繼承人頁看各機構進度。
6. **鏈上股東名簿**：每筆過戶發出 `RegisterChanged` 事件（過戶給繼承人／轉入共有託管／不合格轉入託管／繼承人領回託管）。
7. **另一條路：生前指定（v2）**：本人生前有登記傳承計畫，就走 CosmWasm 生前授權合約（authz 代轉 MEC、死亡證明＋見證＋時間鎖）；沒有就走股務代理繼承過戶。

## 法律定位（重要）
- 本作品是股務代理用的工具，**不取代股務代理、不代替遺產稅申報**；合約只執行「憑證齊全＋規則通過＋覆核核准」後的決定。
- 鏈上名簿的法定效力在股東名簿（公司法 §165Ⅰ、股務準則 §30）；本作品定位為股務代理維護的名簿電子化載體，或與法定名簿同步，**要主管機關認可，不宣稱已有效力**。
- 台灣 STO 規範在本次讀到的範圍內**沒有繼承條文**；本作品是依股務準則 §24、集保帳簿劃撥作業辦法 §29-1 的類推設計，要在沙盒或函釋中認可。
- 印鑑與簽名（股務準則 §11、§19）改用 ME ID＋皮夾簽章，需要主管機關認可電子簽章。
- 不是「首創 forced transfer 繼承」：ERC-3643 已有 forcedTransfer，SettleMint 手冊已列「已故持有人轉給受益人」為標準用途；本作品的差異在憑證驅動、拆分與託管、跨機構共用、台灣規則閘門。
- v2 生前指定的鏈上計畫**不是遺囑**，是死因贈與契約的鏈上履行機制（民法 §1189）。

## ME 使用方式
- **ME 測試網 EVM（chain id 400）**：繼承過戶模組、證券型代幣、身分註冊表、憑證錨點都部署在 ME 測試網 EVM，完整一輪的交易都在測試網（見「ME 使用證據」）。
- **ME ID**：繼承人能不能收股，看 ME ID 的 KYC 等級（≥ 2）。示範由 oracle 直接寫入模擬值（示範角色沒有真實 ME ID）；正式版由 oracle 讀 ME 鏈上 `didInfo` 後寫入。身分登記與 KYC 聲明分兩把鑰。合約目前不能直接讀 ME ID。同一份身分註冊表給多家發行方共用。
- **MEC**：測試網手續費（注意：EVM 端 1 MEC＝10^16 wei，實測）。測試幣由拋棄式 Cosmos 帳號以 bank send 轉入拋棄式 EVM 帳號。
- **ME 測試網 CosmWasm＋authz（v2 生前指定）**：生前授權合約 code id 15、`MsgExec` 分配已實測。

## 體驗方式
- 線上：<部署後補網址；部署時要加讀鏈代理，RPC 掛掉退回快照資料>。不用錢包：股務代理工作台按 1～4 步重播測試網實測紀錄（每步附交易雜湊），按「重新讀取鏈上餘額」直接從測試網讀回股東名簿；繼承人頁看兩家機構進度與名簿異動事件。
- 本機：見「啟動步驟」。

## 啟動步驟
```bash
# 需要 Node 23.6 以上（引擎直接跑 .ts）、Foundry（forge）；Rust 測試用 Docker
cd engine && node --test                                  # 32 項：憑證、憑證包檢查、拆分預覽、應繼分、特留分

cd ../contracts/succession-evm && forge test              # 30 項：單元 24＋模糊 1＋不變量 5
#   Docker 版：docker run --rm -e FOUNDRY_OFFLINE=false -v "$PWD":/w -w /w --entrypoint forge ghcr.io/foundry-rs/foundry:v1.0.0 test

cd ../heir-vault && docker run --rm -v "$PWD":/code -w /code rust:1.81 cargo test   # v2 生前授權合約 14 項

cd ../../web && npm install && npm run dev                # 前端 http://localhost:5173（開發代理接測試網 RPC）

# 重跑測試網一輪（要 .secrets 裡的拋棄式測試鑰；會花少量測試幣）
cd ../contracts/succession-evm && forge build
cd ../../spike/evm && npm install && node flow.mjs        # 結果寫 out-testnet-evm.json，並更新前端資料
#   本機演練：anvil --chain-id 400 --port 8546，然後 LOCAL_ANVIL=1 EVM_RPC=http://127.0.0.1:8546 OUT=out-anvil.json node flow.mjs
```

## ME 使用證據
完整紀錄：`spike/結果_2026-11-12.md`（v3 段落）、`spike/evm/out-testnet-evm.json`。ME 測試網 EVM 目前沒有找到公開區塊瀏覽器，請用 RPC 查：`cast receipt <交易雜湊> --rpc-url http://118.175.0.249:8545`。

| 類 | 內容（ME 測試網 EVM，chain id 400；2026-11-11 第 2 輪，依審查修正後重新部署） |
|---|---|
| 繼承過戶模組 SuccessionModule | `0x32dca192a4a05bda38a389442ca4490a5a1c48b8` |
| 憑證錨點 CredentialAnchor | `0x07c36be5f88dbc24dbfc5ca3ccd1d7ea16aa932d` |
| 身分註冊表 IdentityRegistry | `0xbf5e18ff71fdf0f35e72d1fcfbd28a3a9a9ba86a` |
| 甲公司示範代幣／合規 | `0x9e04e9f533e23dae2dd3d72751e9f00514323f8a`／`0x4b494422574d38a924670e485753444a3833459b` |
| 乙公司示範代幣（限專業投資人）／合規 | `0x2617885297b3d6457b8a0f72355b9f553e3855dc`／`0xcc5a8a3f067fecac72437e7b531aa8ac4dd6a6a2` |
| 發行公司移除自己的 agent（甲／乙） | `0xbf77624dcf3d1353023012e040980eb20e49f72653d46e21a20e8760df6ce10e`／`0x6cd409002e0f989d42215c8a9a2a2f078eefac8bddac64430f5ebd3c51c2aa4a` |
| 甲：受理（凍結） | `0xfb71400f6619ce3cbff5d297cf36e6277b735063450171b0c0a6a595e2a3fb1c` |
| 甲：補件（附完稅證明） | `0x5634ff4ad9deb741f2ebfd437380cd29260b8e26daf836f71fee4105f43f626d` |
| 甲：覆核撥轉（依比例過戶＋不合格託管） | `0x413ac34dd9d9e06a19bcdf90285086365c881d3ecdc579c8462ad3d6c482b9e8` |
| 甲：次子取得資格後自己領回託管 | `0x4363e35cf9e0cfae5d2557aaa899ee27a0c01b3acfbb351a5583824da3ed4872` |
| 乙：發行公司設停止過戶期間（240 秒） | `0xe9d0edf7f81f8fb70bc7b53923dd02faf69802e702dd3000326aeb4086891684` |
| 乙：停止過戶期間內受理／送件（同一包憑證） | `0x30b075aa689e280d52f6f36a0dbf093b29d1de303d11416270505a2193cc970b`／`0x92b6736e41032c79aa77b0458ed672d9c85a1e1aa77ad8a6f40f292cb28ace55` |
| 乙：期間自然到期後覆核撥轉 | `0x32c20d6baef63ecd4fe65f54661b846b996880aa7faedd3d18c8d5991b88ccc1` |
| 被擋下的動作（eth_call 模擬呼叫，未上鏈） | 未完稅撥轉 `TaxClearanceMissing`、停止過戶期間撥轉 `InClosurePeriod`、股務代理自己設或解除停止過戶期間 `NotIssuerOwner`、重複申請 `CaseAlreadyOpen`、經辦自己核准 `NotApprover`、股務代理代發完稅證明 `NotTrustedIssuer`、股務代理替繼承人領託管 `NothingEscrowed` |
| v2 生前指定（CosmWasm） | code id 15、合約 `me1uvt40rsp68wtas0y75w34qdn5h0g5eyefy5gmvzftdnupyv7q7vqgdwhzx`、分配 `61CA5CFA460875E5D491DDDF44F43B0D61BDB1A04F733C8BFBD726951F27D6CD` |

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
| v2 生前授權合約 heir-vault、應繼分與特留分、清點引擎 | 新寫 | 11 月起 |
| SD-JWT 選擇性揭露與驗證流程的設計 | **既有（設計參考，未搬程式碼）** | 作者先前作品 ChainTrust 的 issuer-verifier |
| 撤銷「只有發行方能撤」的規則 | **既有（概念移植）** | ChainTrust 的 RevocationRegistry；本作品重寫 |
| `contracts/succession-evm/lib/forge-std` | 第三方（MIT／Apache-2.0） | Foundry 測試函式庫 v1.11.0 |

## 限制與下一步
- **信任假設**：發行公司鑄完股後移除自己的 agent 身分，只留過戶模組當 agent；若發行公司保留 agent，可以直接強制過戶、繞過所有閘門（標準 ERC-3643 的特性）。
- 「被擋下」的動作是用 eth_call 模擬呼叫驗證合約會拒絕，沒有上鏈的失敗交易。
- 憑證發行方（戶政、國稅局、公證人）都是模擬；人物與 KYC 等級是模擬值。
- 合約不能直接讀 ME ID，KYC 等級靠 oracle 寫入（中心化的一環，每筆寫入有事件）。
- 完稅證明沒有綁到「哪幾檔股票」；已撥轉後的更正（繼承系統表錯）沒有做成功能；共有託管期間的股東會表決沒有做。
- 鏈上公開繼承人人數、比例、錢包位址與過戶紀錄（隱私代價）；姓名、日期、證號、案號不上鏈。
- 前端目前重播測試網紀錄並即時讀餘額，不從瀏覽器送交易。
- AI 不觸發任何過戶或分配。

## 致謝與授權
- 本作品授權：見 LICENSE.md（待本人確認，預設 MIT）
- 第三方：見 docs/第三方素材與授權.md
- AI 工具使用：見 docs/AI使用聲明.md

## 出處
見 docs/數字出處.md。
