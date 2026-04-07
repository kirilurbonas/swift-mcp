import { z } from "zod";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";

export const xcodeProjectInfoSchema = z.object({
  projectPath: z
    .string()
    .describe("Path to the directory containing .xcodeproj, .xcworkspace, or Package.swift."),
});

export type XcodeProjectInfoInput = z.infer<typeof xcodeProjectInfoSchema>;

interface ProjectInfo {
  projectFile: string | null;
  workspaceFile: string | null;
  schemes: string[];
  targets: string[];
  configurations: string[];
  buildSettings: Record<string, string>;
}

function parseListOutput(output: string): {
  schemes: string[];
  targets: string[];
  configurations: string[];
} {
  const schemes: string[] = [];
  const targets: string[] = [];
  const configurations: string[] = [];

  let section: "schemes" | "targets" | "configurations" | null = null;

  for (const line of output.split("\n")) {
    const trimmed = line.trim();

    if (trimmed === "Schemes:") {
      section = "schemes";
      continue;
    } else if (trimmed === "Targets:") {
      section = "targets";
      continue;
    } else if (trimmed === "Build Configurations:") {
      section = "configurations";
      continue;
    } else if (trimmed === "" || trimmed.endsWith(":")) {
      if (trimmed.endsWith(":") && !["Schemes:", "Targets:", "Build Configurations:"].includes(trimmed)) {
        section = null;
      }
      continue;
    }

    if (section === "schemes" && trimmed) schemes.push(trimmed);
    else if (section === "targets" && trimmed) targets.push(trimmed);
    else if (section === "configurations" && trimmed) configurations.push(trimmed);
  }

  return { schemes, targets, configurations };
}

function parseBuildSettings(output: string): Record<string, string> {
  const settings: Record<string, string> = {};
  const interesting = [
    "PRODUCT_BUNDLE_IDENTIFIER",
    "PRODUCT_NAME",
    "MARKETING_VERSION",
    "CURRENT_PROJECT_VERSION",
    "SWIFT_VERSION",
    "IPHONEOS_DEPLOYMENT_TARGET",
    "MACOSX_DEPLOYMENT_TARGET",
    "SDKROOT",
    "BUILT_PRODUCTS_DIR",
    "TARGET_BUILD_DIR",
    "CODE_SIGN_IDENTITY",
    "DEVELOPMENT_TEAM",
  ];

  for (const line of output.split("\n")) {
    const match = /^\s+(\w+)\s+=\s+(.*)$/.exec(line);
    if (match && interesting.includes(match[1])) {
      settings[match[1]] = match[2].trim();
    }
  }

  return settings;
}

export async function xcodeProjectInfo(input: XcodeProjectInfoInput) {
  const projectPath = input.projectPath;
  let projectFile: string | null = null;
  let workspaceFile: string | null = null;

  // Find project/workspace files
  try {
    const entries = await readdir(projectPath);
    const ws = entries.find((e) => e.endsWith(".xcworkspace"));
    const proj = entries.find((e) => e.endsWith(".xcodeproj"));
    if (ws) workspaceFile = join(projectPath, ws);
    if (proj) projectFile = join(projectPath, proj);
  } catch {
    return textResult(
      JSON.stringify({ error: `Cannot read directory: ${projectPath}` }),
      true,
    );
  }

  // Build xcodebuild -list args
  const listArgs = ["-list"];
  if (workspaceFile) {
    listArgs.push("-workspace", workspaceFile);
  } else if (projectFile) {
    listArgs.push("-project", projectFile);
  } else {
    return textResult(
      JSON.stringify({
        error: "No .xcodeproj or .xcworkspace found in the specified path.",
        path: projectPath,
      }),
      true,
    );
  }

  const listResult = await exec("xcodebuild", listArgs, {
    cwd: projectPath,
    timeout: 30_000,
  });

  if (listResult.exitCode !== 0) {
    return textResult(
      JSON.stringify({
        error: "xcodebuild -list failed",
        stderr: listResult.stderr.slice(-2000),
      }),
      true,
    );
  }

  const { schemes, targets, configurations } = parseListOutput(
    listResult.stdout,
  );

  // Get key build settings for the first scheme
  let buildSettings: Record<string, string> = {};
  if (schemes.length > 0) {
    // Try -target first (works without a valid destination), fall back to -scheme
    const targetName = targets.length > 0 ? targets[0] : schemes[0];
    const useTarget = targets.length > 0;

    const settingsArgs = ["-showBuildSettings"];
    if (useTarget) {
      settingsArgs.push("-target", targetName);
    } else {
      settingsArgs.push("-scheme", targetName);
    }
    if (workspaceFile) {
      settingsArgs.push("-workspace", workspaceFile);
    } else if (projectFile) {
      settingsArgs.push("-project", projectFile);
    }

    const settingsResult = await exec("xcodebuild", settingsArgs, {
      cwd: projectPath,
      timeout: 30_000,
    });

    if (settingsResult.exitCode === 0) {
      buildSettings = parseBuildSettings(settingsResult.stdout);
    }
  }

  const info: ProjectInfo = {
    projectFile,
    workspaceFile,
    schemes,
    targets,
    configurations,
    buildSettings,
  };

  return textResult(JSON.stringify(info, null, 2));
}
