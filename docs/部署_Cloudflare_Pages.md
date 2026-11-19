# 線上入口部署（Cloudflare Pages＋Vercel 讀鏈備援代理；2026-11-12 已上線）

> **2026-11-17 狀態**：整體架構正本見 `docs/架構_2026-11-17.md`。線上站讀的 `demo-case-v5b.json`、`standing.json`、`estate.json` 和 repo 相同（11/17 實測 sha256 一致）；但 11/17 合併進 main 的全站改版、錢包三選一與 ME 錢包親簽（`/api/try/me-consent`）**還沒部署**（本人指示先不上線），線上 Pages 與 Vercel 的 me-consent 目前都回 404。

- 網址：https://succession-registrar.pages.dev （網址不含學號或個人代號）
- 讀鏈備援代理：https://succession-registrar-proxy.vercel.app （只給 Pages Functions 轉送用，網頁不直接打）

## 實際架構
```
瀏覽器 ──https──> Cloudflare Pages（succession-registrar）
                  ├─ 靜態站 web/dist（7 個分頁：#demo、#try、#plan、#estate、#registrar、#heir、#tx；資料是 public/demo-case-v5b.json 第 5b 輪實測快照＋public/standing.json 常駐案件（由第 5b 輪轉出，案號 4）；第 5 輪的 demo-case-v5.json、standing-v5.json 與第 4 輪的 demo-case-v4.json 都已被取代、留檔不用）
                  └─ Pages Functions /api/evm、/api/me/...（web/functions → web/server/proxy.js）
                        ├─ ① 直連測試網 http://118.175.0.249:8545／:1317（逾時 4 秒）
                        └─ ② ① 失敗 → 轉送 FALLBACK_PROXY（Vercel Functions，proxy-vercel/）──http──> 測試網
```
- 為什麼要代理：測試網節點是 http 裸 IP，正式站是 https，瀏覽器直接打會被混合內容擋下，也有 CORS 問題。
- 白名單（兩邊同一份程式碼 `web/server/proxy.js`＝`proxy-vercel/lib/proxy.js`；11/17 依程式更正，舊版寫「只收 7 個方法、4 KB、不送交易」已過期）：
  - 唯讀 15 個方法：`eth_chainId`、`eth_blockNumber`、`eth_call`、`eth_getBalance`、`eth_getCode`、`eth_getTransactionReceipt`、`eth_getTransactionByHash`，加錢包把它當鏈 400 RPC 時會問的 `net_version`、`eth_gasPrice`、`eth_getBlockByNumber`、`eth_getTransactionCount`、`eth_estimateGas`、`eth_feeHistory`、`eth_maxPriorityFeePerGas`、`eth_syncing`；不收批次，請求上限 8 KB。
  - `eth_getLogs`：必須指定 1～4 個合約位址、數字起訖區塊、範圍 ≤ 10,000 塊。
  - **公開送交易（有條件）**：`eth_sendRawTransaction` 只放行「使用者錢包已簽好、chainId 400、收件合約是 EstateVault／體驗 dUSD／體驗 dART」的交易（生前設定頁用；代理不持有任何金鑰）。其他寫入一律 403。
  - 帶 `x-relay-token`（＝`RELAY_TOKEN`）的請求可送任意已簽交易：只給體驗伺服器中繼用。
  - REST：`/metaearth/did/didInfo?did=<數字>`，以及 `/evmtx?hash=<EVM 交易雜湊>`（換成 Cosmos 雜湊給官方瀏覽器用；11/17 修正：Pages 直連拿到非 2xx 也改走備援）。
- 回應標頭 `x-upstream: direct | fallback` 標示這次走哪條。
- 測試網掛掉：代理回 502，前端顯示「讀鏈失敗，以下仍是測試網實測快照」，畫面照常可用。
- 安全標頭：`web/public/_headers`（CSP `connect-src 'self'`、禁止被嵌入框架）。
- 設定：`web/wrangler.toml` 的 `EVM_RPC`、`ME_REST`（測試網位址）、`FALLBACK_PROXY`（備援代理網址；留空就不轉送）。

### 為什麼選「Pages Functions 直連失敗再轉送」，不讓前端直接打 Vercel
1. 前端與 CSP 不用改：瀏覽器永遠只連同源 `/api/...`，CSP 維持 `connect-src 'self'`，沒有跨網域請求。
2. 測試網日後若改成 https 或 Cloudflare 放行，自動回到直連，不必改程式或重新部署前端。
3. 白名單在 Pages 端先擋一次，Vercel 端再擋一次，兩層。
4. 代價是多一跳（實測整趟約 0.6–1.5 秒，前端逾時 10 秒，足夠）。Vercel 端也開了 CORS（只允許 `https://succession-registrar.pages.dev` 與其 `*.succession-registrar.pages.dev` 預覽網址），留給日後前端直連用，目前沒用到。

