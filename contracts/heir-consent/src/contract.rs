use cosmwasm_std::{
    entry_point, to_json_binary, Addr, BankMsg, Binary, Coin, Deps, DepsMut, Env, MessageInfo, Order, Response,
    StdResult, Uint128,
};
use sha2::{Digest, Sha256};

use crate::error::ContractError;
use crate::kyc::query_kyc;
use crate::msg::{CaseResponse, ConfigResponse, ExecuteMsg, HeirView, InstantiateMsg, QueryMsg};
use crate::state::{Case, Config, EvmRef, Status, CASES, CASES_BY_HEIR, CONFIG, CONSENTS, OPENED, RELEASED};

const BPS_TOTAL: u32 = 10_000;

#[entry_point]
pub fn instantiate(deps: DepsMut, _env: Env, _info: MessageInfo, msg: InstantiateMsg) -> StdResult<Response> {
    let max_heirs = msg.max_heirs.unwrap_or(16).clamp(1, 64);
    CONFIG.save(deps.storage, &Config { max_heirs })?;
    OPENED.save(deps.storage, &0)?;
    RELEASED.save(deps.storage, &0)?;
    Ok(Response::new().add_attribute("action", "instantiate").add_attribute("max_heirs", max_heirs.to_string()))
}

#[entry_point]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::OpenCase { case_id, heirs, shares_bps, evm_ref, min_kyc_level } => {
            open_case(deps, info, case_id, heirs, shares_bps, evm_ref, min_kyc_level.unwrap_or(0))
        }
        ExecuteMsg::Consent { case_id, plan_hash } => consent(deps, env, info, case_id, plan_hash),
        ExecuteMsg::Repropose { case_id, shares_bps } => repropose(deps, info, case_id, shares_bps),
    }
}

// ---------------------------------------------------------------- 方案雜湊

/// 算方案雜湊的原文（公開，任何人可以照這個格式自己重算）
pub fn plan_preimage(case: &Case) -> String {
    let heirs: Vec<&str> = case.heirs.iter().map(|a| a.as_str()).collect();
    let bps: Vec<String> = case.shares_bps.iter().map(|b| b.to_string()).collect();
    let evm = match &case.evm_ref {
        Some(e) => format!("{}:{}:{}", e.module, e.case_id, e.plan_hash),
        None => "-".to_string(),
    };
    let escrow = if case.escrow.is_empty() {
        "-".to_string()
    } else {
        case.escrow.iter().map(|c| format!("{}{}", c.amount, c.denom)).collect::<Vec<_>>().join(",")
    };
    let base = format!(
        "heir-consent/v1\ncase={}\nnonce={}\nheirs={}\nbps={}\nevm={}\nescrow={}",
        case.case_id,
        case.proposal_nonce,
        heirs.join(","),
        bps.join(","),
        evm,
        escrow
    );
    // v0.2：有設最低 KYC 才附加這行（沒設時雜湊與 v0.1 完全相同）
    if case.min_kyc_level > 0 {
        format!("{base}\nmin_kyc={}", case.min_kyc_level)
    } else {
        base
    }
}

pub fn plan_hash(case: &Case) -> String {
    hex::encode(Sha256::digest(plan_preimage(case).as_bytes()))
}

fn norm_hash(h: &str) -> String {
    h.trim().trim_start_matches("0x").to_ascii_lowercase()
}

// ---------------------------------------------------------------- 驗證

fn check_case_id(id: &str) -> Result<(), ContractError> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'));
    if ok {
        Ok(())
    } else {
        Err(ContractError::Invalid("案件編號只能用 1–64 個英數字與 . _ : -".into()))
    }
}

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.chars().all(|c| c.is_ascii_hexdigit())
}

fn check_evm_ref(e: Option<EvmRef>) -> Result<Option<EvmRef>, ContractError> {
    let Some(e) = e else { return Ok(None) };
    let module = e.module.to_ascii_lowercase();
    let ph = e.plan_hash.to_ascii_lowercase();
    if !(module.starts_with("0x") && is_hex(&module[2..], 40)) {
        return Err(ContractError::Invalid("evm_ref.module 要是 0x 開頭 40 位十六進位".into()));
    }
    if !(ph.starts_with("0x") && is_hex(&ph[2..], 64)) {
        return Err(ContractError::Invalid("evm_ref.plan_hash 要是 0x 開頭 64 位十六進位".into()));
    }
    Ok(Some(EvmRef { module, case_id: e.case_id, plan_hash: ph }))
}

