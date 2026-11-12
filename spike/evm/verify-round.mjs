// 圍爐 Hearthround：第 5 輪紀錄檔的唯讀複核（不用任何金鑰、不送交易）。
// 用法：timeout 300 node spike/evm/verify-round.mjs out-testnet-evm-v5.json
//      timeout 300 node spike/evm/verify-round.mjs out-testnet-evm-v5-standing.json（常駐案件紀錄檔：收據、位元組碼、P／C／Q1／模組帳實）
//   環境變數：EVM_RPC（預設取紀錄檔的 rpc）、ME_REST（預設取紀錄檔的 meRest）、
//            TAG（位元組碼比對的 git tag，預設 testnet-r5；WORKTREE＝用目前工作目錄的原始碼，只給本機演練用）、
//            VERIFY_OUT（輸出檔，預設 spike/evm/verify-v5.json）。
// 檢查：
//   1. 每筆交易收據成功，寄件位址與紀錄相同（部署交易另核合約位址）。
//   2. S、R 的股數與股利數字（事件＋餘額差）。
//   3. 模組 MEC 餘額＝dividendHeld，且是 1e10 的倍數。
//   4. 鏈上位元組碼與 tag 的本機建置逐位元組相同（immutable 欄位遮掉）。
//   5. 隊員主帳戶 EVM nonce 仍是 0；隊員 DidInfo 中繼成功、事件 kycLevel＝2、與 REST 同高度重查一致。
//   6. 規則 2b 示範：K1 來源 2、K2 自證後來源 3（模擬）。
// 結束碼：0＝全部通過；1＝有失敗。
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, readdirSync, statSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createPublicClient, http, defineChain, decodeEventLog, getAddress } from "viem";
import { didRef } from "../../engine/src/succession.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const file = process.argv[2];
if (!file) {
  console.error("用法：node verify-round.mjs <紀錄檔>");
  process.exit(2);
}
const outPath = existsSync(resolve(file)) ? resolve(file) : resolve(here, file);
const o = JSON.parse(readFileSync(outPath, "utf8"));
const EVM_RPC = process.env.EVM_RPC ?? o.rpc;
const ME_REST = process.env.ME_REST ?? o.meRest;
const TAG = process.env.TAG ?? "testnet-r5";
// 預設輸出檔名跟著紀錄檔：out-testnet-evm-v5.json → verify-v5.json、out-testnet-evm-v5b-standing.json → verify-v5b-standing.json
const baseName = outPath.split(/[\\/]/).pop();
const VERIFY_OUT = resolve(process.env.VERIFY_OUT ?? resolve(here, baseName.startsWith("out-testnet-evm-") ? baseName.replace("out-testnet-evm-", "verify-") : `verify-${baseName}`));
const chain = defineChain({ id: o.chainId, name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } });
const pub = createPublicClient({ chain, transport: http(EVM_RPC, { timeout: 20_000, retryCount: 2 }) });
const J = (x) => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

const checks = [];
const check = (name, ok, detail = {}) => {
  checks.push({ name, ok: !!ok, ...J(detail) });
  console.log(ok ? "PASS" : "FAIL", name, JSON.stringify(J(detail)));
};
const eqAddr = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

