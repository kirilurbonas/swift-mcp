import { z } from "zod";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";

export const spmGraphSchema = z.object({
  projectPath: z
    .string()
    .describe("Path to the directory containing Package.swift."),
});

export type SpmGraphInput = z.infer<typeof spmGraphSchema>;

interface PackageDependency {
  identity: string;
  url?: string;
  version?: string;
}

interface SpmGraphOutput {
  targets: Array<{
    name: string;
    type: string;
    dependencies: string[];
    sources: string[];
  }>;
  externalDependencies: PackageDependency[];
}

function parseResolvedFile(content: string): PackageDependency[] {
  try {
    const data = JSON.parse(content);
    // Package.resolved v2/v3 format
    const pins = data.pins ?? data.object?.pins ?? [];
    return pins.map(
      (pin: { identity: string; location?: string; repositoryURL?: string; state?: { version?: string } }) => ({
        identity: pin.identity,
        url: pin.location ?? pin.repositoryURL,
        version: pin.state?.version,
      }),
    );
  } catch {
    return [];
  }
}

export async function spmGraph(input: SpmGraphInput) {
  // Use swift package describe to get structured info
  const result = await exec(
    "swift",
    ["package", "describe", "--type", "json"],
    { cwd: input.projectPath, timeout: 60_000 },
  );

  if (result.exitCode !== 0) {
    return textResult(
      `swift package describe failed: ${result.stderr}`,
      true,
    );
  }

  let packageDesc;
  try {
    packageDesc = JSON.parse(result.stdout);
  } catch {
    return textResult(
      `Failed to parse package description: ${result.stdout.slice(0, 500)}`,
      true,
    );
  }

  // Parse Package.resolved for external dependency versions
  let externalDeps: PackageDependency[] = [];
  try {
    const resolvedPath = join(
      input.projectPath,
      "Package.resolved",
    );
    const resolvedContent = await readFile(resolvedPath, "utf-8");
    externalDeps = parseResolvedFile(resolvedContent);
  } catch {
    // Package.resolved may not exist — that's fine
  }

  const targets = (
    packageDesc.targets as Array<{
      name: string;
      type: string;
      target_dependencies?: string[];
      product_dependencies?: string[];
      sources?: string[];
    }>
  ).map((t) => ({
    name: t.name,
    type: t.type,
    dependencies: [
      ...(t.target_dependencies ?? []),
      ...(t.product_dependencies ?? []),
    ],
    sources: t.sources ?? [],
  }));

  const output: SpmGraphOutput = {
    targets,
    externalDependencies: externalDeps,
  };

  return textResult(JSON.stringify(output, null, 2));
}
