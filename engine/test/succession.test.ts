import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { issue, present, makeMockIssuer, memoryStatusList, verifyPresentation, toAnchor } from "../src/vc.ts";
import {
  abiEncodeBytes32Array,
  abiEncodePartition,
  checkPackage,
  didRef,
  heirshipClaimHash,
  partitionClaimHash,
  previewSplit,
  statutoryBps,
  statutoryWeights,
  toEvmAnchor,
} from "../src/succession.ts";

const household = makeMockIssuer("模擬戶政事務所（測試）");
const tax = makeMockIssuer("模擬國稅局（測試）");
const notary = makeMockIssuer("模擬公證人（測試）");
const trusted = [
  { did: household.did, kinds: ["Death", "Heirship"] as any },
  { did: tax.did, kinds: ["TaxClearance"] as any },
  { did: notary.did, kinds: ["Partition"] as any },
];
const D = "did:me:1700000000001"; // 測試用號碼（不用真人 ME ID）
const HEIRS = ["did:me:spouse", "did:me:child1", "did:me:child2"];
const BPSX = [3334, 3333, 3333];
const WALLETS = ["0x3AE4B3B259C4A35Cc15aFfD795a14502d8732d75", "0x07eCfd9F7115EA0C29D53C2d8AcF0bf68D149731", "0xcD1bD47b107455504e8f39B84107236c9aC50C6B"];

const pkg = (opts: { tax?: boolean; partition?: boolean; partHeirs?: string[] } = {}) => ({
  Death: present(issue(household, { kind: "Death", subjectDid: D, visible: { deathAfterNewReserveLaw: false }, hidden: { deathDate: "2026-10-03" }, statusIdx: 1 }), []),
  Heirship: present(issue(household, { kind: "Heirship", subjectDid: D, visible: { heirs: HEIRS }, hidden: { names: ["（模擬）"] }, statusIdx: 2 }), []),
  ...(opts.tax === false ? {} : { TaxClearance: present(issue(tax, { kind: "TaxClearance", subjectDid: D, visible: { certType: "cleared" }, hidden: { caseNo: "模擬-001" }, statusIdx: 3 }), []) }),
  ...(opts.partition === false
    ? {}
    : { Partition: present(issue(notary, { kind: "Partition", subjectDid: D, visible: { heirs: opts.partHeirs ?? HEIRS, bps: BPSX, wallets: WALLETS }, hidden: {}, statusIdx: 4 }), []) }),
});

test("abi.encode(bytes32[]) 與 Solidity 相同版型", () => {
  const a = "0x" + "11".repeat(32);
  const enc = abiEncodeBytes32Array([a]).toString("hex");
  assert.equal(enc, "20".padStart(64, "0") + "1".padStart(64, "0") + "11".repeat(32));
});

test("abi.encode(bytes32[], uint16[], address[]) 版型：三個 offset、三段陣列", () => {
  const enc = abiEncodePartition(["0x" + "aa".repeat(32)], [10000], [WALLETS[0]]).toString("hex");
  const words = enc.match(/.{64}/g)!;
  assert.equal(BigInt("0x" + words[0]), 96n);
  assert.equal(BigInt("0x" + words[1]), 160n);
  assert.equal(BigInt("0x" + words[2]), 224n);
  assert.equal(BigInt("0x" + words[3]), 1n);
  assert.equal(BigInt("0x" + words[5]), 1n);
  assert.equal(BigInt("0x" + words[6]), 10000n);
  assert.equal(BigInt("0x" + words[8]), BigInt(WALLETS[0]));
});

test("didRef 是 ME ID 字串的 sha256", () => {
  assert.equal(didRef("abc"), "0x" + createHash("sha256").update("abc").digest("hex"));
});

test("整包憑證：四燈全綠、依分配書過戶，錨點內容綁定清單與比例", async () => {
  const st = memoryStatusList();
  const r = await checkPackage(pkg(), { trusted, status: st.check, deceasedDid: D });
  assert.deepEqual(r.lamps.map((l) => l.lamp), ["green", "green", "green", "green"]);
  assert.equal(r.route, "依分配書過戶");
  assert.deepEqual(r.heirs, HEIRS);
  const v = await verifyPresentation(pkg().Partition!, { trusted, status: st.check, expectSubjectDid: D });
  const a = toEvmAnchor(v);
  assert.equal(a.kind, 4);
  assert.equal(a.subject, didRef(D));
  assert.equal(a.claimHash, partitionClaimHash(HEIRS, BPSX, WALLETS));
  const h = toEvmAnchor(await verifyPresentation(pkg().Heirship, { trusted, status: st.check, expectSubjectDid: D }));
  assert.equal(h.claimHash, heirshipClaimHash(HEIRS));
});

