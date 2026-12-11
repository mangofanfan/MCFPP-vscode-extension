import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { stripVTControlCharacters } from "node:util";
import * as vscode from "vscode";
import { findProjects, waitForModel } from "./projectModel";
import { resolveCompiler } from "./projectRuntime";
import { resolveSandbox } from "./debug/runtime";

interface CaseResult {
  id: string;
  status: "passed" | "skipped" | "failed";
  seconds: number;
  message: string;
}

async function testCli(
  context: vscode.ExtensionContext,
  root: vscode.Uri,
  args: string[],
  token: vscode.CancellationToken,
  output?: (chunk: string) => void,
): Promise<{ code: number | null; text: string }> {
  await waitForModel(root);
  const runtime = await resolveCompiler(context, root);
  if (token.isCancellationRequested) throw new vscode.CancellationError();
  return new Promise((resolve, reject) => {
    const child = spawn(runtime.command, [...runtime.args, "test", ...args], {
      cwd: root.fsPath,
      env: runtime.env,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let text = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", (chunk: string) => {
        text += chunk;
        output?.(chunk);
      });
    }
    const cancellation = token.onCancellationRequested(() => {
      if (!child.pid) return;
      if (process.platform === "win32") {
        spawn("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], {
          windowsHide: true,
          stdio: "ignore",
        }).on("error", () => child.kill());
      } else {
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill();
        }
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      cancellation.dispose();
      if (token.isCancellationRequested) reject(new vscode.CancellationError());
      else resolve({ code, text: stripVTControlCharacters(text) });
    });
  });
}

