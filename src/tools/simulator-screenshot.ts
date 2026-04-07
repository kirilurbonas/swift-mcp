import { z } from "zod";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { exec } from "../utils/exec.js";
import { imageResult, textResult } from "../utils/errors.js";
import { isValidDeviceId } from "../utils/validate.js";

export const simulatorScreenshotSchema = z.object({
  deviceId: z
    .string()
    .optional()
    .default("booted")
    .describe("Simulator UDID or 'booted' for the currently booted simulator."),
});

export type SimulatorScreenshotInput = z.infer<typeof simulatorScreenshotSchema>;

export async function simulatorScreenshot(input: SimulatorScreenshotInput) {
  const deviceId = input.deviceId ?? "booted";
  if (!isValidDeviceId(deviceId)) {
    return textResult("deviceId must be a valid UUID or 'booted'.", true);
  }
  const tmpPath = join(tmpdir(), `swift-mcp-screenshot-${randomUUID()}.png`);

  const result = await exec("xcrun", [
    "simctl",
    "io",
    deviceId,
    "screenshot",
    tmpPath,
  ]);

  if (result.exitCode !== 0) {
    return textResult(`Screenshot failed: ${result.stderr}`, true);
  }

  try {
    const buffer = await readFile(tmpPath);
    const base64 = buffer.toString("base64");
    return imageResult(base64, "image/png", "iOS Simulator screenshot");
  } finally {
    await unlink(tmpPath).catch(() => {});
  }
}
