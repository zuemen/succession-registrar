// 應繼分計算器：民法 §1138（順序）、§1141（同順序平均）、§1144（配偶應繼分）。
// 只算法定應繼分；代位繼承、拋棄後重算（§1176）由呼叫端先調整人數；不判斷遺囑效力。

export type Fraction = { num: number; den: number };
export type Heirs = {
  spouse: boolean;
  descendants: number; // 第一順序：直系血親卑親屬（以親等近者為先，呼叫端給人數）
  parents: number; // 第二順序
  siblings: number; // 第三順序
  grandparents: number; // 第四順序
};
export type Share = { role: string; each: Fraction; count: number };

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
export const frac = (num: number, den: number): Fraction => {
  const g = gcd(num, den);
  return { num: num / g, den: den / g };
};

type OrderKey = "descendants" | "parents" | "siblings" | "grandparents";
const ORDERS: Array<[OrderKey, string]> = [
  ["descendants", "直系血親卑親屬"],
  ["parents", "父母"],
  ["siblings", "兄弟姊妹"],
  ["grandparents", "祖父母"],
];

export function statutoryShares(h: Heirs): { shares: Share[]; note: string } {
  for (const [k] of ORDERS) {
    if (!Number.isInteger(h[k]) || h[k] < 0) throw new Error(`人數不合法：${k}`);
  }
  const idx = ORDERS.findIndex(([k]) => h[k] > 0);
  if (idx === -1) {
    if (h.spouse) return { shares: [{ role: "配偶", each: frac(1, 1), count: 1 }], note: "§1144④ 無第一至第四順序，配偶取得全部" };
    return { shares: [], note: "無繼承人：依 §1177、§1185 由遺產管理人處理，賸餘歸屬國庫（請洽律師）" };
  }
  const [key, role] = ORDERS[idx];
  const n = h[key];
  if (!h.spouse) return { shares: [{ role, each: frac(1, n), count: n }], note: `§1138、§1141 由${role}平均繼承` };
  if (idx === 0) {
    return {
      shares: [
        { role: "配偶", each: frac(1, n + 1), count: 1 },
        { role, each: frac(1, n + 1), count: n },
      ],
      note: "§1144① 配偶與第一順序平均",
    };
  }
  const spouseShare = idx === 3 ? frac(2, 3) : frac(1, 2);
  const rest = frac(spouseShare.den - spouseShare.num, spouseShare.den * n);
  return {
    shares: [
      { role: "配偶", each: spouseShare, count: 1 },
      { role, each: rest, count: n },
    ],
    note: idx === 3 ? "§1144③ 配偶三分之二" : "§1144② 配偶二分之一",
  };
}

/** 依應繼分把整數金額（最小單位，如 umec）分給每位繼承人；餘數依序給前面的人，保證加總等於原額。 */
export function splitAmount(total: bigint, shares: Share[]): bigint[] {
  const parts: Fraction[] = shares.flatMap((s) => Array.from({ length: s.count }, () => s.each));
  const out = parts.map((p) => (total * BigInt(p.num)) / BigInt(p.den));
  let left = total - out.reduce((a, b) => a + b, 0n);
  for (let i = 0; left > 0n; i = (i + 1) % out.length, left -= 1n) out[i] += 1n;
  return out;
}

// ── v2（2026-11-11）：特留分檢查（民法 §1223；與合約 contracts/heir-vault/src/reserve.rs 同一套規則）──
// 2026-08-17 修正公布、「自公布六個月後施行」的新 §1223 刪除兄弟姊妹特留分；施行前兄弟姊妹為應繼分 1/3。
// 死因贈與是否受特留分限制，最高法院見解不一；本產品從嚴檢查。

export type Relation = "spouse" | "descendant" | "parent" | "sibling" | "grandparent" | "other";
/** 新 §1223 施行時間（推算 2027-02-17 00:00 台灣時間；確切日期待核對） */
export const NEW_RESERVE_LAW_FROM = Date.parse("2027-02-17T00:00:00+08:00");

const ORDER: Relation[] = ["descendant", "parent", "sibling", "grandparent"];

/** 每位的法定應繼分（依登記的關係清單，後順序與 other 為 0）。 */
export function sharesByRelation(rel: Relation[]): Fraction[] {
  const cnt = (r: Relation) => rel.filter((x) => x === r).length;
  const spouse = cnt("spouse") > 0;
  const order = ORDER.find((o) => rel.includes(o));
  return rel.map((r) => {
    if (r === "other") return frac(0, 1);
    if (r === "spouse") {
      if (!order) return frac(1, 1);
      if (order === "descendant") return frac(1, cnt(order) + 1);
      return order === "grandparent" ? frac(2, 3) : frac(1, 2);
    }
    if (r !== order) return frac(0, 1);
    const n = cnt(order);
    if (!spouse) return frac(1, n);
    if (order === "descendant") return frac(1, n + 1);
    return order === "grandparent" ? frac(1, 3 * n) : frac(1, 2 * n);
  });
}

export function reserveRatio(r: Relation, newLaw: boolean): Fraction {
  if (r === "spouse" || r === "descendant" || r === "parent") return frac(1, 2);
  if (r === "sibling") return newLaw ? frac(0, 1) : frac(1, 3);
  if (r === "grandparent") return frac(1, 3);
  return frac(0, 1);
}

/** 自訂份額（萬分比）逐位檢查特留分；回傳不足的人（含最低需要的萬分比，無條件進位）。 */
export function checkReserve(rel: Relation[], bps: number[], newLaw: boolean): Array<{ index: number; need: number; got: number }> {
  const st = sharesByRelation(rel);
  const bad: Array<{ index: number; need: number; got: number }> = [];
  rel.forEach((r, i) => {
    const rr = reserveRatio(r, newLaw);
    const num = 10_000 * st[i].num * rr.num;
    const den = st[i].den * rr.den;
    if (bps[i] * den < num) bad.push({ index: i, need: Math.ceil(num / den), got: bps[i] });
  });
  return bad;
}
