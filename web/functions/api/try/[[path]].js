// /api/try/*：「自己簽一次（真交易）」——評審只做鏈下 EIP-712 簽名，交易由伺服器的拋棄式測試鑰代送。邏輯見 ../../../server/try.js。
import { handleTry } from "../../../server/try.js";
import pool from "../../../server/try-pool.json" with { type: "json" };
export const onRequest = ({ request, env }) => handleTry(request, env, { pool });
