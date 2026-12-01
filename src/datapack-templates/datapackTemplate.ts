import * as vscode from "vscode";
import fs from "fs/promises";
import path from "path";
import { vscodeExtensionsJson, vscodeSettingsJson } from "./exampleFile";

/**
 * 创建简单 MCFPP 项目模板。
 *
 * @param mcfppCompilerUrl MCFPP 编译器下载地址。可以为空，为空时则不下载编译器。
 * @param mcfppCompilerVersion MCFPP 编译器版本。可以为空，为空时则不写入 .mcfpp-version。
 */
async function createTemplate(context: vscode.ExtensionContext) {
  // 获取当前工作区目录
  const workspacePath = vscode.workspace.workspaceFolders?.at(0)?.uri.fsPath;
  if (!workspacePath) {
    vscode.window.showErrorMessage(
      "请在一个打开的工作区中执行创建命令。未执行任何操作。",
    );
    throw new Error("MCFPP: No workspace");
  }

  // 创建隐藏目录
  await fs.mkdir(path.join(workspacePath, ".vscode"));

  // 创建 .vscode/settings.json，填写编译器路径为 .mcfpp/mcfpp.json
  await fs.writeFile(
    path.join(workspacePath, ".vscode", "settings.json"),
    vscodeSettingsJson(),
  );
  // 创建 .vscode/extensions.json，推荐使用本扩展
  await fs.writeFile(
    path.join(workspacePath, ".vscode", "extensions.json"),
    vscodeExtensionsJson(),
  );
  // 复制 README.md
  await fs.copyFile(
    context.asAbsolutePath(path.join("examples", "README.md")),
    path.join(workspacePath, "README.md"),
  );
  // 复制 .gitignore
  await fs.copyFile(
    context.asAbsolutePath(path.join("examples", "gitignore")),
    path.join(workspacePath, ".gitignore"),
  );

  // 创建模板时不再下载编译器。
}

export async function createDatepackTemplate(context: vscode.ExtensionContext) {
  await createTemplate(context);

  vscode.window.showInformationMessage("简单数据包模板已创建。");
  console.info("简单数据包模板已创建。");
}