// ---------- 0. 用 tag 的原始碼另外建置（git archive → 暫存目錄 → forge build） ----------
function buildArtifacts() {
  const dir = mkdtempSync(join(tmpdir(), "hearthround-verify-"));
  const proj = join(dir, "contracts/succession-evm");
  let ref;
  if (TAG === "WORKTREE") {
    ref = "WORKTREE";
    const src = resolve(ROOT, "contracts/succession-evm");
    const cp = (from, to) => {
      for (const n of readdirSync(from)) {
        if (["out", "cache", "broadcast"].includes(n)) continue;
        const f = join(from, n), t = join(to, n);
        if (statSync(f).isDirectory()) { mkdirSync(t, { recursive: true }); cp(f, t); } else copyFileSync(f, t);
      }
    };
    mkdirSync(proj, { recursive: true });
    cp(src, proj);
  } else {
    ref = execFileSync("git", ["-C", ROOT, "rev-parse", `${TAG}^{commit}`], { encoding: "utf8", timeout: 20_000 }).trim();
    const tar = join(dir, "src.tar");
    execFileSync("git", ["-C", ROOT, "archive", "--format=tar", "-o", tar, TAG, "contracts/succession-evm"], { timeout: 60_000 });
    // 用相對路徑：Git Bash 的 GNU tar 會把「C:」當成遠端主機
    execFileSync("tar", ["-xf", "src.tar"], { cwd: dir, timeout: 60_000 });
  }
  execFileSync("forge", ["build", "--skip", "test", "--skip", "script"], { cwd: proj, timeout: 300_000, stdio: "pipe" });
  const art = (n) => JSON.parse(readFileSync(join(proj, `out/${n}.sol/${n}.json`), "utf8"));
  const res = Object.fromEntries(["CredentialAnchor", "IdentityRegistry", "Compliance", "SecurityToken", "SuccessionModule"].map((n) => [n, art(n)]));
  rmSync(dir, { recursive: true, force: true });
  return { ref, art: res };
}

const { ref: tagCommit, art: ART } = buildArtifacts();
const ABI_ALL = Object.values(ART).flatMap((a) => a.abi.filter((x) => x.type === "event" || x.type === "error"));
const decodeLogs = (logs) =>
  logs.map((l) => {
    try {
      const d = decodeEventLog({ abi: ABI_ALL, data: l.data, topics: l.topics });
      return { address: l.address, event: d.eventName, args: d.args };
    } catch {
      return { address: l.address, event: null };
    }
  });

// ---------- 1. 收據 ----------
const receipts = {};
let txCount = 0, txOk = 0;
for (const s of o.steps.filter((x) => x.tx)) {
  txCount++;
  const r = await pub.getTransactionReceipt({ hash: s.tx });
  receipts[s.step] = r;
  const fromOk = eqAddr(r.from, s.from);
  const addrOk = s.address ? eqAddr(r.contractAddress, s.address) : true;
  const ok = r.status === "success" && fromOk && addrOk && s.ok;
  if (ok) txOk++;
  else check(`收據：${s.step}`, false, { tx: s.tx, status: r.status, from: r.from, expectedFrom: s.from, contractAddress: r.contractAddress });
}
check("每筆交易收據成功、寄件位址與紀錄相同", txOk === txCount && txCount > 0, { tx: txCount, ok: txOk });
const failedSteps = o.steps.filter((s) => !s.ok).length;
check("紀錄檔失敗步數為 0", failedSteps === 0, { steps: o.steps.length, failed: failedSteps, simulated: o.steps.filter((s) => s.simulated).length });

// ---------- 2. 位元組碼 ----------
// 常駐案件紀錄檔（kind＝standing）自帶 contractTypes；主輪紀錄檔用固定對照
const KIND = o.contractTypes ?? Object.fromEntries(Object.keys(o.contracts).map((k) => [k, { anchors: "CredentialAnchor", regMe: "IdentityRegistry", regDemo: "IdentityRegistry", module: "SuccessionModule" }[k] ?? (k.startsWith("comp") ? "Compliance" : "SecurityToken")]));
const mask = (hex, refs) => {
  const b = Buffer.from(hex.replace(/^0x/, ""), "hex");
  for (const list of Object.values(refs ?? {})) for (const { start, length } of list) b.fill(0, start, start + length);
  return b;
};
const bytecode = {};
for (const [k, name] of Object.entries(KIND)) {
  const onchain = await pub.getCode({ address: o.contracts[k] });
  const d = ART[name].deployedBytecode;
  const a = mask(onchain ?? "0x", d.immutableReferences);
  const b = mask(d.object, d.immutableReferences);
  const same = a.length > 0 && a.equals(b);
  const immutables = Object.values(d.immutableReferences ?? {}).flat().length;
  bytecode[k] = { address: o.contracts[k], contract: name, bytes: a.length, sameAsTag: same, immutableSlotsMasked: immutables };
  check(`位元組碼與 ${TAG}（${tagCommit.slice(0, 10)}）相同：${k}`, same, { address: o.contracts[k], bytes: a.length, localBytes: b.length, immutableSlotsMasked: immutables });
}

