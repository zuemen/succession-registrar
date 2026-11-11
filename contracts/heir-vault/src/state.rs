use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Uint128};
use cw_storage_plus::{Item, Map};

#[cw_serde]
pub enum Status {
    /// 本人在世、計畫有效
    Active,
    /// 見證達門檻，時間鎖倒數中（到期秒數）
    Pending { unlock_at: u64 },
    /// 已分配
    Settled,
}

#[cw_serde]
pub struct Heir {
    pub address: Addr,
    pub share_bps: u32,
}

#[cw_serde]
pub struct Plan {
    pub granter: Addr,
    pub heirs: Vec<Heir>,
    pub witnesses: Vec<Addr>,
    pub threshold: u32,
    pub attested: Vec<Addr>,
    pub timelock_secs: u64,
    pub denom: String,
    pub cap: Uint128,
    pub status: Status,
}

pub const PLANS: Map<&Addr, Plan> = Map::new("plans");
pub const KYC_ORACLE: Item<Addr> = Item::new("kyc_oracle");
/// oracle 寫入的 kycLevel（KYC_LEVEL_ONE＝1、KYC_LEVEL_TWO＝2）
pub const KYC_LEVELS: Map<&Addr, u8> = Map::new("kyc_levels");
