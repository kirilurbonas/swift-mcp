import { z } from "zod";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";

export const simulatorControlSchema = z.object({
  action: z
    .enum([
      "list",
      "boot",
      "shutdown",
      "open",
      "install",
      "launch",
      "terminate",
      "erase",
      "openurl",
      "status_bar",
      "list_apps",
    ])
    .describe("Simulator action to perform."),
  deviceId: z
    .string()
    .optional()
    .describe(
      "Simulator device UDID. Required for most actions. Use 'booted' for the currently booted simulator.",
    ),
  appBundleId: z
    .string()
    .optional()
    .describe("App bundle identifier. Required for launch/terminate."),
  appPath: z
    .string()
    .optional()
    .describe("Path to .app bundle. Required for install."),
  url: z
    .string()
    .optional()
    .describe("URL to open in the simulator. Required for openurl."),
  statusBarOverrides: z
    .object({
      time: z.string().optional().describe("Time string to display (e.g. '9:41')."),
      batteryLevel: z.number().optional().describe("Battery level 0-100."),
      batteryState: z
        .enum(["charging", "charged", "discharging"])
        .optional(),
      wifiBars: z.number().optional().describe("WiFi signal bars 0-3."),
      cellularBars: z.number().optional().describe("Cellular signal bars 0-4."),
    })
    .optional()
    .describe("Status bar overrides for clean screenshots. Used with status_bar action."),
});

export type SimulatorControlInput = z.infer<typeof simulatorControlSchema>;

interface SimulatorDevice {
  udid: string;
  name: string;
  state: string;
  runtime: string;
  isAvailable: boolean;
}

function parseDeviceList(json: string): SimulatorDevice[] {
  const data = JSON.parse(json);
  const devices: SimulatorDevice[] = [];

  for (const [runtime, deviceList] of Object.entries(
    data.devices as Record<
      string,
      Array<{ udid: string; name: string; state: string; isAvailable?: boolean }>
    >,
  )) {
    for (const device of deviceList) {
      devices.push({
        udid: device.udid,
        name: device.name,
        state: device.state,
        runtime: runtime.replace("com.apple.CoreSimulator.SimRuntime.", ""),
        isAvailable: device.isAvailable ?? true,
      });
    }
  }

  return devices;
}

