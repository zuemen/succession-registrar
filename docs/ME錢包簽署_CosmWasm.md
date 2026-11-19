# ME 錢包簽署：ME 原生路線（heir-consent CosmWasm）

2026-11-17。標記：**實測**＝這次親手執行、看到鏈上結果；**推論**＝沒驗證。

## 一、為什麼要有這條路線

本人 11/17 要求錢包以 **ME Pass／ME 錢包** 為主。查證結果（實測＋官方文件）：

| 錢包 | 支援什麼 | 不支援 |
|---|---|---|
| Meta Earth Wallet（Chrome 擴充 v3.5.10，ID `baokghoddjopfpobfonciijjedpfbnfc`） | 在網頁注入 `window.meWallet`：connect、getAccount、estimateGasFee、requestTransaction（含 `ContractExecution`＝CosmWasm 執行）、`on('accountsChanged')` | EIP-1193、EIP-712、WalletConnect |
| ME Pass App 小程式 | JSBridge `sendAuthSign`（`type: 'MsgExecuteContract'`）＋開放平台授權 API | 同上 |

EVM 主線（SuccessionModule）的「全體同意」是 EIP-712 簽名，**ME 錢包簽不了**。所以另做一個 CosmWasm 合約，讓同意這件事由 ME 錢包本身簽一筆 ME 鏈上交易完成。

**注意**：`window.meWallet` 沒有官方文件，參數格式是讀擴充原始碼（`injectedScript.js`、`background.js` 的欄位白名單與檢查函式）得來，擴充改版可能變動。

## 二、怎麼運作

合約 `contracts/heir-consent`（Rust，cosmwasm-std 1.5）：

1. **開案** `OpenCase{case_id, heirs:[me1…], shares_bps, evm_ref?}`，可附一種幣當示範資產（存在合約裡）。合約自己算 **方案雜湊**：
   `sha256("heir-consent/v1\ncase=<id>\nnonce=<n>\nheirs=<me1,…>\nbps=<…>\nevm=<module:caseId:planHash 或 ->\nescrow=<數量+幣別 或 ->")`
   原文由 `Query::Case` 的 `plan_preimage` 公開，任何人可自己重算。因為雜湊是合約算的，「你簽的雜湊」＝「合約會執行的分配」。
2. **同意** `Consent{case_id, plan_hash}`：**誰同意＝交易簽名人（`info.sender`）**，訊息裡沒有「替誰同意」的欄位（多塞欄位會被拒）。不是繼承人 → `NotHeir`；雜湊不符 → `PlanHashMismatch`；同一人重送 → 冪等（回成功、不重複計數，事件有 `already_consented=true`）。
3. **齊了才動**：最後一位同意的那筆交易裡，合約當場照比例用 `BankMsg::Send` 撥給每位繼承人（最後一位拿尾數），狀態改 `released`。少一人，一樣都不動。
4. **改提案** `Repropose{case_id, shares_bps}`：只有開案人；提案序號 +1，舊同意全部作廢（同意以 `(案號, 序號, 位址)` 記錄）。
5. 合約**沒有管理員**、instantiate 時不設 admin（不可升級），沒有任何能動別人案件或資產的特權函式。

### 撤回規則（和 EVM 主線對齊）

| | EVM `SuccessionModule` | `heir-consent` |
|---|---|---|
| 同意綁定 | planHash＋proposalNonce | plan_hash（含 nonce）＋proposal_nonce |
| 個別繼承人撤回 | 沒有撤回函式 | 沒有撤回函式 |
| 要反悔 | 提新分割案（nonce+1，舊簽章作廢） | 開案人 `Repropose`（同） |
| 全體同意後 | 覆核分割，不能再改 | `released`，不能再同意或改提案 |
| 同一人重送 | revert `AlreadyConsented` | 冪等成功（方便錢包重試） |

法理：分割協議是全體共有人的契約，各人的同意是意思表示，送出後受拘束（民法 §154 要約拘束力）；協議成立前要變更，就由提案人換新方案、全體重新表示意思。

