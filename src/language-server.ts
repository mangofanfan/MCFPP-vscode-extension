import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import {
  LanguageClient,
  LanguageClientOptions,
  TransportKind,
} from "vscode-languageclient/node";
import { registerCommandHighlighting } from "./editor/commandHighlighting";
import { compilerApiArguments } from "./editor/compilerApi";
import { registerImportFix } from "./editor/importFix";
import { registerVersionBranches } from "./editor/versionBranches";
import { registerMniJavaBridge } from "./editor/mniJavaBridge";
import { getMoreHoverMarkdownText } from "./more-hover";
import { provideDocumentFormattingEdits } from "./tooling/editor";
import { augmentCallbackRename } from "./resources";

let client: LanguageClient | undefined;
let starting: Promise<void> | undefined;
const passengerName = "tryFirstPassenger";
const passengerSignature =
  "tryFirstPassenger(predicate:(RelationContext)->bool,action:(RelationContext)->void):bool";

export async function requestResource<T>(
  method: string,
  params: unknown,
): Promise<T | undefined> {
  await starting;
  if (client?.isRunning()) return client.sendRequest<T>(method, params);
  return undefined;
}

export function getJavaPath(
  scope = vscode.window.activeTextEditor?.document.uri ??
    vscode.workspace.workspaceFolders?.[0]?.uri,
): string {
  const configured = vscode.workspace
    .getConfiguration("mcfpp", scope ?? null)
    .get<string>("java.executablePath")
    ?.trim();
  if (configured) return configured;
  const javaHome =
    process.env.MCFPP_JAVA_HOME ||
    process.env.JDK25_HOME ||
    process.env.JAVA_HOME;
  if (javaHome) {
    return path.join(
      javaHome,
      "bin",
      process.platform === "win32" ? "java.exe" : "java",
    );
  }
  return "java";
}

export async function isJavaUsable(javaPath: string): Promise<boolean> {
  let message: string;
  try {
    const { stdout, stderr } = await promisify(execFile)(
      javaPath,
      ["-version"],
      {
        timeout: 10_000,
        windowsHide: true,
      },
    );
    const match = /\bversion\s+"(\d+)(?:\.(\d+))?/.exec(stderr + stdout);
    const version = match && Number(match[1] === "1" ? match[2] : match[1]);
    if (version && version >= 25) return true;
    message = version
      ? `MCFPP 需要 Java 25 或更高版本，当前为 Java ${version}。`
      : "MCFPP 无法读取 Java 版本，请检查可执行文件路径。";
  } catch (error) {
    message = `MCFPP 无法运行 Java（${javaPath}）：${error instanceof Error ? error.message : error}`;
  }
  void vscode.window.showErrorMessage(message, "打开设置").then((choice) => {
    if (choice)
      void vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "mcfpp.java.executablePath",
      );
  });
  return false;
}

