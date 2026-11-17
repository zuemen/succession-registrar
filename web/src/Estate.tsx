import { useCallback, useEffect, useState } from "react";
import { rpc, short } from "./data";
import { TxLink } from "./TxLink";
import { KycGate } from "./MeId";
import { describe, estateFromSnapshot, fmt18, fmtMec, readEstateE, readEstateF, type EstateData, type EstateView, type Ev } from "./estateLib";

// 整份遺產頁（W-C 畫面）：常駐整份遺產案件 F（模組案號 49、金庫計畫 2）即時讀鏈——金庫裡的 MEC、dUSD、NFT #3 #4，模組共有帳 9,000 股，
// 模組與金庫兩份同意都停在 2/3。讀不到鏈才退回 estate.json 的實測快照並標「快照」。下面附案件 E（案號 48）的完整一輪：分割＋撥付、託管與領回。

const fmtTime = (iso: string | number) => new Date(iso).toLocaleString("zh-TW", { hour12: false });
const HEIR = ["繼承人 1", "繼承人 2", "繼承人 3"];

export function useEstateData() {
  const [d, setD] = useState<EstateData | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch("/estate.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`讀不到整份遺產資料（${r.status}）`))))
      .then(setD)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  return { d, err };
}

export function Estate() {
  const { d, err } = useEstateData();
  const [v, setV] = useState<EstateView | null>(null);
  const [busy, setBusy] = useState(false);
  const [e, setE] = useState<{ status: number; caseId: string; nftOwners: Record<string, string>; events: Ev[] } | null | "fail">(null);

  const refresh = useCallback(async (data: EstateData) => {
    setBusy(true);
    try {
      setV(await readEstateF(rpc, data));
    } catch (x) {
      setV(estateFromSnapshot(data, x instanceof Error ? x.message : String(x)));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!d) return;
    setV(estateFromSnapshot(d));
    void refresh(d);
    readEstateE(rpc, d).then(setE, () => setE("fail"));
  }, [d, refresh]);

  if (err) return <p className="err">{err}</p>;
  if (!d || !v) return <div aria-busy="true"><p className="muted">讀取整份遺產案件…</p><span className="skel" /><span className="skel" style={{ width: "60%" }} /></div>;
  const F = d.F;
  const vault = d.vault.toLowerCase();
  const inVault = Object.values(v.nftOwners).filter((o) => o.toLowerCase() === vault).length;
  const heirNfts = Object.values(v.nftOwners).filter((o) => F.heirs.some((h) => h.toLowerCase() === o.toLowerCase())).length;
  const missing = v.heirs - v.moduleConsents;

  return (
    <section className="estate" data-testid="estate">
      <p className="problem" data-testid="problem">要解決的問題：<b>ME ID 綁定的地址，持有人過世後，私鑰還在，但握著私鑰的人已經沒有權利動它。</b>遺產分割前屬全體繼承人共有，處分要全體同意；鏈上只認私鑰，圍爐補的就是這一步。</p>
      <div className={`stamp ${v.live ? "ok" : "snap"}`} role="status" data-testid="estate-stamp">
        <span className="dot" aria-hidden />
        <span className="msg">
          {v.live ? (
            <><b>即時</b>　ME 測試網 EVM 區塊 <b data-testid="estate-block">{v.block.toLocaleString()}</b>｜讀取時間 {fmtTime(v.at)}</>
          ) : (
            <><b>快照</b>　區塊 {v.block.toLocaleString()}（{v.at ? fmtTime(v.at) : ""} 實測）{v.error ? `｜讀不到測試網：${v.error}` : busy ? "｜正在讀鏈…" : ""}</>
          )}
        </span>
        <button onClick={() => refresh(d)} disabled={busy}>{busy ? "讀取中…" : "重讀"}</button>
      </div>

      <div className={`vault ${v.locked ? "locked" : ""}`}>
        <div className="vhead">
          <h3>常駐整份遺產案件<span className="gloss">（模組案號 {F.caseId}、金庫計畫 {F.planId}，模擬身分）</span></h3>
          <span className={`lockchip ${v.locked ? "" : "free"}`}>{v.locked ? "金庫已鎖定" : "金庫未鎖定"}</span>
        </div>
        <div className="assets4" role="list" aria-label="金庫裡的四種資產">
          <div className="asset" role="listitem" data-testid="row-mec">
            <p className="ak">原生幣 MEC</p>
            <p className="av">{fmtMec(v.vaultMec)}</p>
            <p className="ah">MEC 在金庫｜繼承人名下：還沒撥</p>
          </div>
          <div className="asset" role="listitem" data-testid="row-dusd">
            <p className="ak">穩定幣 dUSD<span className="gloss">（示範 ERC-20）</span></p>
            <p className="av">{fmt18(v.vaultDusd)}</p>
            <p className="ah">dUSD 在金庫｜繼承人名下 {fmt18(v.heirDusd.reduce((a, b) => a + b, 0n))}</p>
          </div>
          <div className="asset" role="listitem" data-testid="row-nft">
            <p className="ak">收藏品 dART<span className="gloss">（示範 NFT）</span></p>
            <p className="av">{Object.entries(v.nftOwners).filter(([, o]) => o.toLowerCase() === vault).map(([k]) => k).join("、") || "無"}</p>
            <p className="ah">{inVault} 枚在金庫｜繼承人名下 {heirNfts} 枚</p>
          </div>
          <div className="asset" role="listitem" data-testid="row-shares">
            <p className="ak">公司股份<span className="gloss">（ERC-3643 證券型代幣）</span></p>
            <p className="av">{v.sharesInModule.toLocaleString()} 股</p>
            <p className="ah">在共有帳｜繼承人名下 {v.heirShares.reduce((a, b) => a + b, 0n).toLocaleString()} 股</p>
          </div>
        </div>

        <div className="consents2" aria-label="兩份同意">
          <div>
            <p className="tag">股份的分割同意<span className="gloss">（過戶模組）</span><b data-testid="module-consents"> {v.moduleConsents}/{v.heirs}</b></p>
            <div className="sigs">
              {v.moduleSigned.map((ok, i) => (
                <span key={i} className={`sig ${ok ? "done" : ""}`}><span className="box" aria-hidden>{ok ? "✓" : ""}</span><span>{HEIR[i]}<small>{ok ? "已簽" : "未簽"}</small></span></span>
              ))}
            </div>
          </div>
          <div>
            <p className="tag">金庫資產的歸屬同意<span className="gloss">（整份遺產金庫）</span><b data-testid="vault-consents"> {v.vaultConsents}/{v.heirs}</b></p>
            <div className="sigs">
              {v.vaultSigned.map((ok, i) => (
                <span key={i} className={`sig ${ok ? "done" : ""}`}><span className="box" aria-hidden>{ok ? "✓" : ""}</span><span>{HEIR[i]}<small>{ok ? "已簽" : "未簽"}</small></span></span>
              ))}
            </div>
          </div>
        </div>
        <div className="compare" data-testid="estate-line">
          <div className="new" style={{ gridColumn: "1 / -1" }}>
            <p className="v">少 {missing} 人簽，一樣都不動</p>
            <small>金庫{v.locked ? "已鎖定" : "未鎖定"}（死亡證明錨點有效＋案件進行中），本人私鑰持有者不能撤回、股務代理與部署者都沒有提領路徑。</small>
          </div>
        </div>
        <p className="hint">
          第三位繼承人的私鑰產生後就丟了，這一件永遠湊不齊 3/3。{v.live ? "以上數字是剛剛從鏈上讀回的。" : "以上是實測快照（讀不到鏈）。"}
          金庫 <code>{d.vault}</code>｜模組 <code>{d.module}</code>
        </p>
        <details className="fine">
          <summary>這一件怎麼建出來的（{F.steps.filter((s) => s.tx).length} 筆交易）</summary>
          <StepList steps={F.steps} />
        </details>
      </div>

      <div className="card" data-testid="estate-e" style={{ marginTop: 32 }}>
        <p className="kicker">對照</p>
        <h3>案件 E：全體簽完之後（模組案號 {d.E.caseId}、金庫計畫 {d.E.planId}）</h3>
        <p>
          同樣的設定，三位繼承人都簽了：覆核分割股份（模組 1 筆）＋金庫<b>一筆</b>撥付 MEC、dUSD、NFT，份數同一份 [2,1,1]；
          第三位繼承人當時資格不足（KYC 1），他那份進託管，等取得資格後用<b>自己的錢包</b>領回。
        </p>
        {e === null && <p className="muted">從鏈上讀案件 E 的事件…</p>}
        {e === "fail" && <p className="warn">讀不到測試網，下面只列實測紀錄的交易。</p>}
        {e && e !== "fail" && (
          <>
            <p data-testid="estate-e-status">
              鏈上讀回：金庫計畫 {d.E.planId} 狀態 <b className="sure">{e.status === 2 ? "已分割撥付" : e.status}</b>（綁定案號 {e.caseId}）；
              NFT {Object.entries(e.nftOwners).map(([k, o]) => `${k} 在 ${HEIR[d.E.heirs.findIndex((h) => h.toLowerCase() === o.toLowerCase())] ?? short(o)}`).join("、")}。
            </p>
            <EventList events={e.events.filter((x) => ["Partitioned", "Distributed", "DistributionDone", "Escrowed", "Claimed", "EscrowReleased"].includes(x.name))} d={d} heirs={d.E.heirs} />
          </>
        )}
        <details className="fine">
          <summary>案件 E 全部步驟（{d.E.steps.filter((s) => s.tx).length} 筆交易、{d.E.steps.filter((s) => s.simulated).length} 項違規被擋）</summary>
          <StepList steps={d.E.steps} />
        </details>
      </div>
      <p className="hint">
        所有身分、示範 dUSD 與 NFT 都是測試網上的模擬，沒有價值。想自己做一份：到「生前設定」頁用你的錢包建立遺產計畫、存入示範資產、在世時撤回。
      </p>
      <KycGate />
    </section>
  );
}

function StepList({ steps }: { steps: Array<{ step: string; tx?: string; block?: number | string; simulated?: boolean }> }) {
  return (
    <ul className="txlist">
      {steps.map((s, i) => (
        <li key={i}>
          <span>{s.simulated ? <b className="err">擋下　</b> : null}{s.step}</span>
          {s.tx ? <TxLink h={s.tx} full /> : <span className="hint">（模擬呼叫，被合約擋下，不上鏈）</span>}
          {s.block ? <span className="hint">區塊 {Number(s.block).toLocaleString()}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function EventList({ events, d, heirs }: { events: Ev[]; d: EstateData; heirs: string[] }) {
  const who = (a?: string) => {
    const i = heirs.findIndex((h) => h.toLowerCase() === String(a ?? "").toLowerCase());
    return i >= 0 ? HEIR[i] : a ? short(a) : "";
  };
  return (
    <ul className="txlist" data-testid="estate-e-events">
      {events.map((e) => (
        <li key={`${e.tx}-${e.logIndex}`}>
          <span>{describe(e, d)}{e.args.wallet ? ` → ${who(e.args.wallet)}` : ""}</span>
          <TxLink h={e.tx} full />
          <span className="hint">區塊 {e.block.toLocaleString()}</span>
        </li>
      ))}
    </ul>
  );
}
