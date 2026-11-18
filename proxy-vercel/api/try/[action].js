// /api/try/:action —— 十個體驗端點合成一支函式（Vercel Hobby 方案一次部署最多 12 支 Serverless Functions）。
// 網址不變：start / sign / info / stats / faucet / meid / meid-case / meid-sign / meid-stats 走 ../../lib/try-entry.js（依 pathname 分派），
// me-consent 走 ../../lib/try-meconsent.js（用到才載入 @cosmjs，其他端點不受影響）。
import { handle as handleTryEntry, preflight } from "../../lib/try-entry.js";
import { withCors } from "../../lib/cors.js";

const ME_NAMES = ["TRY_ME_MNEMONIC", "TRY_ME_RPC", "TRY_ME_CONTRACT", "TRY_ME_MIN_BALANCE", "TRY_ME_GAS_PRICE", "TRY_ME_REST", "TRY_ME_DAILY"];
const meEnv = () => Object.fromEntries(ME_NAMES.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

const handle = async (request) => {
  const action = new URL(request.url).pathname.replace(/^\/api\/try\/?/, "").replace(/\/+$/, "");
  if (action === "me-consent") {
    const { handleMeConsent } = await import("../../lib/try-meconsent.js");
    return withCors(request, await handleMeConsent(request, meEnv()));
  }
  return handleTryEntry(request);
};

export const OPTIONS = preflight;
export const GET = handle;
export const POST = handle;
