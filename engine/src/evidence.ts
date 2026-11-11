// 證據強度：L1 鏈上確定、L2 從橋推得、L3 生前登記、L4 查不到（要函查）。
// 規則決定強度；AI 只能把強度往下調、補白話說明，不能往上調（04 深化第 4 節）。

export type Strength = "確定" | "推得" | "未知";
export type Layer = "L1" | "L2" | "L3" | "L4";
export type Item = { layer: Layer; chain: "ME" | "BSC" | "TRON" | "其他"; address: string; asset: string; amount: string; strength: Strength; why: string };

export type BridgeOut = { sender: string; receiver: string; amount: string; txhash: string };
export type BridgeIn = { receiver: string; fromExternal: string; txhash: string }; // 轉入收款人的索引方式未實測

/** L2：死者主位址或子帳戶經橋轉出的外部地址；有「轉回同一個 ME 位址」的往返才標疑似本人，其餘是付款對象候選。 */
export function classifyBridgeReceivers(owner: string[], outs: BridgeOut[], ins: BridgeIn[]): Array<{ receiver: string; selfLikely: boolean; txs: string[] }> {
  const mine = new Set(owner);
  const byRecv = new Map<string, string[]>();
  for (const o of outs) {
    if (!mine.has(o.sender)) continue;
    const key = o.receiver.toLowerCase();
    byRecv.set(key, [...(byRecv.get(key) ?? []), o.txhash]);
  }
  const backTo = new Set(ins.filter((i) => mine.has(i.receiver)).map((i) => i.fromExternal.toLowerCase()));
  return [...byRecv.entries()].map(([receiver, txs]) => ({ receiver, selfLikely: backTo.has(receiver), txs }));
}

/** AI 補的說明只能讓強度維持或下調。 */
export function applyAiNote(item: Item, aiStrength: Strength, note: string): Item {
  const rank: Record<Strength, number> = { 確定: 2, 推得: 1, 未知: 0 };
  const strength = rank[aiStrength] < rank[item.strength] ? aiStrength : item.strength;
  return { ...item, strength, why: `${item.why}；AI 說明：${note}` };
}
