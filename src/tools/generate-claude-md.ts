import { z } from "zod";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, extname } from "node:path";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";

export const generateClaudeMdSchema = z.object({
  projectPath: z.string().describe("Path to the Swift/Xcode project root."),
});

export type GenerateClaudeMdInput = z.infer<typeof generateClaudeMdSchema>;

async function findSwiftFiles(dir: string, maxDepth = 5): Promise<string[]> {
  const files: string[] = [];

  async function walk(currentDir: string, depth: number) {
    if (depth > maxDepth) return;

    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (
          ["node_modules", ".build", "DerivedData", "Pods", ".git"].includes(
            entry.name,
          )
        )
          continue;
        await walk(fullPath, depth + 1);
      } else if (extname(entry.name) === ".swift") {
        files.push(fullPath);
      }
    }
  }

  await walk(dir, 0);
  return files;
}

interface ProjectAnalysis {
  projectType: string;
  targets: string[];
  swiftFileCount: number;
  modules: string[];
  patterns: string[];
  buildSystem: string;
}

async function detectProjectType(projectPath: string): Promise<ProjectAnalysis> {
  const analysis: ProjectAnalysis = {
    projectType: "unknown",
    targets: [],
    swiftFileCount: 0,
    modules: [],
    patterns: [],
    buildSystem: "unknown",
  };

  // Check for Package.swift (SPM)
  try {
    await stat(join(projectPath, "Package.swift"));
    analysis.buildSystem = "Swift Package Manager";
    analysis.projectType = "SPM package";

    const descResult = await exec("swift", ["package", "describe", "--type", "json"], {
      cwd: projectPath,
      timeout: 30_000,
    });
    if (descResult.exitCode === 0) {
      try {
        const desc = JSON.parse(descResult.stdout);
        analysis.targets = (desc.targets as Array<{ name: string }>).map((t) => t.name);
      } catch { /* ignore parse errors */ }
    }
  } catch { /* not an SPM project */ }

  // Check for .xcodeproj or .xcworkspace (only if not already detected as SPM)
  if (analysis.buildSystem === "unknown") {
    try {
      const entries = await readdir(projectPath);
      const xcworkspace = entries.find((e) => e.endsWith(".xcworkspace"));
      const xcodeproj = entries.find((e) => e.endsWith(".xcodeproj"));

      if (xcworkspace) {
        analysis.buildSystem = "Xcode workspace";
        analysis.projectType = "Xcode project";
      } else if (xcodeproj) {
        analysis.buildSystem = "Xcode project";
        analysis.projectType = "Xcode project";
      }
    } catch { /* ignore */ }
  }

  // Count and analyze Swift files
  const swiftFiles = await findSwiftFiles(projectPath);
  analysis.swiftFileCount = swiftFiles.length;

  // Detect common patterns
  const patterns = new Set<string>();
  const moduleNames = new Set<string>();

  for (const file of swiftFiles.slice(0, 100)) {
    try {
      const content = await readFile(file, "utf-8");
      const relPath = relative(projectPath, file);

      // Detect UI framework
      if (content.includes("import SwiftUI")) patterns.add("SwiftUI");
      if (content.includes("import UIKit")) patterns.add("UIKit");
      if (content.includes("import AppKit")) patterns.add("AppKit");

      // Detect common patterns
      if (content.includes("ObservableObject") || content.includes("@Observable"))
        patterns.add("Observable pattern");
      if (content.includes("import CoreData")) patterns.add("Core Data");
      if (content.includes("import SwiftData")) patterns.add("SwiftData");
      if (content.includes("import Combine")) patterns.add("Combine");
      if (content.includes("import TCA") || content.includes("ComposableArchitecture"))
        patterns.add("The Composable Architecture (TCA)");

      // Extract top-level module dirs
      const parts = relPath.split("/");
      if (parts.length > 1 && parts[0] !== "Tests") {
        moduleNames.add(parts[0]);
      }
    } catch { /* skip unreadable files */ }
  }

  analysis.patterns = [...patterns];
  analysis.modules = [...moduleNames];

  return analysis;
}

export async function generateClaudeMd(input: GenerateClaudeMdInput) {
  const analysis = await detectProjectType(input.projectPath);

  const lines: string[] = [
    "# CLAUDE.md",
    "",
    "This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.",
    "",
    "## Project Overview",
    "",
    `- **Type:** ${analysis.projectType}`,
    `- **Build system:** ${analysis.buildSystem}`,
    `- **Swift files:** ${analysis.swiftFileCount}`,
  ];

  if (analysis.targets.length > 0) {
    lines.push(`- **Targets:** ${analysis.targets.join(", ")}`);
  }

  if (analysis.patterns.length > 0) {
    lines.push("", "## Frameworks & Patterns", "");
    for (const p of analysis.patterns) {
      lines.push(`- ${p}`);
    }
  }

  if (analysis.modules.length > 0) {
    lines.push("", "## Modules", "");
    for (const m of analysis.modules) {
      lines.push(`- \`${m}/\``);
    }
  }

  // Build commands
  lines.push("", "## Build Commands", "");
  if (analysis.buildSystem === "Swift Package Manager") {
    lines.push("```bash");
    lines.push("swift build          # Build the project");
    lines.push("swift test           # Run tests");
    lines.push("swift test --filter TestName  # Run a single test");
    lines.push("```");
  } else {
    lines.push("```bash");
    lines.push('xcodebuild build -scheme <SCHEME> -destination "platform=iOS Simulator,name=iPhone 16"');
    lines.push('xcodebuild test -scheme <SCHEME> -destination "platform=iOS Simulator,name=iPhone 16"');
    lines.push("```");
  }

  const output = lines.join("\n");
  return textResult(output);
}