test("沒有完稅證明：只能受理，不能撥轉", async () => {
  const st = memoryStatusList();
  const r = await checkPackage(pkg({ tax: false }), { trusted, status: st.check, deceasedDid: D });
  assert.equal(r.canExecute, false);
  assert.equal(r.route, "不能撥轉");
  assert.ok(r.blockers.some((b) => b.includes("§8")));
});

test("沒有分配同意書：走共有託管（§1151）", async () => {
  const st = memoryStatusList();
  const r = await checkPackage(pkg({ partition: false }), { trusted, status: st.check, deceasedDid: D });
  assert.equal(r.canExecute, true);
  assert.equal(r.route, "共有託管（未分割）");
});

test("分配書的繼承人和繼承系統表不一致 → 擋", async () => {
  const st = memoryStatusList();
  const r = await checkPackage(pkg({ partHeirs: ["did:me:spouse", "did:me:child2", "did:me:child1"] }), { trusted, status: st.check, deceasedDid: D });
  assert.equal(r.canExecute, false);
});

test("完稅證明被撤銷 → 紅燈", async () => {
  const st = memoryStatusList();
  st.revoke(tax.did, 3);
  const r = await checkPackage(pkg(), { trusted, status: st.check, deceasedDid: D });
  assert.equal(r.lamps[2].lamp, "red");
  assert.equal(r.canExecute, false);
});

test("繼承系統表不能由國稅局發（發行方種類受限）", async () => {
  const st = memoryStatusList();
  const bad = present(issue(tax, { kind: "Heirship", subjectDid: D, visible: { heirs: HEIRS }, hidden: {}, statusIdx: 9 }), []);
  const r = await checkPackage({ ...pkg(), Heirship: bad }, { trusted, status: st.check, deceasedDid: D });
  assert.equal(r.lamps[1].lamp, "red");
});

test("過戶預覽：最後一位拿餘數、總數守恆、不合格者進託管", () => {
  const rows = previewSplit(3001n, HEIRS, BPSX, [true, "乙檔限專業投資人", false]);
  assert.deepEqual(rows.map((r) => r.amount), [1000n, 1000n, 1001n]);
  assert.equal(rows.reduce((a, r) => a + r.amount, 0n), 3001n);
  assert.deepEqual(rows.map((r) => r.to), ["繼承人", "託管", "託管"]);
});

test("應繼分份數：配偶＋兩名子女 → [1,1,1]；9,000 股各 3,000 股（不是 3000／2999／3001）", () => {
  const none = { spouse: false, descendants: 0, parents: 0, siblings: 0, grandparents: 0 };
  const w = statutoryWeights({ ...none, spouse: true, descendants: 2 });
  assert.deepEqual(w, [1, 1, 1]);
  assert.deepEqual(previewSplit(9000n, HEIRS, w, [true, true, false]).map((r) => r.amount), [3000n, 3000n, 3000n]);
  assert.deepEqual(previewSplit(9000n, HEIRS, BPSX, [true, true, false]).map((r) => r.amount), [3000n, 2999n, 3001n]);
  assert.deepEqual(statutoryWeights({ ...none, spouse: true, siblings: 2 }), [2, 1, 1]);
  assert.deepEqual(statutoryWeights({ ...none, spouse: true, grandparents: 3 }), [6, 1, 1, 1]);
  assert.deepEqual(statutoryWeights(none), []);
});

test("過戶預覽：份數 0 的人拿 0，餘數給最後一位份數不是 0 的人；全部 0 不合法", () => {
  assert.deepEqual(previewSplit(10001n, HEIRS, [1, 1, 0], [true, true, true]).map((r) => r.amount), [5000n, 5001n, 0n]);
  assert.throws(() => previewSplit(10n, HEIRS, [0, 0, 0], [true, true, true]));
  assert.throws(() => partitionClaimHash(HEIRS, [1, 1], WALLETS));
});

test("應繼分萬分比：配偶＋兩名子女 → 各三分之一，加總 10000", () => {
  const b = statutoryBps({ spouse: true, descendants: 2, parents: 0, siblings: 0, grandparents: 0 });
  assert.deepEqual(b, [3334, 3333, 3333]);
});

test("CosmWasm 錨點的 kind 改成小寫（和合約 enum 一致）", async () => {
  const st = memoryStatusList();
  const r = await verifyPresentation(pkg().Death, { trusted, status: st.check, expectSubjectDid: D });
  assert.equal(toAnchor(r).kind, "death");
  const h = await verifyPresentation(pkg().Heirship, { trusted, status: st.check, expectSubjectDid: D });
  assert.throws(() => toAnchor(h));
});
