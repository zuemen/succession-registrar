// 產生拋棄式 demo 金鑰（測試網專用）。助記詞只寫進 heirscan/.secrets/demo-keys.json（.gitignore 擋），不印出；只印位址。
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROLES = ["deployer", "oracle", "household", "A", "B", "W"];
const here = dirname(fileURLToPath(import.meta.url));
export const SECRET = resolve(here, "../../.secrets/demo-keys.json");

export async function loadWallets(prefix = "me") {
  const m = JSON.parse(readFileSync(SECRET, "utf8"));
  const out = {};
  for (const r of ROLES) {
    const w = await DirectSecp256k1HdWallet.fromMnemonic(m[r], { prefix });
    out[r] = { wallet: w, address: (await w.getAccounts())[0].address };
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(SECRET)) {
    mkdirSync(dirname(SECRET), { recursive: true });
    const m = {};
    for (const r of ROLES) m[r] = (await DirectSecp256k1HdWallet.generate(24, { prefix: "me" })).mnemonic;
    writeFileSync(SECRET, JSON.stringify(m, null, 2), { mode: 0o600 });
    console.log("已產生新的拋棄式金鑰（助記詞只在 .secrets，不印出）");
  }
  const w = await loadWallets();
  const addrs = Object.fromEntries(ROLES.map((r) => [r, w[r].address]));
  writeFileSync(resolve(here, "addresses.json"), JSON.stringify(addrs, null, 2) + "\n");
  console.log(JSON.stringify(addrs, null, 2));
}
