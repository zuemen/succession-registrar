//! 身後清點 HeirScan 生前授權合約 heir-vault v2（2026-11-11；本機沒有 Rust，尚未編譯，11/12 spike 時 `cargo test` 驗證）。
//!
//! 法律定位：不是遺囑（民法 §1189 只認五種方式）；是本人與每位受益人之間「死因贈與契約」的鏈上履行機制，
//! 也可當正式遺囑的執行工具。所以受益人要上鏈允受（§406），本人在權利移轉前隨時可撤（§408）。
//!
//! 狀態機：Active →(ClaimDeath：心跳逾期＋死亡證明憑證錨點)→ Claimed →(Attest×門檻)→ Locked
//! →(時間鎖到期 Distribute)→ Distributed；本人 Heartbeat 把 Claimed／Locked 打回 Active；RevokePlan → Revoked。
//! 分配：合約以 authz grantee 身分送 MsgExec(MsgSend…)，本人生前的 SendAuthorization 設上限並以 allow_list 鎖定收款人；不託管。
//!
//! 憑證（2026-11-11 本人指示，BEACON 例外納入 SSI 元素）：死亡證明、親屬關係（必做）、遺囑執行人資格（選用）。
//! 合約存錨點（雜湊、發行方 DID、主體與相關 ME ID、關係或旗標代碼、撤銷旗標；不存姓名、日期、證號），驗章與選擇性揭露在後端 `engine/src/vc.ts`，
//! 通過後由發行方位址自己送 AnchorCredential（oracle 不能代發）。oracle 只讀 ME REST 寫入 DID 與 kycLevel（測試網沒有 #1491）。
//! 分配金額由合約查本人餘額取 min(餘額, cap)，呼叫者不能指定。AI 永不呼叫本合約。

pub mod contract;
pub mod error;
pub mod msg;
pub mod reserve;
pub mod state;

pub use crate::error::ContractError;
