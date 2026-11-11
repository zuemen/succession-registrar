// 用法：node src/cli.ts did <DID 號碼>   （預設讀測試網，唯讀）
import { inventoryL1 } from "./me.ts";

const [cmd, arg] = process.argv.slice(2);
if (cmd === "did" && arg) {
  console.log(JSON.stringify(await inventoryL1(arg), null, 2));
} else {
  console.log("用法：node src/cli.ts did <DID 號碼>");
}
