//! 身後清點 HeirScan 傳承合約（起手骨架，2026-11-11；本機沒有 Rust，尚未編譯，11/12 spike 時 `cargo test` 驗證）。
//!
//! 流程：本人（granter）生前 `Register` 指定繼承人（應繼分以萬分比）、見證人與時間鎖，並另外發
//! authz `MsgGrant`（SendAuthorization）把轉帳權授給本合約；死後 `Attest`（見證人簽署）達門檻即啟動時間鎖，
//! 期間本人可 `Cancel`；到期後任何人呼叫 `Distribute`，合約以 grantee 身分送 `MsgExec(MsgSend…)` 依應繼分分配。
//! 不託管資產、不碰助記詞；不發行、不驗證任何憑證（凍結線 C）：死亡只當觸發條件（見證人投票＋時間鎖），不用死亡證明。
//! 交件主線部署在 ME 測試網；見證人 kycLevel 由 oracle（後端讀 ME REST）寫入。測試網沒有橋與 USDT，只分配 MEC。

pub mod contract;
pub mod error;
pub mod msg;
pub mod state;

pub use crate::error::ContractError;
