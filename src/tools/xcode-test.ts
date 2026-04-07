import { z } from "zod";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";

export const xcodeTestSchema = z.object({
  project: z
    .string()
    .optional()
    .describe("Path to .xcodeproj file."),
  workspace: z
    .string()
    .optional()
    .describe("Path to .xcworkspace file."),
  scheme: z.string().describe("Test scheme name."),
  testPlan: z
    .string()
    .optional()
    .describe("Test plan name to use."),
  filter: z
    .string()
    .optional()
    .describe(
      "Filter tests by name. Supports class or method: 'MyTests', 'MyTests/testExample'.",
    ),
  destination: z
    .string()
    .optional()
    .default("platform=iOS Simulator,name=iPhone 16,arch=arm64")
    .describe("Test destination string."),
  configuration: z
    .string()
    .optional()
    .default("Debug")
    .describe("Build configuration."),
});

export type XcodeTestInput = z.infer<typeof xcodeTestSchema>;

interface TestCase {
  className: string;
  methodName: string;
  status: "passed" | "failed" | "skipped";
  duration: number | null;
  failureMessage: string | null;
}

interface TestSummary {
  succeeded: boolean;
  exitCode: number;
  totalTests: number;
  passed: number;
  failed: number;
  skipped: number;
  duration: string | null;
  testCases: TestCase[];
  rawOutput: string;
}

// Matches: Test Case '-[MyTests testExample]' passed (0.003 seconds).
const TEST_CASE_REGEX =
  /Test Case '-\[(\S+)\s+(\S+)\]' (passed|failed) \((\d+\.\d+) seconds\)/;

// Matches: Test case 'MyTests.testExample()' passed on '...' (0.003 seconds)
const SWIFT_TEST_CASE_REGEX =
  /Test [Cc]ase '([^.]+)\.([^(]+)\(\)' (passed|failed)/;

// Matches: Skipped: -[MyTests testSkipped]
const SKIPPED_REGEX = /(?:Test Case|Skipped).*?'?-?\[?(\S+?)[\s.](\S+?)\]?'? (?:skipped|was skipped)/i;

// Matches: Executed 5 tests, with 1 failure (0 unexpected) in 1.234 (1.456) seconds
const SUMMARY_REGEX =
  /Executed (\d+) tests?, with (\d+) failures? \((\d+) unexpected\) in ([\d.]+)/;

// Matches failure reason lines
const FAILURE_REGEX =
  /^(.+?):(\d+): error: -\[(\S+)\s+(\S+)\] : (.+)$/;

function parseTestOutput(output: string): TestSummary {
  const lines = output.split("\n");
  const testCases: TestCase[] = [];
  const failures = new Map<string, string>();

  let totalTests = 0;
  let failedCount = 0;
  let durationStr: string | null = null;

  // First pass: collect failure messages
  for (const line of lines) {
    const failMatch = FAILURE_REGEX.exec(line);
    if (failMatch) {
      const key = `${failMatch[3]}.${failMatch[4]}`;
      failures.set(key, `${failMatch[1]}:${failMatch[2]}: ${failMatch[5]}`);
    }
  }

  // Second pass: collect test cases and summary
  for (const line of lines) {
    // ObjC-style test result
    const objcMatch = TEST_CASE_REGEX.exec(line);
    if (objcMatch) {
      const className = objcMatch[1];
      const methodName = objcMatch[2];
      const key = `${className}.${methodName}`;
      testCases.push({
        className,
        methodName,
        status: objcMatch[3] as "passed" | "failed",
        duration: parseFloat(objcMatch[4]),
        failureMessage: failures.get(key) ?? null,
      });
      continue;
    }

    // Swift-style test result
    const swiftMatch = SWIFT_TEST_CASE_REGEX.exec(line);
    if (swiftMatch) {
      const className = swiftMatch[1];
      const methodName = swiftMatch[2];
      const key = `${className}.${methodName}`;
      testCases.push({
        className,
        methodName,
        status: swiftMatch[3] as "passed" | "failed",
        duration: null,
        failureMessage: failures.get(key) ?? null,
      });
      continue;
    }

    // Skipped test
    const skipMatch = SKIPPED_REGEX.exec(line);
    if (skipMatch) {
      testCases.push({
        className: skipMatch[1],
        methodName: skipMatch[2],
        status: "skipped",
        duration: null,
        failureMessage: null,
      });
      continue;
    }

    // Summary line
    const summaryMatch = SUMMARY_REGEX.exec(line);
    if (summaryMatch) {
      totalTests = parseInt(summaryMatch[1], 10);
      failedCount = parseInt(summaryMatch[2], 10);
      durationStr = `${summaryMatch[4]}s`;
    }
  }

  // Fall back to counting if summary line was missing
  if (totalTests === 0) {
    totalTests = testCases.length;
  }

  const passed = testCases.filter((t) => t.status === "passed").length;
  const failed = testCases.filter((t) => t.status === "failed").length || failedCount;
  const skipped = testCases.filter((t) => t.status === "skipped").length;

  return {
    succeeded: failed === 0,
    exitCode: 0,
    totalTests,
    passed,
    failed,
    skipped,
    duration: durationStr,
    testCases,
    rawOutput: output.slice(-5000),
  };
}

export async function xcodeTest(input: XcodeTestInput) {
  const args = ["test"];

  if (input.workspace) {
    args.push("-workspace", input.workspace);
  } else if (input.project) {
    args.push("-project", input.project);
  }

  args.push("-scheme", input.scheme);
  args.push("-configuration", input.configuration ?? "Debug");
  args.push("-destination", input.destination ?? "platform=iOS Simulator,name=iPhone 16,arch=arm64");

  if (input.testPlan) {
    args.push("-testPlan", input.testPlan);
  }

  if (input.filter) {
    args.push("-only-testing", input.filter);
  }

  const result = await exec("xcodebuild", args, { timeout: 600_000 });
  const combined = result.stdout + "\n" + result.stderr;
  const summary = parseTestOutput(combined);
  summary.exitCode = result.exitCode;
  summary.succeeded = result.exitCode === 0 && summary.failed === 0;

  return textResult(JSON.stringify(summary, null, 2), !summary.succeeded);
}
