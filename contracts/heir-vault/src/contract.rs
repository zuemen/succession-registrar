use cosmwasm_std::{
    entry_point, to_json_binary, Addr, Binary, CosmosMsg, Deps, DepsMut, Env, MessageInfo, Response, StdResult, Uint128,
};
use prost::Message;

use crate::error::ContractError;
use crate::msg::{ExecuteMsg, HeirInput, InstantiateMsg, QueryMsg};
use crate::state::{Heir, Plan, Status, KYC_LEVELS, KYC_ORACLE, PLANS};

#[entry_point]
pub fn instantiate(deps: DepsMut, _env: Env, _info: MessageInfo, msg: InstantiateMsg) -> StdResult<Response> {
    KYC_ORACLE.save(deps.storage, &deps.api.addr_validate(&msg.kyc_oracle)?)?;
    Ok(Response::new().add_attribute("action", "instantiate"))
}

#[entry_point]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::Register { heirs, witnesses, threshold, timelock_secs, denom, cap } => {
            register(deps, info, heirs, witnesses, threshold, timelock_secs, denom, cap)
        }
        ExecuteMsg::Attest { granter } => attest(deps, env, info, granter),
        ExecuteMsg::Cancel {} => cancel(deps, info),
        ExecuteMsg::RecordKyc { address, level } => {
            if info.sender != KYC_ORACLE.load(deps.storage)? {
                return Err(ContractError::NotOracle);
            }
            KYC_LEVELS.save(deps.storage, &deps.api.addr_validate(&address)?, &level)?;
            Ok(Response::new().add_attribute("action", "record_kyc").add_attribute("address", address).add_attribute("source", "oracle"))
        }
        ExecuteMsg::Distribute { granter, amount } => distribute(deps, env, granter, amount),
    }
}

/// 不變量 1：應繼分加總＝10000；不變量 2：1 ≤ 門檻 ≤ 見證人數。
pub fn validate_plan(heirs: &[HeirInput], witnesses: usize, threshold: u32) -> Result<(), ContractError> {
    let sum: u64 = heirs.iter().map(|h| h.share_bps as u64).sum();
    if heirs.is_empty() || sum != 10_000 {
        return Err(ContractError::SharesNotWhole);
    }
    if threshold == 0 || threshold as usize > witnesses {
        return Err(ContractError::BadThreshold);
    }
    Ok(())
}

