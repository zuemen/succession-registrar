import { Component, type ReactNode } from "react";

// 11/18 穩定度檢查：整站原本沒有錯誤邊界，任何一個元件丟例外（例如讀鏈回傳格式出乎意料）整頁會變白。
// 包住每一頁的內容（換頁時以 key 重置）與整個 App：出錯只顯示一段說明＋重新整理按鈕，頁首導覽照常可用。
type Props = { children: ReactNode; where?: string };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: Error): State {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("[頁面錯誤]", this.props.where ?? "", error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="err" role="alert" data-testid="error-boundary">
        <p>
          <b>這一頁暫時顯示不出來。</b>
          可能是測試網回傳的資料格式不如預期，或網站剛好在更新。其他分頁不受影響；鏈上的案件與紀錄也不受影響。
        </p>
        <p>
          <button type="button" onClick={() => location.reload()}>重新整理</button>{" "}
          <a href="#demo" onClick={() => this.setState({ error: null })}>回首頁</a>
        </p>
        <p className="hint">錯誤摘要：{String(this.state.error.message || this.state.error).slice(0, 160)}</p>
      </div>
    );
  }
}
