import * as vscode from "vscode";
import fs from "fs";

function loadToolChainVersion(context: vscode.ExtensionContext) {
  return JSON.parse(
    fs.readFileSync(
      context.asAbsolutePath("/server/bundled-versions.json"),
      "utf-8",
    ),
  ) as Record<
    "mcfpp-cli.jar" | "mcfpp-language-server.jar" | "datapack-sandbox-cli.jar",
    Record<"version" | "sha256", string | null>
  >;
}

export function registerStatusBar(context: vscode.ExtensionContext) {
  const versions = loadToolChainVersion(context);

  const item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    120,
  );

  item.text = "MCFPP Tool-Chain";
  item.tooltip = new vscode.MarkdownString(
    [
      vscode.l10n.t("### Tool-Chain Info"),
      vscode.l10n.t(
        "* Compiler: {0}\n* Language Server: {1}\n* Datapack Sandbox: {2}",
        versions["mcfpp-cli.jar"].version ?? "Unknown",
        versions["mcfpp-language-server.jar"].version ?? "Unknown",
        versions["datapack-sandbox-cli.jar"].version ?? "Unknown",
      ),
      vscode.l10n.t("### Support"),
      "[MCFPP](https://github.com/MinecraftFunctionPlusPlus/MCFPP) | [MCFPP docs](https://www.mcfpp.top/) | [Extension](https://github.com/mangofanfan/MCFPP-vscode-extension)",
    ].join("\n\n"),
  );
  context.subscriptions.push(item);
  item.show();
}
