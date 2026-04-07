import { z } from "zod";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";
import { isValidDeviceId } from "../utils/validate.js";

export const deviceLogSchema = z.object({
  deviceId: z
    .string()
    .optional()
    .default("booted")
    .describe("Simulator UDID or 'booted' for the currently booted simulator."),
  filter: z
    .string()
    .optional()
    .describe(
      "Filter predicate for log messages (e.g. 'process == \"MyApp\"', 'subsystem == \"com.example.app\"').",
    ),
  level: z
    .enum(["default", "info", "debug", "error", "fault"])
    .optional()
    .default("default")
    .describe("Minimum log level to include."),
  lastMinutes: z
    .number()
    .optional()
    .default(5)
    .describe("How many minutes of recent logs to fetch (default: 5)."),
  limit: z
    .number()
    .optional()
    .default(200)
    .describe("Maximum number of log lines to return."),
});

export type DeviceLogInput = z.infer<typeof deviceLogSchema>;

interface LogEntry {
  timestamp: string;
  level: string;
  process: string;
  subsystem: string;
  message: string;
}

const LEVEL_CODES: Record<string, string> = {
  Df: "default", Db: "debug", If: "info", Ef: "error", Ff: "fault",
  Default: "default", Debug: "debug", Info: "info", Error: "error", Fault: "fault",
};

function parseLogOutput(output: string, limit: number): LogEntry[] {
  const entries: LogEntry[] = [];
  const lines = output.split("\n");

  for (const line of lines) {
    if (entries.length >= limit) break;
    if (!line.trim()) continue;

    // Compact format: 2026-04-07 21:59:40.434 Df itunescloudd[38556:a3d1e1] [subsystem:category] message
    const compactMatch =
      /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+)\s+(\w+)\s+(\w+)\[[\d:a-f]+\]\s+(?:\[([^\]]*)\]\s+)?(.*)$/.exec(
        line,
      );
    if (compactMatch) {
      entries.push({
        timestamp: compactMatch[1],
        level: LEVEL_CODES[compactMatch[2]] ?? compactMatch[2],
        process: compactMatch[3],
        subsystem: compactMatch[4] ?? "",
        message: compactMatch[5],
      });
      continue;
    }

    // Verbose format: 2024-01-15 10:30:45.123456-0800  0x1234  Default  com.example.app  MyApp  message
    const verboseMatch =
      /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+[+-]\d{4})\s+\S+\s+(\w+)\s+\S+\s+(\S+)\s+(.*)$/.exec(
        line,
      );
    if (verboseMatch) {
      entries.push({
        timestamp: verboseMatch[1],
        level: LEVEL_CODES[verboseMatch[2]] ?? verboseMatch[2],
        process: verboseMatch[3],
        subsystem: "",
        message: verboseMatch[4],
      });
      continue;
    }

    // Skip header lines
    if (line.startsWith("Timestamp") || line.startsWith("---") || line.startsWith("getpwuid")) {
      continue;
    }

    // Last resort: capture the whole line
    if (line.trim()) {
      entries.push({
        timestamp: "",
        level: "unknown",
        process: "",
        subsystem: "",
        message: line.trim(),
      });
    }
  }

  return entries;
}

export async function deviceLog(input: DeviceLogInput) {
  const deviceId = input.deviceId ?? "booted";
  if (!isValidDeviceId(deviceId)) {
    return textResult("deviceId must be a valid UUID or 'booted'.", true);
  }
  const minutes = input.lastMinutes ?? 5;
  const limit = input.limit ?? 200;

  // Use `xcrun simctl spawn <device> log show` to read recent logs
  const args = [
    "simctl",
    "spawn",
    deviceId,
    "log",
    "show",
    "--last",
    `${minutes}m`,
    "--style",
    "compact",
  ];

  // Level handling: log show includes Default by default.
  // --info adds Info level, --debug adds Debug+Info.
  // For error/fault, use --predicate to filter.
  const level = input.level ?? "default";
  const predicates: string[] = [];

  if (level === "info") {
    args.push("--info");
  } else if (level === "debug") {
    args.push("--info", "--debug");
  } else if (level === "error") {
    predicates.push('messageType == error || messageType == fault');
  } else if (level === "fault") {
    predicates.push('messageType == fault');
  }

  // Add user-provided predicate filter
  if (input.filter) {
    predicates.push(input.filter);
  }

  if (predicates.length > 0) {
    args.push("--predicate", predicates.join(" && "));
  }

  const result = await exec("xcrun", args, { timeout: 30_000 });

  if (result.exitCode !== 0) {
    // Common case: no booted device
    if (
      result.stderr.includes("No devices are booted") ||
      result.stderr.includes("Invalid device")
    ) {
      return textResult(
        JSON.stringify({
          error: "No booted simulator found. Boot a simulator first.",
          deviceId,
        }),
        true,
      );
    }
    return textResult(`device_log failed: ${result.stderr}`, true);
  }

  const entries = parseLogOutput(result.stdout, limit);

  const output = {
    deviceId,
    entriesReturned: entries.length,
    timeRange: `last ${minutes} minutes`,
    level,
    filter: input.filter ?? null,
    entries,
  };

  return textResult(JSON.stringify(output, null, 2));
}
