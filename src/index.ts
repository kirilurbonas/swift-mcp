#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { xcodeBuildSchema, xcodeBuild } from "./tools/xcode-build.js";
import { xcodeTestSchema, xcodeTest } from "./tools/xcode-test.js";
import {
  xcodeProjectInfoSchema,
  xcodeProjectInfo,
} from "./tools/xcode-project-info.js";
import {
  simulatorControlSchema,
  simulatorControl,
} from "./tools/simulator-control.js";
import {
  simulatorScreenshotSchema,
  simulatorScreenshot,
} from "./tools/simulator-screenshot.js";
import { spmGraphSchema, spmGraph } from "./tools/spm-graph.js";
import { crashLogSchema, crashLog } from "./tools/crash-log.js";
import { deviceLogSchema, deviceLog } from "./tools/device-log.js";
import {
  swiftuiPreviewSchema,
  swiftuiPreview,
} from "./tools/swiftui-preview.js";
import {
  simulatorVideoSchema,
  simulatorVideo,
} from "./tools/simulator-video.js";
import {
  generateClaudeMdSchema,
  generateClaudeMd,
} from "./tools/generate-claude-md.js";

const server = new McpServer({
  name: "swift-mcp",
  version: "0.1.0",
});

server.tool(
  "xcode_build",
  "Run xcodebuild and return structured errors with file path, line number, and message. Returns the .app bundle path on success.",
  xcodeBuildSchema.shape,
  async (input) => xcodeBuild(xcodeBuildSchema.parse(input)),
);

server.tool(
  "xcode_test",
  "Run xcodebuild test and return structured results — pass/fail per test case, failure messages, durations, and summary counts.",
  xcodeTestSchema.shape,
  async (input) => xcodeTest(xcodeTestSchema.parse(input)),
);

server.tool(
  "xcode_project_info",
  "Discover Xcode project schemes, targets, build configurations, and key build settings like bundle ID and deployment target.",
  xcodeProjectInfoSchema.shape,
  async (input) =>
    xcodeProjectInfo(xcodeProjectInfoSchema.parse(input)),
);

server.tool(
  "simulator_control",
  "Full iOS Simulator control: list, boot, shutdown, install, uninstall, launch, terminate, erase, open URLs, push notifications, manage privacy/permissions, simulate GPS location, toggle dark mode/content size, inspect app containers, manage keychain certificates, add media to photo library.",
  simulatorControlSchema.shape,
  async (input) =>
    simulatorControl(simulatorControlSchema.parse(input)),
);

server.tool(
  "simulator_screenshot",
  "Capture the current iOS Simulator screen as a base64 PNG image. The agent sees exactly what it just built.",
  simulatorScreenshotSchema.shape,
  async (input) =>
    simulatorScreenshot(simulatorScreenshotSchema.parse(input)),
);

server.tool(
  "spm_graph",
  "Parse Package.swift and Package.resolved into a structured dependency map with targets, dependencies, and external packages.",
  spmGraphSchema.shape,
  async (input) => spmGraph(spmGraphSchema.parse(input)),
);

server.tool(
  "crash_log",
  "Fetch and parse the latest crash log from the iOS Simulator. Returns structured data with exception type, backtrace, and process info.",
  crashLogSchema.shape,
  async (input) => crashLog(crashLogSchema.parse(input)),
);

server.tool(
  "device_log",
  "Read recent console logs from a booted iOS Simulator. Filter by process, subsystem, or log level. Essential for debugging runtime issues.",
  deviceLogSchema.shape,
  async (input) => deviceLog(deviceLogSchema.parse(input)),
);

server.tool(
  "swiftui_preview",
  "Render a SwiftUI view as an image. Provide view code, and it builds a temporary app, runs it on the simulator, and screenshots it. Supports light/dark mode and custom dimensions.",
  swiftuiPreviewSchema.shape,
  async (input) =>
    swiftuiPreview(swiftuiPreviewSchema.parse(input)),
);

server.tool(
  "simulator_video",
  "Record the iOS Simulator screen to a video file. Use 'start' to begin, 'stop' to end and get the file, 'status' to check. Great for bug reports and demos.",
  simulatorVideoSchema.shape,
  async (input) =>
    simulatorVideo(simulatorVideoSchema.parse(input)),
);

server.tool(
  "generate_claude_md",
  "Analyse a Swift/Xcode project and generate a CLAUDE.md with architecture summary, frameworks, modules, and build commands.",
  generateClaudeMdSchema.shape,
  async (input) =>
    generateClaudeMd(generateClaudeMdSchema.parse(input)),
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
