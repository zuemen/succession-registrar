// 連錢包優先 ME ID（2026-11-25）：卡片順序、主按鈕、徽章與深連結錨點（不連網）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { walletCardPlan, ME_CARD_TITLE, ME_CARD_BADGE, BURNER_BADGE, ME_WALLET_ANCHOR, MEID_ANCHOR, MEID_HASH } from "../src/walletOrder.ts";

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

test("ME 卡永遠排第一：偵測到 EVM 錢包時 ME → MetaMask → 一次性測試錢包", () => {
  for (const hasMeExt of [false, true]) assert.deepEqual(walletCardPlan({ hasEvm: true, hasMeExt }).order, ["me", "mm", "burner"]);
});

test("ME 卡永遠排第一：沒偵測到 EVM 錢包時 ME → 一次性測試錢包 → MetaMask", () => {
  for (const hasMeExt of [false, true]) assert.deepEqual(walletCardPlan({ hasEvm: false, hasMeExt }).order, ["me", "burner", "mm"]);
});

test("整組只有一顆主按鈕：有 ME 錢包擴充在 ME 卡；沒有就留在備援第一張（手機一按就能試）", () => {
  assert.equal(walletCardPlan({ hasEvm: true, hasMeExt: true }).primary, "me");
  assert.equal(walletCardPlan({ hasEvm: false, hasMeExt: true }).primary, "me");
  assert.equal(walletCardPlan({ hasEvm: true, hasMeExt: false }).primary, "mm");
  assert.equal(walletCardPlan({ hasEvm: false, hasMeExt: false }).primary, "burner");
});

test("徽章：ME 卡「ME ID 優先」、一次性測試錢包「沒有 ME ID 也能試」、MetaMask 不掛徽章；不再有「建議」徽章", () => {
  const { badges } = walletCardPlan({ hasEvm: true, hasMeExt: false });
  assert.deepEqual(badges, { me: "ME ID 優先", mm: null, burner: "沒有 ME ID 也能試" });
  assert.equal(ME_CARD_TITLE, "ME ID／ME 錢包");
  assert.equal(ME_CARD_BADGE, badges.me);
  assert.equal(BURNER_BADGE, badges.burner);
  const wc = src("WalletChoice.tsx");
  assert.ok(!wc.includes(">建議<"), "WalletChoice 不該再有「建議」徽章");
  assert.ok(wc.includes("walletCardPlan(") && wc.includes("plan.order.map"), "WalletChoice 要照 walletCardPlan 的順序排");
  assert.ok(!src("Home.tsx").includes("<span>MetaMask 或一次性測試錢包</span>"), "首頁步驟不該只寫 MetaMask");
});

test("深連結錨點：#try/me-wallet → id=me-wallet（ME 卡）、#try/meid → id=meid（用你的 ME ID 參加）", () => {
  assert.equal(ME_WALLET_ANCHOR, "me-wallet");
  assert.equal(MEID_ANCHOR, "meid");
  assert.equal(MEID_HASH, "#try/meid");
  const wc = src("WalletChoice.tsx");
  assert.equal(wc.split("id={ME_WALLET_ANCHOR}").length - 1, 1, "id=me-wallet 要有且只有一個");
  assert.ok(src("MeId.tsx").includes('id="meid"'), "ME ID 區塊要帶 id=meid");
  assert.ok(src("App.tsx").includes("(meid|me-wallet)"), "App 要處理 #try/meid 與 #try/me-wallet");
  const home = src("Home.tsx");
  assert.ok(home.includes('href="#try/meid"') && home.includes('href="#try/me-wallet"'), "首頁兩個深連結要在");
});

test("照實：ME 卡寫明 ME 錢包簽的是 CosmWasm 另一件迷你案件、ME Pass 沒有網頁連線", () => {
  const wc = src("WalletChoice.tsx");
  assert.ok(wc.includes("CosmWasm") && wc.includes("迷你案件") && wc.includes("和這頁的 EVM 主線分開"));
  assert.ok(wc.includes("ME Pass 手機 App 目前沒有提供網頁連線"));
});
