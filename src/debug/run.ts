import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { currentModel } from "../projectModel";
import { resolveCompiler } from "../projectRuntime";
import { resolveSandbox } from "./runtime";

interface EntryIndex {
  schema: number;
  pack: string;
  version: string;
  functions: Record<string, { name: string; entry: boolean }>;
}
interface TestCase {
  id: string;
  disabled?: string | null;
  before: string[];
  function: string;
}

async function runProcess(
  root: vscode.Uri,
  title: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  echo = true,
) {
  const folder = vscode.workspace.getWorkspaceFolder(root);
  const task = new vscode.Task(
    { type: "process" },
    folder ?? vscode.TaskScope.Workspace,
    title,
    "MCFPP",
    new vscode.ProcessExecution(command, args, {
      cwd: root.fsPath,
      env: env as Record<string, string>,
    }),
  );
  task.presentationOptions = {
    reveal: vscode.TaskRevealKind.Always,
    panel: vscode.TaskPanelKind.Dedicated,
    echo,
    showReuseMessage: echo,
  };
  let finished!: (code: number | undefined) => void;
  const completion = new Promise<number | undefined>((resolve) => {
    finished = resolve;
  });
  const launched = vscode.tasks.executeTask(task);
  function finish(execution: vscode.TaskExecution, code?: number) {
    void launched.then(
      (active) => {
        if (active === execution) finished(code);
      },
      () => {},
    );
  }
  const processEnd = vscode.tasks.onDidEndTaskProcess((event) =>
    finish(event.execution, event.exitCode),
  );
  const taskEnd = vscode.tasks.onDidEndTask((event) => finish(event.execution));
  try {
    await launched;
    return await completion;
  } finally {
    processEnd.dispose();
    taskEnd.dispose();
  }
}

async function load<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(file, "utf8")) as T;
}

function resolveEntry(index: EntryIndex, id: string) {
  const entries = Object.entries(index.functions).filter(
    ([key, entry]) =>
      entry.entry &&
      (key === id || key.split(":")[0] + ":" + entry.name === id),
  );
  if (entries.length !== 1)
    throw new Error(
      "Expected one top-level function without parameters for " + id,
    );
  return entries[0][0];
}

async function exists(file: string) {
  return fs.stat(file).then(
    (stat) => stat.isFile(),
    () => false,
  );
}

const execute = promisify(execFile);

function runtimeClasspath(context: vscode.ExtensionContext) {
  return [
    context.asAbsolutePath("out/java"),
    context.asAbsolutePath("server/mcfpp-cli.jar"),
  ].join(path.delimiter);
}

async function preparePack(
  context: vscode.ExtensionContext,
  java: string,
  source: string,
  destination: string,
  kind: "DATAPACK" | "RESOURCEPACK",
  version: string,
  privateCopy: boolean,
) {
  const metadata = await load<{ overlays?: unknown }>(
    path.join(source, "pack.mcmeta"),
  );
  if ("overlays" in metadata) {
    const { stdout } = await execute(
      java,
      [
        "-cp",
        runtimeClasspath(context),
        "McfppRuntimePack",
        source,
        destination,
        kind,
        version,
      ],
      {
        windowsHide: true,
      },
    );
    if (stdout.trim() === "true") return destination;
  }
  if (!privateCopy) return source;
  await fs.cp(source, destination, { recursive: true });
  return destination;
}