### 單元測試（實測：v0.1 `cargo test` 8／8 過，Docker `rust:1.81`；v0.2 11／11 過，WSL cargo 1.97，11/18）

full_flow（2/3 不撥 → 3/3 撥付、餘額核對、雜湊可重算）、impersonation（非繼承人、開案人、多塞 heir 欄位都被拒）、resend 冪等、cross_case（A 案同意不算 B 案、A 雜湊不能用在 B 案、不存在的案件）、wrong plan_hash、repropose（舊同意作廢、只有開案人能改）、open 參數檢查、無資產案件。

## 三、怎麼銜接 EVM 主線（選 (b)）

| 方案 | 做法 | 信任點 | 19 天內風險 | 對評審 |
|---|---|---|---|---|
| (a) 中繼銜接 | 新「體驗案件」類型：繼承人資格由 ME 地址的 ME ID 判定（正式註冊表已有 sub_account／主帳戶對應），伺服器讀 CosmWasm 同意紀錄後以覆核身分在 EVM 完成分割 | **中繼伺服器**（兩邊都可重查，但轉寫要信它） | 要改 EVM 模組的同意驗證或加新案件型別、重新部署、補 forge 測試與中繼 | 要解釋兩條鏈與中繼 |
| **(b) ME 原生迷你案件（採用）** | 只在 CosmWasm 端完成：同意齊了，合約當場撥示範 MEC | **無中繼**：撥付條件完全由合約檢查 | EVM 主線一行都不用改；已在測試網跑通 | 「你簽最後一票 → 錢立刻進你的錢包」，一眼看懂 |

選 (b) 的理由：不動已上線、有 113 個 forge 測試的 EVM 主線；沒有新增信任點；評審親手簽一筆、馬上看到撥款。
(a) 留作下一步：合約已預留 `evm_ref{module, case_id, plan_hash}` 並算進方案雜湊，日後中繼可用它把 CosmWasm 同意對應到 EVM 案件（屆時中繼是信任點，要在說明裡講明）。

**體驗服務的信任假設（照實講）**：體驗案件的另外兩位繼承人是伺服器的拋棄式測試鑰（模擬家人），示範 MEC 也是伺服器出的。伺服器**無法替評審同意**——評審那一票只有評審的錢包簽得出來（合約以簽名人判定）。這是「示範用的迷你案件」，不宣稱是去信任的完整繼承流程。

## 四、測試網實測（ME 測試網 `mechain_400-1`，2026-11-17）

| 項目 | 值 |
|---|---|
| wasm | `contracts/heir-consent/artifacts/heir_consent.wasm`（不入庫，可重編）228,601 bytes，sha256 `9dc9a9245df0d646760883fde817970f56d54fb28bc281b1733c3a35ccfee07a`；cosmwasm/optimizer:0.16.0；cosmwasm-check 1.5.11 pass |
| **code id** | **23**（store tx `F77E7A3B383E50689135AD07896130605B68D4C26C07EA12C3AFEEFC8E43998A`，gas 9,409,237） |
| **合約** | **`me1kd3mza5ev6f5ur0sl3dmq4f2jhpcupsjwjvucpc8ey58a0dr2spqvlxat3`**（instantiate `D43668FA76361CB15C95CA27DCECA9524A17921FE62A366AB7EDDE886A157225`，無 admin） |
| 部署者 | 11/11 spike 的拋棄式 `me1hswc42v0cpf4p82t0wtptgq3rn9g7d4vk378pz`（不是本人錢包） |

### 第 1 輪：拋棄式 me1 位址模擬「各自用錢包簽」（`spike/mewallet/flow.mjs` → `out-testnet.json`）

