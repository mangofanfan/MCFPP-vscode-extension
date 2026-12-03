import * as vscode from "vscode";
import fs from "fs/promises";
import path from "path";
import { vscodeExtensionsJson, vscodeSettingsJson } from "./exampleFile";
import { shellRunWithReturnCode } from "../lib/shell-run";

/**
 * 创建 MCFPP 项目模板。
 */
async function createTemplate(context: vscode.ExtensionContext) {
  // 获取当前工作区目录
  const workspacePath = vscode.workspace.workspaceFolders?.at(0)?.uri.fsPath;
  if (!workspacePath) {
    await vscode.window.showErrorMessage(
      "请在一个打开的工作区中执行创建命令。未执行任何操作。",
    );
    throw new Error("MCFPP: No workspace");
  }

  const compilerPath = vscode.workspace
    .getConfiguration("mcfpp")
    .get("compiler.path") as string | undefined;
  if (!compilerPath) {
    await vscode.window.showErrorMessage(
      "请首先下载 MCFPP，或在扩展设置中填入 MCFPP 可执行文件路径。",
      "mcfpp.command.downloadMcfppCompiler",
      "mcfpp.compiler.path",
    );
    throw new Error("MCFPP: No compiler path");
  }

  // 执行 mcfpp init
  const result = await shellRunWithReturnCode(compilerPath, ["init", "."], {
    cwd: workspacePath,
    shell: true,
    stdio: "ignore",
  });
  if (result) {
    await vscode.window.showErrorMessage("mcfpp init . 命令运行失败。");
    console.error(`Command '${compilerPath} init .' failed:`, result);
    throw new Error("MCFPP: Compiler init command failed");
  }

  // 创建隐藏目录
  await fs.mkdir(path.join(workspacePath, ".vscode"));

  // 创建 .vscode/settings.json，填写编译器路径为 .mcfpp/mcfpp.json
  await fs.writeFile(
    path.join(workspacePath, ".vscode", "settings.json"),
    vscodeSettingsJson({ compilerPath }),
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

export async function createDatapackTemplate(context: vscode.ExtensionContext) {
  await createTemplate(context);

  await vscode.window.showInformationMessage("已创建数据包模板。");
  console.info("Datapack template created.");
}
