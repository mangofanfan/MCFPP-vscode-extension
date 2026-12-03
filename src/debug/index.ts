import * as path from "node:path";
import { readFile } from "node:fs/promises";
import * as vscode from "vscode";
import { findProjectRoot, readProjectModel } from "../projectModel";
import { resolveCompiler } from "../projectRuntime";
import { executeEntry } from "./run";
import { resolveSandbox } from "./runtime";

type Target = "test" | "function";
type Action = "run" | "debug" | "render";

async function selectRoot(
  source?: vscode.Uri,
): Promise<vscode.Uri | undefined> {
  source ??= vscode.window.activeTextEditor?.document.uri;
  if (source) {
    const root = await findProjectRoot(source);
    if (root) return root;
  }
  const configs = await vscode.workspace.findFiles(
    "**/mcfpp.toml",
    "**/{.git,.mcfpp,node_modules,build}/**",
  );
  if (!configs.length)
    throw new Error("Open a folder containing an MCFPP project (mcfpp.toml).");
  const config =
    configs.length === 1
      ? configs[0]
      : (
          await vscode.window.showQuickPick(
            configs.map((uri) => ({
              label: vscode.workspace.asRelativePath(uri),
              uri,
            })),
            { title: "Select an MCFPP project" },
          )
        )?.uri;
  return config && vscode.Uri.joinPath(config, "..");
}

async function inputTarget(kind: Target): Promise<string | undefined> {
  return vscode.window.showInputBox({
    title: kind === "test" ? "MCFPP test" : "MCFPP function",
    placeHolder: kind === "test" ? "example:addition" : "example:main",
    validateInput: (id) =>
      /^[^\s:*]+:[^\s:*]+$/u.test(id.trim())
        ? undefined
        : "Enter a single namespace:function ID.",
  });
}

function registerLaunch(context: vscode.ExtensionContext) {
  const provider: vscode.DebugConfigurationProvider = {
    resolveDebugConfiguration(_folder, config) {
      config.type ??= "mcfpp";
      config.request ??= "launch";
      config.name ??= "Debug MCFPP";
      return config;
    },
    async resolveDebugConfigurationWithSubstitutedVariables(folder, config) {
      if (config.request !== "launch")
        throw new Error("MCFPP supports launch configurations.");
      const source = config.projectPath
        ? vscode.Uri.file(
            path.resolve(
              folder?.uri.fsPath || process.cwd(),
              config.projectPath,
            ),
          )
        : undefined;
      const root = source
        ? await findProjectRoot(source)
        : await selectRoot(folder?.uri);
      if (!root) {
        if (source)
          throw new Error("Cannot find mcfpp.toml in " + source.fsPath);
        return undefined;
      }
      if (config.test && config.function)
        throw new Error("Select exactly one function or test.");
      if (!config.test && !config.function) {
        config.function = await inputTarget("function");
        if (!config.function) return undefined;
      }
      const runtime = resolveSandbox(context, root);
      config.projectPath = root.fsPath;
      // Preserve source call frames for step-in and step-out.
      config.optimizationLevel ??= 0;
      config.dsbJar = config.dsbJar
        ? path.resolve(root.fsPath, config.dsbJar)
        : runtime.jar;
      if (!config.dsbJava && runtime.java) config.dsbJava = runtime.java;
      if (!(await vscode.workspace.saveAll(false))) return undefined;
      return config;
    },
  };
  context.subscriptions.push(
    vscode.debug.registerDebugConfigurationProvider("mcfpp", provider),
    vscode.debug.registerDebugAdapterTrackerFactory("mcfpp", {
      createDebugAdapterTracker: () => ({
        // VS Code omits arguments for requests like configurationDone and threads.
        // LSP4J passes that omission to the compiler's Kotlin handlers as null.
        onWillReceiveMessage(message) {
          if (message.type === "request" && message.arguments == null)
            message.arguments = {};
        },
      }),
    }),
    vscode.debug.registerDebugAdapterDescriptorFactory("mcfpp", {
      async createDebugAdapterDescriptor(session) {
        const root = vscode.Uri.file(session.configuration.projectPath);
        const cli = await resolveCompiler(context, root);
        return new vscode.DebugAdapterExecutable(
          cli.command,
          [...cli.args, "debug", "--stdio"],
          {
            cwd: root.fsPath,
            env: Object.fromEntries(
              Object.entries(cli.env).filter(
                (entry): entry is [string, string] => entry[1] !== undefined,
              ),
            ),
          },
        );
      },
    }),
  );
}

function inferredNamespace(
  sourcePath: string,
  base: string,
  file: string,
): string {
  const suffix = path
    .relative(sourcePath, path.dirname(file))
    .split(path.sep)
    .join(".");
  if (!suffix || suffix.startsWith("..") || path.isAbsolute(suffix))
    return base;
  const normalized = Array.from(suffix, (char, i) => {
    if (/^[a-z0-9_.-]$/u.test(char)) return char;
    if (/^[A-Z]$/u.test(char)) return (i ? "_" : "") + char.toLowerCase();
    return "u" + char.codePointAt(0)!.toString(16);
  }).join("");
  return base + "." + normalized;
}

