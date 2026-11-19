import { useEffect, useState } from "react";
import { encodeFunctionData } from "viem";
import { TxLink } from "./TxLink";
import { connectWallet, useWallets, walletError, type Detected } from "./wallet";

// M1「用你的 ME ID 參加」與 M2「ME ID 參與計數」（伺服器見 server/try-meid.js）。
// 輸入 ME ID 號碼 → 伺服器讀 ME 鏈上 DidInfo＋主帳戶 auth 帳戶（同一高度）→ 必要時中繼寫進正式身分註冊表 → 顯示等級與收股錢包來源；
// 有 EVM 錢包（子帳戶或 Keccak 主帳戶）就用那個錢包參加一件「真 ME ID 案件」（以正式註冊表判資格）。號碼只在這個分頁與伺服器之間傳，不寫進頁面。

type MeInfo = {
  kycLevel: number; kycRaw: string; status: string; active: boolean; subAccount: string; subAccountMe: string; mainAccount: string; mainAccountMe: string;
  mainKeyType: number; authPubKeyType: string; meHeight: number; authHeight: number; sameHeight: boolean;
};
type OnChain = { kycLevel: number; active: boolean; meHeight: number; wallet: string; walletSource: number; verified: boolean; mainAccount: string };
type MeidRes = { did: string; didHash: string; me: MeInfo; registry: string; onchain: OnChain; walletLabel: string; next: "evm" | "prove" | "none"; write: { needed: boolean; tx?: string; block?: string; skipped?: string; note?: string } };
type Tx = { step: string; hash: string; block?: string };
type CaseStart = { caseId: string; address: string; token: string; symbol: string; typedData: any; txs: Tx[]; resumed: boolean };
type CaseDone = { caseId: string; status: number; wallet: string; shares: string; escrowed: string; verified: boolean; txs: Tx[]; already: boolean };
export type MeidStats = { meIds: number; viaSite: number; relays: number; realCasesDone: number; realCasesTotal: number; realCasesLeft?: number; toBlock: string; source: string };

const ZERO = "0x" + "0".repeat(40);
const KEY = ["主帳戶公鑰還沒上鏈（沒送過交易）", "Cosmos 型 secp256k1", "Keccak 型 ethsecp256k1"];
const SRC = ["沒有可驗證的錢包", "子帳戶（sub_account）", "主帳戶（Keccak 型）", "主帳戶（本人自證）"];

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

/** M2：從正式註冊表事件數「不同的真 ME ID」；讀不到就說讀不到 */
export function MeIdCount({ refresh = 0 }: { refresh?: number }) {
  const [s, setS] = useState<MeidStats | null | "fail">(null);
  useEffect(() => {
    api<MeidStats>("meid-stats", undefined, 30_000).then(setS, () => setS("fail"));
  }, [refresh]);
  return (
    <div className="card trystats" role="status">
      {s === null && <p className="muted">正在從鏈上數 ME ID 參與數…</p>}
      {s === "fail" && <p className="warn">ME ID 參與計數：目前讀不到鏈，不顯示數字。</p>}
      {s && s !== "fail" && (
        <p>
          已有 <b>{s.meIds}</b> 個 ME 鏈上的真 ME ID 寫進正式身分註冊表（其中 <b>{s.viaSite}</b> 個是透過本站「用你的 ME ID 參加」寫入），
          真 ME ID 案件完成 <b>{s.realCasesDone}</b> 件{typeof s.realCasesLeft === "number" ? <>，可參加的名額還剩 <b data-testid="meid-left">{s.realCasesLeft}</b>／{s.realCasesTotal} 件{s.realCasesLeft === 0 ? "（已用完）" : ""}</> : null}
          <span className="hint">（鏈上讀回：{s.source}，到區塊 {Number(s.toBlock).toLocaleString()}；含 ME 測試網既有的測試帳號，不是模擬身分）</span>
        </p>
      )}
    </div>
  );
}

