import { z } from "zod";
import { spawn as nodeSpawn } from "node:child_process";
import { exec } from "../utils/exec.js";
import { textResult } from "../utils/errors.js";
import { isValidDeviceId } from "../utils/validate.js";

export const simulatorControlSchema = z.object({
  action: z
    .enum([
      "list",
      "boot",
      "shutdown",
      "open",
      "install",
      "uninstall",
      "launch",
      "terminate",
      "erase",
      "openurl",
      "status_bar",
      "list_apps",
      "push",
      "privacy",
      "location",
      "ui",
      "get_app_container",
      "keychain",
      "addmedia",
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
    .describe("App bundle identifier. Required for launch/terminate/privacy/push/get_app_container/uninstall."),
  appPath: z
    .string()
    .optional()
    .describe("Path to .app bundle (install) or media file (addmedia) or certificate (keychain)."),
  url: z
    .string()
    .optional()
    .describe("URL to open in the simulator. Required for openurl."),
  statusBarOverrides: z
    .object({
      time: z.string().optional().describe("Time string (e.g. '9:41')."),
      batteryLevel: z.number().optional().describe("Battery level 0-100."),
      batteryState: z
        .enum(["charging", "charged", "discharging"])
        .optional(),
      wifiBars: z.number().optional().describe("WiFi signal bars 0-3."),
      cellularBars: z.number().optional().describe("Cellular signal bars 0-4."),
    })
    .optional()
    .describe("Status bar overrides. Omit to clear. Used with status_bar action."),
  pushPayload: z
    .record(z.unknown())
    .optional()
    .describe(
      'APS push notification payload JSON (must contain "aps" key). Used with push action.',
    ),
  privacyAction: z
    .enum(["grant", "revoke", "reset"])
    .optional()
    .describe("Privacy action. Used with privacy action."),
  privacyService: z
    .enum([
      "all",
      "calendar",
      "contacts-limited",
      "contacts",
      "location",
      "location-always",
      "photos-add",
      "photos",
      "media-library",
      "microphone",
      "motion",
      "reminders",
      "siri",
      "camera",
    ])
    .optional()
    .describe("Permission service to grant/revoke/reset. Used with privacy action."),
  locationAction: z
    .enum(["set", "clear", "list", "run"])
    .optional()
    .describe("Location action. Used with location action."),
  latitude: z.number().optional().describe("Latitude for location set."),
  longitude: z.number().optional().describe("Longitude for location set."),
  locationScenario: z
    .string()
    .optional()
    .describe("Location scenario name for location run."),
  uiOption: z
    .enum(["appearance", "content_size", "increase_contrast"])
    .optional()
    .describe("UI option to get/set. Used with ui action."),
  uiValue: z
    .string()
    .optional()
    .describe(
      "Value to set (e.g. 'light'/'dark' for appearance, 'extra-small' to 'accessibility-extra-extra-extra-large' for content_size, 'enabled'/'disabled' for increase_contrast). Omit to get current value.",
    ),
  containerType: z
    .string()
    .optional()
    .default("data")
    .describe("Container type for get_app_container: 'app', 'data', 'groups', or a group identifier."),
  keychainAction: z
    .enum(["add-root-cert", "add-cert", "reset"])
    .optional()
    .describe("Keychain action. Used with keychain action."),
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

function validateDevice(input: SimulatorControlInput): { id: string | null; error: string | null } {
  const id = input.deviceId;
  if (!id) return { id: null, error: "deviceId is required." };
  if (!isValidDeviceId(id)) return { id: null, error: "deviceId must be a valid UUID or 'booted'." };
  return { id, error: null };
}

/** Pipe simctl listapps through plutil without using a shell */
function listAppsJson(deviceId: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const simctl = nodeSpawn("xcrun", ["simctl", "listapps", deviceId], { stdio: ["ignore", "pipe", "pipe"] });
    const plutil = nodeSpawn("plutil", ["-convert", "json", "-o", "-", "-"], { stdio: ["pipe", "pipe", "pipe"] });

    simctl.stdout.pipe(plutil.stdin);

    let stdout = "";
    let stderr = "";
    plutil.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    plutil.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    simctl.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });

    plutil.on("close", (code) => {
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });
    simctl.on("error", (err) => {
      resolve({ exitCode: 1, stdout: "", stderr: err.message });
    });
  });
}

