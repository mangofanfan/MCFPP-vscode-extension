import * as vscode from "vscode";

function javaPath(): string {
  return vscode.workspace
    .getConfiguration("mcfpp")
    .get("java.executablePath", "java");
}

function jarPath(): string {
  return vscode.workspace
    .getConfiguration("mcfpp")
    .get("compiler.path", ".mcfpp-cli/mcfpp");
}

export class McfppTaskProvider implements vscode.TaskProvider {
  provideTasks(): vscode.Task[] {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return [];
    const task = new vscode.Task(
      { type: "mcfpp", target: "datapack.json" }, // 任务定义
      vscode.TaskScope.Workspace,
      "编译 MCFPP 项目", // 显示名
      "mcfpp", // 来源（显示为 "mcfpp: 编译 MCFPP 项目"）
      // 参数用数组形式，自动处理 Windows 路径含空格的引号问题
      new vscode.ShellExecution(javaPath(), [
        "-jar",
        jarPath(),
        "datapack.json",
      ]),
      // "$mcfpp", // 引用上面贡献的 problem matcher
    );
    task.group = vscode.TaskGroup.Build; // 归入构建组 → Ctrl+Shift+B 可选中
    return [task];
  }

  // 用户在 tasks.json 手写 { "type": "mcfpp", ... } 时，由这里补全执行细节
  resolveTask(task: vscode.Task): vscode.Task {
    const target =
      task.definition.target ??
      vscode.workspace.workspaceFolders?.[0].uri.fsPath;
    return new vscode.Task(
      task.definition,
      task.scope ?? vscode.TaskScope.Workspace,
      task.name,
      "mcfpp",
      new vscode.ShellExecution(javaPath(), ["-jar", jarPath(), target]),
      "$mcfpp",
    );
  }
}
