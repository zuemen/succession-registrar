// 錢包卡片的順序、主按鈕與徽章（純函式，web/test/wallet-order.test.mjs 檢查）。
// 2026-11-25 本人指示「連錢包優先 ME ID」：ME 卡永遠排第一；其餘兩張照舊當備援
// （偵測到 EVM 錢包 → MetaMask 再一次性測試錢包；否則一次性測試錢包再 MetaMask）。
// 整組只有一顆主按鈕：偵測到 ME 錢包擴充時在 ME 卡；否則留在備援的第一張，讓沒有擴充的人（手機與多數評審）一按就能試。
export type WalletCard = "me" | "mm" | "burner";

export const ME_CARD_TITLE = "ME ID／ME 錢包";
export const ME_CARD_BADGE = "ME ID 優先";
export const BURNER_BADGE = "沒有 ME ID 也能試";
/** 深連結：#try/me-wallet 捲到 ME 卡（id="me-wallet"）、#try/meid 捲到「用你的 ME ID 參加」區塊（id="meid"） */
export const ME_WALLET_ANCHOR = "me-wallet";
export const MEID_ANCHOR = "meid";
export const MEID_HASH = "#try/meid";

export function walletCardPlan({ hasEvm, hasMeExt }: { hasEvm: boolean; hasMeExt: boolean }): {
  order: WalletCard[];
  primary: WalletCard;
  badges: Record<WalletCard, string | null>;
} {
  const rest: WalletCard[] = hasEvm ? ["mm", "burner"] : ["burner", "mm"];
  return {
    order: ["me", ...rest],
    primary: hasMeExt ? "me" : rest[0],
    badges: { me: ME_CARD_BADGE, mm: null, burner: BURNER_BADGE },
  };
}