export async function simulatorControl(input: SimulatorControlInput) {
  switch (input.action) {
    case "list": {
      const result = await exec("xcrun", ["simctl", "list", "devices", "-j"]);
      if (result.exitCode !== 0) {
        return textResult(`simctl list failed: ${result.stderr}`, true);
      }
      return textResult(JSON.stringify(parseDeviceList(result.stdout), null, 2));
    }

    case "boot": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      const result = await exec("xcrun", ["simctl", "boot", d]);
      if (result.exitCode !== 0 && !result.stderr.includes("current state: Booted")) {
        return textResult(`Boot failed: ${result.stderr}`, true);
      }
      return textResult(`Simulator ${d} booted.`);
    }

    case "shutdown": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      const result = await exec("xcrun", ["simctl", "shutdown", d]);
      if (result.exitCode !== 0) return textResult(`Shutdown failed: ${result.stderr}`, true);
      return textResult(`Simulator ${d} shut down.`);
    }

    case "open": {
      const result = await exec("open", ["-a", "Simulator"]);
      if (result.exitCode !== 0) return textResult(`Failed to open Simulator: ${result.stderr}`, true);
      return textResult("Simulator app opened.");
    }

    case "install": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.appPath) return textResult("appPath required for install.", true);
      const result = await exec("xcrun", ["simctl", "install", d, input.appPath]);
      if (result.exitCode !== 0) return textResult(`Install failed: ${result.stderr}`, true);
      return textResult(`App installed on ${d}.`);
    }

    case "uninstall": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.appBundleId) return textResult("appBundleId required for uninstall.", true);
      const result = await exec("xcrun", ["simctl", "uninstall", d, input.appBundleId]);
      if (result.exitCode !== 0) return textResult(`Uninstall failed: ${result.stderr}`, true);
      return textResult(`Uninstalled ${input.appBundleId} from ${d}.`);
    }

    case "launch": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.appBundleId) return textResult("appBundleId required for launch.", true);
      const result = await exec("xcrun", ["simctl", "launch", d, input.appBundleId]);
      if (result.exitCode !== 0) return textResult(`Launch failed: ${result.stderr}`, true);
      return textResult(`Launched ${input.appBundleId} on ${d}.`);
    }

    case "terminate": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.appBundleId) return textResult("appBundleId required for terminate.", true);
      const result = await exec("xcrun", ["simctl", "terminate", d, input.appBundleId]);
      if (result.exitCode !== 0) return textResult(`Terminate failed: ${result.stderr}`, true);
      return textResult(`Terminated ${input.appBundleId} on ${d}.`);
    }

    case "erase": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      const result = await exec("xcrun", ["simctl", "erase", d]);
      if (result.exitCode !== 0) return textResult(`Erase failed: ${result.stderr}`, true);
      return textResult(`Simulator ${d} erased.`);
    }

    case "openurl": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.url) return textResult("url required for openurl.", true);
      const result = await exec("xcrun", ["simctl", "openurl", d, input.url]);
      if (result.exitCode !== 0) return textResult(`Open URL failed: ${result.stderr}`, true);
      return textResult(`Opened ${input.url} on ${d}.`);
    }

    case "status_bar": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      const overrides = input.statusBarOverrides;
      if (!overrides) {
        const result = await exec("xcrun", ["simctl", "status_bar", d, "clear"]);
        if (result.exitCode !== 0) return textResult(`status_bar clear failed: ${result.stderr}`, true);
        return textResult(`Status bar overrides cleared on ${d}.`);
      }
      const args = ["simctl", "status_bar", d, "override"];
      if (overrides.time) args.push("--time", overrides.time);
      if (overrides.batteryLevel !== undefined) args.push("--batteryLevel", String(overrides.batteryLevel));
      if (overrides.batteryState) args.push("--batteryState", overrides.batteryState);
      if (overrides.wifiBars !== undefined) args.push("--wifiBars", String(overrides.wifiBars));
      if (overrides.cellularBars !== undefined) args.push("--cellularBars", String(overrides.cellularBars));
      const result = await exec("xcrun", args);
      if (result.exitCode !== 0) return textResult(`status_bar override failed: ${result.stderr}`, true);
      return textResult(`Status bar overrides applied to ${d}.`);
    }

    case "list_apps": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      // simctl listapps outputs NeXT-style plist; pipe through plutil to get JSON
      // Use spawn pipe instead of bash -c to avoid shell injection
      const result = await listAppsJson(d);
      try {
        const apps = JSON.parse(result.stdout);
        const summary = Object.values(
          apps as Record<string, {
            CFBundleIdentifier?: string;
            CFBundleDisplayName?: string;
            CFBundleName?: string;
            Path?: string;
            ApplicationType?: string;
          }>,
        )
          .filter((app) => app.ApplicationType === "User")
          .map((app) => ({
            bundleId: app.CFBundleIdentifier ?? "unknown",
            name: app.CFBundleDisplayName ?? app.CFBundleName ?? "unknown",
            path: app.Path ?? "",
          }));
        return textResult(JSON.stringify(summary, null, 2));
      } catch {
        return textResult(result.stdout.slice(0, 5000));
      }
    }

    // === NEW ACTIONS ===

    case "push": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.pushPayload) return textResult("pushPayload is required for push.", true);
      const payload = JSON.stringify(input.pushPayload);
      if (payload.length > 4096) return textResult("Push payload must be 4096 bytes or less.", true);

      const args = ["simctl", "push", d];
      if (input.appBundleId) args.push(input.appBundleId);
      args.push("-");

      // Push reads from stdin — use a different approach
      return await pushNotification(d, input.appBundleId, payload);
    }

    case "privacy": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.privacyAction || !input.privacyService) {
        return textResult("privacyAction and privacyService are required for privacy.", true);
      }
      const args = ["simctl", "privacy", d, input.privacyAction, input.privacyService];
      if (input.appBundleId && input.privacyAction !== "reset") {
        args.push(input.appBundleId);
      } else if ((input.privacyAction === "grant" || input.privacyAction === "revoke") && !input.appBundleId) {
        return textResult("appBundleId is required for grant/revoke privacy actions.", true);
      }
      const result = await exec("xcrun", args);
      if (result.exitCode !== 0) return textResult(`Privacy failed: ${result.stderr}`, true);
      return textResult(`Privacy: ${input.privacyAction} ${input.privacyService} on ${d}.`);
    }

    case "location": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      const locAction = input.locationAction ?? "set";

      if (locAction === "clear") {
        const result = await exec("xcrun", ["simctl", "location", d, "clear"]);
        if (result.exitCode !== 0) return textResult(`Location clear failed: ${result.stderr}`, true);
        return textResult(`Location simulation cleared on ${d}.`);
      }

      if (locAction === "list") {
        const result = await exec("xcrun", ["simctl", "location", d, "list"]);
        if (result.exitCode !== 0) return textResult(`Location list failed: ${result.stderr}`, true);
        return textResult(result.stdout);
      }

      if (locAction === "run") {
        if (!input.locationScenario) return textResult("locationScenario is required for location run.", true);
        const result = await exec("xcrun", ["simctl", "location", d, "run", input.locationScenario]);
        if (result.exitCode !== 0) return textResult(`Location run failed: ${result.stderr}`, true);
        return textResult(`Running location scenario '${input.locationScenario}' on ${d}.`);
      }

      // set
      if (input.latitude === undefined || input.longitude === undefined) {
        return textResult("latitude and longitude are required for location set.", true);
      }
      const result = await exec("xcrun", [
        "simctl", "location", d, "set", `${input.latitude},${input.longitude}`,
      ]);
      if (result.exitCode !== 0) return textResult(`Location set failed: ${result.stderr}`, true);
      return textResult(`Location set to ${input.latitude},${input.longitude} on ${d}.`);
    }

    case "ui": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.uiOption) return textResult("uiOption is required for ui.", true);

      const option = input.uiOption === "content_size" ? "content_size" : input.uiOption;
      const args = ["simctl", "ui", d, option];
      if (input.uiValue) args.push(input.uiValue);

      const result = await exec("xcrun", args);
      if (result.exitCode !== 0) return textResult(`UI failed: ${result.stderr}`, true);

      if (!input.uiValue) {
        return textResult(JSON.stringify({ option, currentValue: result.stdout.trim() }, null, 2));
      }
      return textResult(`UI ${option} set to '${input.uiValue}' on ${d}.`);
    }

    case "get_app_container": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.appBundleId) {
        return textResult("appBundleId required for get_app_container.", true);
      }
      const container = input.containerType ?? "data";
      const result = await exec("xcrun", [
        "simctl", "get_app_container", d, input.appBundleId, container,
      ]);
      if (result.exitCode !== 0) return textResult(`get_app_container failed: ${result.stderr}`, true);
      return textResult(
        JSON.stringify({ bundleId: input.appBundleId, container, path: result.stdout.trim() }, null, 2),
      );
    }

    case "keychain": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.keychainAction) return textResult("keychainAction is required for keychain.", true);

      if (input.keychainAction === "reset") {
        const result = await exec("xcrun", ["simctl", "keychain", d, "reset"]);
        if (result.exitCode !== 0) return textResult(`Keychain reset failed: ${result.stderr}`, true);
        return textResult(`Keychain reset on ${d}.`);
      }

      if (!input.appPath) return textResult("appPath (certificate path) is required for keychain add.", true);
      const result = await exec("xcrun", ["simctl", "keychain", d, input.keychainAction, input.appPath]);
      if (result.exitCode !== 0) return textResult(`Keychain ${input.keychainAction} failed: ${result.stderr}`, true);
      return textResult(`Certificate added to keychain on ${d}.`);
    }

    case "addmedia": {
      const { id: d, error: dErr } = validateDevice(input);
      if (!d) return textResult(dErr!, true);
      if (!input.appPath) return textResult("appPath (media path) required for addmedia.", true);
      const result = await exec("xcrun", ["simctl", "addmedia", d, input.appPath]);
      if (result.exitCode !== 0) return textResult(`addmedia failed: ${result.stderr}`, true);
      return textResult(`Media added to ${d}.`);
    }
  }
}

async function pushNotification(deviceId: string, bundleId: string | undefined, payload: string) {
  // simctl push reads from stdin when given '-'
  const { execFile } = await import("node:child_process");
  return new Promise<ReturnType<typeof textResult>>((resolve) => {
    const args = ["simctl", "push", deviceId];
    if (bundleId) args.push(bundleId);
    args.push("-");

    const child = execFile("xcrun", args, { maxBuffer: 1024 * 1024 }, (error, _stdout, stderr) => {
      if (error) {
        resolve(textResult(`Push failed: ${stderr}`, true));
      } else {
        resolve(textResult(`Push notification sent to ${deviceId}.`));
      }
    });
    child.stdin?.write(payload);
    child.stdin?.end();
  });
}