| 步驟 | 結果 | 交易 |
|---|---|---|
| 補手續費給開案人與三位繼承人（一筆 4 個 MsgSend） | 成功 | `33DA590ACA2DA2AF4688A4D443F3E07B175819BA74839BEC86BF2E616F60FF94` |
| 開案 `spike-mwkb2bfl`，存入 3,000,000 umec（0.03 MEC），比例 3334／3333／3333 | 成功；plan_hash `d2dd9b12…3ab75f7e`，公開原文重算一致 | `A86B0645D03E0FDEC7BE53A447E7C05FFCAE782C3D28F459F50E20F283500D17` |
| 開案人（非繼承人）送同意 | **被拒** NotHeir（實測） | — |
| 繼承人 1 用錯的 plan_hash | **被拒** PlanHashMismatch（實測） | — |
| 繼承人 1 同意（1/3） | 成功 | `F7713C0DE39442D914848D7959AAF640C3D969BEDE3453E732EAC43E09D3138D` |
| 繼承人 2 同意（2/3）→ 狀態 open、沒有撥款 | 成功 | `CE84771CB4596C79001367D9DC17CDBD2E66F8D6A72430FB39C3A494014B2A88` |
| 繼承人 2 重送 | 冪等（`already_consented=true`，仍 2/3） | `3F76B564529DB3E8B3F8B8BDE73F22A6155BC29AB4F3E37CF979ACC22FCF026A` |
| 繼承人 3 同意（3/3）→ 合約當場撥付 1,000,200／999,900／999,900 umec | 成功；released、合約餘額 0 | `BB8356D935AE3F7F473EB9A05253D4FA87458B360DC089C595CD38DF04F12105` |

### 第 2 輪：體驗端點＋模擬評審錢包（`spike/mewallet/try-endpoint.mjs` → `out-try-endpoint.json`）

直接呼叫 `proxy-vercel/lib/try-meconsent.js` 的 handler（不起伺服器）。「評審」是新產生、餘額 0 的拋棄式金鑰；它照端點回的 `walletParams`（就是要交給 `window.meWallet.requestTransaction` 的字串）送同一個 MsgExecuteContract。

| 步驟 | 結果 | 交易 |
|---|---|---|
| deployer → 體驗服務開案人 `me1wx9r2gz03wtwkjcxwqap7zm50s5gfxtpvdk4c7` 0.3 MEC | 成功 | `DBBF99CA9BE2353A6F3D2178D21324214B5D8B57C5162D63E27D3732E52AF786` |
| 錯誤位址 | 400 BAD_ADDRESS | — |
| POST：補評審手續費 0.01 MEC＋開案 `try-nvrwc2v5-tomy7f`＋模擬甲、乙同意 → 2/3（約 26 秒） | 成功 | 開案 `E31DE98A359495AB499AA3BCE472E912C57B1D008F5359E3F5D73ECDA91BD285`、甲 `302074BA626674C8E234A900280B09A2FF9D8B36036E4D4A3E52FE49006AA6F4`、乙 `F80CCD1AF3239225967E5B57BA0BB6E6317F54A2D1797D9F958BC935AE16957E` |
| 再 POST 一次 | 接續同一件、不再上鏈 | — |
| 模擬評審照 walletParams 簽同意（3/3）→ 撥付三人（評審拿 100,020 umec） | 成功 | `089B06586AAAA64D680855EA7C8607AE65E4F289125B659236E6E71B9A42C617` |
| GET 查案件 | released、3/3 | — |

重查（不用金鑰）：`curl http://118.175.0.249:1317/cosmos/tx/v1beta1/txs/<雜湊>`；案件：`/cosmwasm/wasm/v1/contract/<合約>/smart/<base64 的 {"case":{"case_id":"…"}}>`。

**還沒實測**：真的 Meta Earth Wallet 擴充按「簽署」。參數格式照原始碼且有單元測試對欄位白名單，但擴充實際彈窗、它用哪個 RPC、手續費怎麼算，要本人（或評審）在 Chrome 上按一次才算數（推論可行）。

## 四之二、v0.2：合約直接查 ME ID 的 KYC 等級（2026-11-18，測試網實測）

