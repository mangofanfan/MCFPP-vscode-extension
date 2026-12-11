import * as path from "node:path";
import * as vscode from "vscode";
import { stat } from "node:fs/promises";
import { currentModel, findProjectRoot, waitForModel } from "./projectModel";

/** Synchronize opened projects, including nested projects in a collection workspace. */
export function registerProjectSync(
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
  refresh: () => void,
) {
  const timers = new Map<string, NodeJS.Timeout>();
  const deferred = new Map<string, vscode.Uri>();
  let disposed = false;
  const valid = (root: vscode.Uri) =>
    Boolean(vscode.workspace.getWorkspaceFolder(root)) &&
    root.scheme === "file";
  function schedule(root: vscode.Uri, force = false) {
    if (disposed || !vscode.workspace.isTrusted || !valid(root)) return;
    const key = root.fsPath;
    const previous = timers.get(key);
    if (previous && !force) return;
    clearTimeout(previous);
    const synchronize = async () => {
      timers.delete(key);
      if (
        !(
          await stat(path.join(key, "mcfpp.toml")).catch(() => undefined)
        )?.isFile()
      )
        return;
      if (
        vscode.tasks.taskExecutions.some(
          (execution) =>
            execution.task.definition.type === "mcfpp" &&
            execution.task.scope &&
            typeof execution.task.scope !== "number" &&
            !path.relative(
              key,
              path.resolve(
                execution.task.scope.uri.fsPath,
                execution.task.definition.project || ".",
              ),
            ),
        )
      ) {
        deferred.set(key, root);
        return;
      }
      // A manifest may change while another caller is importing the old version.
      if (force) await waitForModel(root);
      if (disposed || !valid(root)) return;
      await currentModel(context, root, force);
      refresh();
    };
    timers.set(
      key,
      setTimeout(
        () =>
          void synchronize().catch((error) => {
            output.appendLine(
              `Unable to synchronize ${key}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }),
        force ? 350 : 0,
      ),
    );
  }
  function opened(uri: vscode.Uri) {
    if (uri.scheme === "file" && /\.(mcfpp|kt|java|toml)$/i.test(uri.path)) {
      void findProjectRoot(uri).then((root) => {
        if (root) schedule(root);
      });
    }
  }
  const watcher = vscode.workspace.createFileSystemWatcher(
    "**/{mcfpp.toml,mcfpp-packages.json,*.gradle.kts}",
  );
  function changed(uri: vscode.Uri) {
    const relative = vscode.workspace.asRelativePath(uri).split(/[/\\]/);
    if (
      relative.some((part) =>
        [".mcfpp", ".gradle", "build", "node_modules"].includes(part),
      )
    )
      return;
    if (uri.path.endsWith(".gradle.kts")) {
      void findProjectRoot(uri).then((root) => {
        if (root) schedule(root, true);
      });
    } else schedule(vscode.Uri.file(path.dirname(uri.fsPath)), true);
    refresh();
  }
  function startup() {
    for (const folder of vscode.workspace.workspaceFolders || [])
      schedule(folder.uri);
    for (const document of vscode.workspace.textDocuments) opened(document.uri);
  }
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(changed),
    watcher.onDidCreate(changed),
    watcher.onDidDelete(changed),
    vscode.workspace.onDidOpenTextDocument((doc) => opened(doc.uri)),
    vscode.workspace.onDidGrantWorkspaceTrust(startup),
    vscode.workspace.onDidChangeWorkspaceFolders((event) =>
      event.added.forEach((folder) => schedule(folder.uri)),
    ),
    vscode.tasks.onDidEndTask(() => {
      const waiting = [...deferred.values()];
      deferred.clear();
      for (const root of waiting) schedule(root, true);
    }),
    {
      dispose() {
        disposed = true;
        timers.forEach(clearTimeout);
        deferred.clear();
      },
    },
  );
  startup();
  return schedule;
}
