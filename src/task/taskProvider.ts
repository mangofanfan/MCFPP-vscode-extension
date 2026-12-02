import * as vscode from "vscode";

const compilerPath = () => {
  const compilerPath = vscode.workspace.getConfiguration('mcfpp').get('compiler.path') as string | undefined;
  if (!compilerPath) {
    vscode.window.showErrorMessage('MCFPP：未下载或设置 MCFPP 可执行文件路径。')
    throw new Error('MCFPP: Compiler not set.')
  }
  return compilerPath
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
      new vscode.ShellExecution(compilerPath(), [
        "build",
      ]),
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
      new vscode.ShellExecution(compilerPath(), ['build']),
      "$mcfpp",
    );
  }
}
