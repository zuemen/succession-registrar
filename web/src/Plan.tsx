import { useCallback, useEffect, useState } from "react";
import { createWalletClient, custom, defineChain, http, type Abi } from "viem";
import { rpc } from "./data";
import { TxLink } from "./TxLink";
import { KycGate } from "./MeId";
import { call, didHint, fmt18, fmtMec, nftIdOf, shortId, type EstateData } from "./estateLib";
import { ERC20_ABI, ERC721_ABI, VAULT_ABI } from "./estateAbi";
import { useEstateData } from "./Estate";
import { ME_WALLET, connectWallet, makeBurner, useWallets, walletError, type Detected } from "./wallet";

// 生前設定頁（W-D）：體驗者用「自己的錢包」在整份遺產金庫建立遺產計畫、存入示範資產、查看計畫、在世時撤回。
// 交易全部由體驗者的錢包自己簽、自己送（MetaMask：eth_sendTransaction；一次性測試錢包：瀏覽器本機簽、經 /api/evm 送原始交易，
// 代理只放行收件合約是金庫或體驗用示範資產的交易）。gas 用的 MEC 與示範資產由「領示範資產」（/api/try/faucet）一次給：
// 100 dUSD＋1 枚 dART（tokenId＝你的位址）＋0.0005 MEC。setupPlan 的代幣是「自己簽一次」的示範股 TRY-HEIR（已綁同一個過戶模組）。

const ME = defineChain({ id: 400, name: "ME Testnet EVM", nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 }, rpcUrls: { default: { http: ["/api/evm"] } } });
const DEPOSIT_DUSD = 50n * 10n ** 18n;
const DEPOSIT_MEC = 10n ** 12n; // 0.0001 MEC（ME 轉帳最小單位 1e10 wei 的倍數）
const GAS: Record<string, bigint> = { setupPlan: 400_000n, approve: 90_000n, depositERC20: 260_000n, depositNFT: 240_000n, depositMEC: 140_000n, withdraw: 220_000n };

type Tx = { step: string; hash: string; block?: number; ok?: boolean };
type Mine = {
  block: number; mec: bigint; dusd: bigint; nftMine: boolean; nftMinted: boolean;
  planId: bigint; plan?: { status: number; caseId: bigint; mec: bigint; dusd: bigint; nfts: Array<{ token: string; id: bigint }>; hints: string[]; locked: boolean };
};

async function readMine(d: EstateData, addr: string): Promise<Mine> {
  const t = d.try;
  const block = Number(await rpc("eth_blockNumber", []));
  const id = nftIdOf(addr);
  const [mecHex, dusd, owner, planId] = await Promise.all([
    rpc("eth_getBalance", [addr, "latest"]),
    call<bigint>(rpc, t.dusd, ERC20_ABI, "balanceOf", [addr]),
    call<string>(rpc, t.dart, ERC721_ABI, "ownerOf", [id]),
    call<bigint>(rpc, d.vault, VAULT_ABI, "planOf", [addr, t.token]),
  ]);
  const out: Mine = { block, mec: BigInt(mecHex), dusd, nftMine: owner.toLowerCase() === addr.toLowerCase(), nftMinted: !/^0x0+$/.test(owner), planId };
  if (planId > 0n) {
    const [info, assets, dusdIn, locked] = await Promise.all([
      call<any[]>(rpc, d.vault, VAULT_ABI, "planInfo", [planId]),
      call<any[]>(rpc, d.vault, VAULT_ABI, "planAssets", [planId]),
      call<bigint>(rpc, d.vault, VAULT_ABI, "erc20Of", [planId, t.dusd]),
      call<boolean>(rpc, d.vault, VAULT_ABI, "isLocked", [planId]),
    ]);
    out.plan = { status: Number(info[3]), caseId: BigInt(info[4]), mec: BigInt(info[6]), dusd: dusdIn, nfts: (assets[1] as any[]).map((x) => ({ token: x.token, id: BigInt(x.id) })), hints: assets[2] as string[], locked };
  }
  return out;
}

async function waitReceipt(hash: string, ms = 120_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await rpc("eth_getTransactionReceipt", [hash]).catch(() => null);
    if (r?.blockNumber) return { block: Number(r.blockNumber), ok: r.status === "0x1" };
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  throw new Error(`等了 ${ms / 1000} 秒還沒上鏈（交易 ${hash}），請稍後按「重讀」。`);
}

