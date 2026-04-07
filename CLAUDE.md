# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

swift-mcp is a TypeScript MCP server that gives AI coding agents native Xcode and iOS Simulator capabilities. It shells out to `xcodebuild` and `xcrun simctl` and exposes structured results via MCP tools over stdio transport.

## Build & Run

```bash
npm install
npm run build          # compile TypeScript → dist/
npm run dev            # watch mode
npm start              # run MCP server (stdio)
npm test               # build + integration tests
npm run lint           # ESLint
npm run lint:fix       # ESLint with auto-fix
npm run typecheck      # type-check without emitting
```

## Architecture

Entry point: `src/index.ts` — creates the MCP server, registers all tools, connects via `StdioServerTransport`.

Each tool is a self-contained module in `src/tools/` exporting a Zod schema and an async handler:

| Tool | File | Shells out to |
|---|---|---|
| `xcode_build` | `xcode-build.ts` | `xcodebuild build` |
| `xcode_test` | `xcode-test.ts` | `xcodebuild test` |
| `xcode_project_info` | `xcode-project-info.ts` | `xcodebuild -list`, `-showBuildSettings` |
| `simulator_control` | `simulator-control.ts` | `xcrun simctl` (19 actions) |
| `simulator_screenshot` | `simulator-screenshot.ts` | `xcrun simctl io screenshot` |
| `simulator_video` | `simulator-video.ts` | `xcrun simctl io recordVideo` |
| `swiftui_preview` | `swiftui-preview.ts` | `xcodebuild` + `simctl` (builds temp app, screenshots) |
| `device_log` | `device-log.ts` | `xcrun simctl spawn log show` |
| `spm_graph` | `spm-graph.ts` | `swift package describe` |
| `crash_log` | `crash-log.ts` | filesystem read |
| `generate_claude_md` | `generate-claude-md.ts` | `swift package describe` + filesystem |

Shared utilities in `src/utils/`:
- `exec.ts` — promise wrapper around `child_process.execFile` with timeout and maxBuffer
- `errors.ts` — helpers to create MCP text/image responses and errors

## Adding a New Tool

1. Create `src/tools/my-tool.ts` with a Zod schema and async handler
2. Register it in `src/index.ts` via `server.tool(name, description, schema.shape, handler)`

## Key Conventions

- All external process calls go through `src/utils/exec.ts` — never use `child_process` directly in tools (exception: `simulator-video.ts` uses `spawn` for background recording, `simulator-control.ts` uses `execFile` for stdin piping to `simctl push`)
- Tool handlers return `textResult(json)` or `imageResult(base64, mimeType)` — never raw objects
- Input validation uses Zod schemas; the schema is both the MCP parameter definition and runtime validator
- ESM throughout (`"type": "module"` in package.json, `.js` extensions in imports)
