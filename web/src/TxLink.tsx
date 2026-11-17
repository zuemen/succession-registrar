import { short } from "./data";

// 全站交易雜湊的連結（W-G）。ME 測試網查不到公開的 EVM 區塊瀏覽器（2026-11-13 查證，見 docs/），
// 所以連到本站的「交易查詢」頁（#tx/<雜湊>：經 /api/evm 讀收據與事件解碼）。日後有官方瀏覽器時只要改 txUrl。
export const txUrl = (h: string) => `#tx/${h}`;

export function TxLink({ h, n = 10, full = false }: { h?: string; n?: number; full?: boolean }) {
  if (!h) return null;
  return (
    <a className="txlink" href={txUrl(h)} title={`在交易查詢頁看 ${h}`}>
      <code title={h}>{full ? h : short(h, n)}</code>
    </a>
  );
}