// ---------- 3. 讀合約狀態 ----------
const call = (k, fn, args = []) => pub.readContract({ address: o.contracts[k], abi: ART[KIND[k]].abi, functionName: fn, args });

// ---------- 3s. 常駐案件紀錄檔（standing-v5）：P 卡在 2/3、對照組 C、遊樂場 Q1 結案、模組帳實 ----------
if (o.kind === "standing") {
  const P = o.cases.P, caseP = BigInt(P.caseId);
  const [status, consentCount, heirs, pool, div, nonce] = await call("module", "caseStatus", [caseP]);
  check("常駐案件 P：狀態 3、簽章 2/3、共有帳 9,000 股、提案序號 1", Number(status) === 3 && Number(consentCount) === 2 && Number(heirs) === 3 && pool === 9000n && Number(nonce) === Number(P.proposalNonce), { caseId: P.caseId, status, consentCount, heirs, pool, dividendWei: div, nonce });
  const balsP = await Promise.all(P.addresses.heirs.map((h) => call("tokenP", "balanceOf", [h])));
  const modP = await call("tokenP", "balanceOf", [o.contracts.module]);
  check("常駐案件 P：三位繼承人 0／0／0 股、模組 9,000 股（0 股移動）", balsP.every((b) => b === 0n) && modP === 9000n, { heirs: balsP, module: modP });
  const C = o.control, rcC = await pub.getTransactionReceipt({ hash: C.tx });
  const cH = await call("tokenC", "balanceOf", [C.heir1]), cD = await call("tokenC", "balanceOf", [C.deceased]);
  const cMod = await call("tokenC", "successionModule");
  check("對照組 C：forcedTransfer 1 筆成功、heirC1 9,000、deceasedC 0、沒有繼承模組", rcC.status === "success" && eqAddr(rcC.from, C.agent) && String(rcC.blockNumber) === String(C.block) && cH === 9000n && cD === 0n && /^0x0{40}$/.test(cMod), { tx: C.tx, block: rcC.blockNumber, gasUsed: rcC.gasUsed, heir1: cH, deceased: cD, successionModule: cMod });
  const F = o.cases.Q1.finish;
  const rcF = await pub.getTransactionReceipt({ hash: F.executeTx });
  const [stQ1] = await call("module", "caseStatus", [BigInt(o.cases.Q1.caseId)]);
  const q1 = await Promise.all(o.cases.Q1.addresses.heirs.map((h) => call("tokenQ1", "balanceOf", [h])));
  const q1Paid = decodeLogs(rcF.logs).filter((e) => e.event === "DividendPaid").map((e) => e.args.amount);
  check("遊樂場 Q1 結案：狀態 4、三人各 3,000 股、DividendPaid 各 100,000,000,000,000 wei", rcF.status === "success" && Number(stQ1) === 4 && q1.every((b) => b === 3000n) && q1Paid.length === 3 && q1Paid.every((a) => a === 100_000_000_000_000n), { tx: F.executeTx, block: rcF.blockNumber, status: stQ1, shares: q1, dividendPaid: q1Paid });
  const modBal = await pub.getBalance({ address: o.contracts.module });
  const held = await call("module", "dividendHeld");
  check("模組 MEC 餘額＝dividendHeld 且為 1e10 倍數", modBal === held && held % 10n ** 10n === 0n, { moduleNativeWei: modBal, dividendHeldWei: held });
  const failedS = checks.filter((c) => !c.ok);
  const resultS = {
    file: outPath.split(/[\\/]/).pop(), verifiedAt: new Date().toISOString(), rpc: EVM_RPC, tag: TAG, tagCommit,
    pass: failedS.length === 0,
    counts: { checks: checks.length, failed: failedS.length, tx: txCount, steps: o.steps.length, simulated: o.steps.filter((s) => s.simulated).length },
    bytecode, checks,
  };
  writeFileSync(VERIFY_OUT, JSON.stringify(J(resultS), null, 2) + "\n");
  console.log(resultS.pass ? `全部通過（${checks.length} 項）` : `失敗 ${failedS.length} 項`, "→", VERIFY_OUT);
  process.exit(resultS.pass ? 0 : 1);
}

