# 第一天 spike（2026-11-12，限時 4 小時）

依據：competition-kb `pipeline/BEACON2026/04_B2深化_身後清點.md` 第 7 節。只在本機鏈與測試網唯讀查詢；**不用任何真實私鑰**，本機鏈的測試金鑰用 `--keyring-backend test` 新建，不進程式庫。

## 要回答的 3 個問題

| # | 問題 | 成功＝ | 失敗＝ |
|---|---|---|---|
| 1 | 含 #1491 的 me-hub main 能不能在本機起單節點？ | `curl localhost:1317/cosmos/base/tendermint/v1beta1/node_info` 有回應 | 改用測試網＋後端讀 REST，合約內查 kycLevel 只寫在簡報「升級後」 |
| 2 | CosmWasm 合約能不能用 Stargate 查 `/metaearth.did.Query/Did` 拿到 kycLevel、sub_account？（只在本機鏈；附加示範） | 合約 query 回傳 KYC_LEVEL_TWO | 不影響主線：測試網本來就走 oracle（feature `me-did-query` 關掉） |
| 4 | 測試網能不能上傳並 instantiate 傳承合約？（交件 ME 使用證據主線） | 有 code id 與合約地址 | 卡住就立刻問主辦 |
| 3 | 合約能不能以 authz grantee 身分送 `MsgExec(MsgSend)`？ | B 的餘額增加 1 MEC，A 沒把幣存進合約 | **改「傳承金庫」**（生前自願存入、隨時可提回），規格表寫取捨 |

## 步驟

1. 取 me-hub main（含 #1491，2026-11-06 合併）並建置
   ```bash
   git clone https://github.com/openmetaearth/me-hub && cd me-hub && git log -1 --format=%H   # 記下 commit
   make install   # 或照 me-hub README 的建置方式；需要 Go
   ```
2. 起本機單節點（鏈名、denom 照 me-hub 的 init 腳本；沒有腳本就用 `<binary> init` → `keys add a/b/witness1/witness2 --keyring-backend test` → `add-genesis-account` → `gentx` → `collect-gentxs` → `start`）
3. 建置並部署合約
   ```bash
   cd ../05_程式碼/heirscan/contracts/heir-vault
   cargo test
   cargo build --release --target wasm32-unknown-unknown --features me-did-query
   # 用 cosmwasm/optimizer 產出 .wasm 後 store → instantiate
   ```
4. 問題 2：寫 20 行 query（`me-did-query` 的 `check_witness_kyc` TODO），輸入位址回 kycLevel 與 sub_account；本機鏈要先替 witness 位址建 DID（照 me-hub x/did 的建立訊息）
5. 問題 3：A 對合約位址發 `tx authz grant <合約> send --spend-limit 1000000<denom>`；A `Register`；witness1、witness2 `Attest`（timelock 設 10 秒）；等 10 秒後任何人 `Distribute` → 查 B 餘額
6. 同一條本機鏈加測：定期質押／FixedDeposit 能否用 GenericAuthorization（wstaking 提領訊息）由合約提領；不行就 demo 只分配 bank 餘額
7. **測試網（交件主線）**：code upload 對所有人開放（11/11 實測）。上傳最小合約 → instantiate（`kyc_oracle` 設成後端位址）→ 確認 explorer 查得到；測試網**沒有橋與 USDT**，只用 MEC
8. 測試網（唯讀）：用 `node ../engine/src/cli.ts did <DID>` 確認 demo 角色的驗證等級

## 結果紀錄（做完填）

| # | 結果 | 證據（指令輸出、交易雜湊） | 決定 |
|---|---|---|---|
| 1 | | | |
| 2 | | | |
| 3 | | | |
