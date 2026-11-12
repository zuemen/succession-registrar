import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// 本機示範模式：只在開發伺服器生效（apply: "serve"），正式建置與 preview 不含這個端點。說明見 server/local-demo.mjs。
import { localDemo } from "./server/local-demo.mjs";

// 測試網 RPC 與 REST 都是 http：瀏覽器一律打同源的 /api，開發時由 Vite 代理，
// 正式站由 functions/api/（Cloudflare Pages Functions 讀鏈代理）轉送，避免混合內容與 CORS。
const EVM = process.env.EVM_RPC ?? "http://118.175.0.249:8545";
const ME = process.env.ME_REST ?? "http://118.175.0.249:1317";

export default defineConfig({
  plugins: [react(), localDemo()],
  server: {
    proxy: {
      "/api/evm": { target: EVM, changeOrigin: true, rewrite: () => "/" },
      "/api/me": { target: ME, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/me/, "") },
    },
  },
  preview: {
    proxy: {
      "/api/evm": { target: EVM, changeOrigin: true, rewrite: () => "/" },
      "/api/me": { target: ME, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/me/, "") },
    },
  },
});
