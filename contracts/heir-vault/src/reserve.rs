//! 法定應繼分與特留分（純函式，合約與測試共用）。
//!
//! - 應繼分：民法 §1138（順序）、§1141（同順序平均）、§1144（配偶）。
//! - 特留分：民法 §1223。2026-08-17 修正公布、「自公布六個月後施行」的新法刪除兄弟姊妹的特留分；
//!   施行前（現行）兄弟姊妹為應繼分 1/3。施行時間由 instantiate 參數 `reserve_new_law_from` 決定。
//! - 只處理本人登記的法定繼承人名單；代位繼承、拋棄、喪失繼承權不處理（前端提示洽律師）。
//! - 死因贈與是否受特留分限制，最高法院見解不一（106 台上 2731 vs 87 台上 648、108 台上 2166）；本合約從嚴檢查。

use cosmwasm_schema::cw_serde;

#[cw_serde]
#[derive(Copy, Eq)]
pub enum Relation {
    Spouse,
    Descendant,
    Parent,
    Sibling,
    Grandparent,
    /// 非法定繼承人（只能分到自由處分的部分）
    Other,
}

impl Relation {
    pub fn code(&self) -> &'static str {
        match self {
            Relation::Spouse => "spouse",
            Relation::Descendant => "descendant",
            Relation::Parent => "parent",
            Relation::Sibling => "sibling",
            Relation::Grandparent => "grandparent",
            Relation::Other => "other",
        }
    }
    pub fn is_statutory(&self) -> bool {
        !matches!(self, Relation::Other)
    }
}

const ORDERS: [Relation; 4] = [Relation::Descendant, Relation::Parent, Relation::Sibling, Relation::Grandparent];

fn count(rel: &[Relation], r: Relation) -> u128 {
    rel.iter().filter(|x| **x == r).count() as u128
}

/// 每位的法定應繼分（分子, 分母）。後順序與 Other 為 0。
pub fn statutory_shares(rel: &[Relation]) -> Vec<(u128, u128)> {
    let has_spouse = count(rel, Relation::Spouse) > 0;
    let order = ORDERS.iter().copied().find(|o| rel.contains(o));
    rel.iter()
        .map(|r| match (order, *r) {
            (_, Relation::Other) => (0, 1),
            (None, Relation::Spouse) => (1, 1),
            (Some(o), Relation::Spouse) => match o {
                Relation::Descendant => (1, count(rel, o) + 1),
                Relation::Parent | Relation::Sibling => (1, 2),
                _ => (2, 3),
            },
            (Some(o), x) if x == o => {
                let n = count(rel, o);
                if !has_spouse {
                    (1, n)
                } else {
                    match o {
                        Relation::Descendant => (1, n + 1),
                        Relation::Parent | Relation::Sibling => (1, 2 * n),
                        _ => (1, 3 * n),
                    }
                }
            }
            _ => (0, 1),
        })
        .collect()
}

/// 特留分比例（佔應繼分）。`new_law`＝死亡（或登記）時新 §1223 已施行。
pub fn reserve_ratio(r: Relation, new_law: bool) -> (u128, u128) {
    match r {
        Relation::Spouse | Relation::Descendant | Relation::Parent => (1, 2),
        Relation::Sibling => {
            if new_law {
                (0, 1)
            } else {
                (1, 3)
            }
        }
        Relation::Grandparent => (1, 3),
        Relation::Other => (0, 1),
    }
}

/// 每位份額（萬分比）都要 ≥ 應繼分 × 特留分比例。違反時回傳第一個違反者的索引。
pub fn check_reserve(rel: &[Relation], bps: &[u32], new_law: bool) -> Result<(), usize> {
    let st = statutory_shares(rel);
    for i in 0..rel.len() {
        let (sn, sd) = st[i];
        let (rn, rd) = reserve_ratio(rel[i], new_law);
        // bps/10000 >= sn/sd * rn/rd  <=>  bps*sd*rd >= 10000*sn*rn
        if (bps[i] as u128) * sd * rd < 10_000 * sn * rn {
            return Err(i);
        }
    }
    Ok(())
}

/// 法定應繼分換成萬分比（無條件捨去，餘數給第一位有份的人），加總＝10000。
pub fn statutory_bps(rel: &[Relation]) -> Vec<u32> {
    let st = statutory_shares(rel);
    let mut out: Vec<u32> = st.iter().map(|(n, d)| (10_000 * n / d) as u32).collect();
    let used: u32 = out.iter().sum();
    if let Some(i) = out.iter().position(|b| *b > 0) {
        out[i] += 10_000 - used;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use Relation::*;

    #[test]
    fn spouse_and_two_children_get_one_third_each() {
        assert_eq!(statutory_shares(&[Spouse, Descendant, Descendant]), vec![(1, 3), (1, 3), (1, 3)]);
        assert_eq!(statutory_bps(&[Spouse, Descendant, Descendant]), vec![3334, 3333, 3333]);
    }

    #[test]
    fn spouse_with_parents_gets_half() {
        assert_eq!(statutory_shares(&[Spouse, Parent, Parent]), vec![(1, 2), (1, 4), (1, 4)]);
    }

    #[test]
    fn spouse_with_grandparent_gets_two_thirds() {
        assert_eq!(statutory_shares(&[Spouse, Grandparent]), vec![(2, 3), (1, 3)]);
    }

    #[test]
    fn later_order_and_other_get_nothing() {
        assert_eq!(statutory_shares(&[Descendant, Sibling, Other]), vec![(1, 1), (0, 1), (0, 1)]);
    }

    #[test]
    fn reserve_blocks_starving_a_child() {
        // 配偶＋2 子女：子女應繼分 1/3，特留分 1/6 ≈ 1667 bps
        let rel = [Spouse, Descendant, Descendant];
        assert!(check_reserve(&rel, &[3334, 3333, 3333], false).is_ok());
        assert_eq!(check_reserve(&rel, &[6000, 2400, 1600], false), Err(2));
        assert!(check_reserve(&rel, &[6666, 1667, 1667], false).is_ok());
    }

    #[test]
    fn sibling_reserve_removed_by_new_law() {
        // 只有兄弟姊妹＋一位非親屬受贈人：舊法兄弟姊妹特留分 1/3，新法 0
        let rel = [Sibling, Other];
        assert_eq!(check_reserve(&rel, &[0, 10_000], false), Err(0));
        assert!(check_reserve(&rel, &[0, 10_000], true).is_ok());
        assert!(check_reserve(&rel, &[3334, 6666], false).is_ok());
    }
}