export async function simulatorControl(input: SimulatorControlInput) {
  switch (input.action) {
    case "list": {
      const result = await exec("xcrun", [
        "simctl",
        "list",
        "devices",
        "-j",
      ]);
      if (result.exitCode !== 0) {
        return textResult(`simctl list failed: ${result.stderr}`, true);
      }
      const devices = parseDeviceList(result.stdout);
      return textResult(JSON.stringify(devices, null, 2));
    }

    case "boot": {
      if (!input.deviceId) {
        return textResult("deviceId is required for boot action.", true);
      }
      const result = await exec("xcrun", [
        "simctl",
        "boot",
        input.deviceId,
      ]);
      if (
        result.exitCode !== 0 &&
        !result.stderr.includes("current state: Booted")
      ) {
        return textResult(`Boot failed: ${result.stderr}`, true);
      }
      return textResult(`Simulator ${input.deviceId} booted.`);
    }

    case "shutdown": {
      if (!input.deviceId) {
        return textResult(
          "deviceId is required for shutdown action.",
          true,
        );
      }
      const result = await exec("xcrun", [
        "simctl",
        "shutdown",
        input.deviceId,
      ]);
      if (result.exitCode !== 0) {
        return textResult(`Shutdown failed: ${result.stderr}`, true);
      }
      return textResult(`Simulator ${input.deviceId} shut down.`);
    }

    case "open": {
      const result = await exec("open", ["-a", "Simulator"]);
      if (result.exitCode !== 0) {
        return textResult(
          `Failed to open Simulator app: ${result.stderr}`,
          true,
        );
      }
      return textResult("Simulator app opened.");
    }

    case "install": {
      if (!input.deviceId || !input.appPath) {
        return textResult(
          "deviceId and appPath are required for install action.",
          true,
        );
      }
      const result = await exec("xcrun", [
        "simctl",
        "install",
        input.deviceId,
        input.appPath,
      ]);
      if (result.exitCode !== 0) {
        return textResult(`Install failed: ${result.stderr}`, true);
      }
      return textResult(`App installed on ${input.deviceId}.`);
    }

    case "launch": {
      if (!input.deviceId || !input.appBundleId) {
        return textResult(
          "deviceId and appBundleId are required for launch action.",
          true,
        );
      }
      const result = await exec("xcrun", [
        "simctl",
        "launch",
        input.deviceId,
        input.appBundleId,
      ]);
      if (result.exitCode !== 0) {
        return textResult(`Launch failed: ${result.stderr}`, true);
      }
      return textResult(`Launched ${input.appBundleId} on ${input.deviceId}.`);
    }

    case "terminate": {
      if (!input.deviceId || !input.appBundleId) {
        return textResult(
          "deviceId and appBundleId are required for terminate action.",
          true,
        );
      }
      const result = await exec("xcrun", [
        "simctl",
        "terminate",
        input.deviceId,
        input.appBundleId,
      ]);
      if (result.exitCode !== 0) {
        return textResult(`Terminate failed: ${result.stderr}`, true);
      }
      return textResult(
        `Terminated ${input.appBundleId} on ${input.deviceId}.`,
      );
    }

    case "erase": {
      if (!input.deviceId) {
        return textResult(
          "deviceId is required for erase action.",
          true,
        );
      }
      const result = await exec("xcrun", [
        "simctl",
        "erase",
        input.deviceId,
      ]);
      if (result.exitCode !== 0) {
        return textResult(`Erase failed: ${result.stderr}`, true);
      }
      return textResult(`Simulator ${input.deviceId} erased.`);
    }

    case "openurl": {
      if (!input.deviceId || !input.url) {
        return textResult(
          "deviceId and url are required for openurl action.",
          true,
        );
      }
      const result = await exec("xcrun", [
        "simctl",
        "openurl",
        input.deviceId,
        input.url,
      ]);
      if (result.exitCode !== 0) {
        return textResult(`Open URL failed: ${result.stderr}`, true);
      }
      return textResult(
        `Opened ${input.url} on ${input.deviceId}.`,
      );
    }

    case "status_bar": {
      if (!input.deviceId) {
        return textResult(
          "deviceId is required for status_bar action.",
          true,
        );
      }
      const overrides = input.statusBarOverrides;
      if (!overrides) {
        // Clear overrides
        const result = await exec("xcrun", [
          "simctl",
          "status_bar",
          input.deviceId,
          "clear",
        ]);
        if (result.exitCode !== 0) {
          return textResult(
            `status_bar clear failed: ${result.stderr}`,
            true,
          );
        }
        return textResult(
          `Status bar overrides cleared on ${input.deviceId}.`,
        );
      }

      const args = [
        "simctl",
        "status_bar",
        input.deviceId,
        "override",
      ];
      if (overrides.time) args.push("--time", overrides.time);
      if (overrides.batteryLevel !== undefined)
        args.push("--batteryLevel", String(overrides.batteryLevel));
      if (overrides.batteryState)
        args.push("--batteryState", overrides.batteryState);
      if (overrides.wifiBars !== undefined)
        args.push("--wiFiBars", String(overrides.wifiBars));
      if (overrides.cellularBars !== undefined)
        args.push("--cellularBars", String(overrides.cellularBars));

      const result = await exec("xcrun", args);
      if (result.exitCode !== 0) {
        return textResult(
          `status_bar override failed: ${result.stderr}`,
          true,
        );
      }
      return textResult(
        `Status bar overrides applied to ${input.deviceId}.`,
      );
    }

    case "list_apps": {
      if (!input.deviceId) {
        return textResult(
          "deviceId is required for list_apps action.",
          true,
        );
      }
      const result = await exec("xcrun", [
        "simctl",
        "listapps",
        input.deviceId,
      ]);
      if (result.exitCode !== 0) {
        return textResult(
          `list_apps failed: ${result.stderr}`,
          true,
        );
      }

      // Output is a plist; try to parse the key fields
      try {
        // simctl listapps outputs JSON on newer Xcode versions
        const apps = JSON.parse(result.stdout);
        const summary = Object.values(
          apps as Record<
            string,
            {
              CFBundleIdentifier?: string;
              CFBundleDisplayName?: string;
              CFBundleName?: string;
              Path?: string;
            }
          >,
        ).map((app) => ({
          bundleId: app.CFBundleIdentifier ?? "unknown",
          name: app.CFBundleDisplayName ?? app.CFBundleName ?? "unknown",
          path: app.Path ?? "",
        }));
        return textResult(JSON.stringify(summary, null, 2));
      } catch {
        // Fallback: return raw output
        return textResult(result.stdout);
      }
    }
  }
}
