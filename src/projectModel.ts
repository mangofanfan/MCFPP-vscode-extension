import * as vscode from "vscode";
import * as path from "node:path";
import { stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveCompiler } from "./projectRuntime";
import { loadModel, ProjectModel } from "./projectModelFile";
export type { ProjectModel } from "./projectModelFile";

const execute = promisify(execFile);
const exclude = "**/{.git,.mcfpp,.gradle,build,node_modules}/**";
const synchronizations = new Map<string, Promise<ProjectModel>>();
let queue: Promise<unknown> = Promise.resolve();

export async function findProjects(): Promise<vscode.Uri[]> {
  const manifests = await vscode.workspace.findFiles("**/mcfpp.toml", exclude);
  return manifests
    .filter((uri) => uri.scheme === "file")
    .map((uri) => vscode.Uri.file(path.dirname(uri.fsPath)))
    .sort((a, b) => a.fsPath.localeCompare(b.fsPath));
}

export async function findProjectRoot(
  uri: vscode.Uri,
): Promise<vscode.Uri | undefined> {
  if (uri.scheme !== "file") return undefined;
  const workspace = vscode.workspace.getWorkspaceFolder(uri);
  if (!workspace) return undefined;
  let directory = (await stat(uri.fsPath).catch(() => undefined))?.isDirectory()
    ? uri.fsPath
    : path.dirname(uri.fsPath);
  while (true) {
    if (
      (
        await stat(path.join(directory, "mcfpp.toml")).catch(() => undefined)
      )?.isFile()
    )
      return vscode.Uri.file(directory);
    const parent = path.dirname(directory);
    if (directory === workspace.uri.fsPath || directory === parent) break;
    directory = parent;
  }
  return undefined;
}

export async function readProjectModel(
  root: vscode.Uri,
): Promise<ProjectModel | undefined> {
  return loadModel(root.fsPath, false);
}

export async function invokeCompiler(
  context: vscode.ExtensionContext,
  root: vscode.Uri,
  args: string[],
  javaOverride?: string,
): Promise<string> {
  const compiler = await resolveCompiler(context, root, javaOverride);
  const result = await execute(compiler.command, [...compiler.args, ...args], {
    cwd: root.fsPath,
    env: compiler.env,
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return result.stdout;
}

export async function waitForModel(root: vscode.Uri) {
  await synchronizations.get(root.fsPath)?.catch(() => undefined);
}

export function currentModel(
  context: vscode.ExtensionContext,
  root: vscode.Uri,
  force = false,
): Promise<ProjectModel> {
  const active = synchronizations.get(root.fsPath);
  if (active) return active;
  const pending = queue
    .then(async () => {
      if (!force) {
        const model = await loadModel(root.fsPath, true);
        if (model) return model;
      }
      await invokeCompiler(context, root, ["ide-model", "--json"]);
      const synced = await readProjectModel(root);
      if (!synced)
        throw new Error("MCFPP returned an incompatible project model.");
      return synced;
    })
    .finally(() => synchronizations.delete(root.fsPath));
  queue = pending.catch(() => undefined);
  synchronizations.set(root.fsPath, pending);
  return pending;
}