export async function startLanguageServer(
  context: vscode.ExtensionContext,
  javaPath: string,
): Promise<void> {
  const jar = context.asAbsolutePath(
    path.join("server", "mcfpp-language-server.jar"),
  );
  if (!existsSync(jar)) {
    void vscode.window.showErrorMessage(
      `MCFPP 未找到随扩展分发的语言服务器：${jar}`,
    );
    return;
  }
  const highlight = registerCommandHighlighting(context);
  const fileEvents = [
    "**/*.mcfpp",
    "**/*.mcfunction",
    "**/*.json",
    "**/*.mclib",
    "**/*.jar",
    "**/*.zip",
    "**/mcfpp.toml",
    "**/mcfpp.lock",
    "**/mcfpp-mni.lock",
  ].map((pattern) => vscode.workspace.createFileSystemWatcher(pattern));
  context.subscriptions.push(...fileEvents);
  const options: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "mcfpp" }],
    synchronize: { configurationSection: "mcfpp", fileEvents },
    middleware: {
      provideDocumentFormattingEdits,
      provideCompletionItem: async (
        document,
        position,
        context,
        token,
        next,
      ) => {
        const result = await next(document, position, context, token);
        if (!result || token.isCancellationRequested) return result;
        const line = document.lineAt(position.line).text;
        if (!/\.\s*[\w]*$/u.test(line.slice(0, position.character)))
          return result;
        const items = Array.isArray(result) ? result : result.items;
        const matches = items.filter(
          (item) =>
            (typeof item.label === "string" ? item.label : item.label.label) ===
            passengerName,
        );
        if (matches.length !== 1) return result;
        const item = matches[0];
        // Compiled library members can shadow the LSP's synthetic context member.
        if (
          item.detail?.replace(/\s/g, "") !== passengerSignature ||
          item.textEdit ||
          (item.insertText !== undefined && item.insertText !== passengerName)
        )
          return result;
        const end = document.getWordRangeAtPosition(position)?.end ?? position;
        if (/^\s*[(\{]/.test(document.getText().slice(document.offsetAt(end))))
          return result;
        item.insertText = new vscode.SnippetString(
          "tryFirstPassenger({ slot -> ${1:false} }) { slot ->\n    $0\n}",
        );
        return result;
      },
      provideRenameEdits: async (document, position, newName, token, next) => {
        const edit = await next(document, position, newName, token);
        if (edit && !token.isCancellationRequested)
          await augmentCallbackRename(document, edit, newName);
        return edit;
      },
      provideHover: async (document, position, token, next) => {
        const hover = await next(document, position, token);
        if (token.isCancellationRequested) return hover;
        const range = document.getWordRangeAtPosition(position);
        const extra =
          range && getMoreHoverMarkdownText(document.getText(range));
        if (!extra) return hover;
        return new vscode.Hover(
          [...(hover?.contents ?? []), extra],
          hover?.range ?? range,
        );
      },
      provideDocumentSemanticTokens: async (document, token, next) =>
        highlight(document, undefined, token, await next(document, token)),
      provideDocumentRangeSemanticTokens: async (
        document,
        range,
        token,
        next,
      ) =>
        highlight(document, range, token, await next(document, range, token)),
    },
  };
  const classPath = [
    context.asAbsolutePath("out/java"),
    context.asAbsolutePath("server/mcfpp-language-server.jar"),
    context.asAbsolutePath("server/mcfpp-cli.jar"),
  ].join(path.delimiter);
  const executable = {
    command: javaPath,
    args: [] as string[],
    transport: TransportKind.stdio,
  };
  const configure = async () => {
    const active = vscode.window.activeTextEditor?.document.uri;
    const scope =
      active && vscode.workspace.getWorkspaceFolder(active)
        ? active
        : vscode.workspace.workspaceFolders?.[0]?.uri;
    const api = await compilerApiArguments(context, scope);
    executable.command = getJavaPath(scope);
    executable.args = [...api, "-cp", classPath, "McfppVscodeServer"];
  };
  await configure();
  const server = new LanguageClient(
    "mcfpp",
    "MCFPP Language Server",
    executable,
    options,
  );
  client = server;
  const reload = async () => {
    if (starting) return starting;
    const work = (async () => {
      await configure();
      await server.restart();
    })();
    starting = work;
    try {
      await work;
    } finally {
      starting = undefined;
    }
  };
  context.subscriptions.push(
    vscode.commands.registerCommand("mcfpp.reloadApi", reload),
  );
  starting = client.start();
  try {
    await starting;
  } finally {
    starting = undefined;
  }

  context.subscriptions.push(registerMniJavaBridge());
  context.subscriptions.push(
    registerImportFix((uri, name, namespace) =>
      requestResource("mcfpp/importCandidates", { uri, name, namespace }),
    ),
  );
  registerVersionBranches(context, (document) =>
    requestResource("mcfpp/inactiveRanges", {
      uri: document.uri.toString(),
      text: document.getText(),
    }),
  );
}

export async function stopLanguageServer(): Promise<void> {
  if (client) await client.dispose();
  client = undefined;
}
