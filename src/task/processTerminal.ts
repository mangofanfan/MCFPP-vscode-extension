import { ChildProcess, spawn } from "node:child_process";
import * as vscode from "vscode";

export function processTerminal(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return new vscode.CustomExecution(async () => {
    const output = new vscode.EventEmitter<string>();
    const end = new vscode.EventEmitter<number>();
    let child: ChildProcess | undefined;
    let closed = false;

    function finish(code: number) {
      child = undefined;
      if (!closed) end.fire(code);
      output.dispose();
      end.dispose();
    }

    // Windows can launch Code.exe as a GUI process in a shell terminal, even in
    // Electron's Node mode. Pipes keep its output and exit status with the task.
    return {
      onDidWrite: output.event,
      onDidClose: end.event,
      open() {
        const launched = spawn(command, args, {
          cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32",
        });
        child = launched;
        for (const stream of [launched.stdout, launched.stderr]) {
          stream.setEncoding("utf8").on("data", (chunk: string) => output.fire(chunk.replace(/\r?\n/g, "\r\n")));
        }
        launched.on("error", error => output.fire(error.message + "\r\n"));
        launched.once("close", code => finish(code ?? 1));
      },
      close() {
        closed = true;
        const running = child;
        if (!running?.pid) return;
        if (process.platform === "win32") {
          spawn("taskkill.exe", ["/pid", String(running.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" })
            .on("error", () => running.kill());
        } else {
          try { process.kill(-running.pid, "SIGTERM"); } catch { running.kill(); }
        }
      },
    } satisfies vscode.Pseudoterminal;
  });
}
