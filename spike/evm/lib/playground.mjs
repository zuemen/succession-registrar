// 圍爐 Hearthround：遊樂場案件 Qn（給本機示範與外部試用，會被結案）。結構同常駐案件 P，差別是第 3 位繼承人的金鑰存進 .secrets。
import { buildStuckCase } from "./case.mjs";
import { MEC, DIVIDEND } from "./shared.mjs";

export const qRoles = (n) => [`q${n}Deceased`, `q${n}Heir1`, `q${n}Heir2`, `q${n}Heir3`];

export async function makePlayground(ctx, n) {
  const { out, save, ensureKeys, fund, A, acct } = ctx;
  const tag = `Q${n}`;
  ensureKeys(["issuerQ", "opQ", "apQ", ...qRoles(n)]);
  if (!out.cases?.[tag]?.consents?.heir2?.tx) {
    await fund("issuerQ", DIVIDEND + MEC / 200n);
    await fund("opQ", MEC / 500n);
    await fund("apQ", MEC / 500n);
  }
  const [d, h1, h2, h3] = qRoles(n);
  const c = await buildStuckCase(ctx, {
    tag,
    label: `遊樂場案件 ${tag}（模擬身分；第 3 位繼承人的測試鑰存 .secrets，可用 finish-playground 結案）`,
    tokenName: `示範遊樂場 ${tag} 公司普通股（測試，模擬身分）`,
    symbol: `DEMO-${tag}`,
    issuer: "issuerQ", op: "opQ", ap: "apQ",
    deceased: A[d], heirs: [A[h1], A[h2], A[h3]],
    signers: [acct[h1], acct[h2]],
  });
  c.playground = true;
  c.heir3KeyRole = h3; // 金鑰在 .secrets/evm-keys-r5.json 的這個欄位（紀錄檔只寫欄位名與位址）
  out.playground ??= [];
  if (!out.playground.includes(tag)) out.playground.push(tag);
  save();
  return c;
}
