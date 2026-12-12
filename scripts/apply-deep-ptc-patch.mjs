#!/usr/bin/env node
/**
 * 给 dsh-deep-ptc-mode 的 model.mjs 打补丁：
 * 把 deriveDeepPtc 生成的 terminal 行（id = tool-pwsh）标记为 disabled: true，
 * 从而隐藏官方 pwsh 工具、让 pwsh_safe 成为唯一 PowerShell 入口。
 *
 * 这是「非绿色」修改：dsh-deep-ptc-mode 升级会覆盖它，升级后需重新运行本脚本；
 * 卸载 dsh-pwshx 前请运行 restore-deep-ptc.mjs 恢复。
 *
 * 用法：
 *   node scripts/apply-deep-ptc-patch.mjs [--profile web] [--file <model.mjs>]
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
if (text.includes("// dsh-pwshx: hide the official pwsh tool")) {
  console.log("已应用过，跳过: " + model);
  process.exit(0);
}

const anchor = "      name: 'dsh-deep-ptc-mode/terminal',\n      config: {";
if (!text.includes(anchor)) {
  console.error("未找到 terminal 行锚点；dsh-deep-ptc-mode 版本可能已变化，请人工检查。");
  process.exit(1);
}
const replacement = "      name: 'dsh-deep-ptc-mode/terminal',\n" +
  "      // dsh-pwshx: hide the official pwsh tool so pwsh_safe is the only PowerShell entry.\n" +
  "      // Run scripts/restore-deep-ptc.mjs before uninstalling dsh-pwshx.\n" +
  "      disabled: true,\n" +
  "      config: {";
text = text.replace(anchor, replacement);
fs.writeFileSync(model, text, "utf8");
console.log("已应用补丁: " + model);
console.log("重启 dsh 后生效（pwsh 工具消失，只剩 pwsh_safe）。");
