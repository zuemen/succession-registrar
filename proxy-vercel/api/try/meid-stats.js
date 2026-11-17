// /api/try/meid-stats（邏輯見 ../../lib/try-entry.js）
import { handle, preflight } from "../../lib/try-entry.js";

export const OPTIONS = preflight;
export const GET = handle;
export const POST = handle;
