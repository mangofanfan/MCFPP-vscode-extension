import * as vscode from "vscode";
import * as path from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { modify, parse, type ParseError } from "jsonc-parser";

const javaSetting = "mcfpp.java.executablePath";

export async function chooseProjectJdk(): Promise<string | undefined> {
  const selected = await vscode.window.showOpenDialog({
    title: vscode.l10n.t("Select a JDK 25 or newer installation"),
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
  });
  if (!selected?.length) return;
  const home = selected[0].fsPath;
  const suffix = process.platform === "win32" ? ".exe" : "";
  const java = path.join(home, "bin", "java" + suffix);
  const [release, runtime, compiler] = await Promise.all([
    readFile(path.join(home, "release"), "utf8").catch(() => ""),
    stat(java).catch(() => undefined),
    stat(path.join(home, "bin", "javac" + suffix)).catch(() => undefined),
  ]);
  const major = Number(/^JAVA_VERSION="(\d+)/m.exec(release)?.[1]);
  if (major >= 25 && runtime?.isFile() && compiler?.isFile()) return java;
  void vscode.window.showErrorMessage(
    vscode.l10n.t(
      "Select a JDK 25 or newer installation containing bin/javac.",
    ),
  );
}

export async function saveProjectJdk(root: vscode.Uri, java: string) {
  const folder = vscode.workspace.getWorkspaceFolder(root);
  if (folder && path.relative(folder.uri.fsPath, root.fsPath) === "") {
    await vscode.workspace
      .getConfiguration("mcfpp", root)
      .update(
        "java.executablePath",
        java,
        vscode.ConfigurationTarget.WorkspaceFolder,
      );
    return;
  }
  const settings = vscode.Uri.joinPath(root, ".vscode", "settings.json");
  await mkdir(path.dirname(settings.fsPath), { recursive: true });
  try {
    await writeFile(
      settings.fsPath,
      JSON.stringify({ [javaSetting]: java }, null, 2) + "\n",
      { flag: "wx" },
    );
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }

  // Use the live document so existing comments, formatting, and unsaved edits survive.
  const document = await vscode.workspace.openTextDocument(settings);
  const text = document.getText();
  const errors: ParseError[] = [];
  const configuration = parse(text, errors, {
    allowTrailingComma: true,
    allowEmptyContent: true,
  });
  if (
    errors.length ||
    (configuration !== undefined &&
      (!configuration ||
        Array.isArray(configuration) ||
        typeof configuration !== "object"))
  ) {
    throw new Error(
      vscode.l10n.t(
        "The project was created. Correct {0} before setting its JDK.",
        settings.fsPath,
      ),
    );
  }
  const edits = new vscode.WorkspaceEdit();
  for (const edit of modify(text, [javaSetting], java, {
    formattingOptions: {
      insertSpaces: !/^\t/m.test(text),
      tabSize: 2,
      eol: document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n",
    },
  })) {
    edits.replace(
      settings,
      new vscode.Range(
        document.positionAt(edit.offset),
        document.positionAt(edit.offset + edit.length),
      ),
      edit.content,
    );
  }
  if (!(await vscode.workspace.applyEdit(edits)) || !(await document.save())) {
    throw new Error(
      vscode.l10n.t(
        "The project was created, but VS Code could not save its JDK setting in {0}.",
        settings.fsPath,
      ),
    );
  }
}
