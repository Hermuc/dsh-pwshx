/**
 * dsh/present.js —— 工具卡片（presentation）适配层。
 *
 * 与 render.js 的分工：render.js 产出**模型可见文本**（ContentBlock），这里产出
 * DSH UI 的 ToolCallView / ToolResultView。两件事分开，模型文本不会为了 UI 改口径。
 *
 * 0.3 的约定：
 *  - 前台调用声明 `terminal` 卡片，UI 才会显示 cwd、命令与退出状态；
 *  - 后台/超时提升/拒绝执行没有退出状态，保持 `generic` 或交给 UI 渲染原始结果；
 *  - `presentResult` 只做「重新排版」，模型文本仍以 execute 返回的 render 为准。
 */

import { renderResult } from "./render.js";

const TITLE_LIMIT = 100;
const EXIT_MARKER = /\n?\[(exit code: -?\d+|killed by signal: [^\]]+)\]$/;

/**
 * 命令标题：取脚本首个非空行，避免多行脚本把卡片撑爆。
 * @param {unknown} script
 * @returns {string}
 */
function titleOf(script) {
  if (typeof script !== "string") return "pwsh_safe";
  const line = script
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  return (line ?? "").slice(0, TITLE_LIMIT) || "pwsh_safe";
}

/**
 * 待执行卡片：前台走 terminal，后台走 generic（与官方 pwsh 0.3 的呈现一致）。
 * @param {any} args
 * @returns {import("@deepseek-ai/dsh-tools").ToolCallView}
 */
export function presentCall(args) {
  const title = titleOf(args?.script);
  const description =
    typeof args?.description === "string" && args.description.length > 0 ? args.description : undefined;

  if (args?.run_in_background === true) {
    return {
      card: "generic",
      title,
      kind: "execute",
      rawInput: typeof args?.script === "string" ? args.script : title,
      ...(description === undefined ? {} : { content: [{ type: "text", text: description }] }),
    };
  }

  return {
    card: "terminal",
    title,
    ...(description === undefined ? {} : { description }),
    ...(typeof args?.workdir === "string" && args.workdir.length > 0 ? { cwd: args.workdir } : {}),
  };
}

/**
 * 完成卡片：只有「有退出状态的前台结果」升级为 terminal；其余保留原始结果，
 * 避免 UI 重排时丢掉 fixes / warnings / 截断说明等信息。
 * @param {any} args
 * @param {any} result - 0.3 的 ToolResult（含 value / isError）。
 * @returns {import("@deepseek-ai/dsh-tools").ToolResultView | undefined}
 */
export function presentResult(args, result) {
  const value = result?.value;
  if (result?.isError === true || value === undefined || value === null) return undefined;
  if (value.kind === "background" || value.kind === "promoted" || value.refused === true) return undefined;

  const text = renderResult(value)
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
  if (text.length === 0) return undefined;

  const view = { card: "terminal", output: text.replace(EXIT_MARKER, "") };
  if (typeof value.exitCode === "number") view.exitCode = value.exitCode;
  if (typeof value.signal === "string" && value.signal.length > 0) view.signal = value.signal;
  return view;
}
