// 圍爐 Hearthround：本機示範模式（只給本人筆電上的外部試用與影片錄製）。
// 這是 Vite 外掛，只在開發伺服器（vite / npm run dev）生效：apply: "serve" ＋ configureServer。
// `vite build` 與 `vite preview` 都不會掛上這個端點；前端的示範區塊也只在 import.meta.env.DEV 才載入，正式建置不含任何一段。
//
// 端點（都只收 POST、只接受 127.0.0.1 連線）：
//   <BASE>/cases   列出紀錄檔裡的遊樂場案件（Q2、Q3…）：案號、代幣、繼承人位址、是否已結案。不回任何金鑰。
//   <BASE>/finish  {"case":"Q2"}：第 3 位繼承人簽 EIP-712 → submitConsent → executePartition（直接匯入 spike/evm/lib/finish.mjs）。
//                  只接受紀錄檔 playground 清單裡的案件；常駐案件 P 與其他案號一律拒絕；同時只處理一個請求；每件只能做一次。
//                  回應只有 tx 與分割結果；金鑰由 finish.mjs 從 heirscan/.secrets 讀進記憶體，這裡不回傳、不記錄。
// 環境變數：EVM_RPC（和讀鏈代理同一個，預設 ME 測試網）、HEARTH_LOCAL_OUT（紀錄檔名，相對 spike/evm，預設測試網的 standing 紀錄檔）。
//   本機 anvil 演練：EVM_RPC=http://127.0.0.1:8646 HEARTH_LOCAL_OUT=out-local-v5-standing-p4.json npm run dev
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const LOCAL_DEMO_BASE = "/__hearthround-local";
const here = dirname(fileURLToPath(import.meta.url));
const EVM_DIR = resolve(here, "../../spike/evm");

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const HOST_OK = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
const ORIGIN_OK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i;

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 1024) {
  return new Promise((ok, bad) => {
    let s = "";
    req.on("data", (c) => {
      s += c;
      if (s.length > limit) bad(new Error("請求太大"));
    });
    req.on("end", () => ok(s));
    req.on("error", bad);
  });
}

/** 遊樂場清單（只給公開資料） */
export function listPlayground(out) {
  const pCase = String(out.cases?.P?.caseId ?? "");
  return (out.playground ?? [])
    .map((tag) => out.cases[tag])
    .filter((c) => c && String(c.caseId) !== pCase)
    .map((c) => ({
      tag: c.tag,
      caseId: String(c.caseId),
      token: c.token,
      heirs: c.addresses.heirs,
      proposalNonce: c.proposalNonce,
      finished: !!c.finish?.executeTx,
      finish: c.finish ? { consentTx: c.finish.consentTx, consentBlock: c.finish.consentBlock, executeTx: c.finish.executeTx, executeBlock: c.finish.executeBlock, result: c.finish.result } : null,
    }));
}

/** 先在這裡擋一次（不載入任何金鑰）：只接受清單裡、還沒結案的 Q 案件；P 與其他案號一律拒絕 */
export function checkTarget(out, arg, doneInThisRun) {
  const s = String(arg ?? "").trim();
  const pCase = String(out.cases?.P?.caseId ?? "");
  if (!s) return "沒有指定案件";
  if (/^p$/i.test(s) || s === pCase) return `拒絕：${s} 是常駐案件 P（案號 ${pCase}），永遠不結案。`;
  const c = listPlayground(out).find((x) => x.tag.toLowerCase() === s.toLowerCase() || x.caseId === s);
  if (!c) return `拒絕：${s} 不是紀錄檔裡的遊樂場案件。`;
  if (c.finished || doneInThisRun.has(c.tag)) return `拒絕：${c.tag} 已經結案過，每件只能做一次。`;
  return null;
}

export function localDemo() {
  const outFile = process.env.HEARTH_LOCAL_OUT ?? "out-testnet-evm-v5b-standing.json";
  const rpc = process.env.EVM_RPC ?? "http://118.175.0.249:8545";
  const OUT = resolve(EVM_DIR, outFile);
  const loadOut = () => JSON.parse(readFileSync(OUT, "utf8"));
  let busy = false;
  const doneInThisRun = new Set();

  return {
    name: "hearthround-local-demo",
    apply: "serve",
    config: () => ({ server: { host: "127.0.0.1" } }),
    configureServer(server) {
      server.middlewares.use(LOCAL_DEMO_BASE, async (req, res) => {
        if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) return send(res, 403, { error: "只接受本機連線" });
        if (!HOST_OK.test(req.headers.host ?? "")) return send(res, 403, { error: "只接受 127.0.0.1／localhost" });
        if (req.headers.origin && !ORIGIN_OK.test(req.headers.origin)) return send(res, 403, { error: "只接受本機頁面" });
        if (req.method !== "POST") return send(res, 405, { error: "只收 POST" });
        const path = (req.url ?? "").split("?")[0];
        let body = {};
        try {
          const t = await readBody(req);
          body = t ? JSON.parse(t) : {};
        } catch {
          return send(res, 400, { error: "不是 JSON 或請求太大" });
        }
        let out;
        try {
          out = loadOut();
        } catch {
          return send(res, 500, { error: `讀不到紀錄檔 ${outFile}` });
        }
        const network = /127\.0\.0\.1|localhost/.test(rpc) ? "本機 anvil" : "ME 測試網";

        if (path === "/cases") return send(res, 200, { network, module: out.contracts.module, cases: listPlayground(out) });
        if (path !== "/finish") return send(res, 404, { error: "沒有這個端點" });

        if (busy) return send(res, 429, { error: "上一個請求還在處理，同時只允許一個" });
        const refused = checkTarget(out, body.case, doneInThisRun);
        if (refused) return send(res, 403, { error: refused });
        busy = true;
        try {
          const { finishPlayground, Refused } = await import(pathToFileURL(resolve(EVM_DIR, "lib/finish.mjs")).href);
          try {
            const r = await finishPlayground(body.case, { outFile, rpc });
            doneInThisRun.add(r.tag);
            return send(res, 200, {
              network, tag: r.tag,
              consentTx: r.consentTx, consentBlock: r.consentBlock, executeTx: r.executeTx, executeBlock: r.executeBlock,
              result: r.result,
            });
          } catch (e) {
            if (e instanceof Refused) return send(res, 403, { error: e.message });
            return send(res, 500, { error: `交易失敗：${String(e?.shortMessage ?? e?.message ?? e).slice(0, 200)}` });
          }
        } finally {
          busy = false;
        }
      });
    },
  };
}
