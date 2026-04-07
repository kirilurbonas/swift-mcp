import { z } from "zod";
import { writeFile, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { exec } from "../utils/exec.js";
import { imageResult, textResult } from "../utils/errors.js";
import { isValidDeviceId, isValidSwiftIdentifier, isValidSwiftModule } from "../utils/validate.js";

export const swiftuiPreviewSchema = z.object({
  viewCode: z
    .string()
    .describe(
      'SwiftUI view code to render. Must be a complete, self-contained View struct. Example: \'struct Preview: View { var body: some View { Text("Hello") } }\'',
    ),
  viewName: z
    .string()
    .optional()
    .default("Preview")
    .describe("Name of the View struct to render. Defaults to 'Preview'."),
  deviceId: z
    .string()
    .optional()
    .default("booted")
    .describe("Simulator UDID to render on, or 'booted'."),
  width: z
    .number()
    .optional()
    .default(393)
    .describe("Preview width in points (default: 393, iPhone 15 Pro width)."),
  height: z
    .number()
    .optional()
    .default(852)
    .describe("Preview height in points (default: 852, iPhone 15 Pro height)."),
  colorScheme: z
    .enum(["light", "dark"])
    .optional()
    .default("light")
    .describe("Color scheme for the preview."),
  additionalImports: z
    .array(z.string())
    .optional()
    .default([])
    .describe("Additional framework imports (e.g. ['Charts', 'MapKit'])."),
});

export type SwiftuiPreviewInput = z.infer<typeof swiftuiPreviewSchema>;

function generateRunnerApp(input: SwiftuiPreviewInput): string {
  const imports = ["SwiftUI", ...(input.additionalImports ?? [])];
  const importLines = imports.map((i) => `import ${i}`).join("\n");
  const colorScheme = (input.colorScheme ?? "light") === "dark" ? ".dark" : ".light";

  return `${importLines}

// === User-provided view ===
${input.viewCode}
// === End user-provided view ===

@main
struct PreviewRunnerApp: App {
    var body: some Scene {
        WindowGroup {
            ${input.viewName ?? "Preview"}()
                .preferredColorScheme(${colorScheme})
                .frame(width: ${input.width ?? 393}, height: ${input.height ?? 852})
        }
    }
}
`;
}

function generatePackageSwift(): string {
  return `// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "PreviewRunner",
    platforms: [.iOS(.v17)],
    targets: [
        .executableTarget(name: "PreviewRunner", path: "Sources")
    ]
)
`;
}

export async function swiftuiPreview(input: SwiftuiPreviewInput) {
  // Validate inputs to prevent code injection via viewName/imports
  const viewName = input.viewName ?? "Preview";
  if (!isValidSwiftIdentifier(viewName)) {
    return textResult("viewName must be a valid Swift identifier (letters, numbers, underscores).", true);
  }
  for (const imp of input.additionalImports ?? []) {
    if (!isValidSwiftModule(imp)) {
      return textResult(`Invalid import '${imp}': must be a valid Swift module name.`, true);
    }
  }
  const deviceId = input.deviceId ?? "booted";
  if (!isValidDeviceId(deviceId)) {
    return textResult("deviceId must be a valid UUID or 'booted'.", true);
  }

  const tmpDir = join(tmpdir(), `swift-mcp-preview-${randomUUID()}`);
  const sourcesDir = join(tmpDir, "Sources");
  const screenshotPath = join(tmpDir, "screenshot.png");

  try {
    await mkdir(sourcesDir, { recursive: true, mode: 0o700 });

    // Write the runner app
    await writeFile(join(sourcesDir, "PreviewRunnerApp.swift"), generateRunnerApp(input));
    await writeFile(join(tmpDir, "Package.swift"), generatePackageSwift());

    const deviceId = input.deviceId ?? "booted";

    // Resolve actual device UDID if "booted"
    let resolvedDeviceId = deviceId;
    if (deviceId === "booted") {
      const listResult = await exec("xcrun", ["simctl", "list", "devices", "booted", "-j"]);
      if (listResult.exitCode === 0) {
        try {
          const data = JSON.parse(listResult.stdout);
          for (const devs of Object.values(data.devices as Record<string, Array<{ udid: string; state: string }>>)) {
            for (const d of devs) {
              if (d.state === "Booted") {
                resolvedDeviceId = d.udid;
                break;
              }
            }
            if (resolvedDeviceId !== "booted") break;
          }
        } catch { /* use booted */ }
      }
    }

    // Build for iOS Simulator using xcodebuild with the SPM package
    const buildResult = await exec(
      "xcodebuild",
      [
        "build",
        "-scheme", "PreviewRunner",
        "-destination", `platform=iOS Simulator,id=${resolvedDeviceId}`,
        "-derivedDataPath", join(tmpDir, "DerivedData"),
        "-skipPackagePluginValidation",
      ],
      { cwd: tmpDir, timeout: 120_000 },
    );

    if (buildResult.exitCode !== 0) {
      // Extract useful error info
      const lines = (buildResult.stdout + "\n" + buildResult.stderr).split("\n");
      const errors = lines
        .filter((l) => l.includes("error:"))
        .map((l) => l.trim())
        .slice(0, 10);

      return textResult(
        JSON.stringify(
          {
            error: "SwiftUI preview build failed",
            buildErrors: errors,
            hint: "Ensure the viewCode is a complete, self-contained SwiftUI View struct with no external dependencies.",
            rawOutput: (buildResult.stdout + "\n" + buildResult.stderr).slice(-3000),
          },
          null,
          2,
        ),
        true,
      );
    }

    // Find the built .app
    const findResult = await exec("find", [
      join(tmpDir, "DerivedData"),
      "-name", "PreviewRunner.app",
      "-type", "d",
    ]);
    const appPath = findResult.stdout.trim().split("\n")[0];
    if (!appPath) {
      return textResult("Build succeeded but .app not found.", true);
    }

    // Install, launch, wait, screenshot, terminate
    const bundleId = "com.swift-mcp.PreviewRunner";

    const installResult = await exec("xcrun", ["simctl", "install", deviceId, appPath]);
    if (installResult.exitCode !== 0) {
      return textResult(`Install failed: ${installResult.stderr}`, true);
    }

    const launchResult = await exec("xcrun", ["simctl", "launch", deviceId, bundleId]);
    if (launchResult.exitCode !== 0) {
      return textResult(`Launch failed: ${launchResult.stderr}`, true);
    }

    // Wait for the app to render
    await new Promise((resolve) => setTimeout(resolve, 2000));

    // Screenshot
    const ssResult = await exec("xcrun", ["simctl", "io", deviceId, "screenshot", screenshotPath]);
    if (ssResult.exitCode !== 0) {
      return textResult(`Screenshot failed: ${ssResult.stderr}`, true);
    }

    // Terminate and uninstall
    await exec("xcrun", ["simctl", "terminate", deviceId, bundleId]);
    await exec("xcrun", ["simctl", "uninstall", deviceId, bundleId]);

    // Read and return the screenshot
    const buffer = await readFile(screenshotPath);
    const base64 = buffer.toString("base64");
    return imageResult(base64, "image/png", `SwiftUI preview of ${input.viewName ?? "Preview"}`);
  } finally {
    // Cleanup
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
