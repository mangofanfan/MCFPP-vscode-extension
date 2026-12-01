import * as vscode from "vscode";
import { zip } from "compressing";

/**
 * 从用户输入获取指定 MCFPP 编译器版本。
 *
 * 会从 GitHub API 获取 MCFPP 版本列表，并由用户选择。扩展会在随后将 MCFPP 编译器下载到扩展缓存。
 *
 * @returns mcfppCompilerUrl 和 mcfppCompilerVersion
 */
export async function getInputMcfppCompilerVersion(): Promise<{
  mcfppCompilerUrl: string;
  mcfppCompilerVersion: string;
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
      prompt: "选择 MCFPP 版本以下载。",
      placeHolder: "在列表中选择",
      title: "MCFPP 版本",
    },
  );

  // 如果 inputName 为 undefined
  if (!inputName) {
    vscode.window.showErrorMessage("未选择 MCFPP 版本。未执行任何操作。");
    throw new Error("MCFPP: No MCFPP version selected.");
  }

  const results = releases.filter((release) => release.name === inputName);

  if (results.length !== 1) {
    vscode.window.showErrorMessage(
      "设置 MCFPP 版本时出现未知错误，创建中断，未执行任何操作。",
    );
    throw new Error("MCFPP: Unknown error when chosing mcfpp compiler");
  }

  let version: string | null = null;
  const compiler = results[0].assets.find((asset) => {
    const regList = asset.name.match(/^mcfpp-([\.|\d]*)\.zip$/m);
    if (regList && regList.length > 1) {
      version = regList[1];
      return true;
    }
    return false;
  });
  if (!compiler) {
    vscode.window.showErrorMessage(
      "解析 MCFPP 下载地址时出现未知错误，创建中断，未执行任何操作。",
    );
    throw new Error(
      "MCFPP: Unknown error when geting mcfpp compiler download url",
    );
  }

  return {
    mcfppCompilerUrl: compiler.browser_download_url,
    mcfppCompilerVersion: version!,
  };
}

export async function uncompressZip(sourcePath: string, outputPath: string) {
  await zip.uncompress(sourcePath, outputPath);
  console.log(`Uncompress ${sourcePath} > ${outputPath} successfully.`);
}
