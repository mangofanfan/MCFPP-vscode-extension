import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import {
  getJavaPath,
  isJavaUsable,
  startLanguageServer,
  stopLanguageServer,
} from "./language-server";
import path from "path";
import { createDatapackTemplate } from "./datapack-templates/datapackTemplate";
import { McfppTaskProvider } from "./task/taskProvider";
import { getInputMcfppCompilerVersion, uncompressZip } from "./mcfpp/compiler";
import { downloadFile } from "./lib/download";
import { existsSync } from "node:fs";

// 扩展激活时
export function activate(context: vscode.ExtensionContext) {
  console.info("MCFPP extension loaded. Ciallo ~(∠·ω< )⌒★");

  // 注册命令
  /* 测试 Java，此 Java 用于启动语言服务器和编译器 */
  vscode.commands.registerCommand("mcfpp.command.testJavaExecutable", () => {
    const javaPath = getJavaPath();
    if (javaPath) {
      if (isJavaUsable(javaPath)) {
        vscode.window.showInformationMessage(
          "MCFPP 扩展成功验证当前 Java 可用。",
        );
      }
    }
  });
  
  /* 下载 MCFPP 编译器 */
  vscode.commands.registerCommand(
    "mcfpp.command.downloadMcfppCompiler",
    async () => {
      const { mcfppCompilerUrl, mcfppCompilerVersion } =
        await getInputMcfppCompilerVersion();
      const storagePath = path.join(
        context.globalStorageUri.fsPath,
        mcfppCompilerVersion,
      );

      // 如有，删除已有缓存
      if (existsSync(storagePath)) {
        console.log(`StoragePath ${storagePath} exists. Require confirm ...`); // TODO
        await fs.rm(storagePath, { recursive: true, force: true });
      }
      await fs.mkdir(storagePath, { recursive: true });
      const compressPath = await downloadFile(
        mcfppCompilerUrl,
        `mcfpp-${mcfppCompilerVersion}.zip`,
        storagePath,
      );
      await uncompressZip(compressPath, storagePath);

      // 更新用户级别的 MCFPP 编译器路径设置
      const compilerPath = path.join(
        storagePath,
        `mcfpp-${mcfppCompilerVersion}`,
        "bin",
        "mcfpp.bat",
      );
      await vscode.workspace
        .getConfiguration("mcfpp")
        .update(
          "compiler.path",
          compilerPath,
          vscode.ConfigurationTarget.Global,
        );
      console.log(`Config mcfpp.compiler.path updated to ${compilerPath} .`);
    },
  );
  
  /* 创建数据包模板 */
  vscode.commands.registerCommand(
    "mcfpp.command.createDatepackTemplate",
    () => {
      createDatapackTemplate(context);
    },
  );

  // 启动语言服务器
  const javaPath = getJavaPath();
  if (javaPath) {
    if (isJavaUsable(javaPath)) {
      startLanguageServer(
        javaPath,
        context.asAbsolutePath(
          path.join("server", "mcfpp-language-server-v0.6.3.jar"),
        ),
      );
    }
  }

  // 注册构建 Task
  context.subscriptions.push(
    vscode.tasks.registerTaskProvider("mcfpp", new McfppTaskProvider()),
  );
}

// 扩展停用时
export async function deactivate() {
  await stopLanguageServer();
}