fn check_bps(bps: &[u16], n: usize) -> Result<(), ContractError> {
    if bps.len() != n {
        return Err(ContractError::Invalid("分割比例個數要和繼承人數相同".into()));
    }
    let sum: u32 = bps.iter().map(|b| *b as u32).sum();
    if sum != BPS_TOTAL {
        return Err(ContractError::Invalid(format!("分割比例總和要是 10000（萬分比），現在是 {sum}")));
    }
    Ok(())
}

// ---------------------------------------------------------------- 執行

fn open_case(
    deps: DepsMut,
    info: MessageInfo,
    case_id: String,
    heirs: Vec<String>,
    shares_bps: Vec<u16>,
    evm_ref: Option<EvmRef>,
    min_kyc_level: u8,
) -> Result<Response, ContractError> {
    check_case_id(&case_id)?;
    if min_kyc_level > 5 {
        return Err(ContractError::Invalid("min_kyc_level 只能 0–5".into()));
    }
    if CASES.has(deps.storage, &case_id) {
        return Err(ContractError::CaseExists(case_id));
    }
    let cfg = CONFIG.load(deps.storage)?;
    if heirs.is_empty() || heirs.len() as u32 > cfg.max_heirs {
        return Err(ContractError::Invalid(format!("繼承人要 1–{} 位", cfg.max_heirs)));
    }
    let mut addrs: Vec<Addr> = Vec::with_capacity(heirs.len());
    for h in &heirs {
        let a = deps.api.addr_validate(h)?;
        if addrs.contains(&a) {
            return Err(ContractError::Invalid(format!("繼承人重複：{a}")));
        }
        addrs.push(a);
    }
    check_bps(&shares_bps, addrs.len())?;
    let evm_ref = check_evm_ref(evm_ref)?;
    let escrow: Vec<Coin> = info.funds.iter().filter(|c| !c.amount.is_zero()).cloned().collect();
    if escrow.len() > 1 {
        return Err(ContractError::Invalid("示範資產最多一種幣".into()));
    }

    let mut case = Case {
        case_id: case_id.clone(),
        opener: info.sender.clone(),
        heirs: addrs,
        shares_bps,
        evm_ref,
        escrow,
        proposal_nonce: 1,
        plan_hash: String::new(),
        consent_count: 0,
        status: Status::Open,
        released_height: None,
        min_kyc_level,
    };
    case.plan_hash = plan_hash(&case);
    CASES.save(deps.storage, &case_id, &case)?;
    for h in &case.heirs {
        CASES_BY_HEIR.save(deps.storage, (h, &case_id), &())?;
    }
    OPENED.update(deps.storage, |n| -> StdResult<u64> { Ok(n + 1) })?;

    Ok(Response::new()
        .add_attribute("action", "open_case")
        .add_attribute("case_id", case_id)
        .add_attribute("opener", info.sender)
        .add_attribute("heirs", case.heirs.len().to_string())
        .add_attribute("proposal_nonce", "1")
        .add_attribute("min_kyc_level", min_kyc_level.to_string())
        .add_attribute("plan_hash", case.plan_hash))
}

