# 🥊 dsh-pwshx

> **你是否见过 AI 写的 PowerShell 命令，在转义层就阵亡了一半？**

单引号、双引号、反斜杠、`$` 展开、反引号、换行、中文……
每次让 AI 跑 PowerShell，都像在拆一颗引号做的炸弹。

`dsh-pwshx` 是一个 DSH 插件：模型要跑 PowerShell 时，把整个脚本**原样**交给 `pwsh_safe`，剩下的修复、检查、拦截、编码、版本保障，它全包。

```text
你的脚本（多行随便写）
   ↓
auto-fix（bash 习惯自动改写：ls -la → Get-ChildItem -Force）
   ↓
pscheck（23 条坑位规则：会炸的写法当场拦下并给改法）
   ↓
danger-gate（Format-Volume / rm -rf / 之类直接拒绝）
   ↓
base64 编码（纯 ASCII，引号 / $ / 反斜杠 / 中文全部安全）
   ↓
ctx.jobs（前台 / 超时转后台 / 显式后台）
   ↓
结果 + 退出码 + spill 路径 + [auto-fix] 明细 + [fixed script] + [sandbox] 标记
```

## 对比：以前 vs 现在

| 场景 | 以前 | 用了 `dsh-pwshx` |
| --- | --- | --- |
| 想输出 `他说:"你好"` | 转义套转义，祈祷能跑 | 原样写，原样跑 |
| 多行脚本 | 每行拼接、层层转义 | 整段直接贴 |
| `$env:PATH -replace ';',';'` | 连环事故 | 没事发生 |
| 中文输出 | 乱码 / 编码错误 | UTF-8 + chcp 65001，稳 |
| 以为在用 PowerShell 7 | 悄悄掉回 5.1，`&&` 直接报错 | gate 拦住，并告诉你怎么修 |
| 不知道实际跑的是哪个版本 | 猜 | `pwsh7_status` 直接报 |
| `npm install` / `cargo build` 跑很久 | 前台干等或超时被杀 | 前台超时自动转后台；也可 `run_in_background: true` |
| 沙箱拒绝写工作区外 | 只能换路 | `sandbox_permissions` + `justification` 原地申请升级 |

## 特性

- **转义免疫**：整段脚本 base64 传输，引号、`$`、反斜杠、换行、中文全部原样到达
- **auto-fix**：24 条规则，safe 级 17 条，把 bash 习惯自动改成 PowerShell 等价写法
- **pscheck**：23 条坑位规则（R1–R23），阻断级直接拒绝并给改法，建议级随结果提醒
- **danger-gate**：`Format-Volume` / `Clear-Disk` / `rm -rf /` / `setx` 等危险命令直接拒绝
- **版本 gate**：执行器不是 PowerShell 7+ 就拒绝，防止悄悄掉回 5.1
- **诊断 + 安装**：`pwsh7_status` 查版本/路径，`pwsh7_install` 从 Microsoft Store 自动安装
- **前台超时转后台**：默认 `promoteOnTimeout: true`，前台超时后 job 继续跑，任务不丢
- **后台无超时**：`run_in_background: true` 不设 executor deadline，长任务跑到底
- **沙箱升级**：`sandbox_permissions` + `justification`，用户审批后原地升级
- **中文友好**：UTF-8 代码页 bridge，中文输出不乱码
- **引号体检**：引号不配对时给出 `[warnings]` 提示，错误由 PowerShell 解析器报告，传输层不丢引号
- **零选择（可选）**：运行 `scripts/apply-deep-ptc-patch.mjs` 后，官方 `pwsh` 隐藏，`pwsh_safe` 是唯一执行入口

## 三个工具

| 工具 | 干什么 |
| --- | --- |
| `pwsh_safe` | **唯一执行入口**：auto-fix + pscheck + danger-gate + base64 + 前台/后台 + 前台超时转后台 + 沙箱升级 |
| `pwsh7_status` | 报告 `pwsh_safe` 的版本、路径，以及要改的 profile patch |
| `pwsh7_install` | 从 Microsoft Store 装 PowerShell 7（需要你确认 VPN 已关闭） |

## 输出字段（与官方 `pwsh` 对齐）

| 字段 | 说明 |
| --- | --- |
| `kind` | `foreground` / `background` / `promoted`（前台超时转后台） |
| `cwd` | 本次执行的工作目录 |
| `timeoutMs` | 实际生效的超时 |
| `sandbox` | `{ mode, denied, enforcement?, runnerFailed? }`——沙箱拒绝时 AI 能看到「是权限问题」 |
| `fixedScript` | 被 auto-fix 改写后的脚本全文（截断 4000 字符） |
| `hadErrors` | `exitCode === 0` 但 stderr 有内容——命令报错了但 PowerShell 返回成功 |
| `fixes` / `warnings` / `checks` | auto-fix 明细 / 警告 / 坑位检查结果 |
| `stdout` / `stderr` | 输出（含 `truncated` / `spillPath`） |