- **測試網版本（實測）**：2026-11-18 15:18（台灣時間）REST `/cosmos/base/tendermint/v1beta1/node_info` 回 `me-hub` **v2.0.18-1-gabc64c60**（commit `abc64c60…`），`/cosmos/upgrade/v1beta1/current_plan` 為 null。GitHub compare：PR #1491 的合併 commit `6ef90e3f…` 在這個 commit 之前（ahead 8、behind 0），所以測試網已含 #1491。
- **#1491 開了什麼（讀碼，`app/keepers/wasm_me_query.go`）**：CosmWasm 的 Stargate 查詢白名單三條：`/metaearth.did.Query/Did`（以位址查 DidInfo：did、status、kycLevel、sub_account…）、`/metaearth.wstaking.Query/Region`、`/metaearth.wstaking.Query/FixedDeposit`。EVM 沒有對應的預編譯，EVM 主線仍要中繼。
- **合約改了什麼**（`contracts/heir-consent` v0.2，`src/kyc.rs`）：開案多一個選填 `min_kyc_level`（0–5）；>0 時每位繼承人送 `Consent`，合約當場查**簽名人自己**的 DidInfo，KYC 等級不足、沒有 ME ID、DID 未啟用一律拒絕（`KycTooLow`）。設 0 或不填＝與 v0.1 完全相同（方案雜湊也相同，有設才在原文末尾加 `min_kyc=N`）。另有 `Query::Kyc { address }` 讓任何人透過合約讀同一個值。
- **單元測試**：`cargo test` 11／11 過（新增 3 項：KYC 2 過、KYC 1／沒有 ME ID／DID 未啟用被拒；不設時不查詢、雜湊與 v0.1 相同；JSON 與 protobuf 兩種回應格式解析）。WSL `cargo 1.97`。
- **wasm**：WSL `rustc 1.81.0` `cargo build --release --target wasm32-unknown-unknown`（`-C link-arg=-s`，沒有跑 wasm-opt／optimizer，因為 Docker 未啟動），287,557 bytes，sha256 `8e15b9e0ff1cf85505ff893076868eafb482bf38a12f68d5b8f39e553a876240`；鏈上 store 驗證通過。
- **測試網實測**（`spike/mewallet/kyc-v2.mjs` → `out-kyc-v2.json`，部署者拋棄式 `me1hswc…378pz`）：

| 步驟 | 結果 |
|---|---|
| store／instantiate | **code id 24**（store tx `1863630B…8D66`）；合約 **`me1yd6hfm2ws7sq4jwe5eam0vzz5rgfzphvlj9nxde05xzre9r43sgsh90lr8`**（instantiate `C86F7E3B…D5F3`），admin 空（不可遷移） |
| 透過合約讀 KYC（`{"kyc":{"address":…}}`） | `me18yfq…3vwp`：found、kyc_level **2**、active；`me1tes4…2c39`：kyc_level **1**；拋棄式 `me1nz76…6ujx`：found false（鏈上 `did code 111`）。三筆都和 REST `/metaearth/did/did?address=` 一致 |
| 開案 `min_kyc_level: 2`，沒有 ME ID 的繼承人送同意 | 模擬即被拒；用固定手續費真的送上鏈：tx `0BC761E9…65E0`（高度 5,382,988，code 5，raw log「KYC 等級不足：此案要求至少 2，簽名人 … 目前 0（查不到 ME ID）」） |
| 對照：不設 `min_kyc_level`，兩位都同意 | released（高度 5,382,984），與 v0.1 行為相同 |

