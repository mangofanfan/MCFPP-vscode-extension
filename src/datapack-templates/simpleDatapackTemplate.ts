import * as vscode from "vscode";
import fs from "fs/promises";
import path from "path";
import {
  datapackJson,
  srcExampleMcfpp,
  vscodeExtensionsJson,
  vscodeSettingsJson,
} from "./exampleFile";
import { downloadFile } from "../lib/download";

/**
 * 从用户输入获取数据包名称。
 *
 * @returns string
 */
async function getInputDatapackName(): Promise<string> {
  const name = await vscode.window.showInputBox({
    password: false,
    prompt: "请输入将要创建的数据包名称，尽量避免特殊字符。",
    placeHolder: "(Example) OneBlockSkyIsland",
  });

  // 如果 name 为 undefined
  if (!name) {
    vscode.window.showInformationMessage("创建中断，未执行任何操作。");
    throw new Error("MCFPP: Stop creating template");
  }

  return name;
}

/**
 * 从用户输入获取指定游戏存档路径。
 *
 * @returns string
 */
async function getInputSavesPath(): Promise<string> {
  const saves = await vscode.window.showInputBox({
    password: false,
    prompt:
      "请输入目标 Minecraft 正式版实例的指定存档路径（形如 .minecraft/saves/新的世界）。",
    placeHolder: "(Example) D:/.minecraft/saves/新的世界",
  });

  // 如果 saves 为 undefined
  if (!saves) {
    vscode.window.showInformationMessage("创建中断，未执行任何操作。");
    throw new Error("MCFPP: Stop creating template");
  }

  // 检查 saves 目录是否合法
  try {
    const stats = await fs.stat(saves);
    if (!stats.isDirectory()) throw new Error("MCFPP: Not saves dir");
    const savesPath = path.parse(saves);
    if (!savesPath.dir.endsWith("saves"))
      throw TypeError("MCFPP: Not saves subdir");
  } catch {
    vscode.window.showErrorMessage(
      "提供的存档目录有误，创建中断，未执行任何操作。",
    );
    throw new Error("MCFPP: Stop creating template");
  }

  return saves;
}

/**
 * 从用户输入获取指定 MCFPP 编译器版本。
 *
 * 会从 GitHub API 获取 MCFPP 版本列表，并由用户选择。扩展会在随后将 MCFPP 编译器下载到 .mcfpp 目录下。
 *
 * 这一步用户可以不选择，这样的话就会返回两个 undefined，表示不下载和锁定 MCFPP 编译器版本。
 *
 * @returns mcfppCompilerUrl 和 mcfppCompilerTagName
 */
async function getInputMcfppCompilerVersion(): Promise<{
  mcfppCompilerUrl: string | undefined;
  mcfppCompilerTagName: string | undefined;
}> {
  // 从 GitHub API 获取 MCFPP 编译器版本列表
  const releases = (await fetch(
    "https://api.github.com/repos/MinecraftFunctionPlusPlus/MCFPP/releases",
    {
      method: "GET",
    },
  ).then((res) => res.json())) as ApiGithubRelease[];

  const inputName = await vscode.window.showQuickPick(
    releases.map((release) => release.name),
    {
      canPickMany: false,
      prompt:
        "选择一个 MCFPP 编译器版本，编译器将自动下载。或留空以跳过编译器下载。",
      placeHolder: "在列表中选择",
      title: "MCFPP 编译器版本",
    },
  );

  // 如果 inputName 为 undefined
  if (!inputName) {
    return { mcfppCompilerTagName: undefined, mcfppCompilerUrl: undefined };
  }

  const results = releases.filter((release) => release.name === inputName);

  if (results.length !== 1) {
    vscode.window.showErrorMessage(
      "设置 MCFPP 编译器版本时出现未知错误，创建中断，未执行任何操作。",
    );
    throw new Error("MCFPP: Unknown error when chosing mcfpp compiler");
  }

  const compiler = results[0].assets.find(
    (asset) => asset.name === "MCFPP.jar",
  );
  if (!compiler) {
    vscode.window.showErrorMessage(
      "解析 MCFPP 编译器下载地址时出现未知错误，创建中断，未执行任何操作。",
    );
    throw new Error(
      "MCFPP: Unknown error when geting mcfpp compiler download url",
    );
  }

  return {
    mcfppCompilerUrl: compiler.browser_download_url,
    mcfppCompilerTagName: results[0].tag_name,
  };
}

/**
 * 创建简单 MCFPP 项目模板。
 *
 * @param datapacksDir 数据包目录，应为刚才用户输入的存档路径下的 datapacks 目录。
 * @param targetName 将要创建的数据包名称。
 * @param mcfppCompilerUrl MCFPP 编译器下载地址。可以为空，为空时则不下载编译器。
 * @param mcfppCompilerTagName MCFPP 编译器版本的标签名。可以为空，为空时则不写入 .mcfpp-version。
 */
async function createTemplate(
  datapacksDir: string,
  targetName: string,
  mcfppCompilerUrl: string | undefined,
  mcfppCompilerTagName: string | undefined,
  context: vscode.ExtensionContext,
) {
  // 获取当前工作区目录
  const workspacePath = vscode.workspace.workspaceFolders?.at(0)?.uri.fsPath;
  if (!workspacePath) {
    vscode.window.showErrorMessage(
      "请在一个打开的工作区中执行创建命令。未执行任何操作。",
    );
    throw new Error("MCFPP: No workspace");
  }

  // 创建 MCFPP 源码目录 src
  await fs.mkdir(path.join(workspacePath, "src"));
  // 创建隐藏目录 .mcfpp，计划将 MCFPP.jar 放于其中
  await fs.mkdir(path.join(workspacePath, ".mcfpp"));
  // 创建隐藏目录 .vscode
  await fs.mkdir(path.join(workspacePath, ".vscode"));

  // 创建 MCFPP 项目配置文件，暂定名为 datapack.json
  await fs.writeFile(
    path.join(workspacePath, "datapack.json"),
    datapackJson(datapacksDir),
  );
  // 创建 MCFPP 编译器版本锁定文件，暂定名为 .mcfpp-version
  if (mcfppCompilerTagName) {
    await fs.writeFile(
      path.join(workspacePath, ".mcfpp-version"),
      mcfppCompilerTagName,
    );
  }
  // 创建 src/example.mcfpp
  await fs.writeFile(
    path.join(workspacePath, "src", "example.mcfpp"),
    srcExampleMcfpp(),
  );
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

  // 下载编译器
  if (mcfppCompilerUrl) {
    await downloadFile(
      mcfppCompilerUrl,
      "mcfpp.jar",
      path.join(workspacePath, ".mcfpp"),
    );
  } else {
    vscode.window.showWarningMessage(
      "未下载 MCFPP 编译器。在你自行设置 MCFPP 编译器之前，构建任务将始终失败。",
    );
  }
}

export async function createSimpleDatepackTemplate(
  context: vscode.ExtensionContext,
) {
  let name: string, saves: string;

  // 异常已被处理，通过及视为输入验证完毕
  try {
    name = await getInputDatapackName();
    saves = await getInputSavesPath();
    const { mcfppCompilerUrl, mcfppCompilerTagName } =
      await getInputMcfppCompilerVersion();
    await createTemplate(
      path.join(saves, "datapacks"),
      name,
      mcfppCompilerUrl,
      mcfppCompilerTagName,
      context,
    );
  } catch {
    return;
  }

  vscode.window.showInformationMessage("简单数据包模板已创建。");
  console.info(`简单数据包模板已创建： ${name} ，位于 ${saves}`);
}
