use cosmwasm_std::StdError;
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("案件編號已存在：{0}")]
    CaseExists(String),

    #[error("找不到案件：{0}")]
    CaseNotFound(String),

    #[error("送出交易的位址不是這件案件的繼承人（同意只能由繼承人自己的錢包送出）")]
    NotHeir,

    #[error("分割方案雜湊不符：合約目前是 {expected}，你簽的是 {got}（方案可能已改，請重讀案件）")]
    PlanHashMismatch { expected: String, got: String },

    #[error("案件已完成，不能再同意或改提案")]
    NotOpen,

    #[error("只有開案人可以改提案")]
    NotOpener,

    #[error("KYC 等級不足：此案要求至少 {min}，簽名人 {address} 目前 {level}（{note}）")]
    KycTooLow { address: String, level: u8, min: u8, note: String },

    #[error("參數不正確：{0}")]
    Invalid(String),
}