export async function executeEntry(
  context: vscode.ExtensionContext,
  root: vscode.Uri,
  kind: "function" | "test",
  id: string,
  render: boolean,
) {
  const cli = await resolveCompiler(context, root);
  const runtime = resolveSandbox(context, root);
  const compiler = (title: string, args: string[]) =>
    runProcess(root, title, cli.command, [...cli.args, ...args], cli.env);
  const model = await currentModel(context, root);
  const tests = kind === "test";
  const testDirectory = path.join(model.targetPath, "tests", "mcfpp");
  const resultPath = path.join(testDirectory, "results.json");
  const previousReport = tests
    ? await fs.stat(resultPath).catch(() => undefined)
    : undefined;
  const args = [
    tests ? "test" : "build",
    "--project",
    root.fsPath,
    "--reuse-build",
    render ? "--render-info" : "--run-info",
  ];
  if (tests) {
    args.push("--tests", id, "--dsb-jar", runtime.jar);
    if (runtime.java) args.push("--dsb-java", runtime.java);
  }
  const code = await compiler(tests ? "Test " + id : "Build " + id, args);
  if (code === undefined || (code !== 0 && !tests)) return false;
  let sequence: string[];
  const indexRoot = tests
    ? path.join(testDirectory, "compiled")
    : model.targetPath;
  if (tests) {
    const report = await fs.stat(resultPath).catch(() => undefined);
    if (!report || (code !== 0 && report.mtimeMs === previousReport?.mtimeMs))
      return false;
  }
  const file = render
    ? path.join(indexRoot, "preview", "mcfpp.render.json")
    : path.join(indexRoot, "mcfpp.run.json");
  const index = await load<EntryIndex>(file);
  if (index.schema !== 1)
    throw new Error("Unsupported MCFPP entry metadata in " + file);
  if (tests) {
    const discovery = await load<{ tests: TestCase[] }>(
      path.join(testDirectory, "discovery.json"),
    );
    const selected = discovery.tests.find((test) => test.id === id);
    if (!selected) throw new Error("Test was not found: " + id);
    if (selected.disabled != null) {
      void vscode.window.showInformationMessage(
        "Test is disabled: " + (selected.disabled || id),
      );
      return false;
    }
    sequence = [...selected.before, selected.function];
  } else sequence = [resolveEntry(index, id)];

  const java =
    runtime.java ||
    (path.basename(cli.command).match(/^java(?:\.exe)?$/i)
      ? cli.command
      : "java");
  const javaArgs = [
    "--enable-native-access=ALL-UNNAMED",
    "--sun-misc-unsafe-memory-access=allow",
    "-Dfile.encoding=UTF-8",
    "-jar",
    runtime.jar,
  ];
  const wrapper = sequence.flatMap((entry) => [
    "data modify storage mcfpp:system stack_frame prepend value {}",
    "function " + entry,
    "data remove storage mcfpp:system stack_frame[0]",
  ]);
  const tempRoot = path.resolve(os.tmpdir());
  const session = await fs.mkdtemp(path.join(tempRoot, "mcfpp-viewport-"));
  try {
    const pack = await preparePack(
      context,
      java,
      index.pack,
      path.join(session, "pack"),
      "DATAPACK",
      index.version,
      render,
    );
    if (!render) {
      const outputs = path.join(session, "outputs.jsonl");
      const options = [
        "run",
        "--version",
        index.version,
        "--pack",
        pack,
        "--load",
        "--strict",
        "--outputs-file",
        outputs,
        ...wrapper.flatMap((line) => ["--command", line]),
      ];
      const args = [
        "-Dfile.encoding=UTF-8",
        "-cp",
        runtimeClasspath(context),
        "McfppHeadlessRun",
        outputs,
        java,
        ...javaArgs,
        ...options,
      ];
      return (
        (await runProcess(root, "Run " + id, java, args, cli.env, false)) === 0
      );
    }
    const filename = path.join(
      pack,
      "data",
      "mcfpp_render",
      "function",
      "entry.mcfunction",
    );
    await fs.mkdir(path.dirname(filename), { recursive: true });
    if (tests)
      wrapper.unshift(
        "tp MCFPPTest 0 64 0",
        "scoreboard objectives add mcfpp_test dummy",
        "scoreboard players set #failures mcfpp_test 0",
      );
    await fs.writeFile(filename, wrapper.join("\n") + "\n", { flag: "wx" });
    const exportsPath = path.join(model.targetPath, "render", "exports");
    await fs.mkdir(exportsPath, { recursive: true });
    const options = [
      "viewport",
      "--version",
      index.version,
      "--pack",
      pack,
      "--function",
      "mcfpp_render:entry",
      "--input-player",
      tests ? "MCFPPTest" : "MCFPPPreview",
      "--export-directory",
      exportsPath,
    ];
    const previewResources = path.join(
      path.dirname(index.pack),
      model.name + "-resources",
    );
    const resources = (await exists(path.join(previewResources, "pack.mcmeta")))
      ? previewResources
      : model.resourcepackPath;
    if (await exists(path.join(resources, "pack.mcmeta"))) {
      options.push(
        "--resource-pack",
        await preparePack(
          context,
          java,
          resources,
          path.join(session, "resources"),
          "RESOURCEPACK",
          index.version,
          true,
        ),
      );
    }
    const settings = vscode.workspace.getConfiguration("mcfpp", root);
    const assets = settings.get<string>("render.minecraftAssets")?.trim();
    if (assets)
      options.push("--minecraft-assets", path.resolve(root.fsPath, assets));
    for (const extra of settings.get<string[]>("render.resourcePacks", [])) {
      options.push("--resource-pack", path.resolve(root.fsPath, extra));
    }
    const renderCode = await runProcess(
      root,
      "Render " + id,
      java,
      [...javaArgs, ...options],
      cli.env,
    );
    return renderCode === 0 && code === 0;
  } finally {
    if (
      path.dirname(session) === tempRoot &&
      path.basename(session).startsWith("mcfpp-viewport-")
    ) {
      await fs.rm(session, { recursive: true, force: true });
    }
  }
}
