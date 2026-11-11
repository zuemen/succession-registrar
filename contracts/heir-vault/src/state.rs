use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Uint128};
use cw_storage_plus::{Item, Map};

use crate::reserve::Relation;

/// 傳承計畫狀態機（見 04 深化 §9.2.2）：
/// Active →(ClaimDeath)→ Claimed →(Attest×門檻)→ Locked →(到期 Distribute)→ Distributed；
/// 本人 Heartbeat 把 Claimed／Locked 打回 Active；RevokePlan → Revoked（可重新登記）。
#[cw_serde]
pub enum Status {
    Active,
    Claimed,
    Locked { unlock_at: u64 },
    Distributed,
    Revoked,
}

#[cw_serde]
pub struct Heir {
    /// 受益人的 ME ID（DID 號碼）
    pub did: String,
    pub address: Addr,
    pub relation: Relation,
    /// 萬分比
    pub share_bps: u32,
    /// 死因贈與是契約，受益人要上鏈允受（民法 §406「他方允受」）
    pub accepted: bool,
}

#[cw_serde]
pub struct Witness {
    pub did: String,
    pub address: Addr,
}

#[cw_serde]
pub struct Claim {
    pub by: Addr,
    pub death_vc_hash: String,
    pub at: u64,
}

#[cw_serde]
pub struct Plan {
    pub granter: Addr,
    pub granter_did: String,
    pub heirs: Vec<Heir>,
    pub witnesses: Vec<Witness>,
    pub threshold: u32,
    pub timelock_secs: u64,
    pub heartbeat_secs: u64,
    pub last_heartbeat: u64,
    /// 分配幣別與上限（實際上限以 authz SendAuthorization.spend_limit 為準；收款人以 allow_list 鎖定）
    pub denom: String,
    pub cap: Uint128,
    pub status: Status,
    pub claim: Option<Claim>,
    pub attested: Vec<Addr>,
}

#[cw_serde]
#[derive(Copy, Eq)]
pub enum CredentialKind {
    /// 死亡證明憑證（主體＝死者 ME ID）
    Death,
    /// 親屬關係憑證（主體＝受益人，related_did＝死者 ME ID，claim_code＝關係代碼）
    Kinship,
    /// 見證人／遺囑執行人資格憑證（選用）
    Role,
}

/// 憑證錨點：只存雜湊與發行方 DID 等必要代碼，不存姓名、日期、證號或憑證本體
/// （欄位對照 ME 原生 `metaearth.did.Credential{did, sid, hash, uri, data}`）。
#[cw_serde]
pub struct Anchor {
    pub vc_hash: String,
    pub kind: CredentialKind,
    /// 發行方狀態清單的索引；(issuer_did, status_idx) 唯一，防同一張憑證換簽章重錨（審查 P1-7）
    pub status_idx: u32,
    pub issuer_did: String,
    pub subject_did: String,
    pub related_did: String,
    /// Death：`pre_new_reserve_law`／`post_new_reserve_law`；Kinship：關係代碼；Role：`executor`／`witness`
    pub claim_code: String,
    pub revoked: bool,
    pub anchored_at: u64,
}

#[cw_serde]
pub struct IssuerEntry {
    pub did: String,
    pub address: Addr,
    pub kinds: Vec<CredentialKind>,
}

#[cw_serde]
pub struct Config {
    /// 可換 oracle、發行方清單與參數（審查 P1-5、P1-10）
    pub admin: Addr,
    /// 後端：只讀 ME REST 寫入 DID／kycLevel（中心化的一環，畫面標明）；憑證錨點改由發行方位址自己送
    pub oracle: Addr,
    pub trusted_issuers: Vec<IssuerEntry>,
    pub min_timelock_secs: u64,
    pub min_heartbeat_secs: u64,
    /// 新 §1223（刪兄弟姊妹特留分）施行時間（unix 秒）；推算 2027-02-17 或 2027-02-18（民法 §120、§121 期間算法），待核對；admin 可改
    pub reserve_new_law_from: u64,
    /// Claimed 超過這麼久還沒達見證門檻，任何人可 ExpireClaim 退回 Active（審查 P1-9）
    pub claim_timeout_secs: u64,
    /// 時間鎖與心跳的上限（防溢位，審查 P2-5）
    pub max_period_secs: u64,
}

#[cw_serde]
pub struct Identity {
    pub did: String,
    /// KYC_LEVEL_ONE＝1、KYC_LEVEL_TWO＝2（來源 ME REST `/metaearth/did/did`）
    pub kyc_level: u8,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const PLANS: Map<&Addr, Plan> = Map::new("plans");
pub const IDENTITIES: Map<&Addr, Identity> = Map::new("identities");
pub const ANCHORS: Map<&str, Anchor> = Map::new("anchors");
/// (issuer_did, status_idx) → vc_hash
pub const ANCHOR_BY_STATUS: Map<(&str, u32), String> = Map::new("anchor_by_status");
