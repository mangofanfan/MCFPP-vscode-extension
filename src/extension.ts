import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import {
  getJavaPath,
  isJavaUsable,
  startLanguageServer,
  stopLanguageServer,
} from "./language-server";
import { registerProjectWorkflows } from "./project";
import { registerMinecraft } from "./minecraft";
import { registerDebugger } from "./debug";
import { registerTesting } from "./testing";
import { activateTooling } from "./tooling/editor";
import { registerResources } from "./resources";

export async function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mcfpp.command.testJavaExecutable",
      async () => {
        const java = getJavaPath();
        if (await isJavaUsable(java))
          vscode.window.showInformationMessage(
            "MCFPP found Java 25 or newer at " + java,
          );
      },
    ),
  );
  registerProjectWorkflows(context);
  registerTesting(context);
  registerDebugger(context);
  registerMinecraft(context);
  registerResources(context);
  activateTooling(context);
  const java = getJavaPath();
  if (await isJavaUsable(java)) {
    try {
      await startLanguageServer(context, java);
    } catch (error) {
      void vscode.window.showErrorMessage(
        "MCFPP language server failed to start: " + String(error),
      );
    }
  }
}

export async function deactivate() {
  return await stopLanguageServer();
}
