# 卸载 dsh-pwshx

> 官方卸载命令会清理 profile 的包与 bundle 选择，但**不会**清理 `dsh-deep-ptc-mode` 的补丁或用户目录里的备份文件。请按下面顺序操作。

## 1. 先恢复 dsh-deep-ptc-mode（重要）

本插件的「只保留 pwsh_safe」能力依赖于修改 `dsh-deep-ptc-mode/lib/model.mjs` 的 `terminal` 行（`disabled: true`）。**卸载前必须先运行**：

```powershell
node D:\Repos\dsh-pwshx\scripts\restore-deep-ptc.mjs --profile web
```

脚本幂等：未找到补丁时会提示「可能已恢复」并退出 0。运行后重启 dsh，确认官方 `pwsh` 工具恢复。

## 2. 官方卸载

```powershell
dsh plugin --profile web remove dsh-pwshx
```

或使用 DSH 的 **Plugins** 页面移除 `dsh-pwshx`。

官方卸载会清理：

| 项 | 位置 |
|---|---|
| 依赖声明 | `profiles/web/package.json` 的 `dependencies.dsh-pwshx` |
| bundle 选择 | `dsh.profile.bundles` 中的 `dsh-pwshx` |
| 安装的包 | `profiles/web/node_modules/dsh-pwshx`（link 指向 `D:\Repos\dsh-pwshx`，源目录保留） |
| lockfile 条目 | `profiles/web/pnpm-lock.yaml` |

## 3. 官方卸载不会清理的内容（本插件相关）

| 项 | 位置 | 处理建议 |
|---|---|---|
| `dsh-deep-ptc-mode` 的 `model.mjs` 补丁 | `profiles/web/node_modules/dsh-deep-ptc-mode/lib/model.mjs` | 已在第 1 步用 restore 脚本恢复 |
| `_fix` 旧补丁脚本 | 已移到 `D:\PortableApps\_backup\dsh-pwshx-fix-scripts-*` | 可保留或删除 |
| 安装期备份 | `D:\PortableApps\_backup\web-cordis.patch.yml.*.bak`、`dsh-deep-ptc-mode\*` | 自行决定是否删除 |
| 历史会话记录 | `~/.dsh\compress-recall.json`、`~/.dsh\sessions` | 属于会话数据，不是插件文件 |

## 4. 验证卸载干净

1. 重启 dsh。
2. `Tool.listTools` / 会话工具列表应恢复到卸载前状态：`pwsh_safe`、`pwsh7_status`、`pwsh7_install` 消失，官方 `pwsh` 工具存在（前提是未手动禁用 `tool-pwsh`）。
3. `profiles/web/cordis.patch.yml` 中不应再有 `pwshx` 或 `tool-pwsh` 条目（bundle patch 随包消失）。

## 5. 本插件自身的磁盘写入

| 写入点 | 说明 |
|---|---|
| `%TEMP%\dsh-pwshx-store-ui-*` | `pwsh7_install` 的 Store UI 脚本临时目录，`cleanupStoreUi` 会删除；进程被强杀时可能残留，可安全删除 |
| 无其他 | 插件代码不写用户配置、注册表、全局文件 |

## 6. 相关备份

- `D:\PortableApps\_backup\dsh-pwshx-cleanup-2026-11-17T15-47-07`（2026-11-17 清理前的完整源码备份）
- `D:\PortableApps\_backup\dsh-deep-ptc-mode\2026-11-17T17-56-27`（model.mjs / preset.json 原版）
- `D:\PortableApps\_backup\dsh-pwshx-fix-scripts-2026-11-17T17-57-08`（旧 Reapply 脚本与模板）
