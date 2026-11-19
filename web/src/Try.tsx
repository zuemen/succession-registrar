import { useEffect, useRef, useState } from "react";
import { balanceOf } from "./data";
import { TxLink } from "./TxLink";
import { connectWallet, useWallets, type Detected } from "./wallet";
import { WalletChoice } from "./WalletChoice";

// 圍爐 Hearthround「自己簽一次（真交易）」：評審用自己的瀏覽器錢包簽一份分割同意（EIP-712，鏈下簽），
// 伺服器中繼代送交易（/api/try/*，見 server/try.js），股份真的撥到評審的錢包。評審不需要有 MEC。

type Tx = { step: string; hash: string; block?: string };
type Formal = { checked: boolean; found?: boolean; didHash?: string; kycLevel?: number; active?: boolean; registry?: string };
type Started = { caseId: string; address: string; token: string; symbol: string; consentCount: number; heirs: number; typedData: any; txs: Tx[]; resumed: boolean; formal?: Formal };
type Signed = { caseId: string; address: string; status: number; consentCount: number; heirs: number; shares: string; txs: Tx[]; already: boolean; formal?: Formal };
type Stats = { signatures: number; addresses: number; toBlock: string; source: string; selfTest?: { signatures: number; addresses: number; listed: number } };
export type Info = { dailyLimit: number; usedToday: number; open: boolean; closed?: "pool" | "daily" | "balance" | null; counter: string; poolLeft: number | null; poolSize: number; poolLow: boolean | null };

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

