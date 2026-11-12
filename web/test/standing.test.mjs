// 常駐案件與本機示範模式的測試（不連網）：錯誤選擇器解碼、caseStatus 回傳解碼、standing.json 不含金鑰與隊員資料、本機端點的案件檢查。
// 隊員的 DID 與位址不寫進這個檔：從 spike 的第 5 輪紀錄檔讀出來比對（紀錄檔不在就略過那一項）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import {
  decodeRevert, decodeCaseStatus, decodeBool, encodeCaseStatus, encodeConsented, encodeBalanceOf, errorLabel,
} from "../src/chain.ts";
import { buildStanding } from "../../spike/evm/export-web.mjs";
import { checkTarget, listPlayground } from "../server/local-demo.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const standing = JSON.parse(readFileSync(resolve(here, "../public/standing.json"), "utf8"));
const W = (x) => BigInt(x).toString(16).padStart(64, "0");

test("錯誤選擇器解碼：ME 測試網實際回的 error.data → 錯誤名、參數、白話", () => {
  const t = standing.errorSelectors;
  const a = decodeRevert("0x09aa3c6f" + W(2) + W(3), t);
  assert.equal(a.name, "ConsentsIncomplete");
  assert.deepEqual(a.args, [2n, 3n]);
  assert.equal(errorLabel(a), "ConsentsIncomplete(2,3)");
  assert.equal(a.plain, "少一位繼承人的簽名");
  const b = decodeRevert("0xd9421938", t);
  assert.equal(errorLabel(b), "SuccessionLocked");
  assert.equal(b.plain, "案件進行中只有過戶模組能動股份");
  const c = decodeRevert("0x5cd5d233", t);
  assert.equal(c.name, "BadSignature");
  assert.equal(c.plain, "簽章不是這位繼承人的錢包簽的");
  assert.equal(decodeRevert("0xdeadbeef", t).name, "");
  assert.equal(decodeRevert(undefined, t), null);
  assert.equal(decodeRevert("0x12", t), null);
});

test("caseStatus 回傳解碼（結果檔的 curl 實測輸出：3／2／3／9000／3e14／1）", () => {
  const hex = "0x" + [3, 2, 3, 9000, 300000000000000n, 1].map(W).join("");
  assert.deepEqual(decodeCaseStatus(hex), { status: 3, consentCount: 2, heirs: 3, commonPool: 9000n, commonDividend: 300000000000000n, proposalNonce: 1 });
  assert.throws(() => decodeCaseStatus("0x01"));
  assert.equal(decodeBool("0x" + W(1)), true);
  assert.equal(decodeBool("0x" + W(0)), false);
});

test("呼叫編碼與結果檔、紀錄檔一致", () => {
  assert.equal(encodeCaseStatus(3), "0xffaad7f2" + W(3));
  assert.equal(encodeConsented(3, 1, 2), "0x2a225b63" + W(3) + W(1) + W(2));
  assert.equal(encodeBalanceOf("0xAbC0000000000000000000000000000000000001"), "0x70a08231" + "000000000000000000000000abc0000000000000000000000000000000000001");
  assert.equal(standing.simulations.executePartition.calldata, "0xadf94a5e" + W(standing.caseId) + W(0));
  assert.equal(standing.simulations.executePartition.expected, "ConsentsIncomplete(2,3)");
  assert.equal(standing.simulations.forcedTransferByIssuer.expected, "SuccessionLocked");
  assert.equal(standing.simulations.impostorConsent.expected, "BadSignature");
});

test("standing.json 不含金鑰與隊員資料；內容和 P3 紀錄檔轉出的一致", () => {
  const text = readFileSync(resolve(here, "../public/standing.json"), "utf8");
  assert.doesNotMatch(text, /privateKey|mnemonic|\.secrets/i);
  // 隊員的 DID、主帳戶位址、DID 雜湊（從 spike 紀錄檔讀）
  for (const f of ["out-testnet-evm-v5.json", "out-testnet-evm-v5b.json"]) {
    const r5 = resolve(ROOT, "spike/evm", f);
    if (!existsSync(r5)) continue;
    const o = JSON.parse(readFileSync(r5, "utf8"));
    const did = o.memberSlot.did;
    const r = o.relay[did];
    for (const s of [did, r.mainAccount, r.mainAccountMe, r.didHash].filter(Boolean)) {
      assert.ok(!text.toLowerCase().includes(String(s).toLowerCase().replace(/^0x/, "")), "standing.json 含隊員識別資料");
    }
  }
  // .secrets 裡任何一把測試鑰（在就比對，不印出）
  const sec = resolve(ROOT, ".secrets");
  if (existsSync(sec)) {
    for (const f of readdirSync(sec).filter((x) => x.endsWith(".json"))) {
      const found = [];
      JSON.stringify(JSON.parse(readFileSync(resolve(sec, f), "utf8")), (k, v) => {
        if (typeof v === "string" && /^(0x)?[0-9a-f]{64}$/i.test(v) && /key|secret|priv/i.test(k)) found.push(v.replace(/^0x/, "").toLowerCase());
        return v;
      });
      for (const k of found) assert.ok(!text.toLowerCase().includes(k), `standing.json 含 ${f} 裡的金鑰`);
    }
  }
  const rec = resolve(ROOT, "spike/evm", standing.source ?? "out-testnet-evm-v5-standing.json");
  if (existsSync(rec)) {
    const d = buildStanding({ ...JSON.parse(readFileSync(rec, "utf8")), sourceFile: standing.source });
    assert.equal(d.caseId, standing.caseId);
    assert.equal(d.module, standing.module);
    assert.equal(d.control.tx, standing.control.tx);
    assert.deepEqual(d.simulations, standing.simulations);
    assert.equal(JSON.stringify(d).includes("Q2"), false, "standing.json 不帶遊樂場案件");
  }
  assert.deepEqual(standing.snapshot.heirBalances, ["0", "0", "0"]);
  assert.equal(standing.snapshot.consentCount, 2);
  assert.equal(standing.snapshot.commonPool, "9000");
});

test("本機示範端點：只接受未結案的遊樂場案件，常駐案件 P 與其他案號一律拒絕", () => {
  const out = {
    cases: {
      P: { tag: "P", caseId: "3", token: "0xp", addresses: { heirs: [] } },
      Q1: { tag: "Q1", caseId: "4", token: "0xq1", addresses: { heirs: ["0x1", "0x2", "0x3"] }, finish: { executeTx: "0xabc" } },
      Q2: { tag: "Q2", caseId: "5", token: "0xq2", addresses: { heirs: ["0x1", "0x2", "0x3"] }, heir3KeyRole: "q2Heir3" },
    },
    playground: ["Q1", "Q2"],
  };
  const none = new Set();
  assert.match(checkTarget(out, "P", none), /常駐案件/);
  assert.match(checkTarget(out, "3", none), /常駐案件/);
  assert.match(checkTarget(out, "Q1", none), /已經結案/);
  assert.match(checkTarget(out, "999", none), /不是紀錄檔裡的遊樂場/);
  assert.match(checkTarget(out, "", none), /沒有指定/);
  assert.equal(checkTarget(out, "Q2", none), null);
  assert.equal(checkTarget(out, "5", none), null);
  assert.match(checkTarget(out, "Q2", new Set(["Q2"])), /已經結案/);
  const list = listPlayground(out);
  assert.deepEqual(list.map((x) => x.tag), ["Q1", "Q2"]);
  assert.ok(!JSON.stringify(list).includes("q2Heir3"), "清單不帶金鑰欄位名");
});
