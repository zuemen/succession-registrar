import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./ErrorBoundary";
import "./styles.css";

// 11/18：網站剛重新部署時，開著舊頁面的人按到「用到才載入」的程式檔（舊檔名已不存在）會載入失敗；自動重新整理一次換成新版。
addEventListener("vite:preloadError", (e) => {
  try {
    if (sessionStorage.getItem("hr-reloaded")) return;
    sessionStorage.setItem("hr-reloaded", "1");
  } catch {
    return;
  }
  e.preventDefault();
  location.reload();
});

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary where="app">
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
