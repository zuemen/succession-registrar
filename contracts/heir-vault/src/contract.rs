use cosmwasm_std::{
    entry_point, to_json_binary, Addr, Binary, CosmosMsg, Deps, DepsMut, Env, MessageInfo, Response, StdResult, Uint128,
};
use prost::Message;

use crate::error::ContractError;
use crate::msg::{ExecuteMsg, InstantiateMsg, IssuerInput, PlanInput, PreviewResponse, QueryMsg};
use crate::reserve::{check_reserve, Relation};
use crate::state::{
    Anchor, Claim, Config, CredentialKind, Heir, Identity, IssuerEntry, Plan, Status, Witness, ANCHORS, ANCHOR_BY_STATUS,
    CONFIG, IDENTITIES, PLANS,
};

pub const DEATH_PRE_NEW_LAW: &str = "pre_new_reserve_law";
pub const DEATH_POST_NEW_LAW: &str = "post_new_reserve_law";

#[entry_point]
pub fn instantiate(deps: DepsMut, _env: Env, _info: MessageInfo, msg: InstantiateMsg) -> StdResult<Response> {
    let cfg = Config {
        admin: deps.api.addr_validate(&msg.admin)?,
        oracle: deps.api.addr_validate(&msg.oracle)?,
        trusted_issuers: to_issuers(deps.as_ref(), msg.trusted_issuers)?,
        min_timelock_secs: msg.min_timelock_secs,
        min_heartbeat_secs: msg.min_heartbeat_secs,
        reserve_new_law_from: msg.reserve_new_law_from,
        claim_timeout_secs: msg.claim_timeout_secs,
        max_period_secs: msg.max_period_secs,
    };
    CONFIG.save(deps.storage, &cfg)?;
    Ok(Response::new().add_attribute("action", "instantiate"))
}

fn to_issuers(deps: Deps, v: Vec<IssuerInput>) -> StdResult<Vec<IssuerEntry>> {
    v.into_iter()
        .map(|i| Ok(IssuerEntry { did: i.did, address: deps.api.addr_validate(&i.address)?, kinds: i.kinds }))
        .collect()
}

#[entry_point]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::RegisterPlan(p) => register(deps, env, info, p, false),
        ExecuteMsg::UpdatePlan(p) => register(deps, env, info, p, true),
        ExecuteMsg::Heartbeat {} => heartbeat(deps, env, info),
        ExecuteMsg::RevokePlan {} => revoke_plan(deps, info),
        ExecuteMsg::AcceptGift { granter, kinship_vc_hash } => accept_gift(deps, info, granter, kinship_vc_hash),
        ExecuteMsg::RecordIdentity { address, did, kyc_level } => {
            only_oracle(deps.as_ref(), &info)?;
            let a = deps.api.addr_validate(&address)?;
            IDENTITIES.save(deps.storage, &a, &Identity { did: did.clone(), kyc_level })?;
            Ok(Response::new()
                .add_attribute("action", "record_identity")
                .add_attribute("address", address)
                .add_attribute("did", did)
                .add_attribute("source", "oracle:me-rest"))
        }
        ExecuteMsg::AnchorCredential { vc_hash, kind, status_idx, issuer_did, subject_did, related_did, claim_code } => {
            anchor_credential(deps, env, info, vc_hash, kind, status_idx, issuer_did, subject_did, related_did, claim_code)
        }
        ExecuteMsg::RevokeCredential { vc_hash } => revoke_credential(deps, info, vc_hash),
        ExecuteMsg::ClaimDeath { granter, death_vc_hash } => claim_death(deps, env, info, granter, death_vc_hash),
        ExecuteMsg::Attest { granter, role_vc_hash } => attest(deps, env, info, granter, role_vc_hash),
        ExecuteMsg::ExpireClaim { granter } => expire_claim(deps, env, granter),
        ExecuteMsg::Distribute { granter } => distribute(deps, env, granter),
        ExecuteMsg::UpdateConfig { oracle, trusted_issuers, reserve_new_law_from, claim_timeout_secs } => {
            let mut cfg = CONFIG.load(deps.storage)?;
            if info.sender != cfg.admin {
                return Err(ContractError::NotAdmin);
            }
            if let Some(o) = oracle {
                cfg.oracle = deps.api.addr_validate(&o)?;
            }
            if let Some(t) = trusted_issuers {
                cfg.trusted_issuers = to_issuers(deps.as_ref(), t)?;
            }
            if let Some(v) = reserve_new_law_from {
                cfg.reserve_new_law_from = v;
            }
            if let Some(v) = claim_timeout_secs {
                cfg.claim_timeout_secs = v;
            }
            CONFIG.save(deps.storage, &cfg)?;
            Ok(Response::new().add_attribute("action", "update_config"))
        }
    }
}

fn only_oracle(deps: Deps, info: &MessageInfo) -> Result<(), ContractError> {
    if info.sender != CONFIG.load(deps.storage)?.oracle {
        return Err(ContractError::NotOracle);
    }
    Ok(())
}