const S = o.summary, sum = { R: {}, S: {} };
const EXP_S_PAID = 166_660_000_000_000n, EXP_S_ESC = 166_680_000_000_000n, EXP_R = 75_000_000_000_000n;

// S 案
const stepS = o.steps.find((s) => /^S 覆核分割/.test(s.step));
const evS = decodeLogs(receipts[stepS.step].logs);
const paidS = evS.filter((e) => e.event === "DividendPaid").map((e) => ({ wallet: e.args.wallet, amount: e.args.amount }));
const escS = evS.filter((e) => e.event === "Escrowed").map((e) => ({ heirDid: e.args.heirDid, amount: e.args.amount, dividend: e.args.dividend }));
const claimS = o.steps.find((s) => /^S 次子用自己的錢包領回/.test(s.step));
const relS = decodeLogs(receipts[claimS.step].logs).filter((e) => e.event === "EscrowReleased").map((e) => ({ wallet: e.args.wallet, amount: e.args.amount, dividend: e.args.dividend }));
const sHolders = S.S.holders;
for (const w of ["spouse", "child1", "child2"]) {
  const shares = await call("tokenS", "balanceOf", [sHolders[w].address]);
  check(`S ${w} 持有 3,000 股（鏈上）`, shares === 3000n, { shares });
}
for (const w of ["spouse", "child1"]) {
  const addr = sHolders[w].address;
  const before = BigInt(o.nativeBeforePartitionS[addr]), after = BigInt(o.nativeAfterPartitionS[addr]);
  let delta = after - before, source = "紀錄檔分割前後快照";
  try {
    const blk = BigInt(receipts[stepS.step].blockNumber);
    const b0 = await pub.getBalance({ address: addr, blockNumber: blk - 1n });
    const b1 = await pub.getBalance({ address: addr, blockNumber: blk });
    delta = b1 - b0;
    source = `鏈上 ${blk - 1n}→${blk} 歷史餘額`;
  } catch {}
  const ev = paidS.find((p) => eqAddr(p.wallet, addr));
  check(`S ${w} 分割前後 MEC 餘額差 166,660,000,000,000 wei`, delta === EXP_S_PAID && ev?.amount === EXP_S_PAID, { delta, dividendPaidEvent: ev?.amount, source });
  sum.S[w] = { shares: "3000", deltaWei: delta, dividendPaidEvent: ev?.amount, source };
}
check("S 次子託管股利 166,680,000,000,000 wei（Escrowed 事件）", escS.length === 1 && escS[0].dividend === EXP_S_ESC && escS[0].amount === 3000n, { escrowed: escS });
check("S 次子 EscrowReleased 166,680,000,000,000 wei＋3,000 股", relS.length === 1 && relS[0].dividend === EXP_S_ESC && relS[0].amount === 3000n && eqAddr(relS[0].wallet, sHolders.child2.address), { released: relS });
sum.S.child2 = { escrowed: escS[0], released: relS[0] };
const modS = await call("tokenS", "balanceOf", [o.contracts.module]);
check("S 結束後模組持有 S 股 0", modS === 0n, { moduleSharesS: modS });