fn consent(deps: DepsMut, env: Env, info: MessageInfo, case_id: String, plan_hash_in: String) -> Result<Response, ContractError> {
    if !info.funds.is_empty() {
        return Err(ContractError::Invalid("同意不需要附帶資產".into()));
    }
    let mut case = CASES.may_load(deps.storage, &case_id)?.ok_or_else(|| ContractError::CaseNotFound(case_id.clone()))?;
    if case.status != Status::Open {
        return Err(ContractError::NotOpen);
    }
    // 誰同意＝交易簽名人；不是繼承人就拒絕（沒有「替別人同意」這回事）
    if !case.heirs.contains(&info.sender) {
        return Err(ContractError::NotHeir);
    }
    let got = norm_hash(&plan_hash_in);
    if got != case.plan_hash {
        return Err(ContractError::PlanHashMismatch { expected: case.plan_hash.clone(), got });
    }
    // v0.2：合約直接查簽名人的 ME ID KYC 等級（Stargate 查詢，不經中繼）
    let mut kyc_attr: Option<u8> = None;
    if case.min_kyc_level > 0 {
        let k = query_kyc(deps.as_ref(), info.sender.as_str());
        let eff = if k.found && k.active { k.kyc_level } else { 0 };
        if eff < case.min_kyc_level {
            let note = if !k.found {
                format!("查不到 ME ID：{}", k.note.unwrap_or_default())
            } else if !k.active {
                "DID 未啟用".to_string()
            } else {
                format!("did {}", k.did)
            };
            return Err(ContractError::KycTooLow { address: info.sender.to_string(), level: eff, min: case.min_kyc_level, note });
        }
        kyc_attr = Some(eff);
    }
    let key = (case_id.as_str(), case.proposal_nonce, &info.sender);
    let base = Response::new()
        .add_attribute("action", "consent")
        .add_attribute("case_id", &case_id)
        .add_attribute("heir", info.sender.as_str())
        .add_attribute("proposal_nonce", case.proposal_nonce.to_string())
        .add_attribute("plan_hash", &case.plan_hash)
        .add_attribute("kyc_level", kyc_attr.map(|l| l.to_string()).unwrap_or_else(|| "-".into()));
    if CONSENTS.has(deps.storage, key) {
        // 冪等：同一人重送，不重複計數
        return Ok(base
            .add_attribute("already_consented", "true")
            .add_attribute("consent_count", case.consent_count.to_string())
            .add_attribute("needed", case.heirs.len().to_string()));
    }
    CONSENTS.save(deps.storage, key, &env.block.height)?;
    case.consent_count += 1;
    let needed = case.heirs.len() as u32;
    let mut resp = base
        .add_attribute("consent_count", case.consent_count.to_string())
        .add_attribute("needed", needed.to_string());

    if case.consent_count == needed {
        case.status = Status::Released;
        case.released_height = Some(env.block.height);
        RELEASED.update(deps.storage, |n| -> StdResult<u64> { Ok(n + 1) })?;
        let mut paid = Vec::new();
        for coin in &case.escrow {
            let total = coin.amount;
            let mut left = total;
            for (i, h) in case.heirs.iter().enumerate() {
                let amt = if i + 1 == case.heirs.len() {
                    left
                } else {
                    total.multiply_ratio(case.shares_bps[i] as u128, BPS_TOTAL as u128)
                };
                left = left.checked_sub(amt).map_err(cosmwasm_std::StdError::from)?;
                if amt > Uint128::zero() {
                    resp = resp.add_message(BankMsg::Send {
                        to_address: h.to_string(),
                        amount: vec![Coin { denom: coin.denom.clone(), amount: amt }],
                    });
                    paid.push(format!("{}:{}{}", h, amt, coin.denom));
                }
            }
        }
        let payouts = if paid.is_empty() { "-".to_string() } else { paid.join(",") };
        resp = resp.add_attribute("released", "true").add_attribute("payouts", payouts);
    }
    CASES.save(deps.storage, &case_id, &case)?;
    Ok(resp)
}

fn repropose(deps: DepsMut, info: MessageInfo, case_id: String, shares_bps: Vec<u16>) -> Result<Response, ContractError> {
    let mut case = CASES.may_load(deps.storage, &case_id)?.ok_or_else(|| ContractError::CaseNotFound(case_id.clone()))?;
    if case.status != Status::Open {
        return Err(ContractError::NotOpen);
    }
    if info.sender != case.opener {
        return Err(ContractError::NotOpener);
    }
    check_bps(&shares_bps, case.heirs.len())?;
    case.shares_bps = shares_bps;
    case.proposal_nonce += 1;
    case.consent_count = 0; // 舊同意以序號區隔，自動作廢
    case.plan_hash = plan_hash(&case);
    CASES.save(deps.storage, &case_id, &case)?;
    Ok(Response::new()
        .add_attribute("action", "repropose")
        .add_attribute("case_id", case_id)
        .add_attribute("proposal_nonce", case.proposal_nonce.to_string())
        .add_attribute("plan_hash", case.plan_hash))
}

// ---------------------------------------------------------------- 查詢

