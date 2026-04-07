# swift-mcp

An MCP server that gives AI coding agents native Xcode and iOS Simulator superpowers.

Build, test, run, screenshot, and debug iOS apps — all from an AI agent conversation. No copy-paste. No switching windows.

## What it does

swift-mcp exposes 11 tools over the [Model Context Protocol](https://modelcontextprotocol.io) that let AI agents control the full iOS development loop:

| Tool | Description |
|---|---|
| `xcode_build` | Run `xcodebuild` and get structured errors — file, line, column, message. Returns `.app` path on success. |
| `xcode_test` | Run tests and get structured results — pass/fail per test case, failure messages, durations. |
| `xcode_project_info` | Discover schemes, targets, configurations, and key build settings. |
| `simulator_control` | 19 actions: boot, shutdown, install, launch, terminate, push notifications, manage permissions, simulate GPS, toggle dark mode, inspect app data, manage keychain, and more. |
| `simulator_screenshot` | Capture the simulator screen as a PNG. |
| `simulator_video` | Record the simulator screen to video — start, stop, and retrieve the file. |
| `swiftui_preview` | Render arbitrary SwiftUI view code as an image — the agent sees its own UI output. |
| `device_log` | Read recent console logs from a booted simulator with filters. |
| `spm_graph` | Parse Swift Package Manager dependencies into a structured map. |
| `crash_log` | Fetch and parse simulator crash logs (`.ips` and `.crash` formats). |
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
git clone https://github.com/kirilurbonas/swift-mcp.git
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

### `xcode_project_info`

Discover what's in an Xcode project — schemes, targets, configurations, and key build settings.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `projectPath` | string | yes | Path to directory containing `.xcodeproj` or `.xcworkspace` |

### `simulator_control`

Full lifecycle control for iOS Simulators with 19 actions:

| Action | What it does | Required params |
|---|---|---|
| `list` | List all simulators with UDID, name, state, runtime | — |
| `boot` | Boot a simulator | `deviceId` |
| `shutdown` | Shut down a simulator | `deviceId` |
| `open` | Open the Simulator.app | — |
| `install` | Install a `.app` bundle | `deviceId`, `appPath` |
| `uninstall` | Remove an app | `deviceId`, `appBundleId` |
| `launch` | Launch an app by bundle ID | `deviceId`, `appBundleId` |
| `terminate` | Terminate a running app | `deviceId`, `appBundleId` |
| `erase` | Reset simulator to factory state | `deviceId` |
| `openurl` | Open a URL (deep links, universal links) | `deviceId`, `url` |
| `push` | Send a push notification | `deviceId`, `pushPayload`, optionally `appBundleId` |
| `privacy` | Grant/revoke/reset app permissions | `deviceId`, `privacyAction`, `privacyService`, `appBundleId` |
| `location` | Simulate GPS coordinates or run location scenarios | `deviceId`, `locationAction`, `latitude`/`longitude` |
| `ui` | Toggle dark/light mode, content size, contrast | `deviceId`, `uiOption`, optionally `uiValue` |
| `get_app_container` | Find app's data/bundle/group container paths | `deviceId`, `appBundleId`, `containerType` |
| `keychain` | Add certificates or reset the keychain | `deviceId`, `keychainAction`, `appPath` |
| `addmedia` | Add photos/videos/contacts to the library | `deviceId`, `appPath` |
| `status_bar` | Override status bar for clean screenshots | `deviceId`, `statusBarOverrides` |
| `list_apps` | List installed apps | `deviceId` |

**Example: Push notification**
```json
{
  "action": "push",
  "deviceId": "booted",
  "appBundleId": "com.example.app",
  "pushPayload": {
    "aps": { "alert": { "title": "Hello", "body": "World" }, "sound": "default" }
  }
}
```

**Example: Grant camera permission**
```json
{
  "action": "privacy",
  "deviceId": "booted",
  "privacyAction": "grant",
  "privacyService": "camera",
  "appBundleId": "com.example.app"
}
```

**Example: Simulate GPS location**
```json
{
  "action": "location",
  "deviceId": "booted",
  "locationAction": "set",
  "latitude": 37.7749,
  "longitude": -122.4194
}
```

**Example: Toggle dark mode**
```json
{
  "action": "ui",
  "deviceId": "booted",
  "uiOption": "appearance",
  "uiValue": "dark"
}
```

### `simulator_screenshot`

Capture the simulator screen as a base64 PNG image.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `deviceId` | string | no | `"booted"` | Simulator UDID or `"booted"` |

### `simulator_video`

Record the simulator screen to a video file.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `action` | enum | yes | — | `start`, `stop`, or `status` |
| `deviceId` | string | no | `"booted"` | Simulator UDID or `"booted"` |
| `codec` | enum | no | `"h264"` | `h264` or `hevc` |
| `outputPath` | string | no | auto-generated | Output file path |

### `swiftui_preview`

Render a SwiftUI view as an image. Provide view code directly and it builds a temporary app, runs it on the simulator, and screenshots the result.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `viewCode` | string | yes | — | Complete SwiftUI View struct code |
| `viewName` | string | no | `"Preview"` | Name of the View struct to render |
| `deviceId` | string | no | `"booted"` | Simulator to render on |
| `width` | number | no | `393` | Preview width in points |
| `height` | number | no | `852` | Preview height in points |
| `colorScheme` | enum | no | `"light"` | `light` or `dark` |
| `additionalImports` | string[] | no | `[]` | Extra framework imports |

**Example:**
```json
{
  "viewCode": "struct Preview: View {\n  var body: some View {\n    VStack {\n      Image(systemName: \"star.fill\")\n        .font(.largeTitle)\n      Text(\"Hello from SwiftUI!\")\n    }\n  }\n}",
  "colorScheme": "dark"
}
```

### `device_log`

Read recent console logs from a booted simulator.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `deviceId` | string | no | `"booted"` | Simulator UDID or `"booted"` |
| `filter` | string | no | — | Predicate filter (e.g. `'process == "MyApp"'`) |
| `level` | enum | no | `"default"` | Min log level: `default`, `info`, `debug`, `error`, `fault` |
| `lastMinutes` | number | no | `5` | Minutes of recent logs to fetch |
| `limit` | number | no | `200` | Max log lines to return |

### `spm_graph`

Parse Swift Package Manager dependencies.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `projectPath` | string | yes | Path to directory containing `Package.swift` |

### `crash_log`

Fetch and parse crash logs from the simulator.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `deviceId` | string | no | all devices | Simulator UDID to filter by |
| `appName` | string | no | all apps | Filter by app name |
| `limit` | number | no | `1` | Number of logs to return |

### `generate_claude_md`

Analyse a Swift/Xcode project and generate a `CLAUDE.md`.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `projectPath` | string | yes | Path to the project root |

## Example workflow

Here's the full autonomous dev loop an AI agent can execute:

1. **Discover the project** with `xcode_project_info` — find schemes, targets, bundle ID
2. **Build** with `xcode_build` — get the `.app` path and any errors
3. **Fix errors** using structured diagnostics (file, line, message)
4. **Run tests** with `xcode_test` — see which pass/fail with failure messages
5. **Boot a simulator** and **set a GPS location** for location-dependent features
6. **Grant permissions** with `privacy` — no dialogs blocking automation
7. **Install and launch** the app
8. **Set a clean status bar** (9:41, full battery, full signal)
9. **Toggle dark mode** and **take screenshots** in both appearances
10. **Record a video** of a user flow
11. **Send push notifications** to test notification handling
12. **Read console logs** with `device_log` to debug runtime behavior
13. **Check crash logs** if the app crashes
14. **Render SwiftUI previews** to verify component design without running the full app
15. **Test deep links** with `openurl`

All without the developer touching the keyboard.

## Development

```bash
npm install          # install dependencies
npm run build        # compile TypeScript
npm run dev          # watch mode
npm test             # build + integration tests (99 assertions)
npm run lint         # eslint
npm run typecheck    # type-check without emitting
```

## License

MIT
