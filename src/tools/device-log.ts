import { z } from "zod";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";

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

function parseLogOutput(output: string, limit: number): LogEntry[] {
  const entries: LogEntry[] = [];
  const lines = output.split("\n");

  for (const line of lines) {
    if (entries.length >= limit) break;
    if (!line.trim()) continue;

    // log show output format:
    // 2024-01-15 10:30:45.123456-0800  0x1234  Default  com.example.app  MyApp  message text
    // Or structured: timestamp processImagePath[PID] subsystem category message
    const match =
      /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+[+-]\d{4})\s+\S+\s+(\w+)\s+\S+\s+(\S+)\s+(.*)$/.exec(
        line,
      );

    if (match) {
      entries.push({
        timestamp: match[1],
        level: match[2],
        process: match[3],
        subsystem: "",
        message: match[4],
      });
      continue;
    }

    // Fallback: simpler format from log show --style compact
    const simpleMatch =
      /^(\S+\s+\S+)\s+(\w+)\s+(\S+)\[?\d*\]?\s*(.*)$/.exec(line);
    if (simpleMatch) {
      entries.push({
        timestamp: simpleMatch[1],
        level: simpleMatch[2],
        process: simpleMatch[3],
        subsystem: "",
        message: simpleMatch[4],
      });
      continue;
    }

    // Last resort: just capture the whole line
    if (line.trim() && !line.startsWith("Timestamp") && !line.startsWith("---")) {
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

  // Add level filter
  const level = input.level ?? "default";
  if (level !== "default") {
    args.push("--info");
    if (level === "debug") args.push("--debug");
  }

  // Add predicate filter
  if (input.filter) {
    args.push("--predicate", input.filter);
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
