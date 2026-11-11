// ME Network 唯讀查詢（不簽章、不用私鑰）。端點來源：openmetaearth/meta-earth-js-sdk src/config/define.ts（04 深化 1.1）。
export const TESTNET = { rest: "http://118.175.0.249:1317", rpc: "http://118.175.0.249:26657", chainId: "mechain_400-1" };
export const MAINNET = { rest: "http://118.175.0.247:11317", rpc: "http://118.175.0.247:16657", chainId: "me-chain" };

export type DidInfo = { did: string; address: string; status: string; regionId: string; kycLevel: string; sub_account: string };
export type Coin = { denom: string; amount: string };

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { headers: { "user-agent": "heirscan-engine/0.1" } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

export const didByNumber = async (did: string, rest = TESTNET.rest): Promise<DidInfo> =>
  (await getJson(`${rest}/metaearth/did/didInfo?did=${encodeURIComponent(did)}`)).info;
export const didByAddress = async (addr: string, rest = TESTNET.rest): Promise<DidInfo> =>
  (await getJson(`${rest}/metaearth/did/did?address=${encodeURIComponent(addr)}`)).info;
export const balances = async (addr: string, rest = TESTNET.rest): Promise<Coin[]> =>
  (await getJson(`${rest}/cosmos/bank/v1beta1/balances/${addr}`)).balances;
export const grantsByGranter = async (addr: string, rest = TESTNET.rest): Promise<unknown[]> =>
  (await getJson(`${rest}/cosmos/authz/v1beta1/grants/granter/${addr}`)).grants;

/** 橋轉出事件：send_to_external.sender（tx_index 開著，04 深化 1.3 實測）。 */
export async function bridgeOuts(sender: string, rpc = TESTNET.rpc) {
  const q = encodeURIComponent(`"send_to_external.sender='${sender}'"`);
  const res = await getJson(`${rpc}/tx_search?query=${q}&per_page=100`);
  const out: Array<{ sender: string; receiver: string; amount: string; txhash: string }> = [];
  for (const tx of res.result?.txs ?? []) {
    for (const ev of tx.tx_result?.events ?? []) {
      if (ev.type !== "send_to_external") continue;
      const a = Object.fromEntries(ev.attributes.map((x: { key: string; value: string }) => [x.key, x.value]));
      out.push({ sender: a.sender, receiver: a.receiver, amount: a.amount, txhash: tx.hash });
    }
  }
  return out;
}

/** L1：DID 號碼 → 主位址＋子帳戶 → 餘額與授權。 */
export async function inventoryL1(did: string, rest = TESTNET.rest) {
  const info = await didByNumber(did, rest);
  const addrs = [info.address, info.sub_account].filter(Boolean);
  const rows = [];
  for (const a of addrs) rows.push({ address: a, balances: await balances(a, rest), grants: await grantsByGranter(a, rest) });
  return { info, rows };
}
