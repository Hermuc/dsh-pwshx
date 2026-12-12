/**
 * DSH 0.3.0-alpha.1 契约测试。
 *
 * 这里不重复 core/ 的业务用例，只锁「宿主契约」——升级 Harness 时如果工具定义、
 * 输出 schema、错误分类或卡片形状变了，这里会先红。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { assertSupportedJsonSchema, validateJsonSchemaValue, ToolArgsError } from "@deepseek-ai/dsh-tools";
import { OUTPUT_SCHEMA, PARAMETERS, REFUSED_BASE } from "../lib/tool/schema.js";
import { registerTool } from "../lib/tool/register.js";
import { presentCall, presentResult } from "../lib/dsh/present.js";
import { toolContextUnavailable } from "../lib/dsh/errors.js";
import { validateArgs } from "../lib/tool/pipeline.js";
import pkg from "../package.json" with { type: "json" };

const CONFIG = {
  fixLevel: "safe",
  checkMode: "block",
  shell: "pwsh",
  timeoutMs: 120000,
  maxEncodedChars: 24000,
  overridePath: "",
  utf8Console: true,
  promoteOnTimeout: true,
};

/** 一个只够 registerTool 使用的最小上下文。 */
function fakeContext() {
  const registered = [];
  return {
    registered,
    ctx: {
      logger: { warn() {}, error() {} },
      tools: { register(tool) { registered.push(tool); return () => {}; } },
      get() { return undefined; },
    },
  };
}

function foreground(overrides = {}) {
  return {
    kind: "foreground",
    cwd: "D:/work",
    refused: false,
    refusalReason: "",
    fixes: [],
    warnings: [],
    checks: [],
    exitCode: 0,
    signal: null,
    timedOut: false,
    aborted: false,
    stdout: { text: "ok", truncated: false },
    stderr: { text: "", truncated: false },
    ...overrides,
  };
}

test("0.3 支持本插件的 parameters / output schema", () => {
  assert.doesNotThrow(() => assertSupportedJsonSchema(PARAMETERS));
  assert.doesNotThrow(() => assertSupportedJsonSchema(OUTPUT_SCHEMA));
});

test("0.3 的输出校验接受前台与拒绝分支", () => {
  assert.deepEqual(validateJsonSchemaValue(OUTPUT_SCHEMA, foreground()), []);
  assert.deepEqual(
    validateJsonSchemaValue(OUTPUT_SCHEMA, { ...REFUSED_BASE, refusalReason: "blocked" }),
    []
  );
  assert.ok(validateJsonSchemaValue(OUTPUT_SCHEMA, { kind: "foreground" }).length > 0);
});

test("registerTool 产出的定义带 0.3 的 presentResult", () => {
  const { ctx, registered } = fakeContext();
  registerTool(ctx, CONFIG);
  const tool = registered[0];
  assert.equal(tool.name, "pwsh_safe");
  assert.equal(typeof tool.presentCall, "function");
  assert.equal(typeof tool.presentResult, "function");
});

test("presentCall：前台是 terminal，后台是 generic", () => {
  const foregroundCall = presentCall({ script: "Get-ChildItem\n", description: "list", workdir: "D:/work" });
  assert.equal(foregroundCall.card, "terminal");
  assert.equal(foregroundCall.title, "Get-ChildItem");
  assert.equal(foregroundCall.description, "list");
  assert.equal(foregroundCall.cwd, "D:/work");

  const backgroundCall = presentCall({ script: "Start-Sleep 10", description: "wait", run_in_background: true });
  assert.equal(backgroundCall.card, "generic");
  assert.equal(backgroundCall.kind, "execute");
  assert.equal(backgroundCall.rawInput, "Start-Sleep 10");
});

test("presentResult：只把有退出状态的前台结果升级为 terminal", () => {
  const terminal = presentResult({}, { isError: false, value: foreground() });
  assert.equal(terminal.card, "terminal");
  assert.equal(terminal.output, "ok");
  assert.equal(terminal.exitCode, 0);
  assert.equal("signal" in terminal, false);

  const withSignal = presentResult({}, { isError: false, value: foreground({ exitCode: null, signal: "SIGTERM" }) });
  assert.equal(withSignal.signal, "SIGTERM");
  assert.equal("exitCode" in withSignal, false);

  assert.equal(presentResult({}, { isError: false, value: { ...foreground(), kind: "background", jobId: "job-1" } }), undefined);
  assert.equal(presentResult({}, { isError: false, value: { ...foreground(), kind: "promoted", jobId: "job-1" } }), undefined);
  assert.equal(presentResult({}, { isError: false, value: { ...REFUSED_BASE } }), undefined);
  assert.equal(presentResult({}, { isError: true, value: foreground() }), undefined);
});

test("presentResult 保留 fixes 等模型可见信息", () => {
  const value = foreground({ fixes: [{ rule: "npm-cmd", notes: ["use npm.cmd"] }] });
  const view = presentResult({}, { isError: false, value });
  assert.match(view.output, /\[auto-fix\] npm-cmd/);
});

test("参数错误使用 0.3 的 ToolArgsError", () => {
  assert.throws(
    () => validateArgs({ script: "  ", description: "" }),
    (error) => {
      assert.ok(error instanceof ToolArgsError);
      assert.equal(error.code, "INVALID_ARGS");
      assert.equal(error.violations.length, 2);
      return true;
    }
  );
  assert.doesNotThrow(() => validateArgs({ script: "Get-ChildItem", description: "list" }));
});

test("缺服务错误带 TOOL_CONTEXT_UNAVAILABLE code", () => {
  const error = toolContextUnavailable("jobs unavailable");
  assert.equal(error.name, "ToolContextUnavailableError");
  assert.equal(error.code, "TOOL_CONTEXT_UNAVAILABLE");
  assert.match(error.message, /jobs unavailable/);
});

test("package.json 的 dsh 版本范围覆盖 0.3.0-alpha.1", () => {
  assert.match(pkg.engines.dsh, /\^0\.3\.0-alpha\.1/);
  assert.equal(pkg.version, "0.2.0");
});
