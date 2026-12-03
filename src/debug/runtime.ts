import * as path from "node:path";
import * as vscode from "vscode";
import { getJavaPath } from "../language-server";

export function resolveSandbox(
  context: vscode.ExtensionContext,
  scope?: vscode.Uri,
) {
  const settings = vscode.workspace.getConfiguration("mcfpp", scope);
  const configured =
    settings.get<string>("sandbox.path")?.trim() || process.env.DSB_JAR;
  const base = scope && vscode.workspace.getWorkspaceFolder(scope)?.uri.fsPath;
  return {
    jar: configured
      ? path.resolve(base || process.cwd(), configured)
      : context.asAbsolutePath(path.join("server", "datapack-sandbox-cli.jar")),
    java: process.env.DSB_JAVA || getJavaPath(scope),
  };
}
