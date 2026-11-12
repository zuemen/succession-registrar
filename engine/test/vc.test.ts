import { test } from "node:test";
import assert from "node:assert/strict";
import { issue, present, verifyPresentation, toAnchor, makeMockIssuer, memoryStatusList, vcHash } from "../src/vc.ts";

const household = makeMockIssuer("模擬戶政事務所（測試）");
const stranger = makeMockIssuer("不在信任清單的機構");
const trusted = [{ did: household.did, kinds: ["Death", "Kinship"] as const }].map((t) => ({ ...t, kinds: [...t.kinds] }));
const OWNER = "1700000000001"; // 測試用號碼（不用真人 ME ID）
const SON = "D-son";

function deathVc(statusIdx = 1) {
  return issue(household, {
    kind: "Death",
    subjectDid: OWNER,
    visible: { deathAfterNewReserveLaw: false },
    hidden: { deathDate: "2026-10-03", place: "台中市", certNo: "TEST-0001" },
    statusIdx,
  });
}

test("死亡證明：驗證通過，錨點只有雜湊與代碼、沒有日期", async () => {
  const st = memoryStatusList();
  const r = await verifyPresentation(present(deathVc(), []), { trusted, status: st.check, expectSubjectDid: OWNER });
  assert.equal(r.ok, true, r.reasons.join());
  const a = toAnchor(r);
  assert.equal(a.claim_code, "pre_new_reserve_law");
  assert.equal(a.subject_did, OWNER);
  assert.match(a.vc_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(a).includes("2026-10-03"));
});

test("親屬關係：只揭露關係，姓名與生日不送出", async () => {
  const vc = issue(household, {
    kind: "Kinship",
    subjectDid: SON,
    visible: {},
    hidden: { relation: "descendant", relativeOfDid: OWNER, fullName: "測試長子", ["birth" + "Date"]: "（模擬）" },
    statusIdx: 2,
  });
  const p = present(vc, ["relation", "relativeOfDid"]);
  const r = await verifyPresentation(p, { trusted, status: memoryStatusList().check, expectSubjectDid: SON });
  assert.equal(r.ok, true, r.reasons.join());
  assert.equal(r.claims!.relation, "descendant");
  assert.equal("fullName" in r.claims!, false);
  assert.equal("birthDate" in r.claims!, false);
  assert.equal(vcHash(p), vcHash(vc)); // 不同出示對到同一個鏈上雜湊
  // 少了必揭露欄位 → 不通過
  const r2 = await verifyPresentation(present(vc, ["relation"]), { trusted, status: memoryStatusList().check, expectSubjectDid: SON });
  assert.equal(r2.ok, false);
});

test("不在信任清單的發行方 → 不通過", async () => {
  const vc = issue(stranger, { kind: "Death", subjectDid: OWNER, visible: { deathAfterNewReserveLaw: false }, hidden: {}, statusIdx: 1 });
  const r = await verifyPresentation(vc, { trusted, status: memoryStatusList().check, expectSubjectDid: OWNER });
  assert.equal(r.ok, false);
});

test("竄改內容 → 簽章不符", async () => {
  const [jwt, ...rest] = deathVc().split("~");
  const [h, p, s] = jwt.split(".");
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  payload.sub = "someone-else";
  const forged = [`${h}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s}`, ...rest].join("~");
  const r = await verifyPresentation(forged, { trusted, status: memoryStatusList().check, expectSubjectDid: OWNER });
  assert.equal(r.ok, false);
});

test("撤銷後不通過；撤銷狀態查不到也不通過（fail-closed）", async () => {
  const st = memoryStatusList();
  st.revoke(household.did, 7);
  assert.equal((await verifyPresentation(deathVc(7), { trusted, status: st.check, expectSubjectDid: OWNER })).ok, false);
  const r = await verifyPresentation(deathVc(8), { trusted, status: () => { throw new Error("網路斷線"); }, expectSubjectDid: OWNER });
  assert.equal(r.ok, false);
});

test("偽造揭露欄位（不是發行方簽過的）→ 不通過", async () => {
  const fake = Buffer.from(JSON.stringify(["salt", "relation", "spouse"])).toString("base64url");
  const r = await verifyPresentation(`${deathVc().split("~")[0]}~${fake}~`, { trusted, status: memoryStatusList().check, expectSubjectDid: OWNER });
  assert.equal(r.ok, false);
});

test("high-S 簽章（同一張憑證的第二個合法簽章）→ 不通過；錨點雜湊不含簽章", async () => {
  const N = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
  const vc = deathVc(11);
  const [jwt, ...rest] = vc.split("~");
  const [h, p, s] = jwt.split(".");
  const sig = Buffer.from(s, "base64url");
  const hs = N - BigInt("0x" + sig.subarray(32).toString("hex"));
  const flipped = Buffer.concat([sig.subarray(0, 32), Buffer.from(hs.toString(16).padStart(64, "0"), "hex")]).toString("base64url");
  const malleated = [`${h}.${p}.${flipped}`, ...rest].join("~");
  assert.equal(vcHash(malleated), vcHash(vc));
  const r = await verifyPresentation(malleated, { trusted, status: memoryStatusList().check, expectSubjectDid: OWNER });
  assert.equal(r.ok, false);
});

test("沒有撤銷狀態索引 → 不放行；主體不是出示者 → 不通過", async () => {
  const vc = issue(household, { kind: "Death", subjectDid: OWNER, visible: { deathAfterNewReserveLaw: false }, hidden: {}, statusIdx: 1.5 });
  assert.equal((await verifyPresentation(vc, { trusted, status: memoryStatusList().check, expectSubjectDid: OWNER })).ok, false);
  assert.equal((await verifyPresentation(deathVc(12), { trusted, status: memoryStatusList().check, expectSubjectDid: "someone" })).ok, false);
});
