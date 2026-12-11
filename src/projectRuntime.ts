import * as vscode from "vscode";
import * as path from "node:path";
import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { getJavaPath } from "./language-server";

export interface CompilerProcess {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

async function executableOnPath(name: string): Promise<string | undefined> {
  const candidates =
    process.platform === "win32" && !path.extname(name)
      ? [name + ".exe", name + ".bat", name + ".cmd"]
      : [name];
  for (const dir of (process.env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean)) {
    for (const candidate of candidates) {
      const file = path.resolve(dir.replace(/^"|"$/g, ""), candidate);
      try {
        await access(file, constants.X_OK);
        if ((await stat(file)).isFile()) return file;
      } catch {
        /* Keep looking in PATH. */
      }
    }
  }
  return undefined;
}

/** Process arguments can be passed unchanged to VS Code tasks and the debug adapter. */
export async function resolveCompiler(
  context: vscode.ExtensionContext,
  scope?: vscode.Uri,
  javaOverride?: string,
): Promise<CompilerProcess> {
  const config = vscode.workspace.getConfiguration("mcfpp", scope);
  const java = javaOverride ?? getJavaPath(scope);
  const env = { ...process.env };
  if (path.isAbsolute(java)) {
    env.JAVA_HOME = path.dirname(path.dirname(java));
    env.MCFPP_JAVA_HOME = env.JAVA_HOME;
  }
  const configured = config.get<string>("compiler.path")?.trim();
  const folder = scope && vscode.workspace.getWorkspaceFolder(scope);
  let file: string | undefined;
  if (configured) {
    const expanded = folder
      ? configured.replace(/\$\{workspaceFolder\}/g, () => folder.uri.fsPath)
      : configured;
    file =
      !expanded.includes("/") &&
      !expanded.includes("\\") &&
      !/\.jar$/i.test(expanded)
        ? await executableOnPath(expanded)
        : path.resolve(folder?.uri.fsPath || scope?.fsPath || ".", expanded);
    if (!file || !(await stat(file).catch(() => undefined))?.isFile()) {
      throw new Error(
        `MCFPP compiler not found: ${configured}. Check mcfpp.compiler.path.`,
      );
    }
  } else {
    const bundled = context.asAbsolutePath("server/mcfpp-cli.jar");
    file = (await stat(bundled).catch(() => undefined))?.isFile()
      ? bundled
      : await executableOnPath("mcfpp");
    if (!file)
      throw new Error("Install the MCFPP CLI or set mcfpp.compiler.path.");
  }
  if (/\.jar$/i.test(file)) return { command: java, args: ["-jar", file], env };
  if (process.platform === "win32" && /\.(?:bat|cmd)$/i.test(file)) {
    const lib = path.resolve(path.dirname(file), "..", "lib");
    if (!(await stat(lib).catch(() => undefined))?.isDirectory()) {
      throw new Error(
        "Select the compiler JAR or the bin/mcfpp.bat launcher in an MCFPP distribution.",
      );
    }
    return {
      command: java,
      args: ["-classpath", path.join(lib, "*"), "top.mcfpp.MCFPPKt"],
      env,
    };
  }
  return { command: file, args: [], env };
}
