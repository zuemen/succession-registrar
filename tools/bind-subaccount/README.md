# bind-subaccount：ME ID 子帳戶綁定工具（只限 ME 測試網）

用 ME ID 主帳戶送 `/metaearth.kyc.MsgCreateSubAccount`，把「同一把鑰的 EVM（Keccak）位址」綁成該 ME ID 的 `sub_account`。

- 只連測試網 `mechain_400-1`：啟動時會核對 chain-id，不符就停。
- 預設**只檢查＋模擬**（`/cosmos/tx/v1beta1/simulate`，不上鏈、不扣費）；加 `send` 而且輸入 `YES` 才廣播。
- 助記詞用隱藏輸入，只在記憶體裡用：不寫檔、不印出、不送網路、不進 log。錯誤訊息也不帶助記詞內容（selftest T1c）。
- 密碼學只用 `@noble/curves`、`@noble/hashes`、`@scure/bip32`、`@scure/bip39`；protobuf 只用 `cosmjs-types`。不用 cosmjs 0.32 的 elliptic。

## 用法

```powershell
cd <heirscan>\tools\bind-subaccount
npm install
node bind.mjs me1你的主帳戶位址          # 只檢查＋模擬
node bind.mjs me1你的主帳戶位址 send     # 檢查＋模擬都過、輸入 YES 才送
```

工具會做：
1. 查鏈上現況（不需要助記詞）：這個位址的 ME ID、狀態、KYC、是否已有子帳戶、餘額、鏈上公鑰型別。
2. 隱藏輸入助記詞 → 在 20 個候選裡找出主帳戶那把鑰：路徑 `m/44'/60'/0'/0/i` 與 `m/44'/118'/0'/0/i`（i=0～4）× 位址算法 Keccak（Ethermint ethsecp256k1）／RIPEMD（Cosmos secp256k1）。
3. 子帳戶＝同一把鑰的 Keccak 位址；`sub_account_pubkey`＝`{"@type":"/ethermint.crypto.v1.ethsecp256k1.PubKey","key":"<壓縮公鑰 base64>"}`。
4. 簽章公鑰型別跟著主帳戶走：Keccak 帳戶用 `/ethermint.crypto.v1.ethsecp256k1.PubKey`、簽 `keccak256(SignDoc)`；RIPEMD 帳戶用 `/cosmos.crypto.secp256k1.PubKey`、簽 `sha256(SignDoc)`；都是 64 bytes r‖s、SIGN_MODE_DIRECT。簽完先在本地驗一次。
5. simulate；失敗就印鏈的原因並停。成功才算手續費（gas×1.5，0.1 umec／gas）。
6. `send` 模式輸入 `YES` 才廣播，等出塊後用 REST 驗 `didInfo.sub_account` 與反查。

## 鏈上規則重點（me-hub 測試網 commit 99b3e42d，`x/kyc/keeper/msg_server_sub_account.go`）

- 主帳戶要有 ME ID、ACTIVE、有 KYC；鏈上公鑰必須已登記、而且是 **Cosmos secp256k1**，其 RIPEMD 位址要等於 creator。
- 主帳戶公鑰是 ethsecp256k1 → 錯誤 108 `main account is an eth account and cannot create sub account`。
- **所以 Keccak（Ethermint）主帳戶建不了子帳戶**：Keccak 位址只能配 ethsecp256k1 公鑰送交易（ante 比對位址），一送就被 108 擋；硬塞 Cosmos 公鑰則 `main account pubkey does not match creator address`。兩種都在測試網 simulate 實測到（selftest T6）。
- 子帳戶必須是 ethsecp256k1、位址由 `sub_account_pubkey` 推出、而且公鑰 bytes 與主帳戶**完全相同**（同一把私鑰）；換索引或換路徑都會被擋。
- 一個 ME ID 只能 1 個子帳戶，沒有刪除或改綁的訊息。

## 失敗時怎麼辦

| 畫面訊息 | 意思 | 怎麼做 |
|---|---|---|
| `main account is an eth account and cannot create sub account` | 主帳戶是 Keccak 帳戶，鏈規則不允許 | 不用再試。這個主帳戶自己就是 EVM 位址（`me1…` 的 20 bytes＝`0x…`），直接用主帳戶當 EVM 錢包 |
| `20 個候選都不等於主帳戶位址` | 助記詞不是這個帳戶，或錢包用別的路徑 | 確認在 ME Pass 是從同一個錢包「導出助記詞」；仍不行就停 |
| `助記詞格式不正確` | 字數、拼字或檢查碼不對 | 重新複製，字和字之間一個空白 |
| `這個位址在測試網沒有 ME ID` | 位址打錯或不是測試網 ME ID | 核對位址 |
| `已經有子帳戶` | 已綁過 | 不用再做 |
| `insufficient` 或「餘額不夠」 | 送出要手續費 | 到 https://www.mec.me/zh-TW/faucet 領測試幣（只檢查模式不需要） |
| `The operation was aborted due to timeout` | 測試網節點慢 | 隔幾分鐘重跑 |

## 自我測試（只用拋棄式測試鑰）

`node selftest.mjs`：拋棄鑰存 `heirscan/.secrets/bind-selftest.json`（.gitignore 擋），結果寫 `selftest-result.json`（無秘密）。2026-11-12 測試網 11 項全過，內容見步驟檔。