// R 案
const stepR = o.steps.find((s) => /^R 覆核分割/.test(s.step));
const evR = decodeLogs(receipts[stepR.step].logs);
const memberDid = o.memberSlot.did;
const rHeirs = Object.keys(S.R.holders);
for (const d of rHeirs) {
  const h = S.R.holders[d];
  const rel = o.relay[d];
  const isMember = d === memberDid;
  const label = isMember ? "隊員 ME ID" : d;
  const esc = await call("module", "escrowed", [S.R.caseId, didRef(`did:me:${d}`)]);
  const escD = await call("module", "escrowedDividend", [S.R.caseId, didRef(`did:me:${d}`)]);
  const w = rel.planWallet;
  const shares = /^0x0{40}$/.test(w) ? 0n : await call("tokenR", "balanceOf", [w]);
  const paid = evR.find((e) => e.event === "DividendPaid" && eqAddr(e.args.wallet, w));
  const direct = rel.walletSource === 1 || rel.walletSource === 2;
  if (direct && rel.kycLevel >= 2) {
    const before = BigInt(o.nativeBeforePartitionR[w]), after = BigInt(o.nativeAfterPartitionR[w]);
    let delta = after - before, source = "紀錄檔分割前後快照";
    try {
      const blk = BigInt(receipts[stepR.step].blockNumber);
      delta = (await pub.getBalance({ address: w, blockNumber: blk })) - (await pub.getBalance({ address: w, blockNumber: blk - 1n }));
      source = `鏈上 ${blk - 1n}→${blk} 歷史餘額`;
    } catch {}
    check(`R ${label} 直接撥付 2,500 股＋餘額差 75,000,000,000,000 wei`, shares === 2500n && delta === EXP_R && paid?.args.amount === EXP_R && esc === 0n && escD === 0n, { shares, delta, dividendPaidEvent: paid?.args.amount, source });
    sum.R[label] = { mode: "直接撥付", shares, deltaWei: delta, source };
  } else {
    check(`R ${label} 託管 2,500 股＋75,000,000,000,000 wei`, shares === 0n && esc === 2500n && escD === EXP_R && !paid, { shares, escrowedShares: esc, escrowedDividendWei: escD });
    sum.R[label] = { mode: "託管", escrowedShares: esc, escrowedDividendWei: escD };
  }
}
const mKind = o.memberSlot.kind;
const memberRel = o.relay[memberDid];
check(`隊員那一格判斷與鏈上一致（${mKind}）`, (mKind === "甲" && memberRel.mainKeyType === 2 && sum.R["隊員 ME ID"]?.mode === "直接撥付") || (mKind !== "甲" && sum.R["隊員 ME ID"]?.mode === "託管"), { kind: mKind, mainKeyType: memberRel.mainKeyType, authPubKeyType: memberRel.authPubKeyType || null, meHeight: memberRel.meHeight, authHeight: memberRel.authHeight });

// ---------- 4. 模組 MEC＝dividendHeld ----------
const modBal = await pub.getBalance({ address: o.contracts.module });
const held = await call("module", "dividendHeld");
check("模組 MEC 餘額＝dividendHeld 且為 1e10 倍數", modBal === held && held % 10n ** 10n === 0n, { moduleNativeWei: modBal, dividendHeldWei: held });

// ---------- 5. 隊員：nonce、中繼事件、REST 同高度重查 ----------
const nonce = await pub.getTransactionCount({ address: memberRel.mainAccount });
check("隊員主帳戶 EVM nonce 仍為 0（沒有用它送交易）", nonce === 0, { nonce });
const relRc = await pub.getTransactionReceipt({ hash: memberRel.tx });
const relEv = decodeLogs(relRc.logs).find((e) => e.event === "MeDidInfoRelayed");
check("隊員 DidInfo 中繼成功、事件 kycLevel＝2", relRc.status === "success" && relEv?.args.kycLevel === 2 && BigInt(relEv?.args.meHeight) === BigInt(memberRel.meHeight), { tx: memberRel.tx, block: relRc.blockNumber, kycLevel: relEv?.args.kycLevel, meHeight: relEv?.args.meHeight, mainKeyType: relEv?.args.mainKeyType, walletSource: relEv?.args.walletSource });
let rest = null;
try {
  const r = await fetch(`${ME_REST}/metaearth/did/didInfo?did=${encodeURIComponent(memberDid)}`, { headers: { "user-agent": "heirscan-engine/0.1", "x-cosmos-block-height": String(memberRel.meHeight) }, signal: AbortSignal.timeout(20_000) });
  const h = Number(r.headers.get("grpc-metadata-x-cosmos-block-height") ?? r.headers.get("x-cosmos-block-height"));
  const info = (await r.json()).info;
  rest = { height: h, kycLevel: info.kycLevel, status: info.status, hasSub: !!info.sub_account, sameAddress: info.address === memberRel.mainAccountMe };
} catch (e) {
  rest = { error: String(e.message).slice(0, 120) };
}
check("REST 同高度重查與中繼一致", rest && rest.height === Number(memberRel.meHeight) && rest.kycLevel === "KYC_LEVEL_TWO" && rest.status === "DID_STATUS_ACTIVE" && rest.sameAddress && rest.hasSub === !/^0x0{40}$/.test(memberRel.subAccount), rest);