#[entry_point]
pub fn query(deps: Deps, _env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => to_json_binary(&ConfigResponse {
            max_heirs: CONFIG.load(deps.storage)?.max_heirs,
            cases_opened: OPENED.load(deps.storage)?,
            cases_released: RELEASED.load(deps.storage)?,
        }),
        QueryMsg::Case { case_id } => to_json_binary(&case_view(deps, &case_id)?),
        QueryMsg::Kyc { address } => to_json_binary(&query_kyc(deps, &address)),
        QueryMsg::CasesByHeir { heir } => {
            let a = deps.api.addr_validate(&heir)?;
            let ids: StdResult<Vec<String>> =
                CASES_BY_HEIR.prefix(&a).keys(deps.storage, None, None, Order::Ascending).take(100).collect();
            to_json_binary(&ids?)
        }
    }
}

fn case_view(deps: Deps, case_id: &str) -> StdResult<CaseResponse> {
    let case = CASES.load(deps.storage, case_id)?;
    let mut heirs = Vec::new();
    let mut consenters = Vec::new();
    for (i, h) in case.heirs.iter().enumerate() {
        let hgt = CONSENTS.may_load(deps.storage, (case_id, case.proposal_nonce, h))?;
        if hgt.is_some() {
            consenters.push(h.to_string());
        }
        heirs.push(HeirView {
            address: h.to_string(),
            share_bps: case.shares_bps[i],
            consented: hgt.is_some(),
            consent_height: hgt,
        });
    }
    Ok(CaseResponse {
        case_id: case.case_id.clone(),
        opener: case.opener.to_string(),
        status: case.status.clone(),
        proposal_nonce: case.proposal_nonce,
        plan_hash: case.plan_hash.clone(),
        plan_preimage: plan_preimage(&case),
        evm_ref: case.evm_ref.clone(),
        escrow: case.escrow.clone(),
        heirs,
        consenters,
        consent_count: case.consent_count,
        needed: case.heirs.len() as u32,
        released_height: case.released_height,
        min_kyc_level: case.min_kyc_level,
    })
}

// ---------------------------------------------------------------- 測試

#[cfg(test)]
mod tests {
    use super::*;
    use cosmwasm_std::{coins, Addr, Empty};
    use cw_multi_test::{App, AppBuilder, Contract, ContractWrapper, Executor};

    const DENOM: &str = "umec";

    fn code() -> Box<dyn Contract<Empty>> {
        Box::new(ContractWrapper::new(execute, instantiate, query))
    }

    struct T {
        app: App,
        c: Addr,
        opener: Addr,
        h: Vec<Addr>,
        outsider: Addr,
    }

    fn setup() -> T {
        let opener = Addr::unchecked("opener");
        let h: Vec<Addr> = ["heir1", "heir2", "heir3"].iter().map(|s| Addr::unchecked(*s)).collect();
        let outsider = Addr::unchecked("outsider");
        let mut app = AppBuilder::new().build(|router, _, storage| {
            router.bank.init_balance(storage, &Addr::unchecked("opener"), coins(1_000_000, DENOM)).unwrap();
        });
        let id = app.store_code(code());
        let c = app
            .instantiate_contract(id, opener.clone(), &InstantiateMsg { max_heirs: None }, &[], "heir-consent", None)
            .unwrap();
        T { app, c, opener, h, outsider }
    }

    fn open(t: &mut T, case_id: &str, bps: Vec<u16>, funds: u128) -> CaseResponse {
        let msg = ExecuteMsg::OpenCase {
            case_id: case_id.into(),
            heirs: t.h.iter().map(|a| a.to_string()).collect(),
            shares_bps: bps,
            evm_ref: Some(EvmRef {
                module: "0xFF0DEBB213F4B6502B85D3615DEC5B017C88C3E0".into(),
                case_id: 7,
                plan_hash: format!("0x{}", "ab".repeat(32)),
            }),
            min_kyc_level: None,
        };
        let f = if funds > 0 { coins(funds, DENOM) } else { vec![] };
        t.app.execute_contract(t.opener.clone(), t.c.clone(), &msg, &f).unwrap();
        get(t, case_id)
    }

    fn get(t: &T, case_id: &str) -> CaseResponse {
        t.app.wrap().query_wasm_smart(t.c.clone(), &QueryMsg::Case { case_id: case_id.into() }).unwrap()
    }

    fn consent_as(t: &mut T, who: &Addr, case_id: &str, ph: &str) -> Result<cw_multi_test::AppResponse, ContractError> {
        t.app
            .execute_contract(who.clone(), t.c.clone(), &ExecuteMsg::Consent { case_id: case_id.into(), plan_hash: ph.into() }, &[])
            .map_err(|e| e.downcast::<ContractError>().unwrap())
    }

