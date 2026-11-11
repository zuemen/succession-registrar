use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::Uint128;

use crate::reserve::Relation;
use crate::state::CredentialKind;

#[cw_serde]
pub struct IssuerInput {
    pub did: String,
    pub address: String,
    pub kinds: Vec<CredentialKind>,
}

#[cw_serde]
pub struct InstantiateMsg {
    pub admin: String,
    pub oracle: String,
    pub trusted_issuers: Vec<IssuerInput>,
    pub min_timelock_secs: u64,
    pub min_heartbeat_secs: u64,
    pub reserve_new_law_from: u64,
    pub claim_timeout_secs: u64,
    pub max_period_secs: u64,
}

#[cw_serde]
pub struct HeirInput {
    pub did: String,
    pub address: String,
    pub relation: Relation,
    /// 萬分比；預設由前端依民法 §1138、§1141、§1144 算好帶入，自訂要過特留分
    pub share_bps: u32,
}

#[cw_serde]
pub struct WitnessInput {
    pub did: String,
    pub address: String,
}

#[cw_serde]
pub struct PlanInput {
    pub heirs: Vec<HeirInput>,
    pub witnesses: Vec<WitnessInput>,
    pub threshold: u32,
    pub timelock_secs: u64,
    pub heartbeat_secs: u64,
    pub denom: String,
    pub cap: Uint128,
    /// 本人勾選「已列出全部法定繼承人」；合約只做計畫內比例檢查（簡化），不保證特留分（審查 P1-3）
    pub declared_all_statutory_heirs: bool,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// 本人生前登記（無計畫、Active 或 Revoked 時）；前端同一筆交易附 authz MsgGrant
    RegisterPlan(PlanInput),
    /// 本人修改（只限 Active；受益人要重新允受）
    UpdatePlan(PlanInput),
    /// 本人心跳；在 Claimed／Locked 時打回 Active（假死警報）
    Heartbeat {},
    /// 本人撤銷；前端同一筆交易附 authz MsgRevoke
    RevokePlan {},
    /// 受益人允受（死因贈與是契約）；法定繼承人要帶親屬關係憑證錨點
    AcceptGift { granter: String, kinship_vc_hash: Option<String> },
    /// oracle：寫入位址的 ME ID 與 kycLevel（來源 ME REST）
    RecordIdentity { address: String, did: String, kyc_level: u8 },
    /// 發行方位址自己送（info.sender 必須是信任清單裡該 DID 的位址）；後端只負責驗章與組訊息
    AnchorCredential {
        vc_hash: String,
        kind: CredentialKind,
        status_idx: u32,
        issuer_did: String,
        subject_did: String,
        related_did: String,
        claim_code: String,
    },
    /// 發行方撤銷錨點
    RevokeCredential { vc_hash: String },
    /// 受益人或見證人：心跳逾期＋死亡證明錨點有效 → Claimed
    ClaimDeath { granter: String, death_vc_hash: String },
    /// 見證人（kyc≥2）簽署；或持 Role 錨點的遺囑執行人（role_vc_hash）
    Attest { granter: String, role_vc_hash: Option<String> },
    /// Claimed 超過 claim_timeout_secs 仍未達門檻：任何人可退回 Active（防卡死）
    ExpireClaim { granter: String },
    /// 任何人：Locked 且到期 → 合約查本人餘額，取 min(餘額, cap)，以 authz grantee 送 MsgExec 分配（不讓呼叫者指定金額，審查 P0-1）
    Distribute { granter: String },
    /// admin：換 oracle、發行方清單、參數
    UpdateConfig {
        oracle: Option<String>,
        trusted_issuers: Option<Vec<IssuerInput>>,
        reserve_new_law_from: Option<u64>,
        claim_timeout_secs: Option<u64>,
    },
}

#[cw_serde]
pub struct PreviewResponse {
    /// (受益人位址, 金額, 是否允受；未允受的不轉出)
    pub parts: Vec<(String, Uint128, bool)>,
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(crate::state::Plan)]
    Plan { granter: String },
    #[returns(crate::state::Anchor)]
    Anchor { vc_hash: String },
    #[returns(PreviewResponse)]
    Preview { granter: String },
    #[returns(crate::state::Config)]
    Config {},
}
