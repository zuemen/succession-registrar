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