## Cloudflare 正式環境連不到測試網（2026-11-12 實測結論）
- 本機 `wrangler pages dev`（workerd）可以連 `http://118.175.0.249:8545`；部署到 Cloudflare 正式環境後，Functions 對同一位址 fetch 一律丟例外，`/api/evm`、`/api/me` 都回「測試網沒有回應：連線失敗」。
- 結論（實測）：正式環境連不上，本機模擬器不會重現。原因（推論）：Cloudflare 正式環境的 Workers／Pages Functions 不放行對裸 IP 的 fetch（或非標準埠的 http）。
- Vercel Functions（Node）可以直接連，所以由 Vercel 轉送。上線後每次請求都是 `x-upstream: fallback`，直連失敗得很快（不會等滿 4 秒）。

## 正式站驗證（2026-11-12，實測）
| 項目 | 結果 |
|---|---|
| 首頁 | 200 |
| `POST /api/evm` `eth_chainId` | `0x190`（`x-upstream: fallback`） |
| `GET /api/me/metaearth/did/didInfo?did=1788228745702` | 200、`KYC_LEVEL_TWO`、帶 ME 區塊高度標頭 |
| `POST /api/evm` `eth_sendRawTransaction` | 403 |
| Vercel 代理直接打（同上三項） | 0x190／KYC_LEVEL_TWO／403；`did=abc` 回 403；非本站來源的 CORS 預檢回 403 |
| Playwright 桌機 1440 與手機 390 | 一分鐘看懂自動播放走完 7 步；工作台兩案各 8 關點過；按「即時讀鏈」綠燈「已從 ME 測試網即時讀回」，各關出現「鏈上讀回」；繼承人頁 7 人切一遍；手機與桌機都沒有橫向捲動；主控台沒有錯誤 |
| 截圖 | `docs/screenshots/live/r5b_*`（第 5b 輪，2026-11-12 22:20 重拍；舊的 `live/` 其他檔保留） |

## 本機已驗證（2026-11-11，實測）
| 項目 | 結果 |
|---|---|
| `npm run build` | 通過 |
| `npm test`（代理白名單 5 項，含連測試網 1 項） | 5／5 |
| `npx wrangler@4 pages dev dist`（本機 workerd 跑 Functions） | `/api/evm` 讀到區塊高度、`eth_sendRawTransaction` 回 403、`/api/me/...didInfo` 帶回 ME 區塊高度標頭、CSP 標頭在；瀏覽器按「即時讀鏈」顯示「已從 ME 測試網即時讀回」 |

（2026-11-12 補：正式環境實測連不上，見上方「Cloudflare 正式環境連不到測試網」；已加 Vercel 備援，`npm test` 現為 7／7，多了「直連失敗轉送備援」與「Vercel 複本一致」兩項。）

## Pages 部署步驟（第一次 2026-11-12 已做；之後重新部署照這裡）
1. 本人登入自己的 Cloudflare 帳號：`cd web && npx wrangler@4 login`
2. 建置：`npm install && npm run build`
3. 部署：`npx wrangler@4 pages deploy dist --project-name succession-registrar --branch main`
   - 第一次會問要不要建立專案，選建立。網址是 `https://succession-registrar.pages.dev`（名稱被占用就改 `succession-registrar-demo`，同步改 `wrangler.toml` 的 `name`）。
   - 網址不含學號或個人代號（本人規則）；要自訂網域另外規劃。
4. 部署後驗證（照「正式站要走完整 UI 驗證」規則）：
   - `curl -s -X POST --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' https://<網址>/api/evm` 應回 `0x190`
   - `curl -s "https://<網址>/api/me/metaearth/did/didInfo?did=1788228745702"` 應回 `KYC_LEVEL_TWO`
   - 瀏覽器打開各分頁（11/17 起共 7 個）：一分鐘看懂按「自動播放」走完 7 步；工作台兩案各 8 關點過、按「即時讀鏈」看到綠燈「已從 ME 測試網即時讀回」、名簿出現「鏈上讀回」；繼承人頁六個人切一遍。數字對照 README「ME 使用證據」。
   - 手機寬度（390px）再看一次，不能左右捲動。
5. 把網址填進 README 第 3 行「線上體驗」、`01_繳交檔案\體驗方式說明.md`、表單草稿。