const short = (h: string) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : "");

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
  const [info, setInfo] = useState<Info | null | "fail">(null);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    api<Stats & { ok: boolean }>("stats", undefined, 30_000).then(setStats, () => setStats("fail"));
    api<Info & { ok: boolean }>("info", undefined, 30_000).then(setInfo, () => setInfo("fail"));
  }, [sg, st]);
  // 11/18：伺服器說關閉（open:false，含出資餘額不足）也算額滿，開案鈕停用並說明原因
  const soldOut = !!info && info !== "fail" && (info.open === false || info.poolLeft === 0 || info.usedToday >= info.dailyLimit);

  const busy = phase === "starting" || phase === "signing";
  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    timer.current = window.setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(timer.current);
  }, [busy]);


  async function connect(d: Detected) {
    setErr("");
    setMsg("");
    try {
      const a = await connectWallet(d);
      setW(d);
      setAddr(a);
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
    <section className="try" id="try-sign" data-testid="try-sign">
      <ol className="quickpath" aria-label="三步">
        <li><span className="n">1</span>連錢包</li>
        <li><span className="n">2</span>開案</li>
        <li><span className="n">3</span>簽名</li>
        <li className="sure">3,000 股進你的錢包</li>
      </ol>

      <div className="tryline" role="status">
        <p>
          不花錢、只簽一個名，簽完拿到 3,000 股示範股份。外部錢包真簽{" "}
          {stats === null && "讀取中"}
          {stats === "fail" && "目前讀不到"}
          {stats && stats !== "fail" && <><b data-testid="ext-signatures">{stats.signatures}</b> 次／<b>{stats.addresses}</b> 個位址</>}
          （已排除本站自測）。
        </p>
        <PoolLine info={info} />
      </div>
      <details className="fine">
        <summary>這次體驗的細節（誰付 gas、身分、計數方式、技術）</summary>
        <p>你簽的是 EIP-712 結構化資料（鏈下簽名），錢包不會送交易；網路是 ME 測試網 EVM（鏈編號 400）。ME 錢包擴充走另一條路：ME 鏈原生 CosmWasm 的 heir-consent 合約，是另一件迷你案件。</p>
        <p>交易由伺服器的拋棄式測試帳號代送，所以你不需要有 MEC。你的身分是示範身分註冊表裡的模擬 ME ID（KYC 2，模擬），股票是測試網上的示範股，沒有價值。每個位址限體驗 1 次。</p>
        {stats && stats !== "fail" && (
          <p>
            外部錢包真簽 {stats.signatures} 次／{stats.addresses} 個不同位址
            {stats.selfTest && <>（已排除本站自測 {stats.selfTest.addresses} 個位址、自測真簽 {stats.selfTest.signatures} 次；自測清單共 {stats.selfTest.listed} 個位址，見 /self-test-addresses.json）</>}
            ，鏈上讀回：{stats.source}，到區塊 {Number(stats.toBlock).toLocaleString()}。
          </p>
        )}
        <p>有真的 ME ID？頁面最下面的「用你的 ME ID 參加」會從 ME 鏈上讀你的驗證等級與綁定錢包。</p>
      </details>

      <ol className="trysteps">
        <li className={phase === "pick" ? "now" : "ok"}>
          <h3>連錢包</h3>
          {phase === "pick" ? (
            <WalletChoice wallets={wallets} onConnect={connect} burnerLabel="用一次性測試錢包體驗" kycNote />
          ) : (
            <p>
              已連上 {w?.name}：<code>{addr}</code>（ME 測試網 EVM，鏈編號 400）
            </p>
          )}
        </li>

        <li className={phase === "connected" || phase === "starting" ? "now" : st ? "ok" : ""}>
          <h3>開一件案件，等你簽</h3>
          {(phase === "connected" || phase === "starting") && (
            <button className="primary" onClick={start} disabled={busy || soldOut}>
              {phase === "starting" ? `處理中…（${elapsed} 秒）` : soldOut ? "體驗名額已用完" : "開案（伺服器代送交易）"}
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
          <h3>用你的錢包簽「同意分割」</h3>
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
          <h3>鏈上結果</h3>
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
              <p className="next-meid" data-testid="next-meid">
                <b>下一步</b>：你剛才的身分是示範註冊表裡的模擬 ME ID。有 ME ID 嗎？<a href="#try/meid">輸入號碼，看網站從 ME 鏈讀回你的驗證等級 →</a>
              </p>
              {w?.kind !== "burner" && st && (
                <button onClick={watch}>把代幣 {st.symbol} 加到錢包</button>
              )}
              <p className="hint">
                ME 測試網目前沒有公開的區塊瀏覽器；上面每筆交易雜湊都連到本站的「交易查詢」頁（從鏈上讀收據與事件），也可以用任何 ME 測試網 EVM 節點的 eth_getTransactionReceipt 查，
                持股可以對代幣合約 {st ? <code>{st.token}</code> : null} 呼叫 balanceOf(你的位址) 查。
              </p>
            </>
          )}
        </li>
      </ol>

      {msg && <p className="livebar ok" role="status"><span className="dot" aria-hidden />{msg}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}

/** 體驗名額：事先備好的案件還剩幾件（鏈上逐件讀 caseStatus）＋ 24 小時內已用（鏈上事件數） */
export function PoolLine({ info }: { info: Info | null | "fail" }) {
  if (info === null) return <p className="muted" data-testid="pool-line">正在讀體驗名額…</p>;
  if (info === "fail") return <p className="warn" data-testid="pool-line">體驗名額：目前讀不到，按「開案」時伺服器會再檢查。</p>;
  const left = info.poolLeft;
  const out = info.open === false || left === 0 || info.usedToday >= info.dailyLimit;
  const why = info.closed === "balance" ? "（伺服器出資帳戶的測試幣不足，作者補充後會自動恢復）" : info.closed === "daily" ? "（24 小時額度已滿，明天自動恢復）" : info.closed === "pool" ? "（事先備好的體驗案件都用掉了，作者補充後會恢復）" : "";
  return (
    <p data-testid="pool-line" className={`v${out ? " warn" : ""}`}>
      {left === null && !out ? "體驗名額：剩餘件數讀不到" : out ? <b>體驗名額暫時用完{why}</b> : <>體驗名額還剩 <b data-testid="pool-left">{left}</b> 件</>}
      <span className="hint">（共 {info.poolSize} 件，24 小時內已用 {info.usedToday}／{info.dailyLimit}；{info.counter === "chain" ? "以鏈上事件數計，跨伺服器執行個體有效" : "鏈上讀不到，暫用伺服器記憶體計數"}{left !== null && left < 10 && left > 0 ? "；名額快用完，我們會再補案件" : ""}）</span>
    </p>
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
          <TxLink h={t.hash} full />
          {t.block ? <span className="hint">區塊 {Number(t.block).toLocaleString()}</span> : null}
        </li>
      ))}
    </ul>
  );
}
