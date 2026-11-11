import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 測試網 REST 是 http，瀏覽器直接打會遇到混合內容與 CORS；開發時走 Vite 代理
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/evm": { target: "http://118.175.0.249:8545", changeOrigin: true, rewrite: () => "/" },
      "/me": { target: "http://118.175.0.249:1317", changeOrigin: true, rewrite: (p) => p.replace(/^\/me/, "") },
    },
  },
});
