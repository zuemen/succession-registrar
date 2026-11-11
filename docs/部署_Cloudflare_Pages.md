# 線上入口部署步驟（Cloudflare Pages；**尚未部署**，要本人確認後才做）

## 架構
- 靜態站：`web/` 用 Vite 建置成 `web/dist/`（三頁：一分鐘看懂、股務代理工作台、繼承人頁；資料是 `public/demo-case-v4.json` 第 4 輪實測快照）。
- 讀鏈代理：`web/functions/api/evm.js`、`web/functions/api/me/[[path]].js`（Cloudflare Pages Functions，共用邏輯在 `web/server/proxy.js`）。
  - 為什麼要代理：ME 測試網節點是 `http://118.175.0.249:8545`（EVM RPC）與 `:1317`（REST），正式站是 https，瀏覽器直接打會被混合內容擋下，也有 CORS 問題。
  - 只放行唯讀：EVM 只收 `eth_chainId`、`eth_blockNumber`、`eth_call`、`eth_getBalance`、`eth_getCode`、`eth_getTransactionReceipt`、`eth_getTransactionByHash`，不收批次、請求上限 4 KB；REST 只收 `/metaearth/did/didInfo?did=<數字>`。不送交易、不碰任何金鑰。
  - 測試網掛掉：代理回 502，前端顯示「讀鏈失敗，以下仍是測試網實測快照」，畫面照常可用。
- 安全標頭：`web/public/_headers`（CSP 只允許同源、禁止被嵌入框架）。
- 設定：`web/wrangler.toml`（專案名 `succession-registrar`、輸出 `dist`、環境變數 `EVM_RPC`、`ME_REST`；測試網換位址時只改這兩個變數）。

## 本機已驗證（2026-11-11，實測）
| 項目 | 結果 |
|---|---|
| `npm run build` | 通過 |
| `npm test`（代理白名單 5 項，含連測試網 1 項） | 5／5 |
| `npx wrangler@4 pages dev dist`（本機 workerd 跑 Functions） | `/api/evm` 讀到區塊高度、`eth_sendRawTransaction` 回 403、`/api/me/...didInfo` 帶回 ME 區塊高度標頭、CSP 標頭在；瀏覽器按「即時讀鏈」顯示「已從 ME 測試網即時讀回」 |

**還沒驗證（推論）**：Cloudflare 正式環境的 Functions 對外連線到「IP＋非標準埠（8545／1317）的 http」是否放行。本機 workerd 可以，正式環境要部署後第一步就測（下面第 4 步）。若被擋，備案見最後一節。

## 部署步驟（本人確認後執行）
1. 本人登入 Cloudflare（用 112306007@g.nccu.edu.tw 的帳號）：`cd web && npx wrangler@4 login`
2. 建置：`npm install && npm run build`
3. 部署：`npx wrangler@4 pages deploy dist --project-name succession-registrar --branch main`
   - 第一次會問要不要建立專案，選建立。網址是 `https://succession-registrar.pages.dev`（名稱被占用就改 `succession-registrar-demo`，同步改 `wrangler.toml` 的 `name`）。
   - 網址不含學號或個人代號（本人規則）；要自訂網域另外規劃。
4. 部署後驗證（照「正式站要走完整 UI 驗證」規則）：
   - `curl -s -X POST --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' https://<網址>/api/evm` 應回 `0x190`
   - `curl -s "https://<網址>/api/me/metaearth/did/didInfo?did=1788228745702"` 應回 `KYC_LEVEL_TWO`
   - 瀏覽器打開三頁：一分鐘看懂按「自動播放」走完 7 步；工作台兩案各 8 關點過、按「即時讀鏈」看到綠燈「已從 ME 測試網即時讀回」、名簿出現「鏈上讀回」；繼承人頁六個人切一遍。數字對照 README「ME 使用證據」。
   - 手機寬度（390px）再看一次，不能左右捲動。
5. 把網址填進 README 第 3 行「線上體驗」、`01_繳交檔案\體驗方式說明.md`、表單草稿。

## 也可以改用 GitHub 連動自動部署
Cloudflare 後台 Pages → 連 GitHub `zuemen/succession-registrar`（私人倉庫也可以）→ 根目錄 `web`、建置指令 `npm run build`、輸出 `dist`。每次 push main 自動部署。這需要本人在後台授權 GitHub，對外動作，一樣要本人確認。

## 備案：Cloudflare 正式環境連不到測試網節點時
- 前端照常可用（快照模式），評審仍可看完整流程與交易雜湊；README 附 `cast receipt` 指令讓評審自己查。
- 讀鏈改由 Vercel Functions 代理：`server/proxy.js` 是標準 `Request → Response`，包一層 `api/evm.js`、`api/me/[...path].js` 即可（未實作）。
