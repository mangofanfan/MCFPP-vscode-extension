import { spawn } from "node:child_process";

interface ShellRunOptions {
  cwd: string;
  shell: boolean;
  stdio: "ignore" | "pipe" | "inherit";
}

export async function shellRunWithReturnCode(
  command: string,
  args: string[],
  options: ShellRunOptions,
): Promise<number> {
  console.log(`executing '${command} ${args.join(" ")}' ...`);
  return new Promise((resolve) => {
    const process = spawn(command, args, options);
    process.on("close", (code: number) => resolve(code));
  });
}
