use cosmwasm_std::StdError;
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),
    #[error("只有本人可以做這件事")]
    NotOwner,
    #[error("不是登記的見證人")]
    NotWitness,
    #[error("見證人資格不足（kycLevel 要 ≥ 2）")]
    WitnessKycTooLow,
    #[error("應繼分加總必須是 10000（萬分比）")]
    SharesNotWhole,
    #[error("見證門檻不合法")]
    BadThreshold,
    #[error("目前狀態不能做這件事：{0}")]
    BadState(String),
    #[error("只有 kyc oracle 可以寫入等級")]
    NotOracle,
    #[error("時間鎖還沒到期")]
    TimelockNotExpired,
}
