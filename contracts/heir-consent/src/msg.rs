use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::Coin;

use crate::state::{EvmRef, Status};

#[cw_serde]
pub struct InstantiateMsg {
    /// 每件案件最多幾位繼承人（預設 16）
    pub max_heirs: Option<u32>,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// 開案：列出全體繼承人與分割比例（萬分比，總和 10000）。可附帶示範資產（最多一種幣），齊了才撥。
    /// evm_ref：對應 EVM 繼承過戶模組的案號與 planHash（只記錄、算進 plan_hash，合約不讀 EVM）。
    /// min_kyc_level（v0.2）：每位繼承人同意時，合約直接查他的 ME ID KYC 等級，低於此值（或沒有 ME ID、DID 未啟用）就拒絕；不填或 0＝不檢查。
    OpenCase { case_id: String, heirs: Vec<String>, shares_bps: Vec<u16>, evm_ref: Option<EvmRef>, #[serde(default)] min_kyc_level: Option<u8> },
    /// 繼承人本人同意。plan_hash 必須等於合約目前的方案雜湊。誰同意＝交易簽名人。
    Consent { case_id: String, plan_hash: String },
    /// 開案人改分割比例：提案序號 +1，舊同意全部作廢。
    Repropose { case_id: String, shares_bps: Vec<u16> },
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(ConfigResponse)]
    Config {},
    #[returns(CaseResponse)]
    Case { case_id: String },
    #[returns(Vec<String>)]
    CasesByHeir { heir: String },
    /// v0.2：合約透過 Stargate 查詢（/metaearth.did.Query/Did）讀某位址的 ME ID 與 KYC 等級
    #[returns(KycResponse)]
    Kyc { address: String },
}

#[cw_serde]
pub struct KycResponse {
    pub address: String,
    /// 鏈上查得到 DID
    pub found: bool,
    pub did: String,
    /// 0–5（KYC_LEVEL_NONE…FIVE）
    pub kyc_level: u8,
    /// DID_STATUS_ACTIVE
    pub active: bool,
    /// 查不到時的原因（原樣轉述鏈上錯誤）
    pub note: Option<String>,
}

impl KycResponse {
    pub fn none(address: &str, note: String) -> Self {
        KycResponse { address: address.to_string(), found: false, did: String::new(), kyc_level: 0, active: false, note: Some(note) }
    }
}

#[cw_serde]
pub struct ConfigResponse {
    pub max_heirs: u32,
    pub cases_opened: u64,
    pub cases_released: u64,
}

#[cw_serde]
pub struct HeirView {
    pub address: String,
    pub share_bps: u16,
    pub consented: bool,
    /// 送出同意的區塊高度（目前提案序號下；沒同意是 null）
    pub consent_height: Option<u64>,
}

#[cw_serde]
pub struct CaseResponse {
    pub case_id: String,
    pub opener: String,
    pub status: Status,
    pub proposal_nonce: u32,
    pub plan_hash: String,
    pub plan_preimage: String,
    pub evm_ref: Option<EvmRef>,
    pub escrow: Vec<Coin>,
    pub heirs: Vec<HeirView>,
    /// 目前提案下已同意的人（me1 位址）
    pub consenters: Vec<String>,
    pub consent_count: u32,
    pub needed: u32,
    pub released_height: Option<u64>,
    /// v0.2：同意時要求的最低 KYC 等級（0＝不檢查）
    pub min_kyc_level: u8,
}