/** Discover exact compiler test IDs and map its per-case results to the Test Explorer. */
export function registerTesting(context: vscode.ExtensionContext): void {
  const controller = vscode.tests.createTestController("mcfpp", "MCFPP");
  const disposed = new vscode.CancellationTokenSource();
  const discovery = new Map<string, Promise<void>>();
  const caseIds = new WeakMap<vscode.TestItem, string>();
  const parents = new WeakMap<vscode.TestItem, vscode.TestItem>();
  const loaded = new Set<string>();

  async function list(
    project: vscode.TestItem,
    token: vscode.CancellationToken,
  ): Promise<void> {
    if (!project.uri) return;
    const root = project.uri;
    project.busy = true;
    project.error = undefined;
    try {
      const files = await vscode.workspace.findFiles(
        new vscode.RelativePattern(root, "src/test/mcfpp/**/*.mcfpp"),
        null,
        1,
        token,
      );
      const items: vscode.TestItem[] = [];
      if (files.length) {
        const result = await testCli(
          context,
          root,
          ["--list", "--reuse-build"],
          token,
        );
        if (result.code !== 0)
          throw new Error(result.text.trim() || "MCFPP test discovery failed.");
        for (const line of result.text.split(/\r?\n/)) {
          // The CLI emits "namespace:function<TAB>source:line", with an optional disabled reason.
          const match =
            /^([^\t ]+:[^\t ]+)\t([^\t]+):(\d+)(?:\tDISABLED (.*))?$/.exec(
              line,
            );
          if (!match) continue;
          const item = controller.createTestItem(
            project.id + "/" + match[1],
            match[1],
            vscode.Uri.file(match[2]),
          );
          const position = new vscode.Position(
            Math.max(0, Number(match[3]) - 1),
            0,
          );
          item.range = new vscode.Range(position, position);
          if (match[4] !== undefined) item.description = match[4] || "Disabled";
          caseIds.set(item, match[1]);
          parents.set(item, project);
          items.push(item);
        }
      }
      if (!token.isCancellationRequested) {
        project.children.replace(items);
        loaded.add(project.id);
      }
    } catch (error) {
      if (!token.isCancellationRequested) project.error = String(error);
    } finally {
      project.busy = false;
    }
  }

  function discover(
    project: vscode.TestItem,
    token = disposed.token,
  ): Promise<void> {
    const pending = discovery.get(project.id);
    if (pending) return pending;
    const work = list(project, token).finally(() =>
      discovery.delete(project.id),
    );
    discovery.set(project.id, work);
    return work;
  }
  async function roots(): Promise<vscode.TestItem[]> {
    const projects = (await findProjects()).map((uri) => {
      const id = uri.toString();
      const item =
        controller.items.get(id) ??
        controller.createTestItem(id, path.basename(uri.fsPath), uri);
      item.canResolveChildren = true;
      return item;
    });
    controller.items.replace(projects);
    for (const id of loaded) if (!controller.items.get(id)) loaded.delete(id);
    return projects;
  }
  controller.resolveHandler = async (item) => {
    if (item) await discover(item);
    else await roots();
  };
  controller.refreshHandler = async (token) => {
    for (const item of await roots()) await discover(item, token);
  };
  const watcher = vscode.workspace.createFileSystemWatcher(
    "**/src/test/mcfpp/**/*.mcfpp",
  );
  let timer: NodeJS.Timeout | undefined;
  const dirty = new Set<string>();
  const changed = (uri: vscode.Uri) => {
    for (const id of loaded) {
      if (uri.toString().startsWith(id + "/src/test/mcfpp/")) dirty.add(id);
    }
    clearTimeout(timer);
    timer = setTimeout(async () => {
      for (const id of [...dirty]) {
        dirty.delete(id);
        const project = controller.items.get(id);
        if (project) {
          await discovery.get(id);
          await discover(project);
        }
      }
    }, 500);
  };
  watcher.onDidCreate(changed);
  watcher.onDidChange(changed);
  watcher.onDidDelete(changed);
  const manifests = vscode.workspace.createFileSystemWatcher("**/mcfpp.toml");
  manifests.onDidCreate(() => void roots());
  manifests.onDidDelete(() => void roots());
  manifests.onDidChange((uri) => {
    const project = controller.items.get(
      vscode.Uri.file(path.dirname(uri.fsPath)).toString(),
    );
    if (project && loaded.has(project.id)) void discover(project);
  });

  controller.createRunProfile(
    "Run MCFPP Tests",
    vscode.TestRunProfileKind.Run,
    async (request, cancel) => {
      const run = controller.createTestRun(request);
      const excluded = new Set(request.exclude?.map((item) => item.id));
      try {
        const selected = new Set(request.include?.map((item) => item.id));
        for (const project of await roots()) {
          if (
            cancel.isCancellationRequested ||
            excluded.has(project.id) ||
            !project.uri
          )
            continue;
          const all = !request.include || selected.has(project.id);
          if (
            !all &&
            !request.include?.some(
              (item) => parents.get(item)?.id === project.id,
            )
          )
            continue;
          if (!loaded.has(project.id) || discovery.has(project.id))
            await discover(project, cancel);
          if (project.error) {
            run.errored(project, new vscode.TestMessage(String(project.error)));
            continue;
          }
          const cases: vscode.TestItem[] = [];
          project.children.forEach((item) => {
            if (!excluded.has(item.id) && (all || selected.has(item.id)))
              cases.push(item);
          });
          cases.forEach((item) => run.enqueued(item));
          const groups =
            all && cases.length === project.children.size
              ? [cases]
              : cases.map((item) => [item]);
          for (const group of groups) {
            if (!group.length || cancel.isCancellationRequested) break;
            group.forEach((item) => run.started(item));
            try {
              const sandbox = await resolveSandbox(context, project.uri);
              const filter = group.length === 1 ? caseIds.get(group[0])! : "*";
              // A standalone "*" is expanded to filenames by the Windows Java launcher.
              const args = [
                "--tests=" + filter,
                "--reuse-build",
                "--dsb-jar",
                sandbox.jar,
              ];
              if (sandbox.java) args.push("--dsb-java", sandbox.java);
              const result = await testCli(
                context,
                project.uri,
                args,
                cancel,
                (chunk) => run.appendOutput(chunk.replace(/\r?\n/g, "\r\n")),
              );
              // Completed and failed assertion runs both emit this marker; an earlier compile failure does not.
              const report = /^MCFPP test report: (.+)$/m
                .exec(result.text)?.[1]
                .trim();
              if (!report)
                throw new Error(
                  result.text.trim() || "MCFPP produced no test report.",
                );
              const file = path.join(path.dirname(report), "results.json");
              const data: { tests: CaseResult[] } = JSON.parse(
                await readFile(file, "utf8"),
              );
              const results = new Map(
                data.tests.map((test) => [test.id, test]),
              );
              for (const item of group) {
                const test = results.get(caseIds.get(item)!);
                if (!test)
                  run.errored(
                    item,
                    new vscode.TestMessage(
                      "The compiler did not report this test.",
                    ),
                  );
                else if (test.status === "passed")
                  run.passed(item, test.seconds * 1000);
                else if (test.status === "skipped") run.skipped(item);
                else
                  run.failed(
                    item,
                    new vscode.TestMessage(test.message),
                    test.seconds * 1000,
                  );
              }
            } catch (error) {
              for (const item of group) {
                if (cancel.isCancellationRequested) run.skipped(item);
                else run.errored(item, new vscode.TestMessage(String(error)));
              }
            }
          }
        }
      } finally {
        run.end();
      }
    },
    true,
  );
  controller.createRunProfile(
    "Debug MCFPP Test",
    vscode.TestRunProfileKind.Debug,
    async (request) => {
      const tests = request.include ?? [];
      if (tests.length === 1 && caseIds.has(tests[0])) {
        await vscode.commands.executeCommand(
          "mcfpp.debugTest",
          tests[0].uri,
          caseIds.get(tests[0]),
        );
      } else {
        void vscode.window.showInformationMessage(
          "Select an individual MCFPP test to debug.",
        );
      }
    },
    true,
  );
  context.subscriptions.push(
    controller,
    watcher,
    manifests,
    vscode.workspace.onDidChangeWorkspaceFolders(() => void roots()),
    {
      dispose() {
        clearTimeout(timer);
        disposed.cancel();
        disposed.dispose();
      },
    },
  );
}
