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
    #[error("不是登記的受益人")]
    NotHeir,
    #[error("見證人資格不足（kycLevel 要 ≥ 2）")]
    WitnessKycTooLow,
    #[error("份額加總必須是 10000（萬分比）")]
    SharesNotWhole,
    #[error("第 {index} 位受益人的份額低於特留分（民法 §1223）")]
    ReserveViolated { index: usize },
    #[error("見證門檻不合法")]
    BadThreshold,
    #[error("本人或受益人不能兼任見證人")]
    RoleConflict,
    #[error("計畫內容不合法：{0}")]
    BadPlan(String),
    #[error("目前狀態不能做這件事：{0}")]
    BadState(String),
    #[error("只有 oracle 可以寫入")]
    NotOracle,
    #[error("只有信任清單裡的發行方位址可以送出或撤銷錨點")]
    NotIssuer,
    #[error("這個位址還沒有 ME ID 紀錄（oracle 尚未寫入）")]
    NoIdentity,
    #[error("心跳還沒逾期，不能啟動身故程序")]
    HeartbeatNotOverdue,
    #[error("時間鎖還沒到期")]
    TimelockNotExpired,
    #[error("憑證無效：{0}")]
    InvalidCredential(String),
    #[error("這個憑證雜湊已經登記過")]
    DuplicateAnchor,
    #[error("已經簽署過")]
    AlreadyAttested,
    #[error("沒有任何受益人允受，不分配")]
    NoAcceptedHeir,
    #[error("只有 admin 可以改設定")]
    NotAdmin,
    #[error("申請還沒逾時")]
    ClaimNotExpired,
    #[error("本人餘額為 0，沒有可分配的")]
    NothingToDistribute,
}