// ---------- 6. 規則 2b 示範（模擬） ----------
const [w1, s1] = await call("regDemo", "walletOf", [didRef(o.dids2b.k1)]);
const [w2, s2] = await call("regDemo", "walletOf", [didRef(o.dids2b.k2)]);
const v1 = await call("regDemo", "isVerified", [w1]);
const k2tx = o.steps.find((s) => /^2b K2 自己送/.test(s.step));
check("2b K1 來源 2、isVerified（模擬身分）", Number(s1) === 2 && eqAddr(w1, o.rule2b.k1.address) && v1, { wallet: w1, source: s1, isVerified: v1 });
check("2b K2 自證後來源 3，交易寄件人是 K2（模擬身分）", Number(s2) === 3 && eqAddr(w2, o.rule2b.k2.address) && eqAddr(receipts[k2tx.step]?.from, o.rule2b.k2.address), { wallet: w2, source: s2, tx: k2tx?.tx });
check("2b 陌生人替 K2 自證被擋（eth_call 模擬）", o.steps.some((s) => /^2b 陌生位址替 K2/.test(s.step) && s.simulated && s.reverted === "NotMainAccount"), {});

// ---------- 7. 第 5b 輪（補 P1-1）：受理後改派股務代理的攻擊、撤件兩段式小案 X ----------
if (o.cancelX) {
  const sim = (re, want) => o.steps.find((s) => re.test(s.step) && s.simulated && s.ok && s.reverted === want);
  const swapS = [[/^S 攻擊：改派後的新覆核想分割/, "NotApprover"], [/^S 攻擊：改派後的新經辦想提自己的分割案/, "NotOperator"], [/^S 攻擊：改派後的新經辦想提出撤件/, "NotOperator"], [/^S 攻擊：改派後的新覆核想撤件/, "NotApprover"], [/^X 攻擊：改派後的新覆核想核准撤件/, "NotApprover"]];
  const found = swapS.map(([re, w]) => sim(re, w));
  check("P1-1 受理後改派的新經辦／新覆核 5 個動作都被擋（NotOperator／NotApprover，eth_call 模擬）", found.every(Boolean), { steps: found.map((x) => x && { step: x.step, by: x.by, reverted: x.reverted }) });
  // 現在再用 eth_call 重模擬一次（不送交易）：改派後的新人對 S、X 動手仍被擋
  const resim = async (from, fn, args) => {
    try {
      await pub.simulateContract({ account: from, address: o.contracts.module, abi: ART.SuccessionModule.abi, functionName: fn, args });
      return "沒有被擋";
    } catch (e) {
      const rev = e.walk?.((x) => x?.data?.errorName);
      return rev?.data?.errorName ?? String(e.shortMessage ?? e.message).slice(0, 80);
    }
  };
  const nowS = BigInt(S.S.caseId), nowX = BigInt(o.cancelX.caseId), { newOperator: nOp, newApprover: nAp } = o.registrarSwapS;
  const live = {
    "新覆核 executePartition(S)": [await resim(nAp, "executePartition", [nowS, "0x" + "0".repeat(64)]), "NotApprover"],
    "新經辦 proposePartition(S)": [await resim(nOp, "proposePartition", [nowS, [1, 1, 1]]), "NotOperator"],
    "新經辦 requestCancel(S)": [await resim(nOp, "requestCancel", [nowS]), "NotOperator"],
    "新覆核 cancelCase(X)": [await resim(nAp, "cancelCase", [nowX]), "NotApprover"],
  };
  check("P1-1 現在重模擬：改派後的新經辦／新覆核對 S、X 動手仍被擋（eth_call，不送交易）", Object.values(live).every(([a, w]) => a === w), { live });
  // 鏈上：S 案綁定的仍是原經辦與覆核，而代幣目前的股務代理已是新人；S 照樣由原覆核分割完成
  const cs = await call("module", "getCase", [BigInt(S.S.caseId)]);
  const reg = await call("module", "registrarOf", [o.contracts.tokenS]);
  const swapTx = o.steps.find((s) => /^S 丁公司受理後改派股務代理/.test(s.step));
  check("P1-1 S 案綁定受理當時的經辦／覆核；代幣股務代理已改派；S 仍由原覆核分割完成（狀態 4）", eqAddr(cs.operator, o.registrarSwapS.caseOperator) && eqAddr(cs.approver, o.registrarSwapS.caseApprover) && eqAddr(reg[0], o.registrarSwapS.newOperator) && eqAddr(reg[1], o.registrarSwapS.newApprover) && Number(cs.status) === 4 && receipts[swapTx?.step]?.status === "success", { caseOperator: cs.operator, caseApprover: cs.approver, registrarNow: reg, swapTx: swapTx?.tx, status: cs.status });
  const cx = o.cancelX, caseX = BigInt(cx.caseId);
  const req = o.steps.find((s) => /^X 經辦提出撤件申請/.test(s.step));
  const can = o.steps.find((s) => /^X 受理當時的覆核核准撤件/.test(s.step));
  const evReq = decodeLogs(receipts[req.step].logs).find((e) => e.event === "CancelRequested");
  const evCan = decodeLogs(receipts[can.step].logs).find((e) => e.event === "CaseCancelled");
  const [stX] = await call("module", "caseStatus", [caseX]);
  const gx = await call("module", "getCase", [caseX]);
  const frozen = await call("tokenX", "isFrozen", [gx.deceased]);
  const pre = [[/^X 覆核不能自己撤件/, "CancelNotRequested"], [/^X 經辦不能自己核准撤件/, "NotApprover"], [/^X 覆核不能代經辦提出撤件/, "NotOperator"]].map(([re, w]) => sim(re, w));
  check("P1-1 撤件兩段式：經辦申請前覆核撤不了、經辦自己核准不了、覆核不能代提（模擬）", pre.every(Boolean), { steps: pre.map((x) => x && { step: x.step, reverted: x.reverted }) });
  check("P1-1 撤件兩段式：經辦申請後案件仍是已受理、仍凍結；原覆核核准後狀態 5、解凍", cx.afterRequest.status === 1 && cx.afterRequest.deceasedFrozen === true && eqAddr(receipts[req.step].from, req.from) && evReq && evCan && eqAddr(evCan.args.by, can.from) && Number(stX) === 5 && frozen === false, { caseId: cx.caseId, requestTx: req.tx, cancelTx: can.tx, afterRequest: cx.afterRequest, statusNow: stX, frozenNow: frozen });
}

// ---------- 輸出 ----------
const failed = checks.filter((c) => !c.ok);
const result = {
  file: outPath.split(/[\\/]/).pop(),
  verifiedAt: new Date().toISOString(),
  rpc: EVM_RPC,
  tag: TAG,
  tagCommit,
  pass: failed.length === 0,
  counts: { checks: checks.length, failed: failed.length, tx: txCount, steps: o.steps.length, simulated: o.steps.filter((s) => s.simulated).length },
  bytecode,
  numbers: J({ S: sum.S, R: sum.R, moduleNativeWei: modBal, dividendHeldWei: held, memberMainNonce: nonce, rest }),
  checks,
};
writeFileSync(VERIFY_OUT, JSON.stringify(result, null, 2) + "\n");
console.log(result.pass ? `全部通過（${checks.length} 項）` : `失敗 ${failed.length} 項`, "→", VERIFY_OUT);
process.exit(result.pass ? 0 : 1);