/** M4：KYC 等級閘門（託管／領回）白話規則，多個頁面共用 */
export function KycGate() {
  return (
    <div className="card">
      <p><b>收股資格（KYC 等級閘門）</b></p>
      <ul className="tight">
        <li><b>KYC 二級</b>、而且有可驗證的錢包（子帳戶、Keccak 型主帳戶，或主帳戶自證）→ 分割時<b>直接撥</b>到那個錢包。</li>
        <li><b>KYC 一級</b>，或<b>沒有可驗證的錢包</b>（Cosmos 型主帳戶又沒建子帳戶）→ 那一份<b>先託管</b>在合約裡，誰都動不了。</li>
        <li>補齊後（升到二級、建好子帳戶，或主帳戶送一筆 <code>proveMainAccount</code> 自證），由<b>該 ME ID 當下綁定的錢包本人</b>送 <code>claimEscrow</code> 領回；股務代理不能代領。</li>
      </ul>
    </div>
  );
}

export function MeIdJoin() {
  const wallets = useWallets();
  const [did, setDid] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [r, setR] = useState<MeidRes | null>(null);
  const [w, setW] = useState<Detected | null>(null);
  const [addr, setAddr] = useState("");
  const [cs, setCs] = useState<CaseStart | null>(null);
  const [done, setDone] = useState<CaseDone | null>(null);
  const [proveTx, setProveTx] = useState("");
  const [tick, setTick] = useState(0);

  async function read() {
    setErr("");
    setR(null);
    setCs(null);
    setDone(null);
    setBusy("read");
    try {
      setR(await api<MeidRes>("meid", { did: did.trim() }));
      setTick((x) => x + 1);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy("");
    }
  }

  async function connect(d: Detected) {
    setErr("");
    try {
      setAddr(await connectWallet(d));
      setW(d);
    } catch (e: any) {
      setErr(`連錢包失敗：${walletError(e)}`);
    }
  }

  async function startCase() {
    if (!r) return;
    setErr("");
    setBusy("case");
    try {
      setCs(await api<CaseStart>("meid-case", { did: r.did, address: addr, chainId: 400 }));
    } catch (e: any) {
      setErr(e.message);
      if (e.code === "ALREADY_DONE" && e.extra?.result) setDone({ caseId: e.extra.caseId, ...e.extra.result, shares: String(e.extra.result.shares), escrowed: String(e.extra.result.escrowed), txs: [], already: true });
    } finally {
      setBusy("");
    }
  }

  async function sign() {
    if (!w || !cs) return;
    setErr("");
    try {
      const sig: string = await w.provider.request({ method: "eth_signTypedData_v4", params: [addr, JSON.stringify(cs.typedData)] });
      setBusy("sign");
      setDone(await api<CaseDone>("meid-sign", { caseId: cs.caseId, signature: sig }));
      setTick((x) => x + 1);
    } catch (e: any) {
      setErr(walletError(e));
    } finally {
      setBusy("");
    }
  }

  async function prove() {
    if (!w || !r) return;
    setErr("");
    try {
      const data = encodeFunctionData({ abi: [{ type: "function", name: "proveMainAccount", inputs: [{ name: "did", type: "bytes32" }], outputs: [], stateMutability: "nonpayable" }], functionName: "proveMainAccount", args: [r.didHash as `0x${string}`] });
      setProveTx(await w.provider.request({ method: "eth_sendTransaction", params: [{ from: addr, to: r.registry, data, gas: "0x30d40" }] }));
    } catch (e: any) {
      setErr(walletError(e));
    }
  }

  const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const o = r?.onchain;
  const evmWallets = wallets.filter((x) => x.kind !== "burner");

  return (
    <section className="try meid" id="meid" data-testid="meid-join">
      <h2>用你的 ME ID 參加<small className="tagline">有 ME ID 的人才需要；沒有的話，上面的「自己簽一次」就是完整體驗</small></h2>
      <p>
        輸入你的 ME ID 號碼，伺服器直接讀 ME 鏈上公開的身分資料（DidInfo）與主帳戶公鑰型別（同一個區塊高度），
        寫進圍爐的<b>正式身分註冊表</b>合約，並告訴你：你的 KYC 等級、分到股份時會撥到哪個錢包。
      </p>
      <MeIdCount refresh={tick} />
      <div className="card">
        <label>
          ME ID 號碼{" "}
          <input value={did} onChange={(e) => setDid(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={16} placeholder="例：測試網測試帳號 1788228745704" aria-label="ME ID 號碼" />
        </label>{" "}
        <button className="primary" disabled={!/^[1-9]\d{9,15}$/.test(did) || !!busy} onClick={read}>
          {busy === "read" ? "讀取中…（寫入時約 10～20 秒）" : "讀取並寫進合約"}
        </button>
        <p className="hint">
          只讀 ME 鏈上任何人都查得到的欄位（等級、狀態、子帳戶、主帳戶），不讀姓名證件。號碼本身不上鏈，合約只存雜湊。防濫用：同一個 ME ID 24 小時內最多寫 1 次，全站 24 小時有上限（都以鏈上紀錄計）。
        </p>
      </div>

      {r && o && (
        <div className="card">
          <p>
            {r.write.tx ? (
              <>你的 ME ID 已寫進合約：等級 <b className="sure">{o.kycLevel}</b>、收股錢包來源 <b className="sure">{SRC[o.walletSource]}</b>、交易 <TxLink h={r.write.tx} full />。</>
            ) : !r.write.needed ? (
              <>你的 ME ID 已在合約裡、和 ME 鏈一致：等級 <b className="sure">{o.kycLevel}</b>、收股錢包來源 <b className="sure">{SRC[o.walletSource]}</b>（上次寫入時的 ME 高度 {o.meHeight.toLocaleString()}）。</>
            ) : (
              <>ME 鏈上的資料和合約不同，但這次沒有寫入：{r.write.note}{o.meHeight ? `（合約裡是 ME 高度 ${o.meHeight.toLocaleString()} 的資料）` : ""}</>
            )}
          </p>
          <table className="kv">
            <tbody>
              <tr><th>KYC 等級（ME 鏈上）</th><td>{r.me.kycRaw || "（無）"} → 合約寫 {r.me.kycLevel}</td></tr>
              <tr><th>狀態</th><td>{r.me.status}</td></tr>
              <tr><th>子帳戶</th><td>{r.me.subAccountMe ? <><code>{r.me.subAccountMe}</code>＝EVM <code>{r.me.subAccount}</code></> : "沒有"}</td></tr>
              <tr><th>主帳戶</th><td><code>{r.me.mainAccountMe}</code>（{KEY[r.me.mainKeyType]}）</td></tr>
              <tr><th>收股錢包（合約依規則算）</th><td>{o.wallet !== ZERO ? <><code>{o.wallet}</code>，{o.verified ? "可直接收股" : "目前資格不足、分割時先託管"}</> : "沒有"}</td></tr>
              <tr><th>讀取高度</th><td>ME 區塊 {r.me.meHeight.toLocaleString()}{r.me.sameHeight ? "（DidInfo 與主帳戶同一高度）" : `（主帳戶讀在 ${r.me.authHeight.toLocaleString()}）`}</td></tr>
            </tbody>
          </table>
          <p className="hint">任何人都可以照上面的高度，到 ME 測試網 REST 回查同一筆資料，比對合約裡的內容。</p>
        </div>
      )}

      {r && r.next === "evm" && o && (
        <div className="card">
          <p><b>下一步：用這個錢包參加一件「真 ME ID 案件」</b></p>
          <p className="hint">
            這件案件以<b>正式身分註冊表</b>判資格：繼承人只有你的 ME ID，受領錢包就是上面那個錢包 <code>{o.wallet}</code>。
            要用這個 ME ID 綁定的錢包（就是上面那個地址）連線，連上後簽一份「同意分割」（EIP-712，不花錢），伺服器代送交易。ME Pass 4.6 起可以建立 EVM 型地址；ME Pass 能不能匯出私鑰給其他錢包，我們還沒實測，所以這裡不教匯入。
            被繼承人是 ME 測試網既有的測試帳號、股票是示範股，都不是真人遺產。
          </p>
          {!w ? (
            evmWallets.length ? (
              <div className="btns">{evmWallets.map((d) => <button key={d.id} onClick={() => connect(d)}>用 {d.name} 連線</button>)}</div>
            ) : (
              <p>這個瀏覽器沒有偵測到 EVM 錢包。這一步要用你的 ME ID 綁定的那個錢包連線才能簽；手上沒有的話，看上面讀回的鏈上資料就好。</p>
            )
          ) : (
            <p>
              已連上 <code>{addr}</code>{same(addr, o.wallet) ? "（就是你的 ME ID 綁定的錢包）" : <b className="warn">（不是你的 ME ID 綁定的錢包，請在錢包裡切換帳戶後重連）</b>}
            </p>
          )}
          {w && same(addr, o.wallet) && !cs && !done && (
            <button className="primary" disabled={!!busy} onClick={startCase}>{busy === "case" ? "處理中…（約 5 筆交易，20～60 秒）" : "開一件真 ME ID 案件"}</button>
          )}
          {cs && !done && (
            <>
              <p>案號 <b>{cs.caseId}</b>{cs.resumed ? "（接續你之前開的案件）" : ""}，等你簽。</p>
              <TxList txs={cs.txs} />
              <button className="primary" disabled={!!busy} onClick={sign}>{busy === "sign" ? "處理中…" : "用錢包簽名並送出"}</button>
            </>
          )}
          {done && (
            <>
              <p>
                {done.already ? "你先前已參加過：" : "完成："}案號 {done.caseId} 已分割。
                {done.shares !== "0" ? <> 你的錢包 <code>{done.wallet}</code> 收到 <b className="sure">{Number(done.shares).toLocaleString()} 股</b>（KYC 二級直接撥）。</> : null}
                {done.escrowed !== "0" ? <> <b className="warn">{Number(done.escrowed).toLocaleString()} 股先託管</b>（目前資格不足：KYC 一級或錢包未通過驗證），補齊後用這個 ME ID 當下綁定的錢包送 claimEscrow 領回。</> : null}
              </p>
              <TxList txs={done.txs} />
            </>
          )}
        </div>
      )}

      {r && r.next === "prove" && (
        <div className="card">
          <p><b>下一步：主帳戶自證</b></p>
          <p className="hint">
            你沒有子帳戶，主帳戶的公鑰也還沒上鏈，合約看不出它是不是 Keccak 型。如果你的主帳戶是 Keccak 型，而且你能用這個地址的錢包連線（ME Pass 能否匯出私鑰給其他錢包，我們還沒實測），
            從主帳戶 <code>{r.me.mainAccount}</code> 自己送一筆 <code>proveMainAccount</code>（需要一點 MEC 付 gas，可到「生前設定」頁領）；送得出來就證明你持有它，
            合約會把主帳戶記成你的收股錢包。之後再按一次「讀取並寫進合約」就能參加真 ME ID 案件。
          </p>
          {!w ? (
            <div className="btns">{evmWallets.map((d) => <button key={d.id} onClick={() => connect(d)}>用 {d.name} 連線</button>)}</div>
          ) : same(addr, r.me.mainAccount) ? (
            <button className="primary" onClick={prove}>送 proveMainAccount</button>
          ) : (
            <p className="warn">已連上 <code>{addr}</code>，不是你的主帳戶。</p>
          )}
          {proveTx && <p>已送出：<TxLink h={proveTx} full /></p>}
        </div>
      )}

      {r && r.next === "none" && (
        <div className="card">
          <p><b>目前沒有可驗證的錢包</b></p>
          <p className="hint">
            你的主帳戶是 Cosmos 型（位址由公鑰經 SHA-256＋RIPEMD-160 算出，沒有對應的 EVM 私鑰），又沒有子帳戶。分到的股份會<b>先託管</b>；
            在 ME 錢包建好子帳戶後再按一次「讀取並寫進合約」，就能用子帳戶領回。
          </p>
        </div>
      )}

      {r && <KycGate />}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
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
