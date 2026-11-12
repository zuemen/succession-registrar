import { useEffect, useRef, useState } from "react";
import { balanceOf } from "./data";

// 圍爐 Hearthround「自己簽一次（真交易）」：評審用自己的瀏覽器錢包簽一份分割同意（EIP-712，鏈下簽），
// 伺服器中繼代送交易（/api/try/*，見 server/try.js），股份真的撥到評審的錢包。評審不需要有 MEC。

type Eip1193 = { request: (a: { method: string; params?: unknown[] | object }) => Promise<any>; on?: (e: string, f: (...a: any[]) => void) => void };
type Detected = { id: string; name: string; icon?: string; provider: Eip1193; kind: "6963" | "injected" | "burner" };
type Tx = { step: string; hash: string; block?: string };
type Formal = { checked: boolean; found?: boolean; didHash?: string; kycLevel?: number; active?: boolean; registry?: string };
type Started = { caseId: string; address: string; token: string; symbol: string; consentCount: number; heirs: number; typedData: any; txs: Tx[]; resumed: boolean; formal?: Formal };
type Signed = { caseId: string; address: string; status: number; consentCount: number; heirs: number; shares: string; txs: Tx[]; already: boolean; formal?: Formal };
type Stats = { signatures: number; addresses: number; toBlock: string; source: string };

const CHAIN_HEX = "0x190";
const ME_WALLET = /meta\s*earth/i;

