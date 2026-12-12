import { test } from "node:test";
import assert from "node:assert/strict";

import { apply } from "../lib/index.js";
import { renderResult } from "../lib/dsh/render.js";
import { waitOnJob } from "../lib/tool/job-run.js";

const EXEC = { agent: { session: { header: { cwd: "D:\\PortableApps" } } } };

function makeProc(text = "JOB-OK") {
  return {
    status: "exited",
    exitCode: 0,
    signal: null,
    observed: {
      stdout: { readFrom: () => ({ text, nextOffset: text.length, lossy: false }) },
      stderr: { readFrom: () => ({ text: "", nextOffset: 0, lossy: false }) },
    },
    done: Promise.resolve({ exitCode: 0 }),
    kill() {},
    result: async () => ({
      exitCode: 0,
      signal: null,
      timedOut: false,
      aborted: false,
      stdout: { text, truncated: false },
      stderr: { text: "", truncated: false },
    }),
  };
}

function makeJobs(options = {}) {
  const state = { started: [], removed: [], killed: [], specs: [] };
  const registry = {
    start(spec) {
      const id = "pwsh-job-1";
      state.started.push(id);
      state.specs.push(spec);
      // Simulate the real registry: run() is called synchronously by start().
      spec.run({ id, append() {}, updateProgress() {} });
      return id;
    },
    async wait() {
      // Let processJob's async starter assign the process handle.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return options.waitStatus === "running"
        ? { status: "running", detail: "running" }
        : { status: "completed", detail: "exit code: 0" };
    },
    read() {
      return {
        chunks: (options.readChunks ?? []).map((text) => ({ channel: "stdout", text })),
        lossy: false,
        next: 0,
        job: {},
      };
    },
    remove(id) { state.removed.push(id); },
    kill(id, owner, reason) { state.killed.push(reason); return "requested"; },
    get() { return { status: "running" }; },
  };
  return { registry, state };
}

function makeHarness(config = {}, jobs = undefined) {
  /** @type {any} */
  let tool;
  const calls = { resolve: [], execute: 0, lastSpec: null };
  const ctx = {
    tools: { register: (t) => { tool = t; } },
    get: (name) => {
      if (name === "workingDirectory") return { ensure: async () => "D:\\PortableApps" };
      if (name === "jobs") return jobs?.registry;
      return undefined;
    },
    shell: {
      resolve: (req) => { calls.resolve.push(req); const spec = { ...req, resolved: true }; calls.lastSpec = spec; return spec; },
      execute: async (spec) => {
        calls.execute += 1;
        calls.lastSpec = spec;
        return makeProc();
      },
    },
    shellEnv: { collect: () => ({ DSH_TEST: "1" }) },
    logger: { warn: () => {} },
  };
  apply(ctx, config);
  return { ctx, calls, getTool: () => tool, jobs };
}

function decodeCommand(spec) {
  const m = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(spec.command);
  assert.ok(m, "expected base64 invocation, got: " + spec.command);
  return Buffer.from(m[1], "base64").toString("utf8");
}

test("foreground: command completes while waiting returns a foreground result", async () => {
  const jobs = makeJobs();
  const h = makeHarness({}, jobs);
  const res = await h.getTool().execute({ script: "Get-Date", description: "date probe" }, EXEC);
  assert.equal(res.kind, "foreground");
  assert.equal(res.exitCode, 0);
  assert.equal(res.stdout.text, "JOB-OK");
  assert.deepEqual(jobs.state.removed, ["pwsh-job-1"]);
});

test("foreground: wait timeout promotes the running job instead of killing it", async () => {
  const jobs = makeJobs({ waitStatus: "running", readChunks: ["partial-output"] });
  const h = makeHarness({}, jobs);
  const res = await h.getTool().execute({ script: "npm.cmd run build", description: "long build" }, EXEC);
  assert.equal(res.kind, "promoted");
  assert.equal(res.jobId, "pwsh-job-1");
  assert.equal(res.output, "partial-output");
  assert.equal(res.timeoutMs, 120000);
  assert.deepEqual(jobs.state.killed, [], "promotion must not kill the job");
});