fn new_law_in_force(cfg: &Config, now: u64) -> bool {
    now >= cfg.reserve_new_law_from
}

/// 不變量 1、2：份額加總＝10000、每位 ≥ 特留分；1 ≤ 門檻 ≤ 見證人數；本人與受益人不兼見證人；配偶最多 1 位。
pub fn validate_plan(
    granter: &str,
    p: &PlanInput,
    new_law: bool,
    min_timelock: u64,
    min_heartbeat: u64,
    max_period: u64,
) -> Result<(), ContractError> {
    if !p.declared_all_statutory_heirs {
        return Err(ContractError::BadPlan("請確認已列出全部法定繼承人".into()));
    }
    if p.heirs.is_empty() {
        return Err(ContractError::SharesNotWhole);
    }
    let sum: u64 = p.heirs.iter().map(|h| h.share_bps as u64).sum();
    if sum != 10_000 {
        return Err(ContractError::SharesNotWhole);
    }
    if p.heirs.iter().filter(|h| h.relation == Relation::Spouse).count() > 1 {
        return Err(ContractError::BadPlan("配偶最多 1 位".into()));
    }
    let rel: Vec<Relation> = p.heirs.iter().map(|h| h.relation).collect();
    let bps: Vec<u32> = p.heirs.iter().map(|h| h.share_bps).collect();
    check_reserve(&rel, &bps, new_law).map_err(|index| ContractError::ReserveViolated { index })?;
    if p.threshold == 0 || p.threshold as usize > p.witnesses.len() {
        return Err(ContractError::BadThreshold);
    }
    for w in &p.witnesses {
        if w.address == granter || p.heirs.iter().any(|h| h.address == w.address || h.did == w.did) {
            return Err(ContractError::RoleConflict);
        }
    }
    // 去重：同一位址或 DID 不能出現兩次（否則門檻可能永遠達不到，審查 P1-9）
    let mut seen: Vec<&str> = vec![];
    let all = p
        .heirs
        .iter()
        .flat_map(|h| [h.address.as_str(), h.did.as_str()])
        .chain(p.witnesses.iter().flat_map(|w| [w.address.as_str(), w.did.as_str()]));
    for x in all {
        if seen.contains(&x) {
            return Err(ContractError::BadPlan("受益人或見證人重複".into()));
        }
        seen.push(x);
    }
    if p.timelock_secs > max_period || p.heartbeat_secs > max_period {
        return Err(ContractError::BadPlan("時間鎖或心跳超過上限".into()));
    }
    if p.timelock_secs < min_timelock {
        return Err(ContractError::BadPlan("時間鎖短於下限".into()));
    }
    if p.heartbeat_secs < min_heartbeat {
        return Err(ContractError::BadPlan("心跳間隔短於下限".into()));
    }
    if p.cap.is_zero() || p.denom.is_empty() {
        return Err(ContractError::BadPlan("幣別或上限未填".into()));
    }
    Ok(())
}

/// 不變量 3：分配總額＝amount（餘數給第一位），不超過 amount。
pub fn split(amount: Uint128, heirs: &[Heir]) -> Vec<Uint128> {
    let mut out: Vec<Uint128> = heirs.iter().map(|h| amount.multiply_ratio(h.share_bps as u128, 10_000u128)).collect();
    let used: Uint128 = out.iter().copied().sum();
    if let Some(first) = out.first_mut() {
        *first += amount - used;
    }
    out
}

fn register(deps: DepsMut, env: Env, info: MessageInfo, p: PlanInput, update_only: bool) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let now = env.block.time.seconds();
    match PLANS.may_load(deps.storage, &info.sender)? {
        Some(old) => match old.status {
            Status::Active | Status::Revoked if !update_only || old.status == Status::Active => {}
            _ => return Err(ContractError::BadState("身故程序進行中或已分配，不能改".into())),
        },
        None if update_only => return Err(ContractError::BadState("還沒有計畫".into())),
        None => {}
    }
    let me = IDENTITIES.may_load(deps.storage, &info.sender)?.ok_or(ContractError::NoIdentity)?;
    validate_plan(info.sender.as_str(), &p, new_law_in_force(&cfg, now), cfg.min_timelock_secs, cfg.min_heartbeat_secs, cfg.max_period_secs)?;
    let heirs = p
        .heirs
        .into_iter()
        .map(|h| {
            Ok(Heir { did: h.did, address: deps.api.addr_validate(&h.address)?, relation: h.relation, share_bps: h.share_bps, accepted: false })
        })
        .collect::<StdResult<Vec<_>>>()?;
    let witnesses = p
        .witnesses
        .into_iter()
        .map(|w| Ok(Witness { did: w.did, address: deps.api.addr_validate(&w.address)? }))
        .collect::<StdResult<Vec<_>>>()?;
    let plan = Plan {
        granter: info.sender.clone(),
        granter_did: me.did,
        heirs,
        witnesses,
        threshold: p.threshold,
        timelock_secs: p.timelock_secs,
        heartbeat_secs: p.heartbeat_secs,
        last_heartbeat: now,
        denom: p.denom,
        cap: p.cap,
        status: Status::Active,
        claim: None,
        attested: vec![],
    };
    PLANS.save(deps.storage, &info.sender, &plan)?;
    Ok(Response::new()
        .add_attribute("action", if update_only { "update_plan" } else { "register_plan" })
        .add_attribute("granter", info.sender))
}