    fn bal(t: &T, a: &Addr) -> u128 {
        t.app.wrap().query_balance(a, DENOM).unwrap().amount.u128()
    }

    #[test]
    fn full_flow_two_of_three_then_release() {
        let mut t = setup();
        let c = open(&mut t, "case-1", vec![3334, 3333, 3333], 30_000);
        assert_eq!(c.status, Status::Open);
        assert_eq!(c.needed, 3);
        assert_eq!(bal(&t, &t.c.clone()), 30_000);
        // plan_hash 可由公開原文重算
        assert_eq!(hex::encode(Sha256::digest(c.plan_preimage.as_bytes())), c.plan_hash);
        assert!(c.plan_preimage.contains("evm=0xff0debb213f4b6502b85d3615dec5b017c88c3e0:7:0x"));

        let (h0, h1, h2) = (t.h[0].clone(), t.h[1].clone(), t.h[2].clone());
        consent_as(&mut t, &h0, "case-1", &c.plan_hash).unwrap();
        consent_as(&mut t, &h1, "case-1", &format!("0x{}", c.plan_hash.to_uppercase())).unwrap(); // 0x 與大小寫都接受
        let mid = get(&t, "case-1");
        assert_eq!(mid.consent_count, 2);
        assert_eq!(mid.status, Status::Open);
        assert_eq!(mid.consenters, vec![h0.to_string(), h1.to_string()]);
        assert_eq!(bal(&t, &h0), 0, "少一人，一樣都不動");

        consent_as(&mut t, &h2, "case-1", &c.plan_hash).unwrap();
        let done = get(&t, "case-1");
        assert_eq!(done.status, Status::Released);
        assert_eq!(done.consent_count, 3);
        assert_eq!(bal(&t, &h0), 10_002);
        assert_eq!(bal(&t, &h1), 9_999);
        assert_eq!(bal(&t, &h2), 9_999);
        assert_eq!(bal(&t, &t.c.clone()), 0);
        let cfg: ConfigResponse = t.app.wrap().query_wasm_smart(t.c.clone(), &QueryMsg::Config {}).unwrap();
        assert_eq!((cfg.cases_opened, cfg.cases_released), (1, 1));
        // 完成後不能再同意或改提案
        assert_eq!(consent_as(&mut t, &h0, "case-1", &c.plan_hash).unwrap_err(), ContractError::NotOpen);
    }

