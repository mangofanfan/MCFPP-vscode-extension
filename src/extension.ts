import * as vscode from "vscode";
import {
  getJavaPath,
  isJavaUsable,
  startLanguageServer,
  stopLanguageServer,
} from "./language-server";
import path from "path";
import { createSimpleDatepackTemplate } from "./datapack-templates/simpleDatapackTemplate";
import { McfppTaskProvider } from "./task/taskProvider";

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
  /* 创建简单数据包模板 */
  vscode.commands.registerCommand(
    "mcfpp.command.createSimpleDatepackTemplate",
    () => {
      createSimpleDatepackTemplate(context);
    },
  );

  // 启动语言服务器
  const javaPath = getJavaPath();
  if (javaPath) {
    if (isJavaUsable(javaPath)) {
      startLanguageServer(
        javaPath,
        context.asAbsolutePath(
          path.join("server", "mcfpp-language-server.jar"),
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
export function deactivate() {
  stopLanguageServer();
}
