use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::Uint128;

#[cw_serde]
pub struct InstantiateMsg {
    /// 測試網沒有 #1491：由這個後端位址讀 REST `/metaearth/did/did` 後寫入見證人 kycLevel（oracle，畫面標明）
    pub kyc_oracle: String,
}

#[cw_serde]
pub struct HeirInput {
    pub address: String,
    /// 萬分比；加總必須 10000（由清點引擎依民法 §1138、§1141、§1144 算好帶入）
    pub share_bps: u32,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// 本人生前登記（再登記會覆蓋，只能在 Active 狀態）
    Register {
        heirs: Vec<HeirInput>,
        witnesses: Vec<String>,
        threshold: u32,
        timelock_secs: u64,
        /// 要分配的幣別與上限（實際上限以 authz SendAuthorization 為準）
        denom: String,
        cap: Uint128,
    },
    /// 見證人投票「本人已過世」；只當觸發條件，不收死亡證明、不產生可攜式證明、不發行或驗證任何憑證
    Attest { granter: String },
    /// 本人在時間鎖內取消（證明自己還在）；也當每年心跳用
    Cancel {},
    /// oracle 寫入某位址的 kycLevel（0～2），來源是 ME REST
    RecordKyc { address: String, level: u8 },
    /// 時間鎖到期後任何人可呼叫：合約以 authz grantee 送 MsgExec 分配
    Distribute { granter: String, amount: Uint128 },
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(crate::state::Plan)]
    Plan { granter: String },
}
