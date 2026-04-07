import { z } from "zod";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { textResult } from "../utils/errors.js";
import { isValidDeviceId } from "../utils/validate.js";

export const simulatorVideoSchema = z.object({
  action: z
    .enum(["start", "stop", "status"])
    .describe("'start' to begin recording, 'stop' to end and return the file path, 'status' to check if recording."),
  deviceId: z
    .string()
    .optional()
    .default("booted")
    .describe("Simulator UDID or 'booted'."),
  codec: z
    .enum(["h264", "hevc"])
    .optional()
    .default("h264")
    .describe("Video codec. h264 for broader compatibility, hevc for smaller files."),
  // outputPath removed for security — always writes to temp directory
});

export type SimulatorVideoInput = z.infer<typeof simulatorVideoSchema>;

// Track active recordings by device ID
const activeRecordings = new Map<
  string,
  { pid: number; outputPath: string; startTime: number }
>();

export async function simulatorVideo(input: SimulatorVideoInput) {
  const deviceId = input.deviceId ?? "booted";
  if (!isValidDeviceId(deviceId)) {
    return textResult("deviceId must be a valid UUID or 'booted'.", true);
  }

  switch (input.action) {
    case "start": {
      if (activeRecordings.has(deviceId)) {
        const existing = activeRecordings.get(deviceId)!;
        return textResult(
          JSON.stringify({
            error: "Recording already in progress",
            deviceId,
            outputPath: existing.outputPath,
            durationSeconds: Math.round((Date.now() - existing.startTime) / 1000),
          }, null, 2),
          true,
        );
      }

      // Always write to temp directory to prevent arbitrary file write
      const outputPath = join(tmpdir(), `swift-mcp-video-${randomUUID()}.mp4`);

      const child = spawn(
        "xcrun",
        [
          "simctl",
          "io",
          deviceId,
          "recordVideo",
          "--codec", input.codec ?? "h264",
          "--force",
          outputPath,
        ],
        { stdio: ["pipe", "pipe", "pipe"], detached: true },
      );

      // Wait briefly to check it started OK
      const startError = await new Promise<string | null>((resolve) => {
        let stderr = "";
        child.stderr.on("data", (data: Buffer) => {
          stderr += data.toString();
        });
        child.on("error", (err) => resolve(err.message));

        // Give it a moment to fail or start
        setTimeout(() => {
          if (child.exitCode !== null) {
            resolve(stderr || "Recording process exited immediately");
          } else {
            resolve(null);
          }
        }, 1000);
      });

      if (startError) {
        return textResult(
          JSON.stringify({ error: "Failed to start recording", details: startError }, null, 2),
          true,
        );
      }

      child.unref();
      activeRecordings.set(deviceId, {
        pid: child.pid!,
        outputPath,
        startTime: Date.now(),
      });

      return textResult(
        JSON.stringify({
          status: "recording",
          deviceId,
          outputPath,
          pid: child.pid,
          hint: "Use action 'stop' to end recording and get the video file.",
        }, null, 2),
      );
    }

    case "stop": {
      const recording = activeRecordings.get(deviceId);
      if (!recording) {
        return textResult(
          JSON.stringify({
            error: "No active recording found for this device",
            deviceId,
          }, null, 2),
          true,
        );
      }

      // Send SIGINT to stop recording gracefully
      try {
        process.kill(recording.pid, "SIGINT");
      } catch {
        activeRecordings.delete(deviceId);
        return textResult(
          JSON.stringify({ error: "Recording process not found, may have already stopped" }, null, 2),
          true,
        );
      }

      // Wait for the file to be finalized
      await new Promise((resolve) => setTimeout(resolve, 2000));
      activeRecordings.delete(deviceId);

      // Verify the file exists and has content
      try {
        const fileStat = await stat(recording.outputPath);
        const durationSeconds = Math.round((Date.now() - recording.startTime) / 1000);

        return textResult(
          JSON.stringify({
            status: "stopped",
            deviceId,
            outputPath: recording.outputPath,
            fileSizeBytes: fileStat.size,
            fileSizeMB: (fileStat.size / (1024 * 1024)).toFixed(2),
            durationSeconds,
          }, null, 2),
        );
      } catch {
        return textResult(
          JSON.stringify({
            error: "Recording stopped but output file not found",
            expectedPath: recording.outputPath,
          }, null, 2),
          true,
        );
      }
    }

    case "status": {
      const recording = activeRecordings.get(deviceId);
      if (!recording) {
        return textResult(
          JSON.stringify({ status: "idle", deviceId }, null, 2),
        );
      }

      // Check if process is still alive
      try {
        process.kill(recording.pid, 0);
        return textResult(
          JSON.stringify({
            status: "recording",
            deviceId,
            outputPath: recording.outputPath,
            durationSeconds: Math.round((Date.now() - recording.startTime) / 1000),
            pid: recording.pid,
          }, null, 2),
        );
      } catch {
        activeRecordings.delete(deviceId);
        return textResult(
          JSON.stringify({ status: "idle", deviceId, note: "Previous recording process ended" }, null, 2),
        );
      }
    }
  }
}
