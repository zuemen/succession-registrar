// 本機端到端用：在 Node 跑「自己簽一次」API（等同正式站的 Vercel 函式，沒有 Cloudflare 每次 50 個子請求的上限）。
// wrangler pages dev 以 --binding TRY_API=http://127.0.0.1:8790 把 /api/try/* 原樣轉送到這裡，和正式站同一條路。
// 金鑰從 web/.dev.vars 讀（不印、不寫檔）。用法：node test/try-node-server.mjs [port]
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { handleTry } from "../server/try.js";

const here = new URL("..", import.meta.url);
const env = {};
for (const l of readFileSync(new URL(".dev.vars", here), "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
  if (m && m[2] !== "") env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
}
const pool = JSON.parse(readFileSync(new URL("server/try-pool.json", here), "utf8"));
const meid = JSON.parse(readFileSync(new URL("server/try-meid.json", here), "utf8"));
const port = Number(process.argv[2] ?? 8790);

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks).toString("utf8") : undefined;
  const r = await handleTry(new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers: { "content-type": "application/json" }, body: req.method === "POST" ? body : undefined }), env, { pool, meid });
  res.writeHead(r.status, { "content-type": "application/json; charset=utf-8" });
  res.end(await r.text());
}).listen(port, "127.0.0.1", () => console.log(`try API on http://127.0.0.1:${port}`));
