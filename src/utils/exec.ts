import { execFile } from "node:child_process";

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function exec(
  command: string,
  args: string[],
  options?: { timeout?: number; cwd?: string },
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        maxBuffer: 10 * 1024 * 1024,
        timeout: options?.timeout ?? 120_000,
        cwd: options?.cwd,
      },
      (error, stdout, stderr) => {
        // child.exitCode is the most reliable source for the process exit code.
        // error.code is a Node error string (e.g. 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'),
        // not a numeric exit code. Fall back to 1 if there's an error but no exit code.
        const exitCode = child.exitCode ?? (error ? 1 : 0);
        resolve({
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          exitCode,
        });
      },
    );
  });
}