## 也可以改用 GitHub 連動自動部署
Cloudflare 後台 Pages → 連 GitHub 上本作品的倉庫（私人倉庫也可以）→ 根目錄 `web`、建置指令 `npm run build`、輸出 `dist`。每次 push main 自動部署。這需要本人在後台授權 GitHub，對外動作，一樣要本人確認。

## 備援代理（Vercel）怎麼部署
- 程式：`proxy-vercel/`（`api/evm.js`、`api/me/metaearth/did/didInfo.js`、`lib/proxy.js`、`lib/cors.js`）。Vercel 純函式不支援 `[...path]` 萬用路由，ME REST 直接放在唯一允許的路徑上，其他路徑 404。
- `lib/proxy.js` 是 `web/server/proxy.js` 的複本；`npm test` 會比對兩者，不一致就失敗。改了共用邏輯要複製過去並重新部署 Vercel。
- 部署：`cd proxy-vercel && npx vercel link --yes --project succession-registrar-proxy && npx vercel deploy --prod --yes`
- 測試網換位址：Vercel 專案設環境變數 `EVM_RPC`、`ME_REST`（沒設就用程式內預設值），Pages 端改 `wrangler.toml`。

## 前端在測試網連不上時
- 前端照常可用（快照模式），評審仍可看完整流程與交易雜湊；README 附 `cast receipt` 指令讓評審自己查。

## 「自己簽一次（真交易）」改由 Vercel 執行（2026-11-13）

**根因（實測）**：Cloudflare 免費方案每次呼叫最多 50 個子請求；一次開案要 60～71 個 RPC 請求（本機計數：舊版 71、新版 64），
正式站因此回「HTTP request failed」或等收據等到逾時（交易其實已上鏈，例如 0xf3ad…1521）。換方案也解決不了雙跳延遲，所以整個搬走：

- 執行：`proxy-vercel/api/try/{start,sign,info,stats,faucet,meid,meid-case,meid-sign,meid-stats,me-consent}.js`（me-consent 走 `lib/try-meconsent.js`，11/17 未部署） → `proxy-vercel/lib/try-entry.js` → `lib/try.js`（`web/server/try.js` 的複本，`web/test/proxy.test.mjs` 檢查一致）。直連測試網，`maxDuration` 60 秒，伺服器時限 45＋8 秒。
- 網站的 `/api/try/*` 由 `web/functions/api/try/[[path]].js` 原樣轉送到 `TRY_API`（`wrangler.toml` 的 vars，1 個子請求），前端不用改。本機 `wrangler pages dev` 要在本機直接跑：`.dev.vars` 加 `TRY_API=`（留空）。
- 金鑰改放 Vercel production env：`TRY_RELAY_KEY`、`TRY_OP_KEY`、`TRY_AP_KEY`、`TRY_HEIR_SEED`。設定＋重新部署：`bash .secrets/set_try_vercel.sh`（值從 `web/.dev.vars` 讀，不印出）。Cloudflare 上的 TRY_* secret 不再使用。
- 中途失敗可續做：同一位址再按一次，`startTry` 依鏈上狀態只補沒做完的步驟（登記、送件、完稅、提案、前兩位簽章、登記共有），每日額度只在走到「等你簽」才扣；停在別的狀態且錢包是別人的案件，開新案時自動跳過，不會卡住池子。
- 每日計數（11/17 起）數鏈上最近 24 小時的事件（`web/server/try-quota.js`），跨執行個體有效；讀不到鏈才退回記憶體計數。另有每位址 1 件、案件池、出資餘額三道鏈上限制。

## 「自己簽一次（真交易）」上線步驟（2026-11-12 分支 wallet-sign；本機已實測，尚未部署）
評審用自己的瀏覽器錢包只做鏈下 EIP-712 簽名；交易由 Pages Function `/api/try/*`（`web/server/try.js`）用拋棄式測試鑰代送。
Cloudflare 連不到測試網裸 IP，所以伺服器送交易經 Vercel 代理：Vercel 端只有請求帶對 `x-relay-token` 才放行 `eth_sendRawTransaction`，公開的 `/api/evm` 照樣只讀。

金鑰值在本機 `heirscan/.secrets/try-keys.json`（不進版控；`heirscan` 是程式庫資料夾，沿用舊名 HeirScan，路徑照舊）。**以下指令會互動式要你貼上值；不要把值寫進任何檔案、指令列歷史或對話。**

