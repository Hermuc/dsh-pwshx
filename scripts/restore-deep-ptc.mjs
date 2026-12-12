#!/usr/bin/env node
/**
 * 移除 dsh-pwshx 对 dsh-deep-ptc-mode/lib/model.mjs 的补丁：
 * 删除 terminal 行的 disabled: true（以及两行说明注释）。
 *
 * 卸载 dsh-pwshx 前运行本脚本，恢复官方 pwsh 工具。
 *
 * 用法：
 *   node scripts/restore-deep-ptc.mjs [--profile web] [--file <model.mjs>]
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const args = process.argv.slice(2);
let profile = process.env.DSH_PROFILE || "web";
let file = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--profile" && args[i + 1]) profile = args[++i];
  else if (args[i] === "--file" && args[i + 1]) file = args[++i];
}
const model = file ?? path.join(os.homedir(), ".dsh", "profiles", profile, "node_modules", "dsh-deep-ptc-mode", "lib", "model.mjs");

if (!fs.existsSync(model)) {
  console.error("找不到 model.mjs: " + model);
  process.exit(1);
}
let text = fs.readFileSync(model, "utf8");
const block = "      // dsh-pwshx: hide the official pwsh tool so pwsh_safe is the only PowerShell entry.\n" +
  "      // Run scripts/restore-deep-ptc.mjs before uninstalling dsh-pwshx.\n" +
  "      disabled: true,\n";
if (!text.includes(block)) {
  console.log("未找到 dsh-pwshx 补丁（可能已恢复）: " + model);
  process.exit(0);
}
text = text.replace(block, "");
fs.writeFileSync(model, text, "utf8");
console.log("已恢复: " + model);
console.log("重启 dsh 后生效（官方 pwsh 工具恢复）。");
