use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Uint128};
use cw_storage_plus::Map;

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
    /// 死亡證明只存雜湊（選用），不存任何個資
    pub evidence_hashes: Vec<String>,
}

pub const PLANS: Map<&Addr, Plan> = Map::new("plans");