export function Plan() {
  const { d, err: loadErr } = useEstateData();
  const wallets = useWallets();
  const [w, setW] = useState<Detected | null>(null);
  const [addr, setAddr] = useState("");
  const [mine, setMine] = useState<Mine | null>(null);
  const [txs, setTxs] = useState<Tx[]>([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [hints, setHints] = useState(["", "", ""]);

  const refresh = useCallback(async () => {
    if (!d || !addr) return;
    try {
      setMine(await readMine(d, addr));
    } catch (e) {
      setErr(`讀鏈失敗：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [d, addr]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function connect(x: Detected) {
    setErr("");
    try {
      const a = await connectWallet(x);
      setW(x);
      setAddr(a);
    } catch (e) {
      setErr(`連錢包失敗：${walletError(e)}`);
    }
  }

  const client = () => {
    if (!w) throw new Error("還沒連錢包");
    if (w.account) return createWalletClient({ account: w.account, chain: ME, transport: http(`${location.origin}/api/evm`, { timeout: 20_000 }) });
    return createWalletClient({ account: addr as `0x${string}`, chain: ME, transport: custom(w.provider) });
  };

  /** 依序送一串交易（每筆等收據再送下一筆：approve 要先上鏈，存入才拉得到） */
  async function run(label: string, steps: Array<{ step: string; address: string; abi: Abi | readonly unknown[]; fn: string; args: unknown[]; value?: bigint }>) {
    if (!d) return;
    setErr("");
    setBusy(label);
    try {
      const wc = client();
      const gasPrice = BigInt(await rpc("eth_gasPrice", []));
      for (const s of steps) {
        const hash = await wc.writeContract({
          address: s.address as `0x${string}`, abi: s.abi as Abi, functionName: s.fn, args: s.args, value: s.value,
          gas: GAS[s.fn], gasPrice, type: "legacy", chain: ME,
        } as any);
        setTxs((t) => [{ step: s.step, hash }, ...t]);
        const r = await waitReceipt(hash);
        setTxs((t) => t.map((x) => (x.hash === hash ? { ...x, ...r } : x)));
        if (!r.ok) throw new Error(`交易失敗（合約拒絕）：${s.step}`);
      }
    } catch (e) {
      setErr(walletError(e));
    } finally {
      setBusy("");
      void refresh();
    }
  }

  async function faucet() {
    setErr("");
    setBusy("faucet");
    try {
      const r = await fetch("/api/try/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: addr, chainId: 400 }), signal: AbortSignal.timeout(90_000) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) throw new Error(j?.error ?? `伺服器回 ${r.status}`);
      setTxs((t) => [...(j.txs as Tx[]).map((x) => ({ ...x, block: x.block ? Number(x.block) : undefined, ok: true })), ...t]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
      void refresh();
    }
  }

  if (loadErr) return <p className="err">{loadErr}</p>;
  if (!d) return <p className="muted">讀取中…</p>;
  const t = d.try;
  const V = d.vault;
  const pid = mine?.planId ?? 0n;
  const plan = mine?.plan;
  const myId = addr ? nftIdOf(addr) : 0n;
  const nftInPlan = !!plan?.nfts.some((x) => x.token.toLowerCase() === t.dart.toLowerCase() && x.id === myId);
  const gasLow = !!mine && mine.mec < 10n ** 11n;
  const active = plan?.status === 1;

  return (
    <section className="try plan" data-testid="plan">
      <h2>生前設定：用你自己的錢包，立一份遺產計畫</h2>
      <p>
        這是 web3 原生的「預立遺囑＋遺產管理」：你用<b>自己的錢包</b>在整份遺產金庫建立計畫，把資產存進去（也可以填繼承人的 ME ID）。
        在世時隨時可以撤回；死亡證明在鏈上錨定之後金庫自動鎖定，之後只能依<b>全體繼承人簽的同一份分割</b>撥出——少一人簽，一樣都不動（看「整份遺產」頁的常駐案件）。
      </p>
      <p className="hint">
        這一頁的交易都是你的錢包自己簽、自己送，真的上 ME 測試網。gas 用的 MEC 和示範資產由本站送你一次（每個位址 1 次）：100 dUSD、1 枚 dART、0.0005 MEC。
        示範資產沒有價值；計畫綁的股票代幣是測試網示範股 {t.symbol}。
      </p>

      <ol className="trysteps">
        <li className={!w ? "now" : "ok"}>
          <h3>1. 連錢包</h3>
          {!w ? (
            <>
              {wallets.length > 0 ? (
                <div className="btns">
                  {wallets.map((x) => (
                    <button key={x.id} className="primary" onClick={() => connect(x)}>用 {x.name}</button>
                  ))}
                </div>
              ) : (
                <p>這個瀏覽器沒有偵測到錢包。可以安裝 <a href="https://metamask.io/download/" target="_blank" rel="noreferrer">MetaMask</a>，或直接用下面的一次性測試錢包。</p>
              )}
              {wallets.some((x) => ME_WALLET.test(x.name)) && <p className="hint">偵測到 Meta Earth Wallet 的注入，但還沒驗證它能送 chain 400 的交易，不保證可用。</p>}
              <p>
                沒有錢包也可以：<button onClick={async () => connect(await makeBurner())}>用一次性測試錢包</button>
                <span className="hint">（瀏覽器當場產生一把拋棄鑰，只在這個分頁的記憶體；交易一樣由這把鑰自己簽、真的上鏈）</span>
              </p>
            </>
          ) : (
            <p>已連上 {w.name}：<code data-testid="plan-addr">{addr}</code>（ME 測試網 EVM，鏈編號 400）</p>
          )}
        </li>

        <li className={w && mine && !mine.nftMinted ? "now" : mine?.nftMinted ? "ok" : ""}>
          <h3>2. 領示範資產（含 gas）</h3>
          {w && mine && (
            <>
              <p data-testid="plan-wallet">
                你的錢包（鏈上讀回，區塊 {mine.block.toLocaleString()}）：<b>{fmtMec(mine.mec)} MEC</b>、<b>{fmt18(mine.dusd)} dUSD</b>、
                dART #{shortId(myId)} {mine.nftMine ? <b>在你的錢包</b> : nftInPlan ? "在你的計畫裡" : mine.nftMinted ? "不在你的錢包" : "還沒領"}
              </p>
              {!mine.nftMinted ? (
                <button className="primary" onClick={faucet} disabled={!!busy}>{busy === "faucet" ? "伺服器鑄造中（約 10～30 秒）…" : "領示範資產"}</button>
              ) : (
                <p className="hint">這個位址已經領過了（每個位址 1 次，由鏈上的 NFT 編號保證）。</p>
              )}
              {gasLow && mine.nftMinted && <p className="warn">你的 MEC 不夠付 gas 了；換一個錢包位址再領一次。</p>}
            </>
          )}
        </li>

        <li className={mine?.nftMinted && pid === 0n ? "now" : pid > 0n ? "ok" : ""}>
          <h3>3. 建立遺產計畫（setupPlan）</h3>
          {mine && pid === 0n && mine.nftMinted && (
            <>
              <p className="hint">
                用 ME ID 指定繼承人（選填，最多 3 位）：填號碼就好，<b>不用填錢包位址</b>。上鏈的是雜湊（和正式身分註冊表同一個算法 sha256("did:me:號碼")），號碼本身不上鏈。
                分配時撥給<b>該 ME ID 當下綁定的錢包</b>（經辦依註冊表的收股錢包登打受領錢包，之後要那個錢包本人簽同意）；繼承人中途換了子帳戶也不會丟。
                資格不足的那一份先託管，由該 ME ID 當時綁定的錢包本人領回。正式的法定繼承人仍以繼承系統表為準，這裡是你的指定與提示。
              </p>
              <div className="hints">
                {hints.map((h, i) => (
                  <input key={i} aria-label={`繼承人 ${i + 1} 的 ME ID（選填）`} placeholder={`繼承人 ${i + 1} ME ID（選填）`} value={h} inputMode="numeric"
                    onChange={(e) => setHints((x) => x.map((y, j) => (j === i ? e.target.value.replace(/\D/g, "").slice(0, 16) : y)))} />
                ))}
              </div>
              <button className="primary" disabled={!!busy || gasLow}
                onClick={() => run("setup", [{ step: "建立遺產計畫 setupPlan", address: V, abi: VAULT_ABI, fn: "setupPlan", args: [t.token, hints.filter((x) => x.trim()).map(didHint)] }])}>
                {busy === "setup" ? "等錢包與上鏈…" : "用我的錢包建立計畫"}
              </button>
            </>
          )}
          {pid > 0n && <p>計畫編號 <b data-testid="plan-id">{pid.toString()}</b>（設定者＝你的錢包，代幣 {t.symbol}）</p>}
        </li>

        <li className={pid > 0n && active ? "now" : ""}>
          <h3>4. 存入資產</h3>
          {pid > 0n && active && mine && (
            <div className="btns">
              <button disabled={!!busy || mine.dusd < DEPOSIT_DUSD}
                onClick={() => run("dusd", [
                  { step: "授權金庫拉 50 dUSD（approve）", address: t.dusd, abi: ERC20_ABI, fn: "approve", args: [V, DEPOSIT_DUSD] },
                  { step: "存入 50 dUSD（depositERC20）", address: V, abi: VAULT_ABI, fn: "depositERC20", args: [pid, t.dusd, DEPOSIT_DUSD] },
                ])}>{busy === "dusd" ? "處理中…" : "存入 50 dUSD（2 筆）"}</button>
              <button disabled={!!busy || !mine.nftMine}
                onClick={() => run("nft", [
                  { step: `授權金庫拉 dART #${shortId(myId)}（approve）`, address: t.dart, abi: ERC721_ABI, fn: "approve", args: [V, myId] },
                  { step: `存入 dART #${shortId(myId)}（depositNFT）`, address: V, abi: VAULT_ABI, fn: "depositNFT", args: [pid, t.dart, myId] },
                ])}>{busy === "nft" ? "處理中…" : "存入 dART NFT（2 筆）"}</button>
              <button disabled={!!busy || mine.mec < DEPOSIT_MEC * 3n}
                onClick={() => run("mec", [{ step: "存入 0.0001 MEC（depositMEC）", address: V, abi: VAULT_ABI, fn: "depositMEC", args: [pid], value: DEPOSIT_MEC }])}>
                {busy === "mec" ? "處理中…" : "存入 0.0001 MEC"}
              </button>
            </div>
          )}
        </li>

        <li className={plan ? "ok" : ""}>
          <h3>5. 我的計畫（鏈上讀回）</h3>
          {plan && (
            <div data-testid="plan-view">
              <table className="assets">
                <tbody>
                  <tr><td>狀態</td><td><b>{plan.status === 1 ? "有效" : plan.status === 2 ? "已分割撥付" : plan.status === 3 ? "已退回" : plan.status}</b>｜{plan.locked ? <b className="warn">已鎖定</b> : <b className="sure">未鎖定（在世，可撤回）</b>}</td></tr>
                  <tr><td>MEC</td><td className="num" data-testid="plan-mec">{fmtMec(plan.mec)} MEC</td></tr>
                  <tr><td>dUSD</td><td className="num" data-testid="plan-dusd">{fmt18(plan.dusd)} dUSD</td></tr>
                  <tr><td>NFT</td><td className="num" data-testid="plan-nft">{plan.nfts.length ? plan.nfts.map((x) => `dART #${shortId(x.id)}`).join("、") : "無"}</td></tr>
                  <tr><td>繼承人提示</td><td>{plan.hints.length ? `${plan.hints.length} 位（只存雜湊）` : "沒填"}</td></tr>
                </tbody>
              </table>
              <button onClick={refresh} disabled={!!busy}>重讀</button>
            </div>
          )}
        </li>

        <li className={plan && active && (plan.dusd > 0n || plan.mec > 0n || plan.nfts.length) ? "now" : ""}>
          <h3>6. 在世時撤回（withdraw）</h3>
          {plan && active && (
            <>
              <div className="btns">
                <button disabled={!!busy || plan.dusd === 0n} onClick={() => run("w-dusd", [{ step: `撤回 ${fmt18(plan.dusd)} dUSD`, address: V, abi: VAULT_ABI, fn: "withdraw", args: [pid, 1, t.dusd, plan.dusd] }])}>
                  {busy === "w-dusd" ? "處理中…" : "撤回 dUSD"}
                </button>
                <button disabled={!!busy || !nftInPlan} onClick={() => run("w-nft", [{ step: `撤回 dART #${shortId(myId)}`, address: V, abi: VAULT_ABI, fn: "withdraw", args: [pid, 2, t.dart, myId] }])}>
                  {busy === "w-nft" ? "處理中…" : "撤回 NFT"}
                </button>
                <button disabled={!!busy || plan.mec === 0n} onClick={() => run("w-mec", [{ step: `撤回 ${fmtMec(plan.mec)} MEC`, address: V, abi: VAULT_ABI, fn: "withdraw", args: [pid, 0, "0x0000000000000000000000000000000000000000", plan.mec] }])}>
                  {busy === "w-mec" ? "處理中…" : "撤回 MEC"}
                </button>
              </div>
              <p className="hint">只有設定者本人、而且金庫未鎖定時能撤回；鎖定之後（死亡證明有效或案件進行中）連持有本人私鑰的人也撤不走。</p>
            </>
          )}
        </li>
      </ol>

      {txs.length > 0 && (
        <div className="card">
          <h3>這次送出的交易</h3>
          <ul className="txlist" data-testid="plan-txs">
            {txs.map((x) => (
              <li key={x.hash}>
                <span>{x.ok === false ? "✕ " : x.block ? "✓ " : "… "}{x.step}</span>
                <TxLink h={x.hash} full />
                {x.block ? <span className="hint">區塊 {x.block.toLocaleString()}</span> : <span className="hint">等上鏈…</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <KycGate />
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}