async function api<T>(path: string, body?: unknown, ms = 150_000): Promise<T> {
  const r = await fetch(`/api/try/${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(ms),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.ok) {
    const e = new Error(j?.error ?? `伺服器回 ${r.status}`) as Error & { code?: string; extra?: any };
    e.code = j?.code;
    e.extra = j;
    throw e;
  }
  return j as T;
}

/** 一次性測試錢包：瀏覽器當場產生拋棄鑰，只存在這個分頁的記憶體，關掉就沒了 */
async function makeBurner(): Promise<Detected> {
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
  return { id: "burner", name: "一次性測試錢包（只在這個分頁的記憶體）", provider, kind: "burner" };
}

const short = (h: string) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : "");

function useWallets() {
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

export function Try() {
  const wallets = useWallets();
  const [w, setW] = useState<Detected | null>(null);
  const [addr, setAddr] = useState("");
  const [phase, setPhase] = useState<"pick" | "connected" | "starting" | "ready" | "signing" | "done">("pick");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [st, setSt] = useState<Started | null>(null);
  const [sg, setSg] = useState<Signed | null>(null);
  const [chainShares, setChainShares] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null | "fail">(null);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    api<Stats & { ok: boolean }>("stats", undefined, 30_000).then(setStats, () => setStats("fail"));
  }, [sg]);

  const busy = phase === "starting" || phase === "signing";
  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    timer.current = window.setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(timer.current);
  }, [busy]);

  const meWallet = wallets.find((x) => ME_WALLET.test(x.name));

  async function connect(d: Detected) {
    setErr("");
    setMsg("");
    try {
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
      setW(d);
      setAddr(accs[0]);
      setPhase("connected");
    } catch (e: any) {
      setErr(e?.code === 4001 ? "你在錢包裡按了拒絕。" : `連錢包失敗：${e?.message ?? e}`);
    }
  }

  async function start() {
    setErr("");
    setPhase("starting");
    setMsg("伺服器正在 ME 測試網上開案、送件、代送前兩位繼承人的簽章（約 7 筆交易，通常 20～60 秒）…");
    try {
      const r = await api<Started>("start", { address: addr, chainId: 400 });
      setSt(r);
      setPhase("ready");
      setMsg("");
    } catch (e: any) {
      setPhase("connected");
      setErr(e.message);
      if (e.code === "ALREADY_DONE" && e.extra?.result) {
        setSg({ caseId: e.extra.caseId, address: addr, status: e.extra.result.status, consentCount: e.extra.result.consentCount, heirs: e.extra.result.heirs, shares: String(e.extra.result.shares), txs: [], already: true });
        setPhase("done");
        readBack(addr);
      }
    }
  }

  async function sign() {
    if (!w || !st) return;
    setErr("");
    try {
      const sig: string = await w.provider.request({ method: "eth_signTypedData_v4", params: [addr, JSON.stringify(st.typedData)] });
      setPhase("signing");
      setMsg("簽好了。伺服器正在代送你的簽章，接著覆核分割（2 筆交易，通常 10～30 秒）…");
      const r = await api<Signed>("sign", { caseId: st.caseId, signature: sig });
      setSg(r);
      setPhase("done");
      setMsg("");
      readBack(r.address);
    } catch (e: any) {
      setPhase("ready");
      setErr(e?.code === 4001 ? "你在錢包裡按了拒絕，還沒簽。" : e.message ?? String(e));
    }
  }

  async function readBack(a: string) {
    const token = st?.token ?? (await api<any>("info", undefined, 20_000).then((x) => x.token).catch(() => ""));
    if (!token) return;
    balanceOf(token, a).then(setChainShares, () => setChainShares("讀不到"));
  }

  async function watch() {
    if (!w || !st) return;
    try {
      await w.provider.request({ method: "wallet_watchAsset", params: { type: "ERC20", options: { address: st.token, symbol: st.symbol, decimals: 0 } } as any });
    } catch (e: any) {
      setErr(`加入代幣失敗：${e?.message ?? e}`);
    }
  }

  return (
    <section className="try">
      <h2>自己簽一次（真交易）</h2>
      <p>
        用你自己的瀏覽器錢包，當一件遺產案的<b>第 3 位繼承人</b>，簽下「同意分割」。前兩位繼承人已經簽好，你簽完，
        股務代理（覆核）就在 ME 測試網上真的把 9,000 股按三人各 1/3 撥出去——<b>3,000 股會進到你的錢包</b>，你可以在鏈上查到。
      </p>
      <p className="hint">
        你只做「鏈下簽名」（EIP-712，不花錢、不送交易），交易由伺服器的拋棄式測試帳號代送，所以你不需要有 MEC。
        你的身分是示範身分註冊表裡的模擬 ME ID（KYC 2，模擬），股票是測試網上的示範股，沒有價值。每個位址限體驗 1 次。
      </p>

      <div className="card trystats" role="status">
        {stats === null && <p className="muted">正在從鏈上數「外部錢包真簽」次數…</p>}
        {stats === "fail" && <p className="warn">外部錢包真簽次數：目前讀不到鏈，不顯示數字。</p>}
        {stats && stats !== "fail" && (
          <p>
            外部錢包真簽 <b>{stats.signatures}</b> 次／<b>{stats.addresses}</b> 個不同位址
            <span className="hint">（鏈上讀回：{stats.source}，到區塊 {Number(stats.toBlock).toLocaleString()}）</span>
          </p>
        )}
      </div>

      <ol className="trysteps">
        <li className={phase === "pick" ? "now" : "ok"}>
          <h3>1. 連錢包</h3>
          {phase === "pick" ? (
            <>
              {wallets.length > 0 ? (
                <div className="btns">
                  {wallets.map((d) => (
                    <button key={d.id} className="primary" onClick={() => connect(d)}>
                      用 {d.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p>
                  這個瀏覽器沒有偵測到錢包。請先安裝 <a href="https://metamask.io/download/" target="_blank" rel="noreferrer">MetaMask</a>（Chrome、Firefox、Edge 擴充功能，或手機 MetaMask App 內建瀏覽器），裝好後重新整理這頁。
                </p>
              )}
              <p className="hint">
                目前請用 MetaMask：連上後會請你加入「ME 測試網 EVM（鏈編號 400）」，網路設定由本站的唯讀代理提供。
                {meWallet
                  ? " 偵測到 Meta Earth Wallet 的瀏覽器注入，但我們還沒驗證它能不能切到鏈 400、簽 EIP-712，不保證可用。"
                  : " Meta Earth Wallet 擴充功能目前查不到它對網頁提供以太坊錢包介面（EIP-1193）的證據，所以不列為支援。"}
              </p>
              <p>
                沒有錢包也可以：<button onClick={async () => connect(await makeBurner())}>用一次性測試錢包體驗</button>
                <span className="hint">（瀏覽器當場產生一把拋棄鑰，只存在這個分頁的記憶體，關掉就沒了；簽名一樣是真的、交易一樣上鏈）</span>
              </p>
            </>
          ) : (
            <p>
              已連上 {w?.name}：<code>{addr}</code>（ME 測試網 EVM，鏈編號 400）
            </p>
          )}
        </li>

        <li className={phase === "connected" || phase === "starting" ? "now" : st ? "ok" : ""}>
          <h3>2. 開一件案件，等你簽</h3>
          {(phase === "connected" || phase === "starting") && (
            <button className="primary" onClick={start} disabled={busy}>
              {phase === "starting" ? `處理中…（${elapsed} 秒）` : "開案（伺服器代送交易）"}
            </button>
          )}
          {st && (
            <>
              <p>
                案號 <b>{st.caseId}</b>{st.resumed ? "（接續你之前開的案件）" : ""}：簽章 <b className="warn">{st.consentCount}/{st.heirs}</b>，就差你。
              </p>
              <Identity f={st.formal} />
              <TxList txs={st.txs} />
            </>
          )}
        </li>

        <li className={phase === "ready" || phase === "signing" ? "now" : sg ? "ok" : ""}>
          <h3>3. 用你的錢包簽「同意分割」</h3>
          {st && !sg && (
            <>
              <p className="hint">
                錢包會跳出要你簽的內容：案號 {st.caseId}、股票代幣 {short(st.token)}、你的繼承人 ME ID 雜湊、分割案雜湊、提案序號 1。這只是簽名，不會扣任何錢。
              </p>
              <button className="primary" onClick={sign} disabled={busy}>
                {phase === "signing" ? `處理中…（${elapsed} 秒）` : "用錢包簽名並送出"}
              </button>
            </>
          )}
        </li>

        <li className={sg ? "ok now" : ""}>
          <h3>4. 鏈上結果</h3>
          {sg && (
            <>
              <p>
                {sg.already ? "這個位址先前已經體驗過：" : "完成："}簽章 <b className="sure">{sg.consentCount}/{sg.heirs}</b>，案件狀態
                <b className="sure">{sg.status === 4 ? "已分割" : sg.status}</b>，你的錢包 <code>{sg.address}</code> 收到 <b className="sure">{Number(sg.shares).toLocaleString()} 股</b>。
              </p>
              <p>
                鏈上讀回（剛剛從 ME 測試網查你的持股）：<b>{chainShares === null ? "讀取中…" : chainShares === "讀不到" ? "讀不到" : `${Number(chainShares).toLocaleString()} 股`}</b>
              </p>
              <Identity f={sg.formal ?? st?.formal} />
              <TxList txs={sg.txs} />
              {w?.kind !== "burner" && st && (
                <button onClick={watch}>把代幣 {st.symbol} 加到錢包</button>
              )}
              <p className="hint">
                ME 測試網目前沒有公開的區塊瀏覽器；交易雜湊可以用任何 ME 測試網 EVM 節點的 eth_getTransactionReceipt 查，
                持股可以對代幣合約 {st ? <code>{st.token}</code> : null} 呼叫 balanceOf(你的位址) 查。
              </p>
            </>
          )}
        </li>
      </ol>

      {msg && <p className="livebar ok" role="status">{msg}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}

function Identity({ f }: { f?: Formal }) {
  if (!f) return null;
  if (!f.checked) return <p className="hint">正式身分註冊表：這次沒查到（讀鏈失敗）。</p>;
  if (!f.found) return <p className="hint">正式身分註冊表查不到這個錢包：未綁 ME ID，以示範身分參與。</p>;
  return (
    <p>
      正式身分註冊表查到你的 ME ID（鏈上只存雜湊 <code>{short(f.didHash ?? "")}</code>），KYC 等級 <b>{f.kycLevel}</b>
      {f.active ? "" : "（狀態不是 ACTIVE）"}。這次體驗仍以示範身分參與。
    </p>
  );
}

function TxList({ txs }: { txs: Tx[] }) {
  if (!txs?.length) return null;
  return (
    <ul className="txlist">
      {txs.map((t) => (
        <li key={t.hash}>
          <span>{t.step}</span>
          <code title={t.hash}>{t.hash}</code>
          {t.block ? <span className="hint">區塊 {Number(t.block).toLocaleString()}</span> : null}
        </li>
      ))}
    </ul>
  );
}
