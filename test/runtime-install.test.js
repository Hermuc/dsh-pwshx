import { test } from "node:test";
import assert from "node:assert/strict";

import { runInstall, storeUiJobSpec } from "../lib/runtime/install.js";
import { recordInstallFailure, runtimeState } from "../lib/runtime/state.js";

const config = { overridePath: undefined, utf8Console: true };

test("runInstall: already installed returns nothing-to-install and resets failures", async () => {
  const ctx = {};
  recordInstallFailure(ctx);
  recordInstallFailure(ctx);
  const result = await runInstall(ctx, config, {}, {}, {
    detect: async () => ({ chosen: { version: "7.6.8", path: "C:\\pwsh.exe", origin: "ordinary" } }),
  });
  assert.match(result, /already in place/);
  assert.match(result, /7\.6\.8/);
  assert.equal(runtimeState(ctx).installFailures, 0);
});

test("runInstall: circuit breaker after 3 failures", async () => {
  const ctx = {};
  for (let i = 0; i < 3; i++) recordInstallFailure(ctx);
  const result = await runInstall(ctx, config, {}, {}, {
    detect: async () => ({ chosen: undefined }),
  });
  assert.match(result, /3 consecutive script installs/);
  assert.match(result, /userConfirmedFixed: true/);
});

test("runInstall: asks for VPN confirmation before starting", async () => {
  const ctx = {};
  const result = await runInstall(ctx, config, {}, {}, {
    detect: async () => ({ chosen: undefined }),
  });
  assert.match(result, /is a VPN active/);
  assert.match(result, /vpnOffConfirmed: true/);
  assert.match(result, /do not close that window/i);
});

test("storeUiJobSpec: carries kind, label, owner and two output channels", () => {
  const spec = storeUiJobSpec({}, config, { agent: { id: "agent-1" } });
  assert.equal(spec.kind, "pwsh7");
  assert.match(spec.label, /Microsoft Store UI/);
  assert.equal(spec.owner, "agent-1");
  assert.equal(spec.output.length, 2);
  assert.equal(spec.output[0].channel, "stdout");
  assert.equal(spec.output[1].channel, "stderr");
});

test("storeUiJobSpec: omits owner without an agent id", () => {
  const spec = storeUiJobSpec({}, config, {});
  assert.equal("owner" in spec, false);
});
