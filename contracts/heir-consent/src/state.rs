use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Coin};
use cw_storage_plus::{Item, Map};

#[cw_serde]
pub struct Config {
    pub max_heirs: u32,
}

#[cw_serde]
pub enum Status {
    /// 等全體同意
    Open,
    /// 全體同意、已撥付（沒有存入資產時就是「協議成立」）
    Released,
}

/// 對應 EVM 繼承過戶模組的案件（只記錄，算進 plan_hash；合約不讀 EVM 狀態）
#[cw_serde]
pub struct EvmRef {
    /// 模組合約地址 0x…（40 位十六進位）
    pub module: String,
    pub case_id: u64,
    /// EVM 端 planHash 0x…（64 位十六進位）
    pub plan_hash: String,
}

#[cw_serde]
pub struct Case {
    pub case_id: String,
    pub opener: Addr,
    pub heirs: Vec<Addr>,
    pub shares_bps: Vec<u16>,
    pub evm_ref: Option<EvmRef>,
    pub escrow: Vec<Coin>,
    pub proposal_nonce: u32,
    pub plan_hash: String,
    pub consent_count: u32,
    pub status: Status,
    pub released_height: Option<u64>,
    /// v0.2：同意時要求的最低 KYC 等級（0＝不檢查；舊資料沒有這欄時視為 0）
    #[serde(default)]
    pub min_kyc_level: u8,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const CASES: Map<&str, Case> = Map::new("cases");
/// (案號, 提案序號, 繼承人) → 同意時的區塊高度
pub const CONSENTS: Map<(&str, u32, &Addr), u64> = Map::new("consents");
/// (繼承人, 案號) → ()，給「我被列在哪些案件」查詢
pub const CASES_BY_HEIR: Map<(&Addr, &str), ()> = Map::new("by_heir");
pub const OPENED: Item<u64> = Item::new("opened");
pub const RELEASED: Item<u64> = Item::new("released");
