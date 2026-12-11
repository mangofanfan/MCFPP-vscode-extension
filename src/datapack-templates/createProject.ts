import * as vscode from "vscode";
import * as path from "node:path";
import { invokeCompiler } from "../projectModel";
import { getJavaPath } from "../language-server";
import { chooseProjectJdk, saveProjectJdk } from "./projectJdk";

export async function newProject(
  context: vscode.ExtensionContext,
  destination?: vscode.Uri,
) {
  let java: string | undefined;
  while (true) {
    const template = await vscode.window.showQuickPick(
      [
        {
          label: "MCFPP",
          detail: vscode.l10n.t("Data pack with an MCFPP entry function."),
          mni: false,
        },
        {
          label: vscode.l10n.t("MCFPP with Kotlin MNI"),
          detail: vscode.l10n.t(
            "Data pack with a Kotlin macro provider and a JUnit test.",
          ),
          mni: true,
        },
        {
          label: vscode.l10n.t("Select JDK…"),
          description: java ?? getJavaPath(destination),
        },
      ],
      {
        title: vscode.l10n.t("New MCFPP Project"),
        placeHolder: vscode.l10n.t("Choose a project template"),
      },
    );
    if (!template) return;
    if (template.mni !== undefined)
      return createProject(context, template.mni, destination, java);
    java = (await chooseProjectJdk()) ?? java;
  }
}

async function chooseParent(): Promise<vscode.Uri | undefined> {
  const folders =
    vscode.workspace.workspaceFolders?.filter(
      (folder) => folder.uri.scheme === "file",
    ) || [];
  if (folders.length) {
    const parents: Array<vscode.QuickPickItem & { uri?: vscode.Uri }> =
      folders.map((folder) => ({
        label: folder.name,
        description: folder.uri.fsPath,
        uri: folder.uri,
      }));
    parents.push({ label: vscode.l10n.t("Browse…") });
    const choice = await vscode.window.showQuickPick(parents, {
      title: vscode.l10n.t("Project Location"),
      placeHolder: vscode.l10n.t(
        "Choose the parent directory for the new project",
      ),
    });
    if (!choice || choice.uri) return choice?.uri;
  }
  const selection = await vscode.window.showOpenDialog({
    title: vscode.l10n.t("Select Parent Directory for MCFPP Project"),
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
  });
  return selection?.[0];
}

export async function createProject(
  context: vscode.ExtensionContext,
  mni: boolean,
  destination?: vscode.Uri,
  java?: string,
) {
  if (!destination) {
    const parent = await chooseParent();
    if (!parent) return;
    const name = await vscode.window.showInputBox({
      title: mni
        ? vscode.l10n.t("Create Kotlin MNI Project")
        : vscode.l10n.t("Create MCFPP Project"),
      prompt: vscode.l10n.t("Project folder name"),
      placeHolder: "hello",
      validateInput: (text) => {
        if (
          !text.trim() ||
          text === "." ||
          text === ".." ||
          /[<>:"/\\|?*\u0000-\u001f]/u.test(text) ||
          /[ .]$/.test(text)
        ) {
          return vscode.l10n.t(
            "Enter a directory name without path separators or reserved characters.",
          );
        }
        return undefined;
      },
    });
    if (!name) return;
    destination = vscode.Uri.joinPath(parent, name);
  }
  if (destination.scheme !== "file")
    throw new Error(
      vscode.l10n.t("Choose a local directory for the MCFPP project."),
    );
  const root = destination;
  const parent = vscode.Uri.file(path.dirname(root.fsPath));
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: vscode.l10n.t("Creating MCFPP project"),
    },
    () =>
      invokeCompiler(
        context,
        parent,
        ["init", root.fsPath, ...(mni ? ["--mni"] : [])],
        java,
      ),
  );
  if (java) await saveProjectJdk(root, java);
  const folder = vscode.workspace.getWorkspaceFolder(root);
  if (
    !folder ||
    (java && path.relative(folder.uri.fsPath, root.fsPath) !== "")
  ) {
    const open = vscode.l10n.t("Open Project");
    if (
      (await vscode.window.showInformationMessage(
        vscode.l10n.t("Created {0}", root.fsPath),
        open,
      )) === open
    ) {
      await vscode.commands.executeCommand("vscode.openFolder", root);
    }
  } else {
    await vscode.commands.executeCommand(
      "vscode.open",
      vscode.Uri.joinPath(root, "src/main/mcfpp/main.mcfpp"),
    );
  }
  return root;
}
