// 圍爐 Hearthround W-D「生前設定頁」：體驗者領示範資產（POST /api/try/faucet {address, chainId?}）。
// 伺服器用「自己簽一次」同一把中繼鑰（TRY_RELAY_KEY，不需要新 secret）：
//   1. 鑄 TRY_FAUCET_DUSD（預設 100 dUSD）給 address
//   2. 鑄 1 枚 dART 給 address，tokenId＝uint160(address)——同一位址只能鑄一次（合約 mint 要求 ownerOf[id]==0），
//      所以「每位址 1 次」由鏈上保證，不靠伺服器紀錄
//   3. 轉 0.0005 MEC（5e12 wei，ME 轉帳最小單位 1e10 的倍數）當 gas：setupPlan、approve、存入、撤回自己送
// 示範資產合約（DemoAssets.sol 同一份原始碼）由中繼鑰部署（spike/evm/deploy-try-assets.mjs），minter＝中繼鑰。
// 整份遺產案件用的 dUSD 0x887e…／dART 0x8cf7… 的 minter 是 deployer，沒有第三方鑄造入口，所以另部署一組，不放 deployer 鑰上雲。
// 防濫用沿用 try：每位址 1 次（鏈上）、全站 24 小時上限 TRY_FAUCET_DAILY（預設 100；用量＝體驗用 dART 鑄造事件數，跨執行個體有效，見 try-quota.js）、
//   中繼餘額低於下限就拒絕、只收 chain 400。

import { usedOf } from "./try-quota.js";

export const ESTATE = {
  vault: "0x37cac322c2b83e0fc242413e9b54319420294ae4",
  module: "0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b",
  // setupPlan 用的證券型代幣：「自己簽一次」的 TRY-HEIR（已綁定同一個模組；體驗者不需要持股，案件以「代幣＋本人」為鍵）
  token: "0x39840db28e15f047121b3327ab283887b27e13de",
  dusd: "0x25e476a1bfa8b0fd8531eaafbf2535b36559d017",
  dart: "0x41106c3761d0c84c976bef12214331a892c7bcb7",
  dusdAmount: 100n * 10n ** 18n,
  gasWei: 5n * 10n ** 12n, // 0.0005 MEC（1 MEC＝1e16 wei）
};

export const FAUCET_ABI = [
  { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "v", type: "uint256" }], outputs: [] },
  { type: "function", name: "ownerOf", stateMutability: "view", inputs: [{ name: "", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
];

export const nftIdOf = (addr) => BigInt(addr);
const ZERO = "0x0000000000000000000000000000000000000000";

/**
 * deps：{ pub, relay, send(calls)→sent[], wait(sent), store, dayKey, TryError, getAddress, isAddress, ours[], dailyLimit, minRelay }
 * 和 try.js 共用 broadcast／waitAll（同一把中繼鑰，nonce 依序），呼叫端負責 serial。
 */
export async function faucetTry(d, body) {
  const { TryError } = d;
  if (body.chainId !== undefined && Number(body.chainId) !== 400) throw new TryError(400, "WRONG_CHAIN", "只接受 ME 測試網 EVM（鏈編號 400）。請先把錢包切到這條鏈。");
  if (!d.isAddress(String(body.address ?? ""), { strict: false })) throw new TryError(400, "BAD_ADDRESS", "錢包位址格式不對。");
  const addr = d.getAddress(body.address);
  if (d.ours.map((x) => x.toLowerCase()).includes(addr.toLowerCase())) throw new TryError(400, "BAD_ADDRESS", "這是伺服器自己的位址，不能拿來領。");
  const id = nftIdOf(addr);
  const owner = await d.pub.readContract({ address: ESTATE.dart, abi: FAUCET_ABI, functionName: "ownerOf", args: [id] });
  if (owner.toLowerCase() !== ZERO) {
    throw new TryError(409, "ALREADY_CLAIMED", "每個位址只能領一次示範資產；這個位址已經領過了。", { address: addr, nftId: id.toString() });
  }
  const today = "faucet:" + d.dayKey();
  const { used, mem } = await usedOf({ pub: d.pub, store: d.store, key: today }, "faucet", { dart: ESTATE.dart });
  if (used >= d.dailyLimit) throw new TryError(429, "DAILY_LIMIT", `今日示範資產額度用完（24 小時內 ${d.dailyLimit} 份，以鏈上鑄造紀錄計），稍後再來。`);
  const bal = await d.pub.getBalance({ address: d.relay.address });
  if (bal < d.minRelay + ESTATE.gasWei) throw new TryError(503, "DAILY_LIMIT", "今日額度用完（出資帳戶餘額不足），請稍後再試。");

  const sent = await d.send([
    { kind: "call", address: ESTATE.dusd, abi: FAUCET_ABI, fn: "mint", args: [addr, ESTATE.dusdAmount], gas: 90_000n, step: "鑄 100 dUSD（示範）給你" },
    { kind: "call", address: ESTATE.dart, abi: FAUCET_ABI, fn: "mint", args: [addr, id], gas: 120_000n, step: "鑄 1 枚 dART（示範 NFT）給你" },
    { kind: "value", to: addr, value: ESTATE.gasWei, gas: 21_000n, step: "代付 0.0005 MEC 當 gas" },
  ]);
  await d.store.put(today, mem + 1);
  await d.wait(sent);
  const [dusd, mec] = await Promise.all([
    d.pub.readContract({ address: ESTATE.dusd, abi: FAUCET_ABI, functionName: "balanceOf", args: [addr] }),
    d.pub.getBalance({ address: addr }),
  ]);
  return {
    address: addr,
    vault: ESTATE.vault,
    token: ESTATE.token,
    dusd: ESTATE.dusd,
    dart: ESTATE.dart,
    nftId: id.toString(),
    balances: { dusd: dusd.toString(), mecWei: mec.toString() },
    txs: sent.map((t) => ({ step: t.step, hash: t.hash, block: t.block })),
  };
}
