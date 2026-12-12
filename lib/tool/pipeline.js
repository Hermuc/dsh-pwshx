/**
 * 执行流水线：fix → check → gate → base64 → ctx.shell。
 * 只依赖 core/ 与 dsh/shell，不碰工具注册，方便单测与复用。
 */
import { toolArgsError, toolContextUnavailable } from "../dsh/errors.js";
import { fix } from "../core/fixer.js";
import { check, formatHits } from "../core/pscheck.js";
import { filterChecks } from "../core/checkgate.js";
import { executionGate } from "../core/danger-gate.js";
import { encodeScript } from "../core/encode.js";
import { buildShellSpec, runViaShell } from "../dsh/shell.js";
import { approveSandboxEscalation, resolveStandingPolicy } from "../dsh/sandbox.js";
import { startJob, waitOnJob } from "./job-run.js";
import { REFUSED_BASE } from "./schema.js";
import { resolveWorkdirPath, sessionCwd } from "./session.js";

/**
 * 校验工具参数；不合法抛 ToolArgsError——DSH 0.3 会把它当作「模型可修正的参数错误」
 * 回给模型（而不是普通执行失败）。
 * @param {any} args
 */
export function validateArgs(args) {
  const violations = [];
  if (typeof args?.script !== "string" || args.script.trim().length === 0) {
    violations.push("pwsh_safe needs a non-empty string script");
  }
  if (typeof args?.description !== "string" || args.description.trim().length === 0) {
    violations.push("pwsh_safe needs a non-empty string description");
  }
  if (violations.length > 0) throw toolArgsError(violations);
}

/**
 * 跑完整流水线。
 * @param {any} ctx
 * @param {any} args
 * @param {any} exec
 * @param {import("../config.js").PluginConfig} config
 * @returns {Promise<any>}
 */