fn heartbeat(deps: DepsMut, env: Env, info: MessageInfo) -> Result<Response, ContractError> {
    let mut plan = PLANS.may_load(deps.storage, &info.sender)?.ok_or(ContractError::NotOwner)?;
    let alarm = match plan.status {
        Status::Active => false,
        Status::Claimed | Status::Locked { .. } => true,
        _ => return Err(ContractError::BadState("計畫已結束".into())),
    };
    plan.last_heartbeat = env.block.time.seconds();
    plan.status = Status::Active;
    plan.claim = None;
    plan.attested.clear();
    PLANS.save(deps.storage, &info.sender, &plan)?;
    Ok(Response::new().add_attribute("action", "heartbeat").add_attribute("false_death_alarm", alarm.to_string()))
}

fn revoke_plan(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    let mut plan = PLANS.may_load(deps.storage, &info.sender)?.ok_or(ContractError::NotOwner)?;
    if matches!(plan.status, Status::Distributed | Status::Revoked) {
        return Err(ContractError::BadState("已分配或已撤銷".into()));
    }
    plan.status = Status::Revoked;
    plan.claim = None;
    plan.attested.clear();
    PLANS.save(deps.storage, &info.sender, &plan)?;
    // authz 授權要由本人另送 MsgRevoke（前端放同一筆交易）；合約不能替本人撤授權
    Ok(Response::new().add_attribute("action", "revoke_plan"))
}

/// 錨點要存在、未撤銷、種類正確、發行方仍在信任清單。
fn valid_anchor(deps: Deps, vc_hash: &str, kind: CredentialKind) -> Result<Anchor, ContractError> {
    let a = ANCHORS
        .may_load(deps.storage, vc_hash)?
        .ok_or_else(|| ContractError::InvalidCredential("找不到錨點".into()))?;
    if a.kind != kind {
        return Err(ContractError::InvalidCredential("憑證種類不符".into()));
    }
    if a.revoked {
        return Err(ContractError::InvalidCredential("憑證已被發行方撤銷".into()));
    }
    let cfg = CONFIG.load(deps.storage)?;
    if !cfg.trusted_issuers.iter().any(|i| i.did == a.issuer_did && i.kinds.contains(&kind)) {
        return Err(ContractError::InvalidCredential("發行方不在信任清單".into()));
    }
    Ok(a)
}

fn accept_gift(deps: DepsMut, info: MessageInfo, granter: String, kinship_vc_hash: Option<String>) -> Result<Response, ContractError> {
    let g = deps.api.addr_validate(&granter)?;
    let mut plan = PLANS.load(deps.storage, &g)?;
    if plan.status != Status::Active {
        return Err(ContractError::BadState("只有計畫有效時可以允受".into()));
    }
    let granter_did = plan.granter_did.clone();
    let idx = plan.heirs.iter().position(|h| h.address == info.sender).ok_or(ContractError::NotHeir)?;
    let heir = &plan.heirs[idx];
    // 允受要綁定送交易的人：oracle 寫入的 ME ID 必須等於計畫裡的受益人 DID（審查 P1-6）
    let me = IDENTITIES.may_load(deps.storage, &info.sender)?.ok_or(ContractError::NoIdentity)?;
    if me.did != heir.did {
        return Err(ContractError::NotHeir);
    }
    if heir.relation.is_statutory() {
        let hash = kinship_vc_hash.ok_or_else(|| ContractError::InvalidCredential("法定繼承人要出示親屬關係憑證".into()))?;
        let a = valid_anchor(deps.as_ref(), &hash, CredentialKind::Kinship)?;
        if a.subject_did != heir.did || a.related_did != granter_did || a.claim_code != heir.relation.code() {
            return Err(ContractError::InvalidCredential("親屬關係和計畫登記的不符".into()));
        }
    }
    plan.heirs[idx].accepted = true;
    PLANS.save(deps.storage, &g, &plan)?;
    Ok(Response::new().add_attribute("action", "accept_gift").add_attribute("heir", info.sender))
}