    #[test]
    fn impersonation_rejected() {
        let mut t = setup();
        let c = open(&mut t, "case-1", vec![5000, 2500, 2500], 0);
        let o = t.outsider.clone();
        assert_eq!(consent_as(&mut t, &o, "case-1", &c.plan_hash).unwrap_err(), ContractError::NotHeir);
        // 開案人本身不是繼承人，也不能替人同意
        let op = t.opener.clone();
        assert_eq!(consent_as(&mut t, &op, "case-1", &c.plan_hash).unwrap_err(), ContractError::NotHeir);
        // 訊息裡沒有「替誰同意」欄位：繼承人 1 簽出去的只算繼承人 1
        let h0 = t.h[0].clone();
        consent_as(&mut t, &h0, "case-1", &c.plan_hash).unwrap();
        let v = get(&t, "case-1");
        assert_eq!(v.consent_count, 1);
        assert!(v.heirs[0].consented && !v.heirs[1].consented && !v.heirs[2].consented);
        // 冒名用 JSON 多塞欄位也不行（未知欄位會被拒）
        let raw = format!(r#"{{"consent":{{"case_id":"case-1","plan_hash":"{}","heir":"{}"}}}}"#, c.plan_hash, t.h[1]);
        let bad: Result<ExecuteMsg, _> = cosmwasm_std::from_json(raw.as_bytes());
        assert!(bad.is_err());
    }

    #[test]
    fn resend_is_idempotent() {
        let mut t = setup();
        let c = open(&mut t, "case-1", vec![3334, 3333, 3333], 0);
        let h0 = t.h[0].clone();
        consent_as(&mut t, &h0, "case-1", &c.plan_hash).unwrap();
        let r = consent_as(&mut t, &h0, "case-1", &c.plan_hash).unwrap();
        let again = r.events.iter().flat_map(|e| e.attributes.iter()).any(|a| a.key == "already_consented" && a.value == "true");
        assert!(again);
        assert_eq!(get(&t, "case-1").consent_count, 1);
    }

    #[test]
    fn cross_case_isolated() {
        let mut t = setup();
        let a = open(&mut t, "case-A", vec![3334, 3333, 3333], 0);
        let b = open(&mut t, "case-B", vec![3334, 3333, 3333], 0);
        assert_ne!(a.plan_hash, b.plan_hash, "案號算進雜湊，兩案雜湊不同");
        let h0 = t.h[0].clone();
        consent_as(&mut t, &h0, "case-A", &a.plan_hash).unwrap();
        assert_eq!(get(&t, "case-B").consent_count, 0, "A 案的同意不算進 B 案");
        // 拿 A 案的雜湊去同意 B 案 → 拒絕
        assert!(matches!(consent_as(&mut t, &h0, "case-B", &a.plan_hash).unwrap_err(), ContractError::PlanHashMismatch { .. }));
        // 不存在的案件
        assert!(matches!(consent_as(&mut t, &h0, "case-X", &a.plan_hash).unwrap_err(), ContractError::CaseNotFound(_)));
        let ids: Vec<String> = t.app.wrap().query_wasm_smart(t.c.clone(), &QueryMsg::CasesByHeir { heir: h0.to_string() }).unwrap();
        assert_eq!(ids, vec!["case-A".to_string(), "case-B".to_string()]);
    }

    #[test]
    fn wrong_plan_hash_rejected() {
        let mut t = setup();
        let _c = open(&mut t, "case-1", vec![3334, 3333, 3333], 0);
        let h0 = t.h[0].clone();
        let e = consent_as(&mut t, &h0, "case-1", &"00".repeat(32)).unwrap_err();
        assert!(matches!(e, ContractError::PlanHashMismatch { .. }));
        assert_eq!(get(&t, "case-1").consent_count, 0);
    }

    #[test]
    fn repropose_voids_old_consents_and_only_opener() {
        let mut t = setup();
        let c = open(&mut t, "case-1", vec![3334, 3333, 3333], 0);
        let (h0, h1) = (t.h[0].clone(), t.h[1].clone());
        consent_as(&mut t, &h0, "case-1", &c.plan_hash).unwrap();
        consent_as(&mut t, &h1, "case-1", &c.plan_hash).unwrap();
        // 繼承人不能改提案（個別繼承人也沒有撤回函式）
        let e = t
            .app
            .execute_contract(h0.clone(), t.c.clone(), &ExecuteMsg::Repropose { case_id: "case-1".into(), shares_bps: vec![5000, 2500, 2500] }, &[])
            .unwrap_err()
            .downcast::<ContractError>()
            .unwrap();
        assert_eq!(e, ContractError::NotOpener);
        let op = t.opener.clone();
        t.app
            .execute_contract(op, t.c.clone(), &ExecuteMsg::Repropose { case_id: "case-1".into(), shares_bps: vec![5000, 2500, 2500] }, &[])
            .unwrap();
        let v = get(&t, "case-1");
        assert_eq!(v.proposal_nonce, 2);
        assert_eq!(v.consent_count, 0);
        assert!(v.consenters.is_empty());
        assert_ne!(v.plan_hash, c.plan_hash);
        // 舊雜湊作廢
        assert!(matches!(consent_as(&mut t, &h0, "case-1", &c.plan_hash).unwrap_err(), ContractError::PlanHashMismatch { .. }));
        consent_as(&mut t, &h0, "case-1", &v.plan_hash).unwrap();
        assert_eq!(get(&t, "case-1").consent_count, 1);
    }

    #[test]
    fn open_validation() {
        let mut t = setup();
        let op = t.opener.clone();
        let c = t.c.clone();
        let heirs: Vec<String> = t.h.iter().map(|a| a.to_string()).collect();
        let mk = |id: &str, heirs: Vec<String>, bps: Vec<u16>| ExecuteMsg::OpenCase { case_id: id.into(), heirs, shares_bps: bps, evm_ref: None, min_kyc_level: None };
        // 比例總和不對
        assert!(t.app.execute_contract(op.clone(), c.clone(), &mk("x1", heirs.clone(), vec![5000, 2500, 2000]), &[]).is_err());
        // 個數不對
        assert!(t.app.execute_contract(op.clone(), c.clone(), &mk("x2", heirs.clone(), vec![5000, 5000]), &[]).is_err());
        // 重複繼承人
        let dup = vec![heirs[0].clone(), heirs[0].clone()];
        assert!(t.app.execute_contract(op.clone(), c.clone(), &mk("x3", dup, vec![5000, 5000]), &[]).is_err());
        // 案號格式
        assert!(t.app.execute_contract(op.clone(), c.clone(), &mk("有中文", heirs.clone(), vec![3334, 3333, 3333]), &[]).is_err());
        // 重複案號
        t.app.execute_contract(op.clone(), c.clone(), &mk("ok", heirs.clone(), vec![3334, 3333, 3333]), &[]).unwrap();
        let e = t
            .app
            .execute_contract(op.clone(), c.clone(), &mk("ok", heirs.clone(), vec![3334, 3333, 3333]), &[])
            .unwrap_err()
            .downcast::<ContractError>()
            .unwrap();
        assert_eq!(e, ContractError::CaseExists("ok".into()));
        // evm_ref 格式
        let bad = ExecuteMsg::OpenCase {
            case_id: "x4".into(),
            heirs,
            shares_bps: vec![3334, 3333, 3333],
            evm_ref: Some(EvmRef { module: "0x1234".into(), case_id: 1, plan_hash: "0x00".into() }),
            min_kyc_level: None,
        };
        assert!(t.app.execute_contract(op, c, &bad, &[]).is_err());
    }

    #[test]
    fn no_escrow_case_completes_without_payout() {
        let mut t = setup();
        let c = open(&mut t, "agree-only", vec![3334, 3333, 3333], 0);
        for h in t.h.clone() {
            consent_as(&mut t, &h, "agree-only", &c.plan_hash).unwrap();
        }
        let v = get(&t, "agree-only");
        assert_eq!(v.status, Status::Released);
        assert_eq!(bal(&t, &t.h[0].clone()), 0);
    }

    // ------------------------------------------------ v0.2：合約直接查 KYC（Stargate 模擬 me-hub /metaearth.did.Query/Did）

    struct MockDid;
    impl cw_multi_test::Stargate for MockDid {
        fn query(
            &self,
            _api: &dyn cosmwasm_std::Api,
            _storage: &dyn cosmwasm_std::Storage,
            _querier: &dyn cosmwasm_std::Querier,
            _block: &cosmwasm_std::BlockInfo,
            path: String,
            data: Binary,
        ) -> anyhow::Result<Binary> {
            if path != crate::kyc::DID_QUERY_PATH {
                anyhow::bail!("path not allowed: {path}");
            }
            let addr = String::from_utf8(data.as_slice()[2..].to_vec()).unwrap();
            let (lvl, status) = match addr.as_str() {
                "kyc2" => ("KYC_LEVEL_TWO", "DID_STATUS_ACTIVE"),
                "kyc1" => ("KYC_LEVEL_ONE", "DID_STATUS_ACTIVE"),
                "inactive2" => ("KYC_LEVEL_TWO", "DID_STATUS_INACTIVE"),
                _ => anyhow::bail!("codespace did code 111: DID not found"),
            };
            // 與 wasmd AcceptListStargateQuerier 相同：proto 轉 JSON（OrigName、列舉用名稱）
            Ok(Binary::from(
                format!(r#"{{"info":{{"did":"9{addr}","address":"{addr}","pubkey":"","status":"{status}","regionId":"","kycLevel":"{lvl}","sub_account":""}}}}"#)
                    .into_bytes(),
            ))
        }
    }

    #[test]
    fn kyc_gate_enforced_by_contract_query() {
        let mut app = AppBuilder::new().with_stargate(MockDid).build(|router, _, storage| {
            router.bank.init_balance(storage, &Addr::unchecked("opener"), coins(1_000_000, DENOM)).unwrap();
        });
        let id = app.store_code(code());
        let opener = Addr::unchecked("opener");
        let c = app.instantiate_contract(id, opener.clone(), &InstantiateMsg { max_heirs: None }, &[], "hc", None).unwrap();
        let heirs = vec!["kyc2".to_string(), "kyc1".to_string(), "nodid".to_string(), "inactive2".to_string()];
        let open = ExecuteMsg::OpenCase {
            case_id: "k1".into(),
            heirs: heirs.clone(),
            shares_bps: vec![2500, 2500, 2500, 2500],
            evm_ref: None,
            min_kyc_level: Some(2),
        };
        app.execute_contract(opener.clone(), c.clone(), &open, &coins(4_000, DENOM)).unwrap();
        let cr: CaseResponse = app.wrap().query_wasm_smart(c.clone(), &QueryMsg::Case { case_id: "k1".into() }).unwrap();
        assert_eq!(cr.min_kyc_level, 2);
        assert!(cr.plan_preimage.ends_with("\nmin_kyc=2"));
        let ph = cr.plan_hash.clone();
        let try_consent = |app: &mut App<_, _, _, _, _, _, _, _, _, MockDid>, who: &str| {
            app.execute_contract(Addr::unchecked(who), c.clone(), &ExecuteMsg::Consent { case_id: "k1".into(), plan_hash: ph.clone() }, &[])
                .map_err(|e| e.downcast::<ContractError>().unwrap())
        };
        // KYC 2 → 過，事件裡記下合約自己查到的等級
        let r = try_consent(&mut app, "kyc2").unwrap();
        assert!(r.events.iter().any(|e| e.attributes.iter().any(|a| a.key == "kyc_level" && a.value == "2")));
        // KYC 1、沒有 ME ID、DID 未啟用 → 合約拒絕
        assert!(matches!(try_consent(&mut app, "kyc1"), Err(ContractError::KycTooLow { level: 1, min: 2, .. })));
        assert!(matches!(try_consent(&mut app, "nodid"), Err(ContractError::KycTooLow { level: 0, min: 2, .. })));
        assert!(matches!(try_consent(&mut app, "inactive2"), Err(ContractError::KycTooLow { level: 0, min: 2, .. })));
        // 查詢：任何人可透過合約讀等級
        let k: crate::msg::KycResponse = app.wrap().query_wasm_smart(c.clone(), &QueryMsg::Kyc { address: "kyc2".into() }).unwrap();
        assert!(k.found && k.active && k.kyc_level == 2 && k.did == "9kyc2");
        let n: crate::msg::KycResponse = app.wrap().query_wasm_smart(c.clone(), &QueryMsg::Kyc { address: "nodid".into() }).unwrap();
        assert!(!n.found && n.kyc_level == 0 && n.note.is_some());
        // 少人 → 資產不動
        assert_eq!(app.wrap().query_balance("kyc2", DENOM).unwrap().amount.u128(), 0);
    }

    #[test]
    fn min_kyc_zero_keeps_v1_plan_hash_and_no_query() {
        // 預設 App 的 Stargate 一律失敗：沒設 min_kyc 時合約完全不查，流程照舊
        let mut t = setup();
        let c = open(&mut t, "v1", vec![3334, 3333, 3333], 0);
        assert_eq!(c.min_kyc_level, 0);
        assert!(!c.plan_preimage.contains("min_kyc"));
        assert!(c.plan_preimage.starts_with("heir-consent/v1\ncase=v1\nnonce=1\n"));
        let h = t.h.clone();
        for w in &h {
            consent_as(&mut t, w, "v1", &c.plan_hash).unwrap();
        }
        assert_eq!(get(&t, "v1").status, Status::Released);
        // min_kyc > 5 拒絕
        let bad = ExecuteMsg::OpenCase { case_id: "v1b".into(), heirs: vec!["heir1".into()], shares_bps: vec![10000], evm_ref: None, min_kyc_level: Some(6) };
        assert!(t.app.execute_contract(t.opener.clone(), t.c.clone(), &bad, &[]).is_err());
    }

    #[test]
    fn did_response_parsers_json_and_protobuf() {
        let j = br#"{"info":{"did":"178822874570","address":"me1x","pubkey":"{}","status":"DID_STATUS_ACTIVE","regionId":"chn","kycLevel":"KYC_LEVEL_TWO","sub_account":"me1y"}}"#;
        assert_eq!(crate::kyc::parse_did_response(j), Some(("178822874570".to_string(), 2, true)));
        // protobuf：info{ did="7", status=1, kycLevel=3 }
        let inner: Vec<u8> = vec![0x0a, 1, b'7', 0x20, 1, 0x30, 3];
        let mut pb = vec![0x0a, inner.len() as u8];
        pb.extend(inner);
        assert_eq!(crate::kyc::parse_did_response(&pb), Some(("7".to_string(), 3, true)));
        assert_eq!(crate::kyc::encode_query_did("ab").as_slice(), &[0x0a, 2, b'a', b'b']);
    }
}