## 后台任务

### 前台超时自动转后台（promoteOnTimeout，默认开）

前台命令从开始就是 job：等待超过 `timeoutMs`（默认 120s）后不会杀掉，而是返回：

```jsonc
{ "kind": "promoted", "jobId": "pwsh-xxxxxxxx", "timeoutMs": 120000, "output": "…已有输出…" }
```

任务继续在后台跑；用 `job_output` 取后续输出、`job_kill` 停止。设 `promoteOnTimeout: false` 可回到「超时即杀」。

### 显式后台

```jsonc
// 长命令（npm install / cargo build / git clone 大仓库）
{
  "script": "npm install",
  "description": "install dependencies",
  "run_in_background": true
}
// → { "kind": "background", "jobId": "pwsh-xxxxxxxx", "cwd": "D:\\project" }
// 后台不设超时（onExpiry: none）；之后用 job_output 取输出、job_kill 停止
```

## 沙箱升级

```jsonc
// workspace-write 下写工作区外被拒时，原地申请升级（用户审批）
{
  "script": "Set-Content D:\\Repos\\other\\config.json '...'",
  "description": "write outside workspace",
  "sandbox_permissions": "danger-full-access",
  "justification": "need to update the other repo's config"
}
```

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `fixLevel` | `safe` | `safe` / `full` / `off` |
| `checkMode` | `block` | `block` / `warn` / `off` |
| `shell` | `pwsh` | `auto` / `pwsh` / `powershell51` |
| `timeoutMs` | `120000` | 单次前台等待超时（毫秒）；超时后默认转后台 |
| `maxEncodedChars` | `24000` | base64 编码后的最大字符数 |
| `overridePath` | `""` | **可选**：指定 pwsh.exe 路径（优先于自动探测）。**留空即自动探测** `%ProgramFiles%\PowerShell\7`、PATH、Microsoft Store 别名、Scoop、PowerShell 7 preview |
| `utf8Console` | `true` | 是否启用 UTF-8 代码页 bridge |
| `promoteOnTimeout` | `true` | 前台超时后是否把任务转后台（不杀）；`false` = 超时即杀 |

## 安装

```powershell
# npm 安装
dsh plugin --profile web add dsh-pwshx

# 本地开发：link 安装
dsh plugin --profile web add link:D:/Repos/dsh-pwshx
```

bundle 自带 `cordis.patch.yml` 会自动插入 `pwshx` 行并禁用 profile 层的官方 `tool-pwsh`，**不需要手写 profile patch**。

## 兼容性

| 组件 | 范围 |
| --- | --- |
| DSH | `>=0.2.1-rc.3 <0.3.0-0`，以及 `^0.3.0-alpha.1`（0.3 已实机启动验证） |
| Node.js | 建议 `24.22.3+`（dsh 0.3 的 engines 要求） |

0.3 适配点：`ToolArgsError` / `ToolContextUnavailableError` 错误分类、`terminal` 调用卡片与 `presentResult`、以及 dsh-tools 的 schema 契约测试（`test/dsh-0.3-contract.test.js`）。

## 零选择模式（可选）

想让 `pwsh_safe` 成为唯一 PowerShell 入口？运行一次：

```powershell
node scripts/apply-deep-ptc-patch.mjs
```

官方 `pwsh` 工具会被隐藏，模型只看到 `pwsh_safe`（+ `pwsh7_status` / `pwsh7_install`）。

- `dsh-deep-ptc-mode` 升级后重跑一次即可（幂等）。
- 卸载前运行 `node scripts/restore-deep-ptc.mjs` 恢复官方 `pwsh` 工具，详见 [docs/UNINSTALL.md](docs/UNINSTALL.md)。

## 模块结构

```text
lib/
├── core/        纯函数：fix / check / encode / herestring / rules / text（无 DSH 依赖，可单测）
│                pscheck 拆为 util / rules-a / rules-b / rules / engine 五个模块
├── dsh/         DSH 适配层：shell / sandbox / render / present
├── tool/        工具层：pwsh_safe 的 schema / pipeline / register / background / job-run
├── runtime/     PowerShell 7 运行时（11 个模块，见 lib/runtime/README.md）
│                util / constants / state / probe / detect / note
│                status / version-guard / install / dispatch / index
├── bridge/      UTF-8 代码页 bridge
└── config.js    配置默认值与归一化
```

## 从旧插件迁移

`dsh-pwshx` = `dsh-tool-pwsh-safe-plus` 0.2.13 + `dsh-win-pwsh7` 0.2.11 的合并版。

安装后请从 profile 移除旧的 `dsh-win-pwsh7` 与 `dsh-tool-pwsh-safe-plus`，避免：

- `pwsh7_status` / `pwsh7_install` 工具重名；
- 两个 `tool:pwsh-runtime` 提示段并存。

## License

MIT
