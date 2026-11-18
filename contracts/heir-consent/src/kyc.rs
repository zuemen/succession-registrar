//! 直接在合約裡查 ME ID 的 KYC 等級（2026-11-18 新增；需要 me-hub v2.0.18 起的 Stargate 查詢白名單，PR #1491）。
//!
//! me-hub `app/keepers/wasm_me_query.go` 開放給 CosmWasm 的查詢只有三個，其中 `/metaearth.did.Query/Did`
//! 以位址查 DidInfo（did、address、pubkey、status、regionId、kycLevel、sub_account）。
//! wasmd 的 AcceptListStargateQuerier 會把 protobuf 回應轉成 JSON 交給合約（讀碼）；保險起見，JSON 解不開時改用 protobuf 解。
//! 查不到 DID（鏈上回 "DID not found"）一律當作 KYC 0、found=false。

use cosmwasm_std::{from_json, Binary, ContractResult, Deps, QueryRequest, SystemResult};
use serde::Deserialize;

use crate::msg::KycResponse;

pub const DID_QUERY_PATH: &str = "/metaearth.did.Query/Did";

/// QueryDid { address = 1 } 的 protobuf 編碼
pub fn encode_query_did(address: &str) -> Binary {
    let mut v = Vec::with_capacity(address.len() + 3);
    v.push(0x0a);
    push_varint(&mut v, address.len() as u64);
    v.extend_from_slice(address.as_bytes());
    Binary::from(v)
}

fn push_varint(v: &mut Vec<u8>, mut n: u64) {
    loop {
        let b = (n & 0x7f) as u8;
        n >>= 7;
        if n == 0 {
            v.push(b);
            return;
        }
        v.push(b | 0x80);
    }
}

#[derive(Deserialize)]
struct JsonResp {
    info: JsonInfo,
}

#[derive(Deserialize)]
struct JsonInfo {
    #[serde(default)]
    did: String,
    #[serde(default)]
    status: String,
    #[serde(default, rename = "kycLevel")]
    kyc_level: String,
}

const LEVELS: [&str; 6] = ["KYC_LEVEL_NONE", "KYC_LEVEL_ONE", "KYC_LEVEL_TWO", "KYC_LEVEL_THREE", "KYC_LEVEL_FOUR", "KYC_LEVEL_FIVE"];

fn level_from_str(s: &str) -> u8 {
    let t = s.trim();
    if let Ok(n) = t.parse::<u8>() {
        return n;
    }
    LEVELS.iter().position(|x| *x == t).map(|i| i as u8).unwrap_or(0)
}

fn status_active(s: &str) -> bool {
    let t = s.trim();
    t == "DID_STATUS_ACTIVE" || t == "1"
}

/// 解析回應：先試 JSON，再試 protobuf。回 (did, kyc_level, active)
pub fn parse_did_response(bin: &[u8]) -> Option<(String, u8, bool)> {
    if let Ok(j) = from_json::<JsonResp>(bin) {
        return Some((j.info.did, level_from_str(&j.info.kyc_level), status_active(&j.info.status)));
    }
    // protobuf：QueryDidResponse { DidInfo info = 1 }；DidInfo { did=1, status=4 (varint), kycLevel=6 (varint) }
    let info = proto_field_bytes(bin, 1)?;
    let did = proto_field_bytes(info, 1).map(|b| String::from_utf8_lossy(b).to_string()).unwrap_or_default();
    let status = proto_field_varint(info, 4).unwrap_or(0);
    let level = proto_field_varint(info, 6).unwrap_or(0);
    Some((did, level.min(255) as u8, status == 1))
}

fn read_varint(b: &[u8], i: &mut usize) -> Option<u64> {
    let mut n: u64 = 0;
    let mut shift = 0;
    loop {
        let x = *b.get(*i)?;
        *i += 1;
        n |= ((x & 0x7f) as u64) << shift;
        if x & 0x80 == 0 {
            return Some(n);
        }
        shift += 7;
        if shift > 63 {
            return None;
        }
    }
}

/// 走過一層 protobuf 欄位；回 (欄位號, 型別, 值起點, 值終點或 varint 值)
fn walk<'a>(b: &'a [u8], mut f: impl FnMut(u64, u64, &'a [u8], u64) -> bool) -> Option<()> {
    let mut i = 0;
    while i < b.len() {
        let key = read_varint(b, &mut i)?;
        let (field, wt) = (key >> 3, key & 7);
        match wt {
            0 => {
                let v = read_varint(b, &mut i)?;
                if f(field, wt, &[], v) {
                    return Some(());
                }
            }
            2 => {
                let len = read_varint(b, &mut i)? as usize;
                let s = b.get(i..i.checked_add(len)?)?;
                i += len;
                if f(field, wt, s, 0) {
                    return Some(());
                }
            }
            1 => i += 8,
            5 => i += 4,
            _ => return None,
        }
    }
    Some(())
}

fn proto_field_bytes(b: &[u8], want: u64) -> Option<&[u8]> {
    let mut out = None;
    walk(b, |field, wt, s, _| {
        if field == want && wt == 2 {
            out = Some(s);
            true
        } else {
            false
        }
    })?;
    out
}

fn proto_field_varint(b: &[u8], want: u64) -> Option<u64> {
    let mut out = None;
    walk(b, |field, wt, _, v| {
        if field == want && wt == 0 {
            out = Some(v);
            true
        } else {
            false
        }
    })?;
    out
}

/// 查某個 me1 位址的 ME ID KYC 等級。查不到（沒有 DID、鏈不支援）→ found=false、kyc_level=0，並附原因。
pub fn query_kyc(deps: Deps, address: &str) -> KycResponse {
    let req: QueryRequest<cosmwasm_std::Empty> = QueryRequest::Stargate { path: DID_QUERY_PATH.to_string(), data: encode_query_did(address) };
    let raw = match cosmwasm_std::to_json_vec(&req) {
        Ok(r) => r,
        Err(e) => return KycResponse::none(address, format!("encode: {e}")),
    };
    match deps.querier.raw_query(&raw) {
        SystemResult::Ok(ContractResult::Ok(bin)) => match parse_did_response(bin.as_slice()) {
            Some((did, lvl, active)) => KycResponse { address: address.to_string(), found: true, did, kyc_level: lvl, active, note: None },
            None => KycResponse::none(address, "回應格式無法解析".to_string()),
        },
        SystemResult::Ok(ContractResult::Err(e)) => KycResponse::none(address, e),
        SystemResult::Err(e) => KycResponse::none(address, e.to_string()),
    }
}