export async function executePipeline(ctx, args, exec, config) {
  validateArgs(args);
  const timeoutMs =
    Number.isFinite(args?.timeoutMs) && args.timeoutMs > 0 ? Math.floor(args.timeoutMs) : config.timeoutMs;

  // ⓪ 沙箱升级：在修复/检查之前解析，审批通过才把更宽的模式带下去
  const standing = resolveStandingPolicy(ctx, exec);
  let approvedMode;
  if (args?.sandbox_permissions !== undefined || args?.justification !== undefined) {
    approvedMode = await approveSandboxEscalation(ctx, args?.sandbox_permissions, args?.justification, exec, standing);
  }
  const policy = approvedMode === undefined ? standing : { ...(standing ?? {}), mode: approvedMode };

  // ① 前置修复（明文阶段，所以能看穿、能改写）
  const fx =
    config.fixLevel === "off"
      ? { fixed: args.script, changed: false, fixes: [], warnings: [], platform: "win32", shell: config.shell, level: "off" }
      : fix(args.script, { platform: "win32", shell: config.shell, level: config.fixLevel });

  // ② 坑位静态检查（阻断级直接拒绝，绝不执行）
  //    R3/R11 只在 PowerShell 5.1 成立；pwsh 7 下必须过滤，否则正常的 && 会被误拒。
  let advisory = [];
  if (config.checkMode !== "off") {
    const chk = check(fx.fixed);
    const applicable = filterChecks(chk.all, config.shell);
    const blocking = applicable.filter((r) => r.severity === "blocking");
    advisory = applicable.filter((r) => r.severity === "advisory");
    if (config.checkMode === "block" && blocking.length > 0) {
      return {
        ...REFUSED_BASE,
        refusalReason:
          "blocking PowerShell pitfall(s) detected — not executed. Apply the suggested fix and retry:\n" +
          formatHits(blocking, "zh"),
        fixes: fx.fixes,
        warnings: fx.warnings,
        checks: blocking.map((r) => ({ id: r.id, title: r.title, fix: r.fix })),
      };
    }
  }

  // ③ 危险命令闸（防止被修复「洗白」后执行破坏性命令）
  const gate = executionGate(fx.fixed);
  if (gate !== null) {
    return {
      ...REFUSED_BASE,
      refusalReason: "dangerous command — refused auto-execution: " + gate,
      fixes: fx.fixes,
      warnings: fx.warnings,
      checks: advisory.map((r) => ({ id: r.id, title: r.title, fix: r.fix })),
    };
  }

  // ④ Base64（此时才是密文；前面的检查全部完成）
  const { invocation } = encodeScript(fx.fixed, { maxChars: config.maxEncodedChars });

  // ⑤ 执行目录
  const cwd = await sessionCwd(ctx, exec);
  const workdir = resolveWorkdirPath(args?.workdir, cwd);

  // 审计字段先算好：前台 job 化与普通前台都要用
  const fixedScript = fx.changed
    ? (fx.fixed.length > 4000 ? fx.fixed.slice(0, 4000) + "\n…[truncated at 4000 chars]" : fx.fixed)
    : undefined;
  const base = {
    kind: "foreground",
    cwd: workdir,
    refused: false,
    refusalReason: "",
    fixes: fx.fixes,
    warnings: fx.warnings,
    checks: advisory.map((r) => ({ id: r.id, title: r.title, fix: r.fix })),
    ...(fixedScript === undefined ? {} : { fixedScript }),
  };

  // ⑥ 后台任务：onExpiry: 'none'——后台不设 executor deadline，长任务跑到底
  const registry = typeof ctx.get === "function" ? ctx.get("jobs") : ctx.jobs;
  const jobsAvailable = registry !== undefined && registry !== null && typeof registry.start === "function";
  if (args?.run_in_background === true) {
    if (!jobsAvailable) {
      throw toolContextUnavailable(
        "pwsh_safe run_in_background requires the jobs service (ctx.jobs); none is available in this composition"
      );
    }
    const spec = buildShellSpec(ctx, { command: invocation, timeoutMs, workdir, onExpiry: "none" }, exec, policy);
    const jobId = startJob(registry, ctx, spec, args, exec).id;
    return { kind: "background", jobId, cwd: workdir };
  }

  // ⑦ 前台：默认 job 化——等待超时后 promote 到后台（任务继续跑），而不是杀掉
  if (jobsAvailable && config.promoteOnTimeout !== false) {
    let spec;
    let attached;
    try {
      spec = buildShellSpec(ctx, { command: invocation, timeoutMs, workdir, onExpiry: "none" }, exec, policy);
      attached = startJob(registry, ctx, spec, args, exec);
    } catch (error) {
      // admission 被拒（owner job 上限、无 controller 等）→ 回退到前台 deadline kill
      ctx.logger?.warn?.("pwsh_safe: job registration refused, running in the foreground with the timeout kill instead: " + String(error));
    }
    if (attached !== undefined) {
      const out = await waitOnJob(registry, attached, exec, spec, base);
      const hadErrors = out.exitCode === 0 && (out.stderr?.text ?? "").trim().length > 0;
      return { ...out, ...(hadErrors ? { hadErrors } : {}) };
    }
  }

  // ⑧ 回退：无 jobs 或 promoteOnTimeout=false——走 executor deadline kill（与官方无 registry 时一致）
  const result = await runViaShell(
    ctx,
    { command: invocation, timeoutMs, workdir, signal: exec?.signal },
    exec,
    policy
  );

  if (result.aborted) {
    const err = new Error("tool call aborted");
    err.name = "AbortError";
    throw err;
  }

  // PowerShell non-terminating errors do not change the process exit code: a script can print
  // an error and still exit 0. Surface that so the model does not treat it as success.
  const hadErrors = result.exitCode === 0 && (result.stderr?.text ?? "").trim().length > 0;

  return {
    ...result,
    ...base,
    ...(hadErrors ? { hadErrors } : {}),
  };
}
