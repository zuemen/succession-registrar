import { useEffect, useState } from "react";
import type { LocalAccount } from "viem";

// 錢包連線（「自己簽一次」與「生前設定」共用）：EIP-6963 偵測、退回 window.ethereum、切到／加入 ME 測試網 EVM（鏈編號 400）、一次性測試錢包。

export type Eip1193 = { request: (a: { method: string; params?: unknown[] | object }) => Promise<any>; on?: (e: string, f: (...a: any[]) => void) => void };
export type Detected = { id: string; name: string; icon?: string; provider: Eip1193; kind: "6963" | "injected" | "burner"; account?: LocalAccount };

export const CHAIN_HEX = "0x190";
export const ME_WALLET = /meta\s*earth/i;

/** 一次性測試錢包：瀏覽器當場產生拋棄鑰，只存在這個分頁的記憶體，關掉就沒了。account 給「生前設定」自己送交易用（viem 本機簽、經 /api/evm 送出） */
export async function makeBurner(): Promise<Detected> {
  const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
  const acc = privateKeyToAccount(generatePrivateKey());
  const provider: Eip1193 = {
    async request({ method, params }) {
      const p = (params ?? []) as any[];
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [acc.address];
      if (method === "eth_chainId") return CHAIN_HEX;
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      if (method === "eth_signTypedData_v4") {
        const td = typeof p[1] === "string" ? JSON.parse(p[1]) : p[1];
        const { EIP712Domain: _d, ...types } = td.types;
        return acc.signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message });
      }
      throw Object.assign(new Error(`一次性測試錢包不支援 ${method}`), { code: 4200 });
    },
  };
  return { id: "burner", name: "一次性測試錢包（只在這個分頁的記憶體）", provider, kind: "burner", account: acc };
}

export function useWallets() {
  const [list, setList] = useState<Detected[]>([]);
  useEffect(() => {
    const seen = new Map<string, Detected>();
    const push = () => setList([...seen.values()]);
    const on = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (!d?.provider || !d?.info) return;
      seen.set(d.info.uuid ?? d.info.rdns ?? d.info.name, { id: d.info.rdns ?? d.info.uuid, name: d.info.name, icon: d.info.icon, provider: d.provider, kind: "6963" });
      push();
    };
    addEventListener("eip6963:announceProvider", on);
    dispatchEvent(new Event("eip6963:requestProvider"));
    // 沒有 EIP-6963 公告的舊錢包：退回 window.ethereum
    const t = setTimeout(() => {
      const eth = (window as any).ethereum as Eip1193 | undefined;
      if (eth && seen.size === 0) {
        const name = (eth as any).isMetaMask ? "MetaMask（window.ethereum）" : "瀏覽器錢包（window.ethereum）";
        seen.set("injected", { id: "injected", name, provider: eth, kind: "injected" });
        push();
      }
    }, 400);
    return () => {
      removeEventListener("eip6963:announceProvider", on);
      clearTimeout(t);
    };
  }, []);
  return list;
}

/** 要位址、切到鏈 400（沒有就加入，RPC 用本站 /api/evm 代理）。回連上的位址。 */
export async function connectWallet(d: Detected): Promise<string> {
  const accs: string[] = await d.provider.request({ method: "eth_requestAccounts" });
  if (!accs?.length) throw new Error("錢包沒有給位址");
  const cur: string = await d.provider.request({ method: "eth_chainId" });
  if (String(cur).toLowerCase() !== CHAIN_HEX) {
    try {
      await d.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
    } catch (e: any) {
      if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
      await d.provider.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: CHAIN_HEX, chainName: "ME Testnet EVM（Meta Earth 測試網）", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: [`${location.origin}/api/evm`] }],
      });
    }
    const now: string = await d.provider.request({ method: "eth_chainId" });
    if (String(now).toLowerCase() !== CHAIN_HEX) throw new Error("錢包還沒切到 ME 測試網 EVM（鏈編號 400）");
  }
  return accs[0];
}

export const walletError = (e: any) => (e?.code === 4001 || /rejected|denied/i.test(String(e?.message)) ? "你在錢包裡按了拒絕。" : e?.shortMessage ?? e?.message ?? String(e));
