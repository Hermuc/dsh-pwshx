/**
 * 工具对外契约：描述、参数 schema、输出 schema、拒绝骨架。
 * 纯数据 + 纯函数，不依赖 DSH 上下文，便于单测与复用。
 */

/** 拒绝执行时返回的固定骨架（与成功结果同形，便于 UI 渲染）。 */
export const REFUSED_BASE = Object.freeze({
  exitCode: null,
  signal: null,
  timedOut: false,
  aborted: false,
  refused: true,
  stdout: { text: "", truncated: false },
  stderr: { text: "", truncated: false },
});

export function toolDescription() {
  return (
    "Run a PowerShell script on Windows through the DSH pwsh executor. " +
    "Two protections in one call: (1) the script is auto-fixed for common Bash-isms before execution " +
    "(ls -la -> Get-ChildItem -Force, export X=Y -> $env:X='Y', /dev/null -> $null, CRLF/pasted prompts/" +
    "backslash continuations, and more); (2) the fixed script is base64-encoded so quotes, $, backslashes, " +
    "newlines and CJK text arrive exactly as written — no escaping gymnastics. " +
    "Write the script naturally as a multiline string. Each call runs in a fresh pwsh process: no state " +
    "(cwd, variables, functions) persists between calls — pass workdir instead of using cd. " +
    "Paths use native Windows form (C:\\...). Runs under the same sandbox as the built-in PowerShell executor " +
    "(ConstrainedLanguage in read-only mode, spills long output, enforces timeouts). " +
    "Blocking pitfalls (e.g. bare npm/npx/pnpm without .cmd) are refused with a fix suggestion instead of running. " +
    "The result always reports what was auto-fixed and what was only warned about."
  );
}

const FOREGROUND_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", const: "foreground" },
    cwd: { type: "string" },
    timeoutMs: { type: "number" },
    exitCode: { oneOf: [{ type: "integer" }, { type: "null" }] },
    signal: { oneOf: [{ type: "string" }, { type: "null" }] },
    timedOut: { type: "boolean" },
    aborted: { type: "boolean" },
    stopped: { type: "string" },
    refused: { type: "boolean" },
    refusalReason: { type: "string" },
    stdout: {
      type: "object",
      additionalProperties: false,
      properties: {
        text: { type: "string" },
        truncated: { type: "boolean" },
        spillPath: { type: "string" },
      },
      required: ["text", "truncated"],
    },
    stderr: {
      type: "object",
      additionalProperties: false,
      properties: {
        text: { type: "string" },
        truncated: { type: "boolean" },
        spillPath: { type: "string" },
      },
      required: ["text", "truncated"],
    },
    fixes: { type: "array", items: { type: "object", additionalProperties: true } },
    warnings: { type: "array", items: { type: "object", additionalProperties: true } },
    checks: { type: "array", items: { type: "object", additionalProperties: true } },
    fixedScript: { type: "string" },
    hadErrors: { type: "boolean" },
    sandbox: {
      type: "object",
      additionalProperties: false,
      properties: {
        mode: { type: "string" },
        denied: { type: "boolean" },
        enforcement: { type: "string" },
        runnerFailed: { type: "boolean" },
      },
      required: ["mode", "denied"],
    },
  },
  required: ["exitCode", "signal", "timedOut", "aborted", "refused", "stdout", "stderr"],
};

const BACKGROUND_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", const: "background" },
    jobId: { type: "string" },
    cwd: { type: "string" },
  },
  required: ["kind", "jobId", "cwd"],
};

/** 前台等待超时后 promote 到后台的返回契约（与官方 dsh-tool-pwsh 的 promoted 同构）。 */
const PROMOTED_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", const: "promoted" },
    jobId: { type: "string" },
    cwd: { type: "string" },
    timeoutMs: { type: "number" },
    output: { type: "string" },
    refused: { type: "boolean" },
    refusalReason: { type: "string" },
    fixes: { type: "array", items: { type: "object", additionalProperties: true } },
    warnings: { type: "array", items: { type: "object", additionalProperties: true } },
    checks: { type: "array", items: { type: "object", additionalProperties: true } },
    fixedScript: { type: "string" },
  },
  required: ["kind", "jobId", "cwd", "timeoutMs"],
};

/** 前台结果、后台启动回执、promote 回执的联合契约（与官方 dsh-tool-pwsh 同构）。 */
export const OUTPUT_SCHEMA = {
  oneOf: [FOREGROUND_OUTPUT_SCHEMA, BACKGROUND_OUTPUT_SCHEMA, PROMOTED_OUTPUT_SCHEMA],
};

/** Only advertised when the composition has a confining executor (see register.js). */
export const SANDBOX_PARAMETERS = {
  sandbox_permissions: {
    type: "string",
    description: "The wider sandbox mode to request for this call (for example 'danger-full-access'). Requires justification; the user approves or rejects it before anything executes.",
  },
  justification: {
    type: "string",
    description: "Required with sandbox_permissions: one sentence for the user explaining why this exact command needs the wider access. Use the language of the user's current request.",
  },
};

export const PARAMETERS = {
  type: "object",
  properties: {
    script: {
      type: "string",
      description:
        "The full PowerShell script to execute, as a line or multiline string. Do NOT escape quotes or backslashes — write it exactly as it should run. Common Bash-isms are detected and fixed automatically.",
    },
    description: {
      type: "string",
      description: "Clear, concise description of what this script does in active voice, 5-10 words (shown in the UI).",
    },
    workdir: {
      type: "string",
      description: "Working directory for this call. Defaults to the session workspace; a relative path resolves against it.",
    },
    timeoutMs: {
      type: "number",
      description: "Timeout in milliseconds (default 120000). The process is killed on expiry. Ignored when run_in_background is true.",
    },
    run_in_background: {
      type: "boolean",
      description: "Run the script as a managed background job and return its jobId immediately (collect with job_output, stop with job_kill). Use for long commands such as npm install, cargo build, or large clones.",
    },
  },
  required: ["script", "description"],
};