async function provideLenses(
  document: vscode.TextDocument,
  token: vscode.CancellationToken,
) {
  const root = await findProjectRoot(document.uri);
  if (!root || token.isCancellationRequested) return [];
  const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
    "vscode.executeDocumentSymbolProvider",
    document.uri,
  );
  const testDir = path.join(root.fsPath, "src", "test", "mcfpp");
  const relative = path.relative(testDir, document.uri.fsPath);
  const test = !relative.startsWith("..") && !path.isAbsolute(relative);
  let namespace = symbols?.find(
    (item) => item.kind === vscode.SymbolKind.Namespace,
  )?.name;
  if (!namespace) {
    const model = await readProjectModel(root);
    if (model)
      namespace = inferredNamespace(
        test ? testDir : model.sourcePath,
        model.namespace,
        document.uri.fsPath,
      );
    else {
      try {
        const { parse } = await import("smol-toml");
        const manifest = parse(
          await readFile(path.join(root.fsPath, "mcfpp.toml"), "utf8"),
        );
        const source = path.resolve(
          root.fsPath,
          String(manifest.root ?? ""),
          String(manifest.sourcePath ?? "src/main/mcfpp"),
        );
        namespace = inferredNamespace(
          test ? testDir : source,
          String(manifest.namespace ?? path.basename(root.fsPath)),
          document.uri.fsPath,
        );
      } catch {
        return [];
      }
    }
  }
  if (!namespace || token.isCancellationRequested) return [];
  const result: vscode.CodeLens[] = [];
  for (const symbol of symbols || []) {
    if (symbol.kind !== vscode.SymbolKind.Function || !symbol.selectionRange)
      continue;
    const declaration = document.getText(
      new vscode.Range(symbol.selectionRange.end, symbol.range.end),
    );
    if (!/^\s*\(\s*\)\s*(?::\s*[\w.]+\s*)?\{/u.test(declaration)) continue;
    if (test) {
      const before = document.getText(
        new vscode.Range(
          new vscode.Position(0, 0),
          symbol.selectionRange.start,
        ),
      );
      const block = before.slice(before.lastIndexOf("}") + 1);
      if (!/^\s*@(?:mcfpp\.test:)?Test\b/mu.test(block)) continue;
    }
    const id = namespace + ":" + symbol.name;
    function add(title: string, command: string) {
      result.push(
        new vscode.CodeLens(symbol.selectionRange, {
          title,
          command,
          arguments: [document.uri, id],
        }),
      );
    }
    if (test) add("Render test", "mcfpp.renderTest");
    else {
      add("Run", "mcfpp.runFunction");
      add("Debug", "mcfpp.debugFunction");
      add("Render", "mcfpp.renderFunction");
    }
  }
  return result;
}

export function registerDebugger(context: vscode.ExtensionContext) {
  registerLaunch(context);
  const lenses = new vscode.EventEmitter<void>();
  context.subscriptions.push(
    lenses,
    vscode.workspace.onDidChangeConfiguration(() => lenses.fire()),
    vscode.languages.onDidChangeDiagnostics((event) => {
      if (event.uris.some((uri) => uri.path.endsWith(".mcfpp"))) lenses.fire();
    }),
    vscode.languages.registerCodeLensProvider(
      { language: "mcfpp", scheme: "file" },
      {
        onDidChangeCodeLenses: lenses.event,
        provideCodeLenses: provideLenses,
      },
    ),
  );
  const models = vscode.workspace.createFileSystemWatcher(
    "**/.mcfpp/ide-model.json",
  );
  context.subscriptions.push(
    models,
    models.onDidCreate(() => lenses.fire()),
    models.onDidChange(() => lenses.fire()),
  );

  function register(command: string, kind: Target, action: Action) {
    context.subscriptions.push(
      vscode.commands.registerCommand(
        command,
        async (uri?: vscode.Uri, suppliedId?: string) => {
          const root = await selectRoot(uri);
          if (!root) return false;
          const id = suppliedId || (await inputTarget(kind))?.trim();
          if (!id) return false;
          if (action === "debug") {
            return vscode.debug.startDebugging(
              vscode.workspace.getWorkspaceFolder(root),
              {
                name: "Debug " + id,
                type: "mcfpp",
                request: "launch",
                [kind]: id,
                projectPath: root.fsPath,
              },
            );
          }
          if (!(await vscode.workspace.saveAll(false))) return false;
          return executeEntry(context, root, kind, id, action === "render");
        },
      ),
    );
  }
  register("mcfpp.runFunction", "function", "run");
  register("mcfpp.debugFunction", "function", "debug");
  register("mcfpp.debugTest", "test", "debug");
  register("mcfpp.renderFunction", "function", "render");
  register("mcfpp.renderTest", "test", "render");
}