- **11/19 正式站體驗切到 v0.2（code 24）**：`try-meconsent-core.js` 與 `web/src/meWalletLib.ts` 的合約改成 `me1yd6hf…90lr8`（Vercel 沒有設 `TRY_ME_CONTRACT`，用程式預設值）。門檻是「整件案件一個值」，合約不支援分人設；體驗模式另兩位是伺服器模擬鑰（沒有 ME ID），所以體驗開案 `min_kyc_level`＝0（`TRY_ME.minKyc`，>0 才帶欄位；與 v0.1 行為相同）。ME 錢包卡加一段照實說明：v0.2 可設門檻、附鏈上拒絕實例 `0BC761E9…65E0`、體驗為什麼設 0。11/18 以前的體驗案件留在 code 23（`ME_CONSENT_V1`），仍可查。
  - **切換前測試網實測**（`spike/mewallet/try-endpoint.mjs`，評審為新產生的拋棄式金鑰，2026-11-19，紀錄在 `out-try-endpoint.json` 最後一筆）：開案 200（15.98 秒，`C827E427…F127`）、模擬甲乙同意後 2/3；再按一次接續同一件；評審簽同意 `4213FF27…13D7` → released（高度 5,404,307），payouts 99,990／99,990／100,020 umec。
  - EVM 主線的 KYC 仍靠 DidInfo 中繼（EVM 讀不到 ME 模組）。
- **v0.2 的驗證範圍與限制（照實寫）**：
  - **KYC 達標者同意→通過，只有單元測試**（`cargo test` 的 mock 查詢回 KYC 2）；鏈上只實測了「拒絕」（沒有 ME ID 被拒，tx `0BC761E9…`）與「讀值」（`Query::Kyc` 2／1／查無）。2026-11-18 補正向交易時，把本機所有拋棄式 ME 金鑰（部署者、oracle、household、A／B／W、ME 錢包體驗的開案人／三位繼承人／伺服器、綁定自測、質押重測兩把，共 14 個位址）逐一查 `/metaearth/did/did`，**全部 DID not found**；有 KYC 的兩個位址（`me18yfq…3vwp`、`me1tes4…2c39`）不是本專案持有金鑰的拋棄式帳號，不能拿來簽，所以**鏈上正向交易沒有做**。
  - **KYC 只在同意當下查**：`Consent` 時查簽名人 DidInfo；之後放行（released）不會複查。同意後 KYC 被降級或 DID 停用，已記下的同意仍有效。
  - **protobuf 欄位號是讀碼**：`kyc.rs` 先試 JSON、再試 protobuf；protobuf 分支用 `DidInfo` 的 status＝欄位 4、kycLevel＝欄位 6，是讀 me-hub proto 定義得來，單元測試用的是自己組的位元組。鏈上讀值與 REST 一致，但沒有記錄當時走的是 JSON 還是 protobuf 分支，所以欄位 4、6 **未實測**。

## 五、元件怎麼用

- `web/src/MeWallet.tsx`：2026-11-17 已接進錢包三選一（`web/src/WalletChoice.tsx` 的「ME 錢包」卡；「自己簽一次」與「生前設定」兩頁共用）。偵測到 `window.meWallet` 時卡片按鈕「用 ME 錢包簽（測試網）」可展開；預設打同源 `/api/try/me-consent`。
  - 先 GET `?status=1` 問體驗服務有沒有設金鑰；沒設（`configured:false`）、端點不存在（404）或開案回 `NOT_CONFIGURED` → 照實顯示「體驗服務尚未開放（本機與測試網已實測）」並停用開案鈕。
  - 沒裝擴充：顯示 Chrome 商店連結 https://chromewebstore.google.com/detail/meta-earth-wallet/baokghoddjopfpobfonciijjedpfbnfc ＋白話步驟（切到 Testnet）。
  - 有裝：連線 → 開體驗案件（2/3）→ 「用 Meta Earth Wallet 簽同意」→ 顯示交易雜湊、鏈上原始紀錄連結、3/3。
- `web/src/meWalletLib.ts`：偵測（等注入腳本最多 1.5 秒）、connect／getAccount、組 ContractExecution 參數、錯誤白話。單元測試 `web/test/me-wallet.test.mjs`（假 `window.meWallet`，8 項）。
- 後端 `/api/try/me-consent`（POST {address}／GET ?case=；11/17 起十個體驗端點合成 `proxy-vercel/api/try/[action].js` 一支函式，因 Vercel Hobby 一次部署最多 12 支）＋`lib/try-meconsent.js`、`lib/try-meconsent-core.js`。依賴新增 `@cosmjs/*` 0.32.4。
- 送給擴充的參數（**全部是字串**）：
  ```json
  {"transactionType":"ContractExecution","initiatingAddress":"me1…","contractAddress":"me1kd3m…xat3",
   "msg":"{\"consent\":{\"case_id\":\"try-…\",\"plan_hash\":\"…\"}}","memo":"Hearthround consent"}
  ```

