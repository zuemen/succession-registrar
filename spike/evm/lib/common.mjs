// 圍爐 Hearthround 第 5 輪常駐案件（standing-v5、make-playground、finish-playground）共用：連線、金鑰、紀錄檔、送交易與模擬。
// 只連 ME 測試網 EVM（chain id 400）或本機 anvil 演練；只用 heirscan/.secrets 的拋棄式測試鑰；只印位址與 tx，不印私鑰。
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, defineChain, BaseError, ContractFunctionRevertedError } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { MEC } from "./shared.mjs";
export * from "./shared.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const EVM_DIR = resolve(here, "..");
export const ROOT = resolve(EVM_DIR, "../..");
export const ART = resolve(ROOT, "contracts/succession-evm/out");
export const ZERO = "0x" + "0".repeat(40);
export const ZERO32 = "0x" + "0".repeat(64);
export const J = (x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v));
export const STANDING_FILE = "out-testnet-evm-v5-standing.json";
const RECEIPT_TIMEOUT = 120_000;

/** 建置產物：預設 out/<名>.sol/<名>.json；同檔多合約（例如 DemoAssets.sol 裡的 DemoERC20）就在 out/ 底下找 <名>.json */
export const art = (name) => {
  let f = resolve(ART, `${name}.sol/${name}.json`);
  if (!existsSync(f)) {
    const dir = readdirSync(ART).find((d) => existsSync(resolve(ART, d, `${name}.json`)));
    if (dir) f = resolve(ART, dir, `${name}.json`);
  }
  return JSON.parse(readFileSync(f, "utf8"));
};
export const ABI = Object.fromEntries(["CredentialAnchor", "IdentityRegistry", "Compliance", "SecurityToken", "SuccessionModule"].map((n) => [n, art(n).abi]));

/**
 * 建立執行環境。opts：outFile（紀錄檔名，相對 spike/evm）、local（anvil 演練）、rpc。
 * 紀錄檔可續跑：同名步驟成功過就跳過。
 */
