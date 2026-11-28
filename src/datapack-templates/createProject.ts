import * as vscode from "vscode";
import * as path from "node:path";
import { invokeCompiler } from "../projectModel";

export async function createProject(context: vscode.ExtensionContext, mni: boolean, destination?: vscode.Uri) {
  if (!destination) {
    const parents = await vscode.window.showOpenDialog({ title: "Select Parent Directory for MCFPP Project",
      canSelectFolders: true, canSelectFiles: false, canSelectMany: false });
    if (!parents?.length) return;
    const name = await vscode.window.showInputBox({ title: mni ? "Create Kotlin MNI Project" : "Create MCFPP Project",
      prompt: "Project folder name", validateInput: text => {
        if (!text.trim() || text === "." || text === ".." || /[<>:"/\\|?*\u0000-\u001f]/u.test(text) || /[ .]$/.test(text)) {
          return "Enter a directory name without path separators or reserved characters.";
        }
        return undefined;
      } });
    if (!name) return;
    destination = vscode.Uri.joinPath(parents[0], name);
  }
  if (destination.scheme !== "file") throw new Error("Choose a local directory for the MCFPP project.");
  const root = destination;
  const parent = vscode.Uri.file(path.dirname(root.fsPath));
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Creating MCFPP project" }, () =>
    invokeCompiler(context, parent, ["init", root.fsPath, ...(mni ? ["--mni"] : [])]));
  if (!vscode.workspace.getWorkspaceFolder(root)) {
    if (await vscode.window.showInformationMessage("Created " + root.fsPath, "Open Project") === "Open Project") {
      await vscode.commands.executeCommand("vscode.openFolder", root);
    }
  } else {
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.joinPath(root, "src/main/mcfpp/main.mcfpp"));
  }
  return root;
}
