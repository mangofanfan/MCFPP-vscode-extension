import * as vscode from "vscode";
import * as path from "node:path";
import { resolveSandbox } from "../debug/runtime";
import { findProjectRoot, findProjects, waitForModel } from "../projectModel";
import { CompilerProcess, resolveCompiler } from "../projectRuntime";
import { processTerminal } from "./processTerminal";

export const taskTitles = {
  build: "Build",
  test: "Run Tests",
  clean: "Clean Build Output",
  dumpIr: "Dump IR",
  lint: "Check Lint",
  formatCheck: "Check Formatting",
  install: "Install Dependencies",
  update: "Update Dependencies",
  sync: "Synchronize Project Model",
};
export type TaskName = keyof typeof taskTitles;

export class McfppTaskProvider implements vscode.TaskProvider {
  constructor(private readonly context: vscode.ExtensionContext) {}

  async provideTasks(): Promise<vscode.Task[]> {
    const tasks = await Promise.all(
      (await findProjects()).map(async (root) => {
        const compiler = await resolveCompiler(this.context, root);
        return (Object.keys(taskTitles) as TaskName[]).map((name) =>
          this.makeTask(root, name, compiler),
        );
      }),
    );
    return tasks.flat();
  }

  async resolveTask(task: vscode.Task): Promise<vscode.Task | undefined> {
    if (!task.scope || typeof task.scope === "number") return undefined;
    const def = task.definition;
    const name = def.command ?? "build";
    if (!Object.prototype.hasOwnProperty.call(taskTitles, name))
      return undefined;
    const root = await findProjectRoot(
      vscode.Uri.joinPath(task.scope.uri, def.project || "."),
    );
    if (!root) return undefined;
    return this.makeTask(
      root,
      name,
      await resolveCompiler(this.context, root),
      def,
      task.name,
    );
  }

  async run(root: vscode.Uri, name: TaskName) {
    await waitForModel(root);
    const compiler = await resolveCompiler(this.context, root);
    return vscode.tasks.executeTask(this.makeTask(root, name, compiler));
  }

  private makeTask(
    root: vscode.Uri,
    name: TaskName,
    compiler: CompilerProcess,
    definition?: vscode.TaskDefinition,
    title?: string,
  ): vscode.Task {
    const folder = vscode.workspace.getWorkspaceFolder(root)!;
    const relative = path.relative(folder.uri.fsPath, root.fsPath) || ".";
    const def = definition || {
      type: "mcfpp",
      command: name,
      project: relative,
    };
    const extra: string[] = Array.isArray(def.args) ? def.args : [];
    let command = compiler.command;
    let args = [...compiler.args];
    const env = Object.fromEntries(
      Object.entries(compiler.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    const checking = name === "lint" || name === "formatCheck";
    if (checking) {
      // Resolve sourcePath through the compiler model when the task runs.
      command = process.execPath;
      env.ELECTRON_RUN_AS_NODE = "1";
      args = [
        this.context.asAbsolutePath("out/task/runCheck.js"),
        this.context.asAbsolutePath("tooling/check.mjs"),
        name === "lint" ? "--check-lint" : "--check-format",
        compiler.command,
        ...compiler.args,
      ];
    } else if (name === "sync") {
      args.push("ide-model", "--json", ...extra);
    } else if (name === "dumpIr") {
      args.push("build", "--dump-ir", ...extra);
    } else {
      args.push(name, ...extra);
      if (name === "test" && !extra.includes("--list")) {
        const sandbox = resolveSandbox(this.context, root);
        env.DSB_JAR = sandbox.jar;
        if (sandbox.java) env.DSB_JAVA = sandbox.java;
      }
    }
    const deployment =
      (name === "build" || name === "dumpIr") &&
      vscode.workspace
        .getConfiguration("mcfpp", root)
        .get<string>("deploy.directory")
        ?.trim();
    if (deployment) {
      args = [
        this.context.asAbsolutePath("out/tooling/deploy.js"),
        deployment,
        command,
        ...args,
      ];
      command = process.execPath;
      env.ELECTRON_RUN_AS_NODE = "1";
    }
    const execution =
      checking || deployment
        ? processTerminal(command, args, root.fsPath, env)
        : new vscode.ProcessExecution(command, args, { cwd: root.fsPath, env });
    const task = new vscode.Task(
      def,
      folder,
      title ||
        (relative === "."
          ? taskTitles[name]
          : relative + ": " + taskTitles[name]),
      "mcfpp",
      execution,
      checking ? "$mcfpp-check" : [],
    );
    if (name === "build") task.group = vscode.TaskGroup.Build;
    if (name === "test") task.group = vscode.TaskGroup.Test;
    return task;
  }
}
