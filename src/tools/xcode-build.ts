import { z } from "zod";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";

export const xcodeBuildSchema = z.object({
  project: z
    .string()
    .optional()
    .describe("Path to .xcodeproj file. Omit to auto-detect in workspace."),
  workspace: z
    .string()
    .optional()
    .describe("Path to .xcworkspace file."),
  scheme: z.string().describe("Build scheme name."),
  configuration: z
    .string()
    .optional()
    .default("Debug")
    .describe("Build configuration (Debug/Release)."),
  destination: z
    .string()
    .optional()
    .default("platform=iOS Simulator,name=iPhone 16,arch=arm64")
    .describe("Build destination string (e.g. 'platform=iOS Simulator,name=iPhone 17 Pro')."),
  clean: z
    .boolean()
    .optional()
    .default(false)
    .describe("Run clean build instead of incremental build."),
  extraArgs: z
    .array(z.string())
    .optional()
    .default([])
    .describe("Additional xcodebuild arguments."),
});

export type XcodeBuildInput = z.infer<typeof xcodeBuildSchema>;

interface BuildError {
  file: string;
  line: number;
  column: number;
  message: string;
  severity: "error" | "warning" | "note";
}

const DIAG_REGEX =
  /^(.+?):(\d+):(\d+):\s+(error|warning|note):\s+(.+)$/;

// Matches: Touch /path/to/Build/Products/Debug-iphonesimulator/MyApp.app
const APP_PATH_REGEX = /Touch\s+(.+?\.app)\s*$/;

function parseBuildOutput(output: string): {
  diagnostics: BuildError[];
  appPath: string | null;
} {
  const diagnostics: BuildError[] = [];
  let appPath: string | null = null;

  for (const line of output.split("\n")) {
    const diagMatch = DIAG_REGEX.exec(line);
    if (diagMatch) {
      diagnostics.push({
        file: diagMatch[1],
        line: parseInt(diagMatch[2], 10),
        column: parseInt(diagMatch[3], 10),
        severity: diagMatch[4] as BuildError["severity"],
        message: diagMatch[5],
      });
      continue;
    }

    // Detect .app bundle path from build output
    if (!appPath) {
      const appMatch = APP_PATH_REGEX.exec(line);
      if (appMatch) {
        appPath = appMatch[1];
      }
    }
  }

  return { diagnostics, appPath };
}

export async function xcodeBuild(input: XcodeBuildInput) {
  const args = input.clean ? ["clean", "build"] : ["build"];

  if (input.workspace) {
    args.push("-workspace", input.workspace);
  } else if (input.project) {
    args.push("-project", input.project);
  }

  args.push("-scheme", input.scheme);
  args.push("-configuration", input.configuration ?? "Debug");
  args.push("-destination", input.destination ?? "platform=iOS Simulator,name=iPhone 16");
  // Filter extraArgs to prevent arbitrary file write via -derivedDataPath etc.
  const BLOCKED_ARGS = ["-derivedDataPath", "-resultBundlePath", "-exportPath"];
  const extraArgs = (input.extraArgs ?? []).filter(
    (arg) => !BLOCKED_ARGS.some((blocked) => arg.startsWith(blocked)),
  );
  args.push(...extraArgs);

  const result = await exec("xcodebuild", args, { timeout: 300_000 });
  const combined = result.stdout + "\n" + result.stderr;
  const { diagnostics, appPath } = parseBuildOutput(combined);

  const succeeded = result.exitCode === 0;

  const output = {
    succeeded,
    exitCode: result.exitCode,
    appPath,
    diagnostics,
    errorCount: diagnostics.filter((d) => d.severity === "error").length,
    warningCount: diagnostics.filter((d) => d.severity === "warning").length,
    rawOutput: combined.slice(-5000),
  };

  return textResult(JSON.stringify(output, null, 2), !succeeded);
}
