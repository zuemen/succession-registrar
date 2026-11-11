# 第一天 spike（2026-11-12 起，限時 8 小時；依 2026-11-11 獨立審查改成「測試網優先」）

依據：competition-kb `pipeline/BEACON2026/04_B2深化_身後清點.md` 第 7 節與第 9 節（v2）。**不用任何真實私鑰**：測試網只用新建的 demo 金鑰（`--keyring-backend test`），不進程式庫。

為什麼測試網優先：交件主線是 ME 測試網（v2.0.17，code upload 對所有人開放，11/11 實測）；本機 me-hub main 含 #1491，版本不同，本機過了不代表測試網過，而且編譯 me-hub（Go、ethermint、wasmvm CGO）最耗時。本機鏈降為有餘力。

## 要回答的問題（依序）

| # | 問題 | 成功＝ | 失敗＝ |
|---|---|---|---|
| 1 | 合約編得出測試網收得下的 wasm？（wasmd v0.43.0 用 wasmvm v1.4.1；Rust 1.82 起預設開 reference-types，舊 VM 可能拒收，推論） | `cosmwasm-check` 通過、測試網 `store` 拿到 code id、`instantiate` 拿到合約地址 | Rust 釘 1.81 或改用 `cosmwasm/optimizer:0.16.0` 映像重編；再不行立刻問主辦 |
| 2 | 合約能不能以 authz grantee 身分送 `MsgExec(MsgSend)`，而且 `allow_list` 生效？ | 收款人 B 餘額增加；改送給名單外的位址被拒；A 沒把幣存進合約 | **改「傳承金庫」**（生前自願存入、隨時可提回），狀態機不變，規格表寫取捨 |
| 3 | 憑證錨點：`node src/cli.ts vc-demo` 印出的錨點，由**發行方位址自己**送 `AnchorCredential` 收得下，`ClaimDeath` 讀得到 | 測試網交易成功、`Query::Anchor` 回得出 | 錨點改存後端資料庫＋合約只存雜湊清單（簡報講明） |
| 4 | 同一筆交易放 `MsgExecuteContract{RegisterPlan}`＋`MsgGrant` 能不能簽？用 ME Pass 還是只能 cosmjs＋demo 金鑰？（ME 是 ethermint 架構，簽章格式未驗證） | 同一筆上鏈 | 分兩筆送；ME Pass 不行就整條改 cosmjs＋demo 金鑰，規格表寫取捨 |
| 5 | （有餘力）本機 me-hub main 起單節點，合約用 Stargate 查 `/metaearth.did.Query/Did` 拿 kycLevel | 合約回傳 KYC_LEVEL_TWO | 不影響主線（測試網本來就走 oracle） |
| 6 | （有餘力）定期質押／FixedDeposit 能否用 GenericAuthorization 由合約提領 | 提領成功 | demo 只分配 bank 餘額 |

## 步驟

1. 裝 Rust 1.81＋`wasm32-unknown-unknown`（或 Docker 跑 `cosmwasm/optimizer:0.16.0`），`cargo install cosmwasm-check`
   ```bash
   cd contracts/heir-vault
   cargo test                                   # 狀態機、特留分、假死、撤銷、發行方權限測試
   docker run --rm -v "$(pwd)":/code cosmwasm/optimizer:0.16.0
   cosmwasm-check artifacts/heir_vault.wasm
   ```
2. 測試網水龍頭領測試 MEC（https://www.mec.me/zh-TW/faucet ），新建 demo 金鑰：deployer、oracle、household（模擬機構）、A（本人）、B（受益人）、W（見證人）
3. 測試網 store → instantiate：`{"admin":"<deployer>","oracle":"<oracle>","trusted_issuers":[{"did":"<vc-demo 印出的 did:jwk>","address":"<household>","kinds":["death","kinship"]}],"min_timelock_secs":10,"min_heartbeat_secs":10,"reserve_new_law_from":1802793600,"claim_timeout_secs":600,"max_period_secs":315360000}`
4. oracle `RecordIdentity` 寫入 A、B、W 的 DID 與 kycLevel（W 要 2；DID 用 `node src/cli.ts did` 讀到的值）
5. A：`tx authz grant <合約> send --spend-limit 1000000umec --allow-list <B>`；A `RegisterPlan`（heartbeat、timelock 10 秒，`declared_all_statutory_heirs: true`）
6. household 送親屬錨點 → B `AcceptGift`；等 10 秒 → household 送死亡錨點 → B `ClaimDeath` → W `Attest`（門檻 1）→ 再等 10 秒任何人 `Distribute {granter: A}` → 查 B 餘額
7. 另試：grant 的 allow_list 換成別人 → `Distribute` 應失敗
8. 每一步的交易雜湊填下表，同時就是交件的「ME 使用證據」第一版

## 結果紀錄（做完填）

| # | 結果 | 證據（指令輸出、交易雜湊） | 決定 |
|---|---|---|---|
| 1 | | | |
| 2 | | | |
| 3 | | | |
| 4 | | | |
| 5 | | | |
| 6 | | | |
