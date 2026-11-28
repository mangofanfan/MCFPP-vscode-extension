import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { LanguageClient, LanguageClientOptions, TransportKind } from "vscode-languageclient/node";
import { registerCommandHighlighting } from "./editor/commandHighlighting";
import { registerVersionBranches } from "./editor/versionBranches";
import { registerMniJavaBridge } from "./editor/mniJavaBridge";
import { getMoreHoverMarkdownText } from "./more-hover";
import { provideDocumentFormattingEdits } from "./tooling/editor";
import { augmentCallbackRename } from "./resources";

let client: LanguageClient | undefined;
let starting: Promise<void> | undefined;

export async function requestResource<T>(method: string, params: unknown): Promise<T | undefined> {
  await starting;
  if (client?.isRunning()) return client.sendRequest<T>(method, params);
  return undefined;
}

export function getJavaPath(scope = vscode.window.activeTextEditor?.document.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri): string {
  const configured = vscode.workspace.getConfiguration("mcfpp", scope ?? null).get<string>("java.executablePath")?.trim();
  if (configured) return configured;
  const javaHome = process.env.MCFPP_JAVA_HOME || process.env.JDK25_HOME || process.env.JAVA_HOME;
  if (javaHome) {
    return path.join(javaHome, "bin", process.platform === "win32" ? "java.exe" : "java");
  }
  return "java";
}

export async function isJavaUsable(javaPath: string): Promise<boolean> {
  let message: string;
  try {
    const { stdout, stderr } = await promisify(execFile)(javaPath, ["-version"], {
      timeout: 10_000, windowsHide: true,
    });
    const match = /\bversion\s+"(\d+)(?:\.(\d+))?/.exec(stderr + stdout);
    const version = match && Number(match[1] === "1" ? match[2] : match[1]);
    if (version && version >= 25) return true;
    message = version
      ? `MCFPP 需要 Java 25 或更高版本，当前为 Java ${version}。`
      : "MCFPP 无法读取 Java 版本，请检查可执行文件路径。";
  } catch (error) {
    message = `MCFPP 无法运行 Java（${javaPath}）：${error instanceof Error ? error.message : error}`;
  }
  void vscode.window.showErrorMessage(message, "打开设置").then(choice => {
    if (choice) void vscode.commands.executeCommand("workbench.action.openSettings", "mcfpp.java.executablePath");
  });
  return false;
}

export async function startLanguageServer(context: vscode.ExtensionContext, javaPath: string): Promise<void> {
  const jar = context.asAbsolutePath(path.join("server", "mcfpp-language-server.jar"));
  if (!existsSync(jar)) {
    void vscode.window.showErrorMessage(`MCFPP 未找到随扩展分发的语言服务器：${jar}`);
    return;
  }
  const highlight = registerCommandHighlighting(context);
  const fileEvents = ["**/*.mcfpp", "**/*.json", "**/*.mclib", "**/*.jar", "**/*.zip", "**/mcfpp.toml"]
    .map(pattern => vscode.workspace.createFileSystemWatcher(pattern));
  context.subscriptions.push(...fileEvents);
  const options: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "mcfpp" }],
    synchronize: { configurationSection: "mcfpp", fileEvents },
    middleware: {
      provideDocumentFormattingEdits,
      provideRenameEdits: async (document, position, newName, token, next) => {
        const edit = await next(document, position, newName, token);
        if (edit && !token.isCancellationRequested) await augmentCallbackRename(document, edit, newName);
        return edit;
      },
      provideHover: async (document, position, token, next) => {
        const hover = await next(document, position, token);
        if (token.isCancellationRequested) return hover;
        const range = document.getWordRangeAtPosition(position);
        const extra = range && getMoreHoverMarkdownText(document.getText(range));
        if (!extra) return hover;
        return new vscode.Hover([...(hover?.contents ?? []), extra], hover?.range ?? range);
      },
      provideDocumentSemanticTokens: async (document, token, next) =>
        highlight(document, undefined, token, await next(document, token)),
      provideDocumentRangeSemanticTokens: async (document, range, token, next) =>
        highlight(document, range, token, await next(document, range, token)),
    },
  };
  const classPath = [
    context.asAbsolutePath("out/java"), context.asAbsolutePath("server/mcfpp-language-server.jar"),
    context.asAbsolutePath("server/mcfpp-cli.jar"),
  ].join(path.delimiter);
  client = new LanguageClient("mcfpp", "MCFPP Language Server", {
    command: javaPath, args: ["-cp", classPath, "McfppVscodeServer"], transport: TransportKind.stdio,
  }, options);
  starting = client.start();
  try {
    await starting;
  } finally {
    starting = undefined;
  }

  context.subscriptions.push(registerMniJavaBridge());
  registerVersionBranches(context, document => requestResource("mcfpp/inactiveRanges", {
    uri: document.uri.toString(), text: document.getText(),
  }));
}

export async function stopLanguageServer(): Promise<void> {
  if (client) await client.dispose();
  client = undefined;
}