#[allow(clippy::too_many_arguments)]
fn anchor_credential(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vc_hash: String,
    kind: CredentialKind,
    status_idx: u32,
    issuer_did: String,
    subject_did: String,
    related_did: String,
    claim_code: String,
) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    // 發行方自己簽這筆交易（審查 P1-5）：oracle 不能代發死亡或親屬錨點
    if !cfg.trusted_issuers.iter().any(|i| i.did == issuer_did && i.address == info.sender && i.kinds.contains(&kind)) {
        return Err(ContractError::NotIssuer);
    }
    if vc_hash.len() != 64 || !vc_hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(ContractError::InvalidCredential("雜湊要是 64 位十六進位（SHA-256）".into()));
    }
    if kind == CredentialKind::Death && claim_code != DEATH_PRE_NEW_LAW && claim_code != DEATH_POST_NEW_LAW {
        return Err(ContractError::InvalidCredential("死亡證明只能寫施行日前後旗標，不能寫日期".into()));
    }
    if ANCHORS.has(deps.storage, &vc_hash) || ANCHOR_BY_STATUS.has(deps.storage, (issuer_did.as_str(), status_idx)) {
        return Err(ContractError::DuplicateAnchor);
    }
    let a = Anchor {
        vc_hash: vc_hash.clone(),
        kind,
        status_idx,
        issuer_did: issuer_did.clone(),
        subject_did,
        related_did,
        claim_code,
        revoked: false,
        anchored_at: env.block.time.seconds(),
    };
    ANCHORS.save(deps.storage, &vc_hash, &a)?;
    ANCHOR_BY_STATUS.save(deps.storage, (issuer_did.as_str(), status_idx), &vc_hash)?;
    Ok(Response::new().add_attribute("action", "anchor_credential").add_attribute("vc_hash", vc_hash))
}

fn revoke_credential(deps: DepsMut, info: MessageInfo, vc_hash: String) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let mut a = ANCHORS.load(deps.storage, &vc_hash)?;
    let is_issuer = cfg.trusted_issuers.iter().any(|i| i.did == a.issuer_did && i.address == info.sender);
    if !is_issuer {
        return Err(ContractError::NotIssuer);
    }
    a.revoked = true;
    ANCHORS.save(deps.storage, &vc_hash, &a)?;
    Ok(Response::new().add_attribute("action", "revoke_credential").add_attribute("vc_hash", vc_hash))
}

fn claim_death(deps: DepsMut, env: Env, info: MessageInfo, granter: String, death_vc_hash: String) -> Result<Response, ContractError> {
    let g = deps.api.addr_validate(&granter)?;
    let mut plan = PLANS.load(deps.storage, &g)?;
    if plan.status != Status::Active {
        return Err(ContractError::BadState("不是 Active".into()));
    }
    let allowed = plan.heirs.iter().any(|h| h.address == info.sender) || plan.witnesses.iter().any(|w| w.address == info.sender);
    if !allowed {
        return Err(ContractError::NotHeir);
    }
    let now = env.block.time.seconds();
    if now <= plan.last_heartbeat.saturating_add(plan.heartbeat_secs) {
        return Err(ContractError::HeartbeatNotOverdue);
    }
    let a = valid_anchor(deps.as_ref(), &death_vc_hash, CredentialKind::Death)?;
    if a.subject_did != plan.granter_did {
        return Err(ContractError::InvalidCredential("死亡證明的主體不是本計畫的本人".into()));
    }
    // 本人心跳打回之後，舊的死亡證明不能再用（審查 P2-1）
    if a.anchored_at <= plan.last_heartbeat {
        return Err(ContractError::InvalidCredential("死亡證明早於本人最後一次心跳".into()));
    }
    plan.status = Status::Claimed;
    plan.claim = Some(Claim { by: info.sender.clone(), death_vc_hash, at: now });
    PLANS.save(deps.storage, &g, &plan)?;
    Ok(Response::new().add_attribute("action", "claim_death").add_attribute("by", info.sender))
}

fn attest(deps: DepsMut, env: Env, info: MessageInfo, granter: String, role_vc_hash: Option<String>) -> Result<Response, ContractError> {
    let g = deps.api.addr_validate(&granter)?;
    let mut plan = PLANS.load(deps.storage, &g)?;
    if plan.status != Status::Claimed {
        return Err(ContractError::BadState("不是 Claimed".into()));
    }
    match role_vc_hash {
        // 選用：遺囑執行人持資格憑證算一票
        Some(hash) => {
            let me = IDENTITIES.may_load(deps.storage, &info.sender)?.ok_or(ContractError::NoIdentity)?;
            let a = valid_anchor(deps.as_ref(), &hash, CredentialKind::Role)?;
            if a.subject_did != me.did || a.related_did != plan.granter_did || a.claim_code != "executor" {
                return Err(ContractError::InvalidCredential("不是本計畫的遺囑執行人".into()));
            }
            if plan.heirs.iter().any(|h| h.address == info.sender) {
                return Err(ContractError::RoleConflict);
            }
        }
        None => {
            if !plan.witnesses.iter().any(|w| w.address == info.sender) {
                return Err(ContractError::NotWitness);
            }
            check_witness_kyc(deps.as_ref(), &info.sender)?;
        }
    }
    if plan.attested.contains(&info.sender) {
        return Err(ContractError::AlreadyAttested);
    }
    plan.attested.push(info.sender.clone());
    if plan.attested.len() as u32 >= plan.threshold {
        plan.status = Status::Locked { unlock_at: env.block.time.seconds().saturating_add(plan.timelock_secs) };
    }
    PLANS.save(deps.storage, &g, &plan)?;
    Ok(Response::new().add_attribute("action", "attest").add_attribute("witness", info.sender))
}