### 合併狀態（2026-11-17，main）

1. 已做：`web/functions/api/try/[[path]].js` 轉送白名單加 `me-consent`，並把查詢字串（`?case=`、`?status=`）一起轉；`<MeWallet />` 接進 WalletChoice。
2. **還沒做（要上線才需要，本人 11/17 指示先不做）**：Vercel env 加 `TRY_ME_MNEMONIC`（值在本機 `.secrets/me-consent-keys.json` 的 `tryServer`，不入庫）→ 重新部署 proxy-vercel 與 Cloudflare Pages。沒做之前正式站會照實顯示「尚未開放」。

## 六、ME Pass 小程式（日後同一合約）

同一個合約、同一個訊息，ME Pass 小程式用 JSBridge 呼叫：

```js
invokeAppFunction("sendAuthSign", {
  type: "MsgExecuteContract",
  contract: "me1kd3mza5ev6f5ur0sl3dmq4f2jhpcupsjwjvucpc8ey58a0dr2spqvlxat3",
  msg: { consent: { case_id, plan_hash } },   // 這裡 msg 是物件（官方 SendAuthSignParams）
  funds: [],
});
// 回 { authSignResult: 'SUCCESS'|'FAIL', txnData, result, code, message }
```

出處：ME Pass 開放平台「Unified JSBridge Integration Guide」5.14（2026-05-10 版）。官方註明 `MsgExecuteContract` 目前用途是 Swap 下單，而且「簽名能力不一定對每個專案開放」→ 能不能呼叫任意合約要審核時確認（推論需要白名單）。

### 需要本人做的事（不能代辦：要本人手機與帳號）

1. 開放平台 https://mepassportal-open.mec.me/en-US/docs/article_2 ：用 **ME Pass App 掃 QR 登入**。
2. 建立 App（小程式），填名稱、圖示、簡介、H5 網址（日後的小程式頁）、聯絡信箱（用本人建帳號固定用的學校信箱）。
3. 申請 `sendAuthSign`（`MsgExecuteContract`）權限，說明要呼叫的合約位址（上表）與用途：繼承人同意分割。
4. 送審，**審核約 1–2 週**（12/6 交件前要在 11 月底前送出才來得及；來不及就以擴充版為主、小程式寫進「下一步」）。
5. 審核過後，前端要做一個小程式版頁面（同一合約、同一訊息；用 `getUserInfo` 取位址），這部分還沒做。

## 七、重現

```bash
# 合約（本機沒有 Rust，用 Docker；Git Bash 要 MSYS_NO_PATHCONV=1）
docker run --rm -v "<repo>/contracts/heir-consent":/code -v heirscan_cargo_reg:/usr/local/cargo/registry -w /code rust:1.81 cargo test
docker run --rm -v "<repo>/contracts/heir-consent":/code -v heirscan_consent_opt:/target -v heirscan_cargo_reg:/usr/local/cargo/registry cosmwasm/optimizer:0.16.0
# 測試網（拋棄式金鑰在 .secrets，不印出）
cd spike/mewallet && npm install && SECRETS_DIR=<repo>/.secrets node flow.mjs
# v0.2（合約直接查 KYC；wasm 用 WSL rustc 1.81.0 編）
SECRETS_DIR=<repo>/.secrets WASM=<repo>/contracts/heir-consent/artifacts/heir_consent_v0.2.wasm node kyc-v2.mjs
cd proxy-vercel && npm install && cd ../spike/mewallet && SECRETS_DIR=<repo>/.secrets node try-endpoint.mjs
```
