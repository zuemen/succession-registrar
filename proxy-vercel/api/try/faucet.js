// /api/try/faucet（W-D 生前設定頁：領示範資產）（邏輯見 ../../lib/try-entry.js）
import { handle, preflight } from "../../lib/try-entry.js";

export const OPTIONS = preflight;
export const GET = handle;
export const POST = handle;
