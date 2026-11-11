// 用法：
//   node src/cli.ts did <DID 號碼>   讀測試網（唯讀）
//   node src/cli.ts vc-demo          模擬機構發死亡證明與親屬關係憑證 → 選擇性出示 → 驗證 → 印出要寫進合約的錨點（不送交易）
import { inventoryL1 } from "./me.ts";
import { issue, present, verifyPresentation, toAnchor, makeMockIssuer, memoryStatusList } from "./vc.ts";

const [cmd, arg] = process.argv.slice(2);
if (cmd === "did" && arg) {
  console.log(JSON.stringify(await inventoryL1(arg), null, 2));
} else if (cmd === "vc-demo") {
  const household = makeMockIssuer("模擬戶政事務所（測試）");
  const trusted = [{ did: household.did, kinds: ["Death", "Kinship"] as ("Death" | "Kinship")[] }];
  const st = memoryStatusList();
  const death = issue(household, { kind: "Death", subjectDid: "D-father", visible: { deathAfterNewReserveLaw: false }, hidden: { deathDate: "2026-10-03" }, statusIdx: 1 });
  const kin = issue(household, { kind: "Kinship", subjectDid: "D-son", visible: {}, hidden: { relation: "descendant", relativeOfDid: "D-father", fullName: "（模擬）" }, statusIdx: 2 });
  for (const [name, p, who] of [["死亡證明", present(death, []), "D-father"], ["親屬關係（只揭露關係）", present(kin, ["relation", "relativeOfDid"]), "D-son"]] as const) {
    const r = await verifyPresentation(p, { trusted, status: st.check, expectSubjectDid: who });
    console.log(`\n${name}：${r.ok ? "通過" : "不通過 " + r.reasons.join("、")}`);
    if (r.ok) console.log("發行方要送進合約的錨點：", JSON.stringify(toAnchor(r), null, 2));
  }
} else {
  console.log("用法：node src/cli.ts did <DID 號碼>｜node src/cli.ts vc-demo");
}