/// 見證人資格：kycLevel ≥ 2。測試網（交件主線）讀 oracle 寫入的等級；
/// 含 me-hub #1491 的本機鏈（附加示範）可改用 Stargate 查 `/metaearth.did.Query/Did`（feature `me-did-query`，spike 後補）。
fn check_witness_kyc(deps: Deps, who: &Addr) -> Result<(), ContractError> {
    match IDENTITIES.may_load(deps.storage, who)? {
        Some(id) if id.kyc_level >= 2 => Ok(()),
        _ => Err(ContractError::WitnessKycTooLow),
    }
}

fn expire_claim(deps: DepsMut, env: Env, granter: String) -> Result<Response, ContractError> {
    let g = deps.api.addr_validate(&granter)?;
    let mut plan = PLANS.load(deps.storage, &g)?;
    let cfg = CONFIG.load(deps.storage)?;
    let at = match (&plan.status, &plan.claim) {
        (Status::Claimed, Some(c)) => c.at,
        _ => return Err(ContractError::BadState("不是 Claimed".into())),
    };
    if env.block.time.seconds() <= at.saturating_add(cfg.claim_timeout_secs) {
        return Err(ContractError::ClaimNotExpired);
    }
    plan.status = Status::Active;
    plan.claim = None;
    plan.attested.clear();
    PLANS.save(deps.storage, &g, &plan)?;
    Ok(Response::new().add_attribute("action", "expire_claim"))
}

fn distribute(deps: DepsMut, env: Env, granter: String) -> Result<Response, ContractError> {
    let g = deps.api.addr_validate(&granter)?;
    let mut plan = PLANS.load(deps.storage, &g)?;
    match plan.status {
        Status::Locked { unlock_at } if env.block.time.seconds() >= unlock_at => {}
        Status::Locked { .. } => return Err(ContractError::TimelockNotExpired),
        _ => return Err(ContractError::BadState("不是時間鎖狀態".into())),
    }
    // 分配前重查：死亡證明沒被撤銷；依死亡日落在新 §1223 施行前或後重查特留分（繼承開始時的法律）
    let claim = plan.claim.clone().ok_or_else(|| ContractError::BadState("沒有身故申請".into()))?;
    let death = valid_anchor(deps.as_ref(), &claim.death_vc_hash, CredentialKind::Death)?;
    let new_law = death.claim_code == DEATH_POST_NEW_LAW;
    let rel: Vec<Relation> = plan.heirs.iter().map(|h| h.relation).collect();
    let bps: Vec<u32> = plan.heirs.iter().map(|h| h.share_bps).collect();
    check_reserve(&rel, &bps, new_law).map_err(|index| ContractError::ReserveViolated { index })?;

    // 金額由合約自己查本人餘額決定，呼叫者不能指定（審查 P0-1：避免有人用極小金額把計畫推到終態）
    let balance = deps.querier.query_balance(&plan.granter, &plan.denom)?.amount;
    let amount = balance.min(plan.cap);
    if amount.is_zero() {
        return Err(ContractError::NothingToDistribute);
    }
    let parts = split(amount, &plan.heirs);
    let mut withheld = Uint128::zero();
    let mut sends: Vec<cosmos_sdk_proto::Any> = vec![];
    for (h, a) in plan.heirs.iter().zip(parts.iter()) {
        if a.is_zero() {
            continue;
        }
        if !h.accepted {
            // 未允受（死因贈與未成立）：不轉出，留在死者帳戶走一般繼承
            withheld += *a;
            continue;
        }
        sends.push(cosmos_sdk_proto::Any {
            type_url: "/cosmos.bank.v1beta1.MsgSend".into(),
            value: cosmos_sdk_proto::cosmos::bank::v1beta1::MsgSend {
                from_address: plan.granter.to_string(),
                to_address: h.address.to_string(),
                amount: vec![cosmos_sdk_proto::cosmos::base::v1beta1::Coin { denom: plan.denom.clone(), amount: a.to_string() }],
            }
            .encode_to_vec(),
        });
    }
    if sends.is_empty() {
        return Err(ContractError::NoAcceptedHeir);
    }
    // 合約以 grantee 身分送 MsgExec；wasmd v0.43 只檢查 signer＝合約位址（MsgExec 的 signer 是 grantee）。spike 實測。
    let exec = cosmos_sdk_proto::cosmos::authz::v1beta1::MsgExec { grantee: env.contract.address.to_string(), msgs: sends };
    #[allow(deprecated)]
    let msg = CosmosMsg::Stargate { type_url: "/cosmos.authz.v1beta1.MsgExec".into(), value: Binary::from(exec.encode_to_vec()) };
    plan.status = Status::Distributed;
    PLANS.save(deps.storage, &g, &plan)?;
    Ok(Response::new()
        .add_message(msg)
        .add_attribute("action", "distribute")
        .add_attribute("amount", amount)
        .add_attribute("withheld_not_accepted", withheld))
}

