#!/usr/bin/env node
// bind.mjs — ME 測試網：用 ME ID 主帳戶綁「同一把鑰」的 EVM 子帳戶（MsgCreateSubAccount）。
//
//   node bind.mjs <主帳戶 me1…>          只檢查＋模擬，不會送任何交易（預設）
//   node bind.mjs <主帳戶 me1…> send     檢查＋模擬都過，且你輸入 YES 才廣播
//
// 助記詞：隱藏輸入（畫面不顯示），只在記憶體裡用，不寫檔、不印出、不送網路。
// 只連測試網 mechain_400-1（啟動時會核對 chain-id，不符就停）。
import readline from "node:readline";
import * as L from "./lib.mjs";

const args = process.argv.slice(2);
// 主帳戶位址一律由命令列或環境變數 ME_MAIN 給，不寫死在程式裡（個人帳戶位址不進版控）
const TARGET = args.find((a) => a.startsWith("me1")) ?? process.env.ME_MAIN;
if (!TARGET) {
  console.error("用法：node bind.mjs <主帳戶 me1…> [send]（或設環境變數 ME_MAIN）");
  process.exit(2);
}
const SEND = args.includes("send");
const line = (s = "") => console.log(s);

function askHidden(q) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    let muted = false;
    rl._writeToOutput = (s) => { if (!muted) rl.output.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write("\n"); res(a); });
    muted = true;
  });
}
function ask(q) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => { rl.close(); res(a.trim()); });
  });
}
function stop(msg, code = 1) { line(); line("停止：" + msg); process.exit(code); }

// 未預期錯誤：只印訊息第一行，避免帶出任何輸入
process.on("uncaughtException", (e) => stop("程式錯誤：" + String(e?.message ?? e).split("\n")[0]));
process.on("unhandledRejection", (e) => stop("程式錯誤：" + String(e?.message ?? e).split("\n")[0]));

line("=== ME 測試網 子帳戶綁定工具（" + (SEND ? "送出模式" : "只檢查模式，不會送交易") + "）===");
line("主帳戶：" + TARGET);

// 0. 只限測試網
const node = await L.getChainId();
if (node.network !== L.NET.chainId) stop(`連到的鏈是 ${node.network}，不是測試網 ${L.NET.chainId}。`);
line(`鏈：${node.network}（節點版本 ${node.version}）`);

// 1. 鏈上現況（不需要助記詞）
const info = await L.didByAddress(TARGET);
if (!info) stop("這個位址在測試網沒有 ME ID（DID）。");
line(`ME ID：${info.did}　狀態 ${info.status}　KYC ${info.kycLevel}`);
if (info.sub_account) {
  line(`已經有子帳戶：${info.sub_account}（0x${L.hex(L.fromMe(info.sub_account))}）。一個 ME ID 只能綁 1 個，不用再做。`);
  process.exit(0);
}
const acc = await L.getAccount(TARGET);
const bal = await L.getBalance(TARGET);
line(`餘額：${bal} umec　鏈上公鑰：${acc?.pubKey ? acc.pubKey["@type"] : "尚未登記（還沒送過交易）"}`);

// 2. 助記詞 → 找出是哪一把鑰、哪種位址算法
let mnemonic = await askHidden("貼上助記詞後按 Enter（畫面不會顯示）：");
let found;
try { found = L.findKey(mnemonic, TARGET); } finally { mnemonic = null; }
line();
line("比對結果（20 個候選：路徑 60／118 × 索引 0～4 × Keccak／RIPEMD）：");
for (const t of found.tried) if (t.hit) line(`  符合 → 路徑 ${t.path}，${t.algo === "keccak" ? "Keccak（Ethermint ethsecp256k1）" : "RIPEMD（Cosmos secp256k1）"}`);
if (!found.match) stop("20 個候選都不等於主帳戶位址：這組助記詞不是這個帳戶（或錢包用了其他路徑）。沒有送任何東西。");
const m = found.match;
const signer = { priv: m.priv, pub: m.pub, algo: m.algo };

// 3. 本地檢查鏈上規則（讀 me-hub 99b3e42d x/kyc/keeper/msg_server_sub_account.go）
const sub = L.subAccountFor(m.pub);
line(`子帳戶候選（同一把鑰的 Keccak 位址）：${sub.subAccount}（0x${L.hex(L.fromMe(sub.subAccount))}）`);
if (m.algo === "keccak") {
  line();
  line("注意：你的主帳戶是 Keccak（Ethermint）帳戶。鏈上規則：");
  line("  ・主帳戶送交易時，公鑰型別只能是 ethsecp256k1（位址要對得上），");
  line("  ・MsgCreateSubAccount 看到主帳戶公鑰是 ethsecp256k1 就回錯誤 108：main account is an eth account and cannot create sub account。");
  line("  ・同一把鑰的 Keccak 位址就是主帳戶自己；換別的索引或路徑又會被「不是同一把私鑰」擋下。");
  line("  → 這個主帳戶在目前測試網規則下建不了子帳戶。下面仍用正確格式做一次模擬，讓鏈自己回答（不上鏈、不花費）。");
}

const msg = L.anyMsgCreateSubAccount({ creator: TARGET, ...sub });
const prep = await L.prepare({ signer, address: TARGET, messages: [msg], memo: "bind sub-account" });
line();
if (!prep.ok) {
  line("模擬結果：失敗（鏈的回覆如下，沒有送出任何交易）");
  line("  " + prep.error);
  if (/eth account and cannot create sub account/.test(prep.error)) line("  → 就是上面說的錯誤 108：Keccak 主帳戶不能建子帳戶。請看 README「失敗時怎麼辦」。");
  else if (/insufficient/i.test(prep.error)) line("  → 餘額不足：先到水龍頭領測試幣。");
  stop("模擬沒過，不送交易。");
}
line(`模擬成功：預估 gas ${prep.gasUsed}，上限 ${prep.gasLimit}，手續費 ${prep.fee} umec（${Number(prep.fee) / 1e6} MEC）`);
if (bal < prep.fee) stop(`餘額 ${bal} umec 不夠付 ${prep.fee} umec，先到水龍頭領測試幣再跑。`);
if (!SEND) { line("只檢查模式，沒有送出。要送出請加 send 再跑一次。"); process.exit(0); }

// 4. 廣播（輸入 YES 才送）
line();
line(`即將把 ${sub.subAccount} 永久綁到 ME ID ${info.did}（綁了不能改、不能刪）。`);
if ((await ask("確定請輸入 YES（大寫）：")) !== "YES") stop("沒有輸入 YES，未送出。", 0);
const r = await L.broadcast(prep.txBytes);
if (!r.ok) stop(`送出失敗（${r.stage ?? ""} code ${r.code ?? "?"}）：${r.error}${r.txhash ? "\ntxhash：" + r.txhash : ""}`);
line(`已上鏈：txhash ${r.txhash}，高度 ${r.height}`);

// 5. 用 REST 驗證
const after = await L.didInfo(info.did);
const back = await L.didBySubAccount(sub.subAccount);
line(`驗證 didInfo.sub_account = ${after?.sub_account}`);
line(`反查子帳戶 → ${JSON.stringify(back).slice(0, 200)}`);
line(after?.sub_account === sub.subAccount ? "成功：子帳戶已綁定。" : "上鏈了但 didInfo 還沒顯示，過 10 秒用 README 的網址再查一次。");
