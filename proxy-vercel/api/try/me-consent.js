// /api/try/me-consent（ME 原生路線：用自己的 Meta Earth Wallet 簽同意；邏輯見 ../../lib/try-meconsent.js）
import { handleMeConsent } from "../../lib/try-meconsent.js";
import { preflight, withCors } from "../../lib/cors.js";

const NAMES = ["TRY_ME_MNEMONIC", "TRY_ME_RPC", "TRY_ME_CONTRACT", "TRY_ME_MIN_BALANCE", "TRY_ME_GAS_PRICE"];
const env = () => Object.fromEntries(NAMES.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const handle = async (request) => withCors(request, await handleMeConsent(request, env()));

export const OPTIONS = preflight;
export const GET = handle;
export const POST = handle;