#[entry_point]
pub fn query(deps: Deps, _env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Plan { granter } => to_json_binary(&PLANS.load(deps.storage, &deps.api.addr_validate(&granter)?)?),
        QueryMsg::Anchor { vc_hash } => to_json_binary(&ANCHORS.load(deps.storage, &vc_hash)?),
        QueryMsg::Preview { granter } => {
            let plan = PLANS.load(deps.storage, &deps.api.addr_validate(&granter)?)?;
            let balance = deps.querier.query_balance(&plan.granter, &plan.denom)?.amount;
            let parts = split(balance.min(plan.cap), &plan.heirs);
            to_json_binary(&PreviewResponse {
                parts: plan.heirs.iter().zip(parts).map(|(h, a)| (h.address.to_string(), a, h.accepted)).collect(),
            })
        }
        QueryMsg::Config {} => to_json_binary(&CONFIG.load(deps.storage)?),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::msg::{HeirInput, IssuerInput, WitnessInput};
    use cosmwasm_std::testing::{mock_dependencies_with_balances, mock_env, mock_info, MockApi, MockQuerier, MockStorage};
    use cosmwasm_std::{coins, OwnedDeps};

    const H_DEATH: &str = "1111111111111111111111111111111111111111111111111111111111111111";
    const H_KIN_SPOUSE: &str = "2222222222222222222222222222222222222222222222222222222222222222";
    const H_KIN_CHILD: &str = "3333333333333333333333333333333333333333333333333333333333333333";

    fn exec(deps: &mut OwnedDeps<MockStorage, MockApi, MockQuerier>, env: &Env, who: &str, msg: ExecuteMsg) -> Result<Response, ContractError> {
        execute(deps.as_mut(), env.clone(), mock_info(who, &[]), msg)
    }

    fn plan_input(spouse_bps: u32, child_bps: u32) -> PlanInput {
        PlanInput {
            heirs: vec![
                HeirInput { did: "D-mom".into(), address: "heirmom".into(), relation: Relation::Spouse, share_bps: spouse_bps },
                HeirInput { did: "D-son".into(), address: "heirson".into(), relation: Relation::Descendant, share_bps: child_bps },
            ],
            witnesses: vec![
                WitnessInput { did: "D-w1".into(), address: "witness1".into() },
                WitnessInput { did: "D-w2".into(), address: "witness2".into() },
            ],
            threshold: 2,
            timelock_secs: 60,
            heartbeat_secs: 100,
            denom: "umec".into(),
            cap: Uint128::new(3_000_000_000),
            declared_all_statutory_heirs: true,
        }
    }

    fn setup() -> (OwnedDeps<MockStorage, MockApi, MockQuerier>, Env) {
        // 本人帳戶 5,000 MEC（> cap 3,000），分配應以 cap 為準
        let mut deps = mock_dependencies_with_balances(&[("owner", coins(5_000_000_000, "umec").as_slice())]);
        let env = mock_env();
        instantiate(
            deps.as_mut(),
            env.clone(),
            mock_info("deployer", &[]),
            InstantiateMsg {
                admin: "deployer".into(),
                oracle: "oracle".into(),
                trusted_issuers: vec![IssuerInput {
                    did: "did:jwk:household".into(),
                    address: "household".into(),
                    kinds: vec![CredentialKind::Death, CredentialKind::Kinship],
                }],
                min_timelock_secs: 10,
                min_heartbeat_secs: 10,
                reserve_new_law_from: 1_802_793_600,
                claim_timeout_secs: 1_000,
                max_period_secs: 10 * 365 * 24 * 3600,
            },
        )
        .unwrap();
        for (addr, did, lvl) in [("owner", "D-owner", 2u8), ("heirmom", "D-mom", 2), ("heirson", "D-son", 2), ("witness1", "D-w1", 2), ("witness2", "D-w2", 2)] {
            exec(&mut deps, &env, "oracle", ExecuteMsg::RecordIdentity { address: addr.into(), did: did.into(), kyc_level: lvl }).unwrap();
        }
        (deps, env)
    }

    #[allow(clippy::too_many_arguments)]
    fn anchor(deps: &mut OwnedDeps<MockStorage, MockApi, MockQuerier>, env: &Env, hash: &str, idx: u32, kind: CredentialKind, subject: &str, related: &str, code: &str) {
        exec(
            deps,
            env,
            "household",
            ExecuteMsg::AnchorCredential {
                vc_hash: hash.into(),
                kind,
                status_idx: idx,
                issuer_did: "did:jwk:household".into(),
                subject_did: subject.into(),
                related_did: related.into(),
                claim_code: code.into(),
            },
        )
        .unwrap();
    }

    #[test]
    fn split_never_exceeds_amount() {
        let h = |bps| Heir { did: "d".into(), address: Addr::unchecked("h"), relation: Relation::Descendant, share_bps: bps, accepted: true };
        let heirs = vec![h(3334), h(3333), h(3333)];
        for a in [0u128, 1, 2, 3, 10, 1_000_000_001] {
            let parts = split(Uint128::new(a), &heirs);
            assert_eq!(parts.iter().copied().sum::<Uint128>(), Uint128::new(a));
        }
    }

    #[test]
    fn register_rejects_reserve_violation_and_role_conflict() {
        let (mut deps, env) = setup();
        // 配偶＋1 子女：子女應繼分 1/2，特留分 1/4＝2500 bps
        let err = exec(&mut deps, &env, "owner", ExecuteMsg::RegisterPlan(plan_input(8000, 2000))).unwrap_err();
        assert_eq!(err, ContractError::ReserveViolated { index: 1 });
        let mut p = plan_input(5000, 5000);
        p.witnesses[0].address = "heirson".into();
        assert_eq!(exec(&mut deps, &env, "owner", ExecuteMsg::RegisterPlan(p)).unwrap_err(), ContractError::RoleConflict);
        assert!(exec(&mut deps, &env, "owner", ExecuteMsg::RegisterPlan(plan_input(7500, 2500))).is_ok());
    }

    #[test]
    fn full_flow_distributes_only_after_all_conditions() {
        let (mut deps, mut env) = setup();
        exec(&mut deps, &env, "owner", ExecuteMsg::RegisterPlan(plan_input(5000, 5000))).unwrap();
        anchor(&mut deps, &env, H_KIN_SPOUSE, 2, CredentialKind::Kinship, "D-mom", "D-owner", "spouse");
        anchor(&mut deps, &env, H_KIN_CHILD, 3, CredentialKind::Kinship, "D-son", "D-owner", "descendant");
        // 關係不符的憑證不能允受
        assert!(exec(&mut deps, &env, "heirmom", ExecuteMsg::AcceptGift { granter: "owner".into(), kinship_vc_hash: Some(H_KIN_CHILD.into()) }).is_err());
        exec(&mut deps, &env, "heirmom", ExecuteMsg::AcceptGift { granter: "owner".into(), kinship_vc_hash: Some(H_KIN_SPOUSE.into()) }).unwrap();
        exec(&mut deps, &env, "heirson", ExecuteMsg::AcceptGift { granter: "owner".into(), kinship_vc_hash: Some(H_KIN_CHILD.into()) }).unwrap();

        env.block.time = env.block.time.plus_seconds(5);
        anchor(&mut deps, &env, H_DEATH, 1, CredentialKind::Death, "D-owner", "", DEATH_PRE_NEW_LAW);
        // 心跳未逾期 → 不能申請
        let claim = ExecuteMsg::ClaimDeath { granter: "owner".into(), death_vc_hash: H_DEATH.into() };
        assert_eq!(exec(&mut deps, &env, "heirson", claim.clone()).unwrap_err(), ContractError::HeartbeatNotOverdue);
        env.block.time = env.block.time.plus_seconds(101);
        exec(&mut deps, &env, "heirson", claim).unwrap();
        exec(&mut deps, &env, "witness1", ExecuteMsg::Attest { granter: "owner".into(), role_vc_hash: None }).unwrap();
        exec(&mut deps, &env, "witness2", ExecuteMsg::Attest { granter: "owner".into(), role_vc_hash: None }).unwrap();
        let dist = ExecuteMsg::Distribute { granter: "owner".into() };
        assert_eq!(exec(&mut deps, &env, "anyone", dist.clone()).unwrap_err(), ContractError::TimelockNotExpired);
        env.block.time = env.block.time.plus_seconds(60);
        let res = exec(&mut deps, &env, "anyone", dist.clone()).unwrap();
        assert_eq!(res.messages.len(), 1);
        // 金額取 min(餘額 5,000 MEC, cap 3,000 MEC)，呼叫者無法指定
        assert!(res.attributes.iter().any(|a| a.key == "amount" && a.value == "3000000000"));
        // 終態：不能再分配
        assert!(exec(&mut deps, &env, "anyone", dist).is_err());
    }

    #[test]
    fn heartbeat_after_claim_is_false_death_alarm_and_old_certificate_is_dead() {
        let (mut deps, mut env) = setup();
        exec(&mut deps, &env, "owner", ExecuteMsg::RegisterPlan(plan_input(5000, 5000))).unwrap();
        env.block.time = env.block.time.plus_seconds(101);
        anchor(&mut deps, &env, H_DEATH, 1, CredentialKind::Death, "D-owner", "", DEATH_PRE_NEW_LAW);
        exec(&mut deps, &env, "heirson", ExecuteMsg::ClaimDeath { granter: "owner".into(), death_vc_hash: H_DEATH.into() }).unwrap();
        let res = exec(&mut deps, &env, "owner", ExecuteMsg::Heartbeat {}).unwrap();
        assert!(res.attributes.iter().any(|a| a.key == "false_death_alarm" && a.value == "true"));
        let plan: Plan = cosmwasm_std::from_json(query(deps.as_ref(), env.clone(), QueryMsg::Plan { granter: "owner".into() }).unwrap()).unwrap();
        assert_eq!(plan.status, Status::Active);
        assert!(plan.claim.is_none());
        // 心跳之後，同一張舊死亡證明不能再拿來申請
        env.block.time = env.block.time.plus_seconds(101);
        let err = exec(&mut deps, &env, "heirson", ExecuteMsg::ClaimDeath { granter: "owner".into(), death_vc_hash: H_DEATH.into() }).unwrap_err();
        assert!(matches!(err, ContractError::InvalidCredential(_)));
    }

    #[test]
    fn revoked_death_credential_blocks_distribution() {
        let (mut deps, mut env) = setup();
        exec(&mut deps, &env, "owner", ExecuteMsg::RegisterPlan(plan_input(5000, 5000))).unwrap();
        env.block.time = env.block.time.plus_seconds(101);
        anchor(&mut deps, &env, H_DEATH, 1, CredentialKind::Death, "D-owner", "", DEATH_PRE_NEW_LAW);
        exec(&mut deps, &env, "heirson", ExecuteMsg::ClaimDeath { granter: "owner".into(), death_vc_hash: H_DEATH.into() }).unwrap();
        exec(&mut deps, &env, "witness1", ExecuteMsg::Attest { granter: "owner".into(), role_vc_hash: None }).unwrap();
        exec(&mut deps, &env, "witness2", ExecuteMsg::Attest { granter: "owner".into(), role_vc_hash: None }).unwrap();
        // 只有發行方或 oracle 能撤
        assert_eq!(exec(&mut deps, &env, "heirson", ExecuteMsg::RevokeCredential { vc_hash: H_DEATH.into() }).unwrap_err(), ContractError::NotIssuer);
        exec(&mut deps, &env, "household", ExecuteMsg::RevokeCredential { vc_hash: H_DEATH.into() }).unwrap();
        env.block.time = env.block.time.plus_seconds(60);
        let err = exec(&mut deps, &env, "anyone", ExecuteMsg::Distribute { granter: "owner".into() }).unwrap_err();
        assert!(matches!(err, ContractError::InvalidCredential(_)));
    }

    #[test]
    fn oracle_cannot_forge_death_anchor_and_heir_must_be_the_sender() {
        let (mut deps, env) = setup();
        let err = exec(
            &mut deps,
            &env,
            "oracle",
            ExecuteMsg::AnchorCredential {
                vc_hash: H_DEATH.into(),
                kind: CredentialKind::Death,
                status_idx: 1,
                issuer_did: "did:jwk:household".into(),
                subject_did: "D-owner".into(),
                related_did: "".into(),
                claim_code: DEATH_PRE_NEW_LAW.into(),
            },
        )
        .unwrap_err();
        assert_eq!(err, ContractError::NotIssuer);
        // 同一張憑證（同發行方、同狀態索引）換雜湊重錨 → 拒絕
        anchor(&mut deps, &env, H_KIN_CHILD, 3, CredentialKind::Kinship, "D-son", "D-owner", "descendant");
        let dup = exec(
            &mut deps,
            &env,
            "household",
            ExecuteMsg::AnchorCredential {
                vc_hash: H_KIN_SPOUSE.into(),
                kind: CredentialKind::Kinship,
                status_idx: 3,
                issuer_did: "did:jwk:household".into(),
                subject_did: "D-son".into(),
                related_did: "D-owner".into(),
                claim_code: "descendant".into(),
            },
        )
        .unwrap_err();
        assert_eq!(dup, ContractError::DuplicateAnchor);
    }

    #[test]
    fn stuck_claim_can_expire() {
        let (mut deps, mut env) = setup();
        exec(&mut deps, &env, "owner", ExecuteMsg::RegisterPlan(plan_input(5000, 5000))).unwrap();
        env.block.time = env.block.time.plus_seconds(101);
        anchor(&mut deps, &env, H_DEATH, 1, CredentialKind::Death, "D-owner", "", DEATH_PRE_NEW_LAW);
        exec(&mut deps, &env, "heirson", ExecuteMsg::ClaimDeath { granter: "owner".into(), death_vc_hash: H_DEATH.into() }).unwrap();
        assert_eq!(exec(&mut deps, &env, "anyone", ExecuteMsg::ExpireClaim { granter: "owner".into() }).unwrap_err(), ContractError::ClaimNotExpired);
        env.block.time = env.block.time.plus_seconds(1_001);
        exec(&mut deps, &env, "anyone", ExecuteMsg::ExpireClaim { granter: "owner".into() }).unwrap();
    }

    #[test]
    fn death_anchor_must_not_carry_a_date() {
        let (mut deps, env) = setup();
        let err = exec(
            &mut deps,
            &env,
            "household",
            ExecuteMsg::AnchorCredential {
                vc_hash: H_DEATH.into(),
                kind: CredentialKind::Death,
                status_idx: 1,
                issuer_did: "did:jwk:household".into(),
                subject_did: "D-owner".into(),
                related_did: "".into(),
                claim_code: "2026-10-03".into(),
            },
        )
        .unwrap_err();
        assert!(matches!(err, ContractError::InvalidCredential(_)));
    }
}