/// 不變量 3：分配總額＝amount（餘數給第一位繼承人），不超過 amount。
pub fn split(amount: Uint128, heirs: &[Heir]) -> Vec<Uint128> {
    let mut out: Vec<Uint128> = heirs.iter().map(|h| amount.multiply_ratio(h.share_bps as u128, 10_000u128)).collect();
    let used: Uint128 = out.iter().copied().sum();
    if let Some(first) = out.first_mut() {
        *first += amount - used;
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn register(
    deps: DepsMut,
    info: MessageInfo,
    heirs: Vec<HeirInput>,
    witnesses: Vec<String>,
    threshold: u32,
    timelock_secs: u64,
    denom: String,
    cap: Uint128,
) -> Result<Response, ContractError> {
    validate_plan(&heirs, witnesses.len(), threshold)?;
    if let Some(old) = PLANS.may_load(deps.storage, &info.sender)? {
        if old.status != Status::Active {
            return Err(ContractError::BadState("已進入時間鎖或已分配".into()));
        }
    }
    let plan = Plan {
        granter: info.sender.clone(),
        heirs: heirs
            .into_iter()
            .map(|h| Ok(Heir { address: deps.api.addr_validate(&h.address)?, share_bps: h.share_bps }))
            .collect::<StdResult<_>>()?,
        witnesses: witnesses.iter().map(|w| deps.api.addr_validate(w)).collect::<StdResult<_>>()?,
        threshold,
        attested: vec![],
        timelock_secs,
        denom,
        cap,
        status: Status::Active,
    };
    PLANS.save(deps.storage, &info.sender, &plan)?;
    Ok(Response::new().add_attribute("action", "register").add_attribute("granter", info.sender))
}

fn attest(deps: DepsMut, env: Env, info: MessageInfo, granter: String) -> Result<Response, ContractError> {
    let g = deps.api.addr_validate(&granter)?;
    let mut plan = PLANS.load(deps.storage, &g)?;
    if plan.status != Status::Active {
        return Err(ContractError::BadState("不是 Active".into()));
    }
    if !plan.witnesses.contains(&info.sender) {
        return Err(ContractError::NotWitness);
    }
    check_witness_kyc(deps.as_ref(), &info.sender)?;
    if !plan.attested.contains(&info.sender) {
        plan.attested.push(info.sender.clone());
    }
    if plan.attested.len() as u32 >= plan.threshold {
        plan.status = Status::Pending { unlock_at: env.block.time.seconds() + plan.timelock_secs };
    }
    PLANS.save(deps.storage, &g, &plan)?;
    Ok(Response::new().add_attribute("action", "attest").add_attribute("witness", info.sender))
}

/// 見證人資格：kycLevel ≥ 2。含 #1491 的本機鏈（附加示範）用 Stargate 查 `/metaearth.did.Query/Did`；
/// 測試網（交件主線，兩網都還是 v2.0.17）關掉 feature，讀 oracle 寫入的等級（審查 P0-3）。
#[cfg(feature = "me-did-query")]
fn check_witness_kyc(deps: Deps, who: &Addr) -> Result<(), ContractError> {
    // TODO（spike 第 1～2 步）：照 me-hub proto `QueryDidRequest{address}` 編碼後以 QueryRequest::Stargate 查詢，
    // 解出 DidInfo.kycLevel；< KYC_LEVEL_TWO 回 WitnessKycTooLow。
    let _ = (deps, who);
    Ok(())
}

/// 測試網主線：讀 oracle 寫入的等級（來源 ME REST），< 2 就拒絕。
#[cfg(not(feature = "me-did-query"))]
fn check_witness_kyc(deps: Deps, who: &Addr) -> Result<(), ContractError> {
    match KYC_LEVELS.may_load(deps.storage, who)? {
        Some(level) if level >= 2 => Ok(()),
        _ => Err(ContractError::WitnessKycTooLow),
    }
}

fn cancel(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    let mut plan = PLANS.load(deps.storage, &info.sender).map_err(|_| ContractError::NotOwner)?;
    if plan.status == Status::Settled {
        return Err(ContractError::BadState("已分配".into()));
    }
    plan.status = Status::Active;
    plan.attested.clear();
    PLANS.save(deps.storage, &info.sender, &plan)?;
    Ok(Response::new().add_attribute("action", "cancel"))
}

fn distribute(deps: DepsMut, env: Env, granter: String, amount: Uint128) -> Result<Response, ContractError> {
    let g = deps.api.addr_validate(&granter)?;
    let mut plan = PLANS.load(deps.storage, &g)?;
    match plan.status {
        Status::Pending { unlock_at } if env.block.time.seconds() >= unlock_at => {}
        Status::Pending { .. } => return Err(ContractError::TimelockNotExpired),
        _ => return Err(ContractError::BadState("不是時間鎖狀態".into())),
    }
    let amount = amount.min(plan.cap);
    let parts = split(amount, &plan.heirs);
    let sends: Vec<cosmos_sdk_proto::Any> = plan
        .heirs
        .iter()
        .zip(parts.iter())
        .filter(|(_, a)| !a.is_zero())
        .map(|(h, a)| cosmos_sdk_proto::Any {
            type_url: "/cosmos.bank.v1beta1.MsgSend".into(),
            value: cosmos_sdk_proto::cosmos::bank::v1beta1::MsgSend {
                from_address: plan.granter.to_string(),
                to_address: h.address.to_string(),
                amount: vec![cosmos_sdk_proto::cosmos::base::v1beta1::Coin { denom: plan.denom.clone(), amount: a.to_string() }],
            }
            .encode_to_vec(),
        })
        .collect();
    // 合約以 grantee 身分送 MsgExec（spike 第 3 步要驗證 wasmd 允許）
    let exec = cosmos_sdk_proto::cosmos::authz::v1beta1::MsgExec { grantee: env.contract.address.to_string(), msgs: sends };
    #[allow(deprecated)]
    let msg = CosmosMsg::Stargate { type_url: "/cosmos.authz.v1beta1.MsgExec".into(), value: Binary::from(exec.encode_to_vec()) };
    plan.status = Status::Settled;
    PLANS.save(deps.storage, &g, &plan)?;
    Ok(Response::new().add_message(msg).add_attribute("action", "distribute").add_attribute("amount", amount))
}

#[entry_point]
pub fn query(deps: Deps, _env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Plan { granter } => to_json_binary(&PLANS.load(deps.storage, &deps.api.addr_validate(&granter)?)?),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn heir(bps: u32) -> Heir {
        Heir { address: Addr::unchecked("h"), share_bps: bps }
    }

    #[test]
    fn shares_must_sum_to_whole() {
        let ok = vec![HeirInput { address: "a".into(), share_bps: 5000 }, HeirInput { address: "b".into(), share_bps: 5000 }];
        assert!(validate_plan(&ok, 2, 2).is_ok());
        let bad = vec![HeirInput { address: "a".into(), share_bps: 5000 }];
        assert_eq!(validate_plan(&bad, 2, 2), Err(ContractError::SharesNotWhole));
        assert_eq!(validate_plan(&ok, 1, 2), Err(ContractError::BadThreshold));
    }

    #[test]
    fn split_never_exceeds_amount() {
        let heirs = vec![heir(3334), heir(3333), heir(3333)];
        for a in [0u128, 1, 2, 3, 10, 1_000_000_001] {
            let parts = split(Uint128::new(a), &heirs);
            assert_eq!(parts.iter().copied().sum::<Uint128>(), Uint128::new(a));
        }
    }
}
