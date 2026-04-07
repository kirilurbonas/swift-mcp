# swift-mcp

An MCP server that gives AI coding agents native Xcode and iOS Simulator superpowers.

Build, test, run, screenshot, and debug iOS apps — all from an AI agent conversation. No copy-paste. No switching windows.

## What it does

swift-mcp exposes 9 tools over the [Model Context Protocol](https://modelcontextprotocol.io) that let AI agents control the full iOS development loop:

| Tool | Description |
|---|---|
| `xcode_build` | Run `xcodebuild` and get structured errors — file, line, column, message. Returns the `.app` path on success. |
| `xcode_test` | Run tests and get structured results — pass/fail per test case, failure messages, durations. |
| `xcode_project_info` | Discover schemes, targets, configurations, and key build settings (bundle ID, deployment target). |
| `simulator_control` | List, boot, shutdown, install, launch, terminate apps, erase, open URLs, override the status bar, and list installed apps. |
| `simulator_screenshot` | Capture the simulator screen as a PNG — the agent sees what it built. |
| `device_log` | Read recent console logs from a booted simulator. Filter by process, subsystem, or log level. |
| `spm_graph` | Parse Swift Package Manager dependencies into a structured map. |
| `crash_log` | Fetch and parse the latest simulator crash logs (`.ips` and `.crash` formats). |
| `generate_claude_md` | Analyse a Swift project and generate a `CLAUDE.md` with architecture context. |

## Requirements

- macOS with [Xcode](https://developer.apple.com/xcode/) installed
- Node.js >= 18

## Quick start

### With Claude Code

```bash
claude mcp add swift-mcp -- npx swift-mcp
```

That's it. Claude Code can now build your Xcode projects, run tests, control simulators, and take screenshots.

### With any MCP client

```bash
npx swift-mcp
```

The server communicates over stdio using the MCP protocol.

### Manual install

```bash
git clone https://github.com/user/swift-mcp.git
cd swift-mcp
npm install
npm run build
```

Then add it to your MCP client:

```bash
claude mcp add swift-mcp -- node /path/to/swift-mcp/dist/index.js
```

## Tools reference

### `xcode_build`

Run `xcodebuild` and return structured diagnostics. On success, returns the `.app` bundle path for use with `simulator_control install`.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `scheme` | string | yes | — | Build scheme name |
| `project` | string | no | auto-detect | Path to `.xcodeproj` |
| `workspace` | string | no | — | Path to `.xcworkspace` |
| `configuration` | string | no | `"Debug"` | Build configuration |
| `destination` | string | no | `"platform=iOS Simulator,name=iPhone 16,arch=arm64"` | Build destination |
| `clean` | boolean | no | `false` | Run clean build |
| `extraArgs` | string[] | no | `[]` | Additional xcodebuild arguments |

**Returns:** JSON with `succeeded`, `exitCode`, `appPath`, `diagnostics[]` (each with `file`, `line`, `column`, `severity`, `message`), `errorCount`, `warningCount`, and `rawOutput`.

### `xcode_test`

Run `xcodebuild test` and return structured test results.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `scheme` | string | yes | — | Test scheme name |
| `project` | string | no | auto-detect | Path to `.xcodeproj` |
| `workspace` | string | no | — | Path to `.xcworkspace` |
| `testPlan` | string | no | — | Test plan name |
| `filter` | string | no | all tests | Filter: `'MyTests'` or `'MyTests/testExample'` |
| `destination` | string | no | `"platform=iOS Simulator,name=iPhone 16,arch=arm64"` | Test destination |
| `configuration` | string | no | `"Debug"` | Build configuration |

**Returns:** JSON with `succeeded`, `totalTests`, `passed`, `failed`, `skipped`, `duration`, and `testCases[]` (each with `className`, `methodName`, `status`, `duration`, `failureMessage`).

### `xcode_project_info`

Discover what's in an Xcode project — schemes, targets, configurations, and key build settings.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `projectPath` | string | yes | Path to directory containing `.xcodeproj` or `.xcworkspace` |

**Returns:** JSON with `projectFile`, `workspaceFile`, `schemes[]`, `targets[]`, `configurations[]`, and `buildSettings` (bundle ID, deployment target, Swift version, etc.).

### `simulator_control`

Full lifecycle control for iOS Simulators.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `action` | enum | yes | See actions below |
| `deviceId` | string | for most actions | Simulator UDID or `"booted"` |
| `appBundleId` | string | for `launch`/`terminate` | App bundle identifier |
| `appPath` | string | for `install` | Path to `.app` bundle |
| `url` | string | for `openurl` | URL to open (deep links, universal links) |
| `statusBarOverrides` | object | for `status_bar` | See below |

**Actions:**

| Action | What it does | Required params |
|---|---|---|
| `list` | List all simulators with UDID, name, state, runtime, availability | — |
| `boot` | Boot a simulator | `deviceId` |
| `shutdown` | Shut down a simulator | `deviceId` |
| `open` | Open the Simulator.app | — |
| `install` | Install a `.app` bundle | `deviceId`, `appPath` |
| `launch` | Launch an app by bundle ID | `deviceId`, `appBundleId` |
| `terminate` | Terminate a running app | `deviceId`, `appBundleId` |
| `erase` | Reset simulator to factory state | `deviceId` |
| `openurl` | Open a URL (deep links, universal links) | `deviceId`, `url` |
| `status_bar` | Override status bar for clean screenshots | `deviceId` |
| `list_apps` | List installed apps on a simulator | `deviceId` |

**Status bar overrides** (for `status_bar` action):

```json
{
  "time": "9:41",
  "batteryLevel": 100,
  "batteryState": "charged",
  "wifiBars": 3,
  "cellularBars": 4
}
```

Omit `statusBarOverrides` to clear all overrides.

### `simulator_screenshot`

Capture the simulator screen as a base64 PNG image.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `deviceId` | string | no | `"booted"` | Simulator UDID or `"booted"` |

### `device_log`

Read recent console logs from a booted simulator. Useful for debugging runtime issues, seeing `print()` output, and tracking app behavior.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `deviceId` | string | no | `"booted"` | Simulator UDID or `"booted"` |
| `filter` | string | no | — | Predicate filter (e.g. `'process == "MyApp"'`) |
| `level` | enum | no | `"default"` | Min log level: `default`, `info`, `debug`, `error`, `fault` |
| `lastMinutes` | number | no | `5` | Minutes of recent logs to fetch |
| `limit` | number | no | `200` | Max log lines to return |

**Returns:** JSON with `entries[]` (each with `timestamp`, `level`, `process`, `message`), `entriesReturned`, `timeRange`, and applied filters.

### `spm_graph`

Parse Swift Package Manager dependencies.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `projectPath` | string | yes | Path to directory containing `Package.swift` |

**Returns:** JSON with `targets[]` (name, type, dependencies, sources) and `externalDependencies[]` (identity, url, version).

### `crash_log`

Fetch and parse crash logs from the simulator. Supports both modern `.ips` (JSON) and legacy `.crash` (plaintext) formats.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `deviceId` | string | no | all devices | Simulator UDID to filter by |
| `appName` | string | no | all apps | Filter by app name |
| `limit` | number | no | `1` | Number of logs to return |

**Returns:** JSON array of crash entries with `timestamp`, `processName`, `exceptionType`, `exceptionMessage`, `crashedThread`, and `backtrace[]`.

### `generate_claude_md`

Analyse a Swift/Xcode project and generate a `CLAUDE.md`.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `projectPath` | string | yes | Path to the project root |

**Returns:** A ready-to-use `CLAUDE.md` with detected project type, build system, frameworks, modules, and build commands.

## Example workflow

Here's what an AI agent can do with swift-mcp — the full autonomous dev loop:

1. **Discover the project** with `xcode_project_info` to find schemes, targets, and bundle ID
2. **Build the project** with `xcode_build` — get the `.app` path and any errors
3. **Fix the code** based on structured error diagnostics (file, line, message)
4. **Run the tests** with `xcode_test` — see which tests pass/fail with failure messages
5. **Boot a simulator** with `simulator_control` → `boot`
6. **Install and launch** the app using the `.app` path from the build
7. **Set a clean status bar** with `status_bar` for professional screenshots
8. **Take a screenshot** to verify the UI looks correct
9. **Read console logs** with `device_log` to debug runtime behavior
10. **Check crash logs** if the app crashes — get structured backtraces
11. **Test deep links** with `openurl` to verify navigation flows

All without the developer touching the keyboard.

## Development

```bash
npm install          # install dependencies
npm run build        # compile TypeScript
npm run dev          # watch mode
npm test             # build + integration tests (79 assertions)
npm run lint         # eslint
npm run typecheck    # type-check without emitting
```

## License

MIT