export function setup({ outFile = process.env.OUT ?? STANDING_FILE, local = !!process.env.LOCAL_ANVIL, rpc = process.env.EVM_RPC ?? "http://118.175.0.249:8545" } = {}) {
  const chain = defineChain({ id: Number(process.env.CHAIN_ID ?? 400), name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
  const OUT = resolve(EVM_DIR, outFile);
  const out = existsSync(OUT)
    ? JSON.parse(readFileSync(OUT, "utf8"))
    : { round: process.env.ROUND ?? 5, kind: "standing", local, chainId: chain.id, rpc, steps: [], contracts: {}, contractTypes: {} };
  const save = () => writeFileSync(OUT, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  const done = (name) => out.steps.find((s) => s.step === name && s.ok);
  const log = (step, ok, extra = {}) => {
    out.steps.push({ step, ok, at: new Date().toISOString(), ...extra });
    save();
    console.log(ok ? "OK  " : "FAIL", step, J(extra));
  };

  // ---------- 金鑰（拋棄式；.secrets 不進版控） ----------
  const K0 = resolve(ROOT, ".secrets/evm-keys.json");
  const K5 = resolve(ROOT, ".secrets/evm-keys-r5.json");
  const keys0 = JSON.parse(readFileSync(K0, "utf8"));
  const keys5 = JSON.parse(readFileSync(K5, "utf8"));
  const acct = {};
  const A = {};
  const loadAll = () => {
    for (const [r, k] of Object.entries({ ...keys0, ...keys5 })) {
      acct[r] = privateKeyToAccount(k.privateKey);
      A[r] = acct[r].address;
    }
  };
  loadAll();
  /** 新角色：沒有就產生並存進 evm-keys-r5.json（只印位址） */
  const ensureKeys = (roles) => {
    const fresh = roles.filter((r) => !keys5[r] && !keys0[r]);
    if (!fresh.length) return;
    for (const r of fresh) {
      const pk = generatePrivateKey();
      keys5[r] = { address: privateKeyToAccount(pk).address, privateKey: pk };
    }
    writeFileSync(K5, JSON.stringify(keys5, null, 2) + "\n");
    loadAll();
    console.log("已產生拋棄式測試鑰（存 .secrets/evm-keys-r5.json，不印私鑰）：", fresh.map((r) => `${r}=${A[r]}`).join("、"));
  };

  const transport = http(rpc, { timeout: 20_000, retryCount: 2 });
  const pub = createPublicClient({ chain, transport });
  const wal = (role) => createWalletClient({ account: acct[role], chain, transport });
  const waitR = (hash) => pub.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT });
  const addr = (key) => out.contracts[key];
  const typeOf = (key) => out.contractTypes[key];

  async function deploy(role, name, args, key) {
    if (out.contracts[key]) return out.contracts[key];
    const a = art(name);
    const hash = await wal(role).deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
    const r = await waitR(hash);
    if (r.status !== "success") throw new Error(`部署失敗 ${name}`);
    out.contracts[key] = r.contractAddress;
    out.contractTypes[key] = name;
    log(`deploy ${key}`, true, { tx: hash, from: A[role], contract: name, address: r.contractAddress, gasUsed: r.gasUsed, block: r.blockNumber });
    return r.contractAddress;
  }

  async function send(role, contract, fn, args, name, value) {
    const d = done(name);
    if (d) return d;
    let hash;
    for (let i = 0; ; i++) {
      try {
        hash = await wal(role).writeContract({ address: addr(contract), abi: ABI[typeOf(contract)], functionName: fn, args, ...(value ? { value } : {}) });
        break;
      } catch (e) {
        if (i >= 3 || !/invalid nonce|sequence/i.test(String(e?.details ?? e?.message))) throw e;
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    const r = await waitR(hash);
    log(name, r.status === "success", { tx: hash, from: A[role], to: addr(contract), fn, gasUsed: r.gasUsed, block: r.blockNumber, ...(value ? { value } : {}) });
    if (r.status !== "success") throw new Error(`交易失敗 ${name}`);
    return { tx: hash, block: r.blockNumber, gasUsed: r.gasUsed, receipt: r };
  }

  async function fund(role, need) {
    const bal = await pub.getBalance({ address: A[role] });
    if (bal >= need) return;
    const value = ((need - bal) / 10n ** 10n + 1n) * 10n ** 10n + MEC / 1000n; // 1e10 的倍數
    const hash = await wal("deployer").sendTransaction({ to: A[role], value });
    const rc = await waitR(hash);
    log(`fund ${role} ${new Date().toISOString()}`, rc.status === "success", { tx: hash, from: A.deployer, to: A[role], value, block: rc.blockNumber });
    if (rc.status !== "success") throw new Error(`fund ${role} 失敗`);
  }

  /** eth_call 模擬，回 { errorName, args }（不送交易） */
  async function simulate(from, contract, fn, args) {
    try {
      await pub.simulateContract({ account: from, address: addr(contract), abi: ABI[typeOf(contract)], functionName: fn, args });
      return { errorName: null };
    } catch (e) {
      const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
      return { errorName: rev?.data?.errorName ?? rev?.reason ?? String(e.shortMessage ?? e.message).slice(0, 160), args: rev?.data?.args };
    }
  }

  async function expectRevert(from, contract, fn, args, name, want, wantArgs) {
    if (done(name)) return done(name);
    const r = await simulate(from, contract, fn, args);
    const ok = r.errorName === want && (!wantArgs || J(r.args) === J(wantArgs));
    log(name, ok, { simulated: true, by: from, fn, reverted: r.errorName, args: r.args, expected: want });
    if (!ok) throw new Error(`${name}：預期 ${want}，實際 ${r.errorName}`);
    return r;
  }

  const read = (contract, fn, args = []) => pub.readContract({ address: addr(contract), abi: ABI[typeOf(contract)], functionName: fn, args });

  return { chain, out, save, done, log, acct, A, ensureKeys, pub, wal, waitR, deploy, send, fund, simulate, expectRevert, read, addr, local, rpc, OUT };
}