1. 先產生一段隨機字串當中繼通行碼（兩邊同一個值），例如 `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`。
2. Vercel 備援代理加環境變數並重新部署（`lib/proxy.js` 這次也改了：錢包需要的唯讀方法、OPTIONS／CORS、中繼送交易）：
   - `cd proxy-vercel && npx vercel env add RELAY_TOKEN production`（貼第 1 步的值）
   - `npx vercel deploy --prod --yes`
3. Cloudflare Pages secret（`cd web`，每一個都會提示貼上值）：

   | 名稱 | 值從哪裡來 | 用途 |
   |---|---|---|
   | `TRY_RELAY_KEY` | try-keys.json 的 `tryRelay.privateKey` | 中繼／出資；示範註冊表登記員、KYC 模擬發證者、代送評審簽章 |
   | `TRY_OP_KEY` | `tryOp.privateKey` | 體驗案件的經辦 |
   | `TRY_AP_KEY` | `tryAp.privateKey` | 體驗案件的覆核 |
   | `TRY_HEIR_SEED` | `heirSeed.privateKey` | 推導每件體驗案件前兩位繼承人的測試鑰 |
   | `TRY_RPC_TOKEN` | 第 1 步的值 | 經 Vercel 代理送交易的通行碼 |

   指令：`npx wrangler@4 pages secret put TRY_RELAY_KEY --project-name succession-registrar`（其餘四個同樣）。`tryIssuer` 只在本機備案件用，**不要**放上 Cloudflare。
4. （11/17 起已改數鏈上事件，這步不再需要；留作紀錄）每日上限跨機器準確：建 KV `npx wrangler@4 kv namespace create TRY_KV`，在 Pages 專案設定綁定名稱 `TRY_KV`（或在 `wrangler.toml` 加 `[[kv_namespaces]] binding = "TRY_KV" id = "<建立時回的 id>"`）。沒綁定也能用，但每日計數只在單一執行個體記憶體，上限不精確（另有「每位址 1 件」與「體驗案件池用完」兩道鏈上限制）。
5. 建置、部署：`npm run build && npx wrangler@4 pages deploy dist --project-name succession-registrar --branch main`
6. 部署後驗證：
   - `curl -s https://<網址>/api/try/info` 應回 `"chainId":400`、`"open":true`（`NOT_CONFIGURED` 表示 secret 沒設齊；`KEY_MISMATCH` 表示鑰和 `web/server/try-pool.json` 對不上）
   - `curl -s https://<網址>/api/try/stats` 回外部錢包真簽次數（從鏈上 ConsentGiven 事件數，排除本站自測錢包；`selfTest` 欄位是自測另計）
   - 用真的 MetaMask 走一次「自己簽一次（真交易）」分頁，確認加網路、簽名、收到 3,000 股。
   - 本機重跑端到端：`cd web && npx wrangler@4 pages dev dist --port 8788 --ip 127.0.0.1`（`.dev.vars` 放上表五個值＋`TRY_RPC=http://118.175.0.249:8545`，`.dev.vars` 已 gitignore）→ `python test/e2e_try_wallet.py`
7. 補體驗案件（池用完時）：`cd spike/evm && timeout 900 node make-try-pool.mjs 80`（補到 80 件，會重寫 `web/server/try-pool.json`），然後重新建置部署。目前池子大小與剩餘以 `GET /api/try/info` 為準（11/17 實測 poolSize 52、poolLeft 36）。

## 體驗 API 轉送密鑰與函式區域（2026-11-18 程式上線；11/19 密鑰啟用，見下）

### 轉送密鑰 `TRY_FORWARD_SECRET`（擋掉直接打 Vercel）
**問題（實測）**：Vercel 的 `/api/try/*` 可以繞過 Pages 直接呼叫（直接 curl 回 200），Pages 這一層的保護等於沒有。
**做法**：`web/functions/api/try/[[path]].js` 轉送時，若有 `TRY_FORWARD_SECRET` 就加 `x-hearthround-forward` 標頭，並把 `cf-connecting-ip` 以 `x-hearthround-client-ip` 轉給上游（目前只供記錄，不做計數）；
Vercel 唯一入口 `proxy-vercel/api/try/[action].js` 先用 `lib/try-entry.js` 的 `forwardGate` 檢查（固定時間比較），不符回 403 `{"ok":false,"code":"FORBIDDEN"}`。所有端點都擋，含唯讀的 `info`、`stats`、`meid-stats` 與 `me-consent` 的 GET（網站都經 Pages 轉送）。
**沒設時行為與以前完全相同**（Pages 送出的請求不加任何標頭、Vercel 不檢查），所以程式可以先上線，要不要啟用由本人決定。

