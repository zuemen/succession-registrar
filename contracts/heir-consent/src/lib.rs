//! 圍爐 Hearthround — ME 原生路線合約 heir-consent（2026-11-17）。
//!
//! 一句話：一件案件列出全體繼承人的 ME 位址（me1…），每位繼承人**各自用自己的 ME 錢包**送 `Consent`；
//! 誰同意由 `info.sender`（交易簽名人）決定，訊息裡沒有「替誰同意」的欄位，所以不能冒名。
//! 全體同意齊了，合約當場把開案時存入的示範資產照分割比例撥給每位繼承人；少一人，一樣都不動。
//!
//! 和 EVM 主線（SuccessionModule 的 PartitionConsent）語意對齊：
//! - 同意綁定「分割方案雜湊 plan_hash」與「提案序號 proposal_nonce」；開案人改提案（Repropose）→ 序號 +1、舊同意全部作廢。
//! - 個別繼承人**不能單方撤回**已送出的同意（EVM 模組同樣沒有撤回函式）；要反悔只能請開案人改提案，全體重簽。
//!   法理：分割協議是全體共有人的契約，各人的同意是要約／承諾，送出後受拘束（民法 §154 要約拘束力）；
//!   協議未成立前，透過「改提案」讓全體重新表示意思。全體同意後（Released）不再能改。
//! - 差異：EVM 對同一人重送會 revert（AlreadyConsented）；這裡改成**冪等**（回成功、不重複計數），方便錢包重試。
//!
//! plan_hash 由合約自己算（不是開案人自報），所以「你簽的雜湊」＝「合約會執行的分配」：
//!   sha256("heir-consent/v1\ncase=<id>\nnonce=<n>\nheirs=<me1,..>\nbps=<b,..>\nevm=<module:caseId:planHash 或 ->\nescrow=<amount+denom 或 ->")
//! 任何人可用 `Query::Case` 讀回各欄位自行重算。
//!
//! v0.2（2026-11-18）：開案可設 `min_kyc_level`；>0 時，`Consent` 會在合約裡用 Stargate 查詢 `/metaearth.did.Query/Did`
//! （me-hub v2.0.18 起開放，PR #1491）直接讀簽名人的 ME ID KYC 等級，不足就拒絕——不經中繼。設 0 或不填＝與 v0.1 相同。
//! 另有 `Query::Kyc { address }` 讓任何人透過合約讀同一個值。
//!
//! 合約沒有管理員、沒有可以改別人案件或動資產的特權函式。

pub mod contract;
pub mod error;
pub mod kyc;
pub mod msg;
pub mod state;

pub use crate::error::ContractError;
