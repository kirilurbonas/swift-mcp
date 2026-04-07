import { z } from "zod";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { textResult } from "../utils/errors.js";
import { isValidDeviceId } from "../utils/validate.js";

export const crashLogSchema = z.object({
  deviceId: z
    .string()
    .optional()
    .describe("Simulator UDID. If omitted, searches all simulator crash logs."),
  appName: z
    .string()
    .optional()
    .describe("Filter crash logs by app name."),
  limit: z
    .number()
    .optional()
    .default(1)
    .describe("Number of crash logs to return (most recent first)."),
});

export type CrashLogInput = z.infer<typeof crashLogSchema>;

interface CrashLogEntry {
  file: string;
  timestamp: string;
  processName: string;
  exceptionType: string;
  exceptionMessage: string;
  crashedThread: string;
  backtrace: string[];
}

function parseIpsJson(content: string, filePath: string): CrashLogEntry | null {
  try {
    // Modern .ips files: first line is a JSON header, rest is JSON payload
    // Some are single JSON objects, some are newline-delimited
    const firstNewline = content.indexOf("\n");
    let payload;

    try {
      // Try parsing the whole file as one JSON object
      payload = JSON.parse(content);
    } catch {
      // Try the second JSON blob (after the header line)
      if (firstNewline > 0) {
        payload = JSON.parse(content.slice(firstNewline + 1));
      } else {
        return null;
      }
    }

    const crash = payload.crashReporterKey
      ? payload
      : payload.payload ?? payload;

    const exception = crash.exception ?? {};
    const threads = crash.threads ?? [];
    const faultingThread = crash.faultingThread ?? 0;
    const bt: string[] = [];

    if (threads[faultingThread]?.frames) {
      for (const frame of threads[faultingThread].frames.slice(0, 20)) {
        bt.push(
          `${frame.imageIndex ?? "?"} ${frame.symbol ?? frame.imageOffset ?? "???"}`,
        );
      }
    }

    return {
      file: filePath,
      timestamp: payload.captureTime ?? payload.timestamp ?? "unknown",
      processName: payload.procName ?? crash.procName ?? "unknown",
      exceptionType: exception.type ?? crash.exceptionType ?? "unknown",
      exceptionMessage:
        exception.message ??
        exception.subtype ??
        crash.exceptionSubtype ??
        "unknown",
      crashedThread: String(faultingThread),
      backtrace: bt,
    };
  } catch {
    return null;
  }
}

function parsePlaintextCrashLog(
  content: string,
  filePath: string,
): CrashLogEntry {
  const lines = content.split("\n");

  const findField = (prefix: string): string => {
    const line = lines.find((l) => l.startsWith(prefix));
    return line?.slice(prefix.length).trim() ?? "unknown";
  };

  const backtrace: string[] = [];
  let inCrashedThread = false;
  for (const line of lines) {
    if (
      line.startsWith("Crashed Thread") ||
      line.includes("Thread 0 Crashed")
    ) {
      inCrashedThread = true;
      continue;
    }
    if (inCrashedThread) {
      if (line.trim() === "" || line.startsWith("Thread ")) break;
      backtrace.push(line.trim());
    }
  }

  return {
    file: filePath,
    timestamp: findField("Date/Time:"),
    processName: findField("Process:"),
    exceptionType: findField("Exception Type:"),
    exceptionMessage:
      findField("Exception Message:") !== "unknown"
        ? findField("Exception Message:")
        : findField("Application Specific Information:"),
    crashedThread: findField("Crashed Thread:"),
    backtrace: backtrace.slice(0, 20),
  };
}

function parseCrashLog(
  content: string,
  filePath: string,
): CrashLogEntry {
  // Try JSON/.ips format first
  const ipsResult = parseIpsJson(content, filePath);
  if (ipsResult) return ipsResult;

  // Fall back to plaintext .crash format
  return parsePlaintextCrashLog(content, filePath);
}

function findCrashLogDirs(deviceId?: string): string[] {
  const dirs: string[] = [];

  dirs.push(join(homedir(), "Library/Logs/DiagnosticReports"));

  if (deviceId) {
    dirs.push(
      join(
        homedir(),
        "Library/Developer/CoreSimulator/Devices",
        deviceId,
        "data/Library/Logs/DiagnosticReports",
      ),
    );
  }

  return dirs;
}

export async function crashLog(input: CrashLogInput) {
  if (input.deviceId && !isValidDeviceId(input.deviceId)) {
    return textResult("deviceId must be a valid UUID or 'booted'.", true);
  }
  const dirs = findCrashLogDirs(input.deviceId);
  const limit = input.limit ?? 1;

  const crashFiles: { path: string; mtimeMs: number }[] = [];

  for (const dir of dirs) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = entry.name.split(".").pop();
      if (!["ips", "crash"].includes(ext ?? "")) continue;
      if (
        input.appName &&
        !entry.name.toLowerCase().includes(input.appName.toLowerCase())
      ) {
        continue;
      }

      const fullPath = join(dir, entry.name);
      try {
        const fileStat = await stat(fullPath);
        crashFiles.push({ path: fullPath, mtimeMs: fileStat.mtimeMs });
      } catch {
        continue;
      }
    }
  }

  if (crashFiles.length === 0) {
    return textResult(
      JSON.stringify(
        {
          found: false,
          message: "No crash logs found matching the criteria.",
          searchedDirs: dirs,
        },
        null,
        2,
      ),
    );
  }

  // Sort by modification time descending (most recent first)
  crashFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const selected = crashFiles.slice(0, limit);

  const results: CrashLogEntry[] = [];
  for (const file of selected) {
    try {
      const content = await readFile(file.path, "utf-8");
      results.push(parseCrashLog(content, file.path));
    } catch {
      // skip unreadable files
    }
  }

  return textResult(JSON.stringify(results, null, 2));
}
