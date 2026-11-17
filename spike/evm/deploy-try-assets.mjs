// W-D「生前設定頁」用的體驗示範資產：用「自己簽一次」的中繼鑰（TRY_RELAY_KEY）部署一組新的 DemoERC20／DemoERC721，
// 讓 Vercel 體驗 API 的「領示範資產」端點能直接鑄造給體驗者，不需要新增任何 secret。
// 為什麼不用整份遺產案件用的 dUSD 0x887e…／dART 0x8cf7…：兩者的 minter 是 deployer（immutable），沒有第三方鑄造入口；
//   要沿用就得把 deployer 私鑰放上 Vercel（新增 secret、而且是權限最大的那把），不划算。合約原始碼完全相同（DemoAssets.sol），不改合約。
// 用法：node deploy-try-assets.mjs（金鑰從 ../../web/.dev.vars 讀，不印出；結果寫 out-testnet-try-assets.json）
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const OUT = resolve(here, "out-testnet-try-assets.json");
const vars = readFileSync(resolve(ROOT, "web/.dev.vars"), "utf8");
const key = vars.match(/^TRY_RELAY_KEY=(0x[0-9a-fA-F]{64})\s*$/m)?.[1];
if (!key) throw new Error("web/.dev.vars 沒有 TRY_RELAY_KEY");
const relay = privateKeyToAccount(key);
const rpc = process.env.EVM_RPC ?? "http://118.175.0.249:8545";
const chain = defineChain({ id: 400, name: "ME testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const transport = http(rpc, { timeout: 20_000, retryCount: 1 });
const pub = createPublicClient({ chain, transport });
const wal = createWalletClient({ account: relay, chain, transport });
const art = (n) => JSON.parse(readFileSync(resolve(ROOT, `contracts/succession-evm/out/DemoAssets.sol/${n}.json`), "utf8"));

const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { note: "W-D 體驗示範資產（minter＝體驗中繼鑰）。不是真資產。不含金鑰。", chainId: 400, minter: relay.address, steps: [] };
if (out.minter.toLowerCase() !== relay.address.toLowerCase()) throw new Error("中繼鑰和既有紀錄的 minter 不同");
const gasPrice = await pub.getGasPrice();
for (const [tag, name, args] of [
  ["dusd", "DemoERC20", ["Hearthround Try USD (demo)", "dUSD"]],
  ["dart", "DemoERC721", ["Hearthround Try Art (demo)", "dART"]],
]) {
  if (out[tag]) {
    console.log(tag, "已部署", out[tag]);
    continue;
  }
  const a = art(name);
  const hash = await wal.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args, type: "legacy", gas: 1_500_000n, gasPrice });
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000, pollingInterval: 2_000 });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`${tag} 部署失敗 ${hash}`);
  out[tag] = r.contractAddress.toLowerCase();
  out.steps.push({ step: `deploy ${tag}（${name}）`, tx: hash, block: Number(r.blockNumber), at: new Date().toISOString() });
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(tag, out[tag], hash);
}
