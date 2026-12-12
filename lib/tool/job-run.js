/**
 * 前台/后台共用的 job 生命周期适配。
 *
 * 从官方 @deepseek-ai/dsh-tool-pwsh/src/index.ts 的 startJob / waitOnJob 裁剪：
 *  - 前台命令也注册为 job，等待超时后 **promote**（返回 jobId，进程继续跑），而不是杀掉；
 *  - 后台命令使用 onExpiry: 'none'，不设 executor deadline；
 *  - 只有 registry 不可用或 promoteOnTimeout: false 时，前台回退到 executor deadline kill。
 *
 * 只依赖 @deepseek-ai/dsh-jobs 的运行时契约（JobSpec / JobRegistry），不 import 官方内部路径。
 */
import { normalizeResult } from "../dsh/shell.js";
import { processJob, processOutcome, processSources } from "./background.js";

/**
 * 把一个命令注册为 job；进程在 starter 里、admission 之后才 spawn。
 * @param {any} registry - ctx.jobs
 * @param {any} ctx
 * @param {any} spec - ctx.shell.resolve() 的结果
 * @param {any} args
 * @param {any} exec
 * @returns {{id: string, process: () => any, stopped: () => string|undefined, failure: () => any}}
 */
export function startJob(registry, ctx, spec, args, exec) {
  let proc;
  let stopped;
  let hooks;
  const id = registry.start({
    kind: "pwsh",
    label: args.description,
    ...(exec?.callId !== undefined ? { toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } } : {}),
    ...(exec?.agent?.id !== undefined ? { owner: exec.agent.id } : {}),
    output: processSources(() => proc),
    run: () => {
      const job = processJob(
        async (signal) => {
          proc = await ctx.shell.execute({ ...spec, signal });
          return proc;
        },
        (process) => processOutcome(process),
      );
      hooks = job;
      return {
        done: job.done,
        cancel: (reason) => {
          stopped = reason;
          job.cancel(reason);
        },
      };
    },
  });
  return { id, process: () => proc, stopped: () => stopped, failure: () => hooks?.failure() };
}

/** Concatenate the model-visible text of one consuming read. */
function jobReadText(read) {
  const chunks = Array.isArray(read?.chunks) ? read.chunks : [];
  return chunks.map((chunk) => (typeof chunk?.text === "string" ? chunk.text : "")).join("");
}

/**
 * 等待一个已注册的前台命令：正常结算返回 foreground；等待超时且进程已启动返回 promoted；
 * 准备阶段超时返回 foreground timedOut；调用方 abort 时 kill job 并抛 AbortError。
 * @param {any} registry
 * @param {any} attached - startJob() 的返回值
 * @param {any} exec
 * @param {any} spec
 * @param {any} base - 通用字段（cwd / fixes / warnings / checks / fixedScript）
 * @returns {Promise<any>}
 */
export async function waitOnJob(registry, attached, exec, spec, base) {
  const owner = exec?.agent?.id;
  const stop = async (reason) => {
    registry.kill(attached.id, owner, reason);
    const settled = await registry.wait(attached.id, spec.timeoutMs, owner);
    if (settled.status !== "running" && settled.status !== "stopping") registry.remove(attached.id, owner);
    return settled;
  };
  let view;
  try {
    view = await registry.wait(attached.id, spec.timeoutMs, owner, exec?.signal);
  } catch {
    await stop("tool call aborted");
    const error = new Error("tool call aborted");
    error.name = "AbortError";
    throw error;
  }
  if ((view.status === "running" || view.status === "stopping") && attached.process() === undefined) {
    // 等待超时但进程还没 spawn：没有东西可保留，按准备阶段超时处理（不杀不存在的东西）。
    await stop("timed out during preparation");
    return {
      ...base,
      kind: "foreground",
      exitCode: null,
      signal: null,
      timedOut: true,
      aborted: false,
      timeoutMs: spec.timeoutMs,
      stdout: { text: "", truncated: false },
      stderr: { text: "", truncated: false },
    };
  }
  if (view.status === "running" || view.status === "stopping") {
    // 等待超时：job 继续跑。做一次消费读，把已有输出带给模型；job_output 从这里继续。
    const read = registry.read(attached.id, owner);
    return { ...base, kind: "promoted", jobId: attached.id, timeoutMs: spec.timeoutMs, output: jobReadText(read) };
  }
  // 在等待期间已结算：模型没见过 id，记录随本次调用移除。
  registry.remove(attached.id, owner);
  const process = attached.process();
  if (process === undefined) {
    const failure = attached.failure();
    if (failure === undefined) throw new Error(view.detail ?? "pwsh_safe job failed before the process started");
    throw failure.error;
  }
  const result = await process.result();
  const stopped = attached.stopped();
  return {
    ...base,
    ...normalizeResult(result),
    kind: "foreground",
    timeoutMs: spec.timeoutMs,
    ...(stopped === undefined ? {} : { stopped }),
  };
}
