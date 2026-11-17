import type { ReactNode } from "react";

// 11/17 改版的共用視覺：品牌標誌（自己的，不用 ME 的標誌）、圍坐簽名環、案件生命週期（狀態機）。

/** 圍爐標誌：一圈座位圍著爐火。純幾何，與任何官方標誌無關。 */
export function BrandMark({ size = 40 }: { size?: number }) {
  const seats = [0, 1, 2, 3, 4].map((i) => {
    const a = (-90 + i * 72) * (Math.PI / 180);
    return [20 + 15 * Math.cos(a), 20 + 15 * Math.sin(a)];
  });
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden focusable="false">
      <circle cx="20" cy="20" r="15" fill="none" stroke="var(--ink)" strokeWidth="1.6" />
      {seats.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="3.4" fill="var(--surface)" stroke="var(--ink)" strokeWidth="1.6" />
      ))}
      <path d="M20 11.5c2.6 3 4.6 5.4 4.6 8.4a4.6 4.6 0 0 1-9.2 0c0-1.7.7-3 1.8-4.2.2 1.4.9 2.3 1.8 2.6-.4-2.3.1-4.6 1-6.8z" fill="var(--ember)" />
    </svg>
  );
}

export type Seat = { label: string; signed: boolean; sub?: string };

/** 圍坐簽名環：每位繼承人一個座位，簽了就點亮；環上的橘色弧＝簽名進度。中心放「爐心」（資產狀態）。 */
export function SignatureRing({ seats, center, label, open = false }: { seats: Seat[]; center: ReactNode; label: string; open?: boolean }) {
  const R = 118;
  const C = 160;
  const n = seats.length || 1;
  const done = seats.filter((s) => s.signed).length;
  const circ = 2 * Math.PI * R;
  const pos = seats.map((_, i) => {
    const a = (-90 + (360 / n) * i) * (Math.PI / 180);
    return [C + R * Math.cos(a), C + R * Math.sin(a)];
  });
  return (
    <figure className={`ring ${open ? "open" : ""}`} aria-label={label} role="img" style={{ margin: 0 }}>
      <svg viewBox="0 0 320 320" aria-hidden focusable="false">
        <circle className="track" cx={C} cy={C} r={R} />
        <circle className="prog" cx={C} cy={C} r={R} transform={`rotate(${-90 - 180 / n} ${C} ${C})`} strokeDasharray={`${(circ * done) / n} ${circ}`} />
        <circle className="hearth" cx={C} cy={C} r={74} />
        <path className="flame" transform={`translate(${C - 13} ${C - 72})`} d="M13 0c7 8 13 14.5 13 22.5a13 13 0 0 1-26 0c0-4.6 2-8 5-11.4.5 3.8 2.4 6.2 4.8 7-1-6.2.4-12.4 3.2-18.1z" />
        {pos.map(([x, y], i) => (
          <g key={i}>
            <circle className={`seat ${seats[i].signed ? "done" : ""}`} cx={x} cy={y} r={22} />
            {seats[i].signed ? <path className="seat-c" d={`M${x - 8} ${y + 1}l5.5 5.5 11-12`} /> : <text className="seat-n" x={x} y={y}>{i + 1}</text>}
          </g>
        ))}
      </svg>
      <div className="core">{center}</div>
    </figure>
  );
}

export function RingLegend({ seats }: { seats: Seat[] }) {
  return (
    <ul className="ring-legend">
      {seats.map((s, i) => (
        <li key={i} className={s.signed ? "done" : ""}>
          <i aria-hidden />
          {s.label}：{s.signed ? "已簽" : "未簽"}{s.sub ? `｜${s.sub}` : ""}
        </li>
      ))}
    </ul>
  );
}

/** 一件遺產案的生命週期（白話版狀態機），hot＝目前要強調的那一格 */
export const LIFE: Array<{ t: string; d: string }> = [
  { t: "生前放入", d: "持有人用自己的錢包把股份、MEC、穩定幣、NFT 放進金庫，在世可撤回" },
  { t: "過世・凍結", d: "死亡證明上鏈，資產鎖住；握舊私鑰的人也搬不走" },
  { t: "完稅・共有", d: "完稅後登記為全體繼承人共有，股利先進共有帳" },
  { t: "每人簽分割", d: "每位繼承人用自己的錢包簽同一份分割" },
  { t: "一次撥付", d: "簽齊後一筆交易依份數撥出；資格不足的先託管" },
  { t: "本人領回", d: "託管的那份，只有本人錢包能領，股務代理不能代領" },
];

export function Lifecycle({ hot = 3, gate = "少一人簽就停在這" }: { hot?: number; gate?: string }) {
  return (
    <ol className="life" aria-label="一件遺產案的流程">
      {LIFE.map((s, i) => (
        <li key={s.t} className={i === hot ? "hot" : ""}>
          <b>{s.t}</b>
          <span>{s.d}</span>
          {i === hot && gate && <em className="gate" style={{ fontStyle: "normal" }}>{gate}</em>}
        </li>
      ))}
    </ol>
  );
}