test("background: uses onExpiry none and returns the job id", async () => {
  const jobs = makeJobs();
  const h = makeHarness({}, jobs);
  const res = await h.getTool().execute({ script: "npm.cmd install", description: "install deps", run_in_background: true }, EXEC);
  assert.equal(res.kind, "background");
  assert.equal(res.jobId, "pwsh-job-1");
  assert.equal(h.calls.lastSpec.onExpiry, "none");
});

test("foreground job path: the spec uses onExpiry none (the wait owns the timeout)", async () => {
  const jobs = makeJobs();
  const h = makeHarness({}, jobs);
  await h.getTool().execute({ script: "Get-Date", description: "date probe" }, EXEC);
  assert.equal(h.calls.lastSpec.onExpiry, "none");
});

test("promoteOnTimeout=false falls back to the executor deadline kill", async () => {
  const jobs = makeJobs();
  const h = makeHarness({ promoteOnTimeout: false }, jobs);
  const res = await h.getTool().execute({ script: "Get-Date", description: "date probe" }, EXEC);
  assert.equal(res.kind, "foreground");
  assert.equal(h.calls.execute, 1);
  assert.equal(jobs.state.started.length, 0);
});

test("no jobs service: foreground falls back to the executor", async () => {
  const h = makeHarness({});
  const res = await h.getTool().execute({ script: "Get-Date", description: "date probe" }, EXEC);
  assert.equal(res.kind, "foreground");
  assert.equal(h.calls.execute, 1);
});

test("renderResult shows promoted job information", () => {
  const rendered = renderResult({ kind: "promoted", jobId: "pwsh-job-9", timeoutMs: 120000, output: "partial" });
  assert.match(rendered[0].text, /started background job pwsh-job-9/);
  assert.match(rendered[0].text, /promoted after 120000ms timeout/);
  assert.match(rendered[0].text, /partial/);
});

test("waitOnJob: preparation timeout returns a foreground timedOut result", async () => {
  const calls = { killed: [], removed: [] };
  const registry = {
    wait: async () => ({ status: "running" }),
    kill: (id, owner, reason) => { calls.killed.push(reason); },
    remove: (id) => { calls.removed.push(id); },
    read: () => { throw new Error("should not read before the process exists"); },
  };
  const attached = { id: "job-prep", process: () => undefined, stopped: () => undefined, failure: () => undefined };
  const res = await waitOnJob(registry, attached, {}, { timeoutMs: 1000 }, { kind: "foreground", cwd: "D:\\x" });
  assert.equal(res.kind, "foreground");
  assert.equal(res.timedOut, true);
  assert.equal(res.exitCode, null);
  assert.deepEqual(calls.killed, ["timed out during preparation"]);
});

test("waitOnJob: abort kills the job and throws AbortError", async () => {
  let waits = 0;
  const calls = { killed: [], removed: [] };
  const registry = {
    wait: async () => {
      waits += 1;
      if (waits === 1) throw new Error("aborted");
      return { status: "killed", detail: "tool call aborted" };
    },
    kill: (id, owner, reason) => { calls.killed.push(reason); },
    remove: (id) => { calls.removed.push(id); },
    read: () => ({ chunks: [] }),
  };
  const attached = { id: "job-abort", process: () => undefined, stopped: () => undefined, failure: () => undefined };
  await assert.rejects(
    () => waitOnJob(registry, attached, {}, { timeoutMs: 1000 }, { kind: "foreground" }),
    (error) => error.name === "AbortError",
  );
  assert.deepEqual(calls.killed, ["tool call aborted"]);
  assert.deepEqual(calls.removed, ["job-abort"]);
});
