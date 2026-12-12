/**
 * dsh/errors.js —— DSH 错误分类适配层。
 *
 * 0.2.x 早期版本没有 `ToolContextUnavailableError`（0.2.1 / 0.2.2-rc.1 均无），
 * 但 0.3 用它把「宿主缺少必需服务」与普通执行失败分开。这里做一次能力探测：
 * 有新类就用新类，没有就退化成带同 code 的 Error，保证旧宿主仍能加载。
 *
 * 命名空间导入是关键：具名导入在导出不存在时会让整个模块链接失败，而插件在旧宿主上
 * 应该只是少一个错误分类，不应连 pwsh_safe 一起消失。
 */

import * as dshTools from "@deepseek-ai/dsh-tools";

/** 参数错误：0.2.1 起就有该类，直接复用。 */
export const TOOL_ARGS_ERROR_CODE = "INVALID_ARGS";

/**
 * @param {string[]} violations
 * @returns {Error}
 */
export function toolArgsError(violations) {
  return new dshTools.ToolArgsError(violations);
}

/**
 * @param {string} message
 * @returns {Error}
 */
export function toolContextUnavailable(message) {
  const Ctor = dshTools.ToolContextUnavailableError;
  if (typeof Ctor === "function") return new Ctor(message);
  const error = new Error(message);
  error.name = "ToolContextUnavailableError";
  error.code = "TOOL_CONTEXT_UNAVAILABLE";
  return error;
}