啟用步驟（本人操作；值只在兩邊各貼一次，不寫進任何檔案、指令列歷史或對話）：
1. 產生一段隨機字串（例如 `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`）。
2. Cloudflare Pages（先做）：`cd web && npx wrangler@4 pages secret put TRY_FORWARD_SECRET --project-name succession-registrar`（貼上），再重新部署 Pages。此時 Vercel 還沒檢查，多帶的標頭不影響。
3. Vercel（後做）：`cd proxy-vercel && npx vercel env add TRY_FORWARD_SECRET production`（貼同一個值），再 `npx vercel deploy --prod --yes`。
   一定要先 Pages、再 Vercel：順序反過來時，中間這段網站的體驗功能會回 403。
4. 驗證：經 Pages 的 `/api/try/info`、`/api/try/me-consent?status=1` 仍回 200；直接打 Vercel 網址的 `/api/try/info` 回 403。
5. 回復：Vercel 刪掉 `TRY_FORWARD_SECRET` 並重新部署即可（Pages 多帶的標頭不影響）。

**11/19 啟用**：`.secrets/set_forward_secret.sh`（值存在 `.secrets/forward-secret.txt`，已 gitignore；腳本用 stdin 傳值、不印出，順序先 Pages 再 Vercel，最後 curl 驗證）。結果見下方「啟用紀錄」。

### Cloudflare WAF rate limiting 建議規則（本人在 Cloudflare 後台操作；門檻數值是推論，未實測）

位置：Cloudflare 控制台 → 網域（或 Pages 專案綁定的自訂網域）→ Security → WAF → Rate limiting rules → Create rule。
注意：`*.pages.dev` 子網域不能掛 WAF 規則（推論，依 Cloudflare 文件：WAF 規則套在自己管理的 zone 上）；要生效得先把站綁到本人自己的網域，否則只能靠程式內的上限（每日 20 件開案、me-consent 每日 12 件、每位址件數、水龍頭停止線）。

| 規則 | 條件（URI Path ＋方法） | 計數依據 | 建議門檻（推論） | 動作 |
|---|---|---|---|---|
| 開案 | 等於 `/api/try/start`，POST | 來源 IP | 每 IP 每分鐘 3 次 | Block 10 分鐘 |
| 水龍頭 | 開頭為 `/api/try/faucet`，POST | 來源 IP | 每 IP 每分鐘 2 次 | Block 10 分鐘 |
| ME 錢包開案 | 等於 `/api/try/me-consent`，POST | 來源 IP | 每 IP 每分鐘 3 次 | Block 10 分鐘 |
| 真 ME ID 案件 | 開頭為 `/api/try/meid-case`，POST | 來源 IP | 每 IP 每分鐘 3 次 | Block 10 分鐘 |
| 唯讀查詢（選配） | 開頭為 `/api/try/`，GET | 來源 IP | 每 IP 每分鐘 60 次 | Managed Challenge |

門檻理由（推論）：正常評審走一次體驗是 1 次開案＋1～2 次重按（接續同一件），一分鐘 3 次夠用；免費方案只能建 1 條、計數週期 10 秒，那就只建「開頭為 `/api/try/` 且方法 POST，每 10 秒 3 次，Block 1 分鐘」一條。上線後看 Security → Events 的命中數再調。

### 函式區域 `regions: ["hkg1"]`
`proxy-vercel/vercel.json` 加了 `"regions": ["hkg1"]`。原因：改前實測函式在 iad1 執行（回應標頭 `X-Vercel-Id` 為 `hkg1::iad1`），而測試網節點在亞洲，一次開案要 60～70 個 RPC 請求，每個都跨太平洋。
改善幅度要部署後才量得到（目前沒有數字）；部署後看回應標頭的函式區域，並跑一次端到端對照之前的開案／簽名秒數，**變慢就拿掉 `regions` 那一行重新部署即可回復**。

### me-consent 同場修正
- 開案成功但模擬甲／乙同意失敗時，再按一次會先補送缺的同意（`try-meconsent-core.js` 的 `missingSimConsents`），補齊才回給評審簽。
- 開案人、模擬甲、模擬乙的送出在同一執行個體內排隊；遇到 account sequence mismatch 類錯誤會重讀序號重試（最多 4 次）。
- 只把「開案人是本服務」的 `try-` 案件當成體驗案件（`ownTryCases`），別人開的同名前綴案件不接續、不計入每位址 2 件。
- 未改（現有設計）：全站每日上限在 REST 查詢失敗時仍放行，避免節點不穩時整個功能關掉。
