import { spawn } from "node:child_process";

const server = spawn("node", ["dist/index.js"], {
  stdio: ["pipe", "pipe", "pipe"],
});

let buffer = "";
const responses = [];
let waitResolve = null;

server.stdout.on("data", (data) => {
  buffer += data.toString();
  const lines = buffer.split("\n");
  buffer = lines.pop();
  for (const line of lines) {
    if (line.trim()) {
      try {
        const msg = JSON.parse(line);
        responses.push(msg);
        if (waitResolve) waitResolve();
      } catch (e) {
        process.stderr.write(`[parse error] ${line}\n`);
      }
    }
  }
});

server.stderr.on("data", (data) => {
  process.stderr.write(`[stderr] ${data}`);
});

function send(msg) {
  server.stdin.write(JSON.stringify(msg) + "\n");
}

function waitForResponse(id, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout waiting for id=${id}`)),
      timeoutMs,
    );
    const check = () => {
      const idx = responses.findIndex((r) => r.id === id);
      if (idx !== -1) {
        clearTimeout(timer);
        waitResolve = null;
        resolve(responses.splice(idx, 1)[0]);
        return;
      }
      waitResolve = check;
    };
    check();
  });
}

let passed = 0;
let failed = 0;
let nextId = 1;

function assert(label, condition) {
  if (condition) {
    console.log(`  ✅ ${label}`);
    passed++;
  } else {
    console.log(`  ❌ ${label}`);
    failed++;
  }
}

function call(toolName, args, timeoutMs = 10000) {
  const id = nextId++;
  send({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: toolName, arguments: args },
  });
  return waitForResponse(id, timeoutMs);
}

function getContent(resp) {
  return resp.result?.content?.[0]?.text;
}

async function runTests() {
  // === Initialize ===
  console.log("=== Initialize ===");
  const initId = nextId++;
  send({
    jsonrpc: "2.0",
    id: initId,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-harness", version: "1.0" },
    },
  });
  const initResp = await waitForResponse(initId);
  assert("Server responds to initialize", !!initResp.result);
  assert(
    "Server name is swift-mcp",
    initResp.result?.serverInfo?.name === "swift-mcp",
  );
  assert(
    "Tools capability advertised",
    !!initResp.result?.capabilities?.tools,
  );
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  console.log();

  // === List Tools ===
  console.log("=== List Tools ===");
  const listId = nextId++;
  send({ jsonrpc: "2.0", id: listId, method: "tools/list" });
  const toolsResp = await waitForResponse(listId);
  const tools = toolsResp.result?.tools ?? [];
  const toolNames = tools.map((t) => t.name);
  assert("tools/list returns result", !!toolsResp.result);
  assert(`${tools.length} tools registered`, tools.length === 9);

  const expected = [
    "xcode_build",
    "xcode_test",
    "xcode_project_info",
    "simulator_control",
    "simulator_screenshot",
    "spm_graph",
    "crash_log",
    "device_log",
    "generate_claude_md",
  ];
  for (const name of expected) {
    assert(`Tool '${name}' registered`, toolNames.includes(name));
  }
  for (const tool of tools) {
    assert(
      `Tool '${tool.name}' has description`,
      tool.description?.length > 10,
    );
    assert(`Tool '${tool.name}' has inputSchema`, !!tool.inputSchema);
  }
  console.log();

  // === simulator_control list ===
  console.log("=== simulator_control list ===");
  const simResp = await call("simulator_control", { action: "list" }, 15000);
  const simText = getContent(simResp);
  assert("Returns content", !!simText);
  let devices = [];
  try {
    devices = JSON.parse(simText);
    assert("Valid JSON array", Array.isArray(devices));
    assert("Found simulators", devices.length > 0);
    if (devices.length > 0) {
      const d = devices[0];
      assert("Device has udid", !!d.udid);
      assert("Device has name", !!d.name);
      assert("Device has state", !!d.state);
      assert("Device has runtime", !!d.runtime);
      assert("Device has isAvailable", typeof d.isAvailable === "boolean");
      console.log(
        `  (Found ${devices.length} devices, e.g. ${d.name} [${d.state}])`,
      );
    }
  } catch {
    assert("Response is valid JSON", false);
  }
  console.log();

  // === Input validation ===
  console.log("=== Input validation ===");
  const valResp = await call(
    "simulator_control",
    { action: "BOGUS" },
    5000,
  );
  assert(
    "Invalid enum rejected",
    !!valResp.error || valResp.result?.isError,
  );
  console.log();

  // === xcode_build (nonexistent scheme) ===
  console.log("=== xcode_build (nonexistent scheme) ===");
  const buildResp = await call(
    "xcode_build",
    { scheme: "FakeScheme999" },
    30000,
  );
  const buildText = getContent(buildResp);
  assert("Returns content", !!buildText);
  if (buildText) {
    const buildResult = JSON.parse(buildText);
    assert("Reports failure", buildResult.succeeded === false);
    assert("Non-zero exit code", buildResult.exitCode !== 0);
    assert("Has diagnostics array", Array.isArray(buildResult.diagnostics));
    assert("Has rawOutput", typeof buildResult.rawOutput === "string");
    assert("Has appPath field", "appPath" in buildResult);
    assert("isError flag set", buildResp.result?.isError === true);
  }
  console.log();

  // === xcode_build clean flag ===
  console.log("=== xcode_build clean ===");
  const cleanResp = await call(
    "xcode_build",
    { scheme: "FakeScheme999", clean: true },
    30000,
  );
  const cleanText = getContent(cleanResp);
  assert("Returns content", !!cleanText);
  if (cleanText) {
    assert(
      "Reports failure (bad scheme)",
      JSON.parse(cleanText).succeeded === false,
    );
  }
  console.log();

  // === crash_log ===
  console.log("=== crash_log ===");
  const crashResp = await call("crash_log", {}, 5000);
  const crashText = getContent(crashResp);
  assert("Returns content", !!crashText);
  if (crashText) {
    const crashResult = JSON.parse(crashText);
    assert("Valid JSON", !!crashResult);
    assert(
      "Handles no-crashes gracefully",
      Array.isArray(crashResult) || crashResult.found === false,
    );
  }
  console.log();

  // === simulator_control param validation ===
  console.log("=== simulator_control param validation ===");

  const bootResp = await call(
    "simulator_control",
    { action: "boot" },
    5000,
  );
  assert("Boot without deviceId = error", bootResp.result?.isError === true);

  const termResp = await call(
    "simulator_control",
    { action: "terminate" },
    5000,
  );
  assert(
    "Terminate without deviceId = error",
    termResp.result?.isError === true,
  );

  const eraseResp = await call(
    "simulator_control",
    { action: "erase" },
    5000,
  );
  assert(
    "Erase without deviceId = error",
    eraseResp.result?.isError === true,
  );

  const urlResp = await call(
    "simulator_control",
    { action: "openurl", deviceId: "booted" },
    5000,
  );
  assert(
    "openurl without url = error",
    urlResp.result?.isError === true,
  );

  const sbResp = await call(
    "simulator_control",
    { action: "status_bar" },
    5000,
  );
  assert(
    "status_bar without deviceId = error",
    sbResp.result?.isError === true,
  );

  const appsResp = await call(
    "simulator_control",
    { action: "list_apps" },
    5000,
  );
  assert(
    "list_apps without deviceId = error",
    appsResp.result?.isError === true,
  );
  console.log();

  // === generate_claude_md (nonexistent path) ===
  console.log("=== generate_claude_md (nonexistent path) ===");
  const genResp = await call(
    "generate_claude_md",
    { projectPath: "/tmp/nonexistent-swift-project-abc" },
    15000,
  );
  const genText = getContent(genResp);
  assert("Returns content", !!genText);
  assert("Contains CLAUDE.md header", genText?.includes("# CLAUDE.md"));
  console.log();

  // === xcode_project_info (real project) ===
  console.log("=== xcode_project_info (real project) ===");
  const infoResp = await call(
    "xcode_project_info",
    { projectPath: "/Users/Kiril/VIBE/Viarro/Viarro" },
    30000,
  );
  const infoText = getContent(infoResp);
  assert("Returns content", !!infoText);
  if (infoText && !infoResp.result?.isError) {
    const info = JSON.parse(infoText);
    assert("Has schemes array", Array.isArray(info.schemes));
    assert("Found schemes", info.schemes.length > 0);
    assert("Has targets array", Array.isArray(info.targets));
    assert("Has configurations array", Array.isArray(info.configurations));
    assert("Has buildSettings object", typeof info.buildSettings === "object");
    assert(
      "Has projectFile or workspaceFile",
      !!info.projectFile || !!info.workspaceFile,
    );
    console.log(`  Schemes: ${info.schemes.join(", ")}`);
    console.log(`  Targets: ${info.targets.join(", ")}`);
    if (info.buildSettings.PRODUCT_BUNDLE_IDENTIFIER) {
      console.log(
        `  Bundle ID: ${info.buildSettings.PRODUCT_BUNDLE_IDENTIFIER}`,
      );
    }
  }
  console.log();

  // === xcode_project_info (nonexistent path) ===
  console.log("=== xcode_project_info (nonexistent path) ===");
  const infoErrResp = await call(
    "xcode_project_info",
    { projectPath: "/tmp/nonexistent-path-abc" },
    5000,
  );
  assert(
    "Returns error for nonexistent path",
    infoErrResp.result?.isError === true,
  );
  console.log();

  // === xcode_test (nonexistent scheme) ===
  console.log("=== xcode_test (nonexistent scheme) ===");
  const testResp = await call(
    "xcode_test",
    { scheme: "FakeScheme999" },
    30000,
  );
  const testText = getContent(testResp);
  assert("Returns content", !!testText);
  if (testText) {
    const testResult = JSON.parse(testText);
    assert("Reports failure", testResult.succeeded === false);
    assert("Has totalTests field", typeof testResult.totalTests === "number");
    assert("Has passed field", typeof testResult.passed === "number");
    assert("Has failed field", typeof testResult.failed === "number");
    assert("Has testCases array", Array.isArray(testResult.testCases));
    assert("Has duration field", "duration" in testResult);
    assert("isError flag set", testResp.result?.isError === true);
  }
  console.log();

  // === device_log (no booted sim — graceful error) ===
  console.log("=== device_log (graceful error handling) ===");
  const logResp = await call(
    "device_log",
    { lastMinutes: 1, limit: 10 },
    15000,
  );
  const logText = getContent(logResp);
  assert("Returns content", !!logText);
  // If no sim is booted, should return error gracefully; if booted, should return entries
  if (logResp.result?.isError) {
    assert("Graceful error for no booted sim", logText.includes("error"));
  } else {
    const logResult = JSON.parse(logText);
    assert("Has entries array", Array.isArray(logResult.entries));
    assert("Has deviceId", typeof logResult.deviceId === "string");
    assert("Has timeRange", typeof logResult.timeRange === "string");
  }
  console.log();

  // === Summary ===
  console.log("=================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("=================================");

  server.kill();
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((e) => {
  console.error("Test failed:", e);
  server.kill();
  process.exit(1);
});
