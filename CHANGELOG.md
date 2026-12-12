# Changelog

## 0.2.0

- 适配 **dsh 0.3.0-alpha.1**：`engines.dsh` 扩展为 `>=0.2.1-rc.3 <0.3.0-0 || ^0.3.0-alpha.1`；`@deepseek-ai/dsh-tools` 的 schema 校验、工具注册与卡片契约已实测通过（`test/dsh-0.3-contract.test.js`）。
- 适配：参数错误改用 `ToolArgsError`（`INVALID_ARGS`），缺 jobs 服务改用 `ToolContextUnavailableError`；旧宿主没有后者时由 `lib/dsh/errors.js` 退化为同 code 的 `Error`，插件仍可加载。
- 适配：新增 `lib/dsh/present.js`——前台调用返回 `terminal` 卡片（cwd/命令/退出状态），后台返回 `generic`；新增 `presentResult`，拒绝/后台/超时提升保留原始结果，避免丢 fixes/warnings。
- 功能：新增 `promoteOnTimeout`（默认 `true`）——前台命令超时后自动转后台，返回 `{ kind: "promoted", jobId, timeoutMs, output }`，任务不丢；`false` 时回到「超时即杀」。
- 功能：后台任务改用 `onExpiry: "none"`，不再受 `timeoutMs` 限制（与官方 `dsh-tool-pwsh` 一致）。
- 新增 `lib/tool/job-run.js`：前台/后台共用的 job 生命周期适配（从官方 `dsh-tool-pwsh` 的 `startJob` / `waitOnJob` 裁剪）。
- 输出 schema 增加 `promoted` 分支；`render.js` 显示 job id、超时与已有输出。
- 测试：新增 `test/pipeline-promote.test.js`（7 例：前台完成 / promote / 后台 / 回退 / 渲染）。
- 绿色化：`- id: tool-pwsh` 的禁用从用户 profile patch 移入本 bundle 的 `cordis.patch.yml`，安装时生效、卸载时随 bundle 自动失效；profile 中不再需要手写 `pwshx` / `tool-pwsh` 条目。
- 零选择：新增 `scripts/apply-deep-ptc-patch.mjs`（给 `dsh-deep-ptc-mode` 的 `terminal` 行加 `disabled: true`，让 `pwsh_safe` 成为唯一 PowerShell 入口）与 `scripts/restore-deep-ptc.mjs`（卸载前恢复）；两者幂等、支持 `--file` 测试。
- 文档：新增 `docs/UNINSTALL.md`，列明官方卸载会清理/不会清理的内容与验证步骤。
- 清理：`pscheck-selftest.js`（77 条用例 / 392 行）移出生产链到 `test/fixtures/`，插件加载不再带 8,122 字节测试数据。
- 清理：npm 包不再包含 `docs/`（26,451 字节），避免随包发布本机用户名与绝对路径。
- 清理：`lib/dsh/sandbox.js` 的 `resolveStandingPolicy` 复用 `lib/dsh/shell.js` 的 `resolveSandboxPolicy`，消除重复实现。
- 文案：`client.js` 8 种语言的「pwsh tool」统一为「pwsh_safe」（56 处），与官方 `pwsh` 已隐藏的事实一致。
- 测试：新增 `test/runtime-install.test.js`（5 例），覆盖 `runInstall` 早退分支与 `storeUiJobSpec` 结构。

## 0.1.0

- **合并** `dsh-tool-pwsh-safe-plus`（0.2.13）与 `dsh-win-pwsh7`（0.2.11）为一个插件。
- 新增 `lib/runtime/`：PowerShell 7 检测、gate、状态报告、Store 安装。
- 新增 `lib/bridge/utf8-console.js`：UTF-8 代码页 bridge（独立模块）。
- gate 同时保护 `pwsh` 与 `pwsh_safe`（修复旧版只拦 `pwsh` 的缺口）。
- 保留原有 `pwsh_safe` 能力（auto-fix / pscheck / base64 / here-string）。
- 配置合并为 7 个键：`fixLevel` / `checkMode` / `shell` / `timeoutMs` / `maxEncodedChars` / `overridePath` / `utf8Console`。
