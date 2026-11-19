import type { ReactNode } from "react";

// 11/17 改版的共用視覺：品牌標誌（自己的，不用 ME 的標誌）、圍坐簽名環、案件生命週期（狀態機）。

/** 圍爐標誌：一圈五個座位圍著中間一格（遺產）。單色細線，與任何官方標誌無關。 */
export function BrandMark({ size = 40 }: { size?: number }) {
  const seats = [0, 1, 2, 3, 4].map((i) => {
    const a = (-90 + i * 72) * (Math.PI / 180);
    return [20 + 14 * Math.cos(a), 20 + 14 * Math.sin(a)];
  });
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden focusable="false">
      <circle cx="20" cy="20" r="14" fill="none" stroke="var(--line-strong)" strokeWidth="1.2" />
      {seats.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="3.2" fill="var(--surface)" stroke="var(--ink)" strokeWidth="1.5" />
      ))}
      <rect x="15.5" y="15.5" width="9" height="9" rx="1.5" fill="none" stroke="var(--ink)" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * 首頁示意圖（黑白細線）：上排三位繼承人，連到下方的「遺產」方框（MEC、dUSD、NFT、股份）。
 * signed[i]＝鏈上讀回的簽名狀態；animate 時已簽的人依序「打勾、虛線變實線」循環播放，未簽的人一直是虛線。
 */
export function Gather({ signed, animate = false, caption, sub }: { signed: boolean[]; animate?: boolean; caption: ReactNode; sub: ReactNode }) {
  const xs = [84, 260, 436];
  const order = signed.map((ok, i) => (ok ? signed.slice(0, i).filter(Boolean).length : -1));
  return (
    <figure className={`gather${animate ? " anim" : ""}`} style={{ margin: 0 }}>
      <svg viewBox="0 0 520 330" role="img" aria-label={`三位繼承人，${signed.filter(Boolean).length} 位已簽；遺產方框裡有 MEC、dUSD、NFT、股份`}>
        {xs.map((x, i) => (
          <g key={i} className={`heir${signed[i] ? " ok" : ""}`} style={{ ["--k" as string]: order[i] }}>
            <path className="wire base" d={`M${x} 96 C ${x} 146, 260 136, 260 186`} />
            {signed[i] && <path className="wire solid" pathLength={1} d={`M${x} 96 C ${x} 146, 260 136, 260 186`} />}
            <rect className="node" x={x - 70} y={24} width={140} height={72} rx={8} />
            <text className="nl" x={x} y={48}>繼承人 {i + 1}</text>
            {signed[i] ? <path className="tick" pathLength={1} d={`M${x - 8} 74 l5 5 l10 -11`} /> : <text className="nl dim" x={x} y={74}>未簽</text>}
          </g>
        ))}
        <rect className="box" x={120} y={186} width={280} height={104} rx={10} />
        <text className="bl" x={260} y={214}>遺產</text>
        {["MEC", "dUSD", "NFT", "股份"].map((t, i) => (
          <g key={t}>
            <rect className="cell" x={131 + i * 66} y={230} width={60} height={42} rx={6} />
            <text className="cl" x={161 + i * 66} y={256}>{t}</text>
          </g>
        ))}
      </svg>
      <figcaption>
        <b>{caption}</b>
        <span>{sub}</span>
      </figcaption>
    </figure>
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
  { t: "生前放入", d: "持有人用自己的錢包把 MEC、穩定幣、NFT、股份放進金庫，在世可撤回" },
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
