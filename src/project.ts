import * as vscode from "vscode";
import * as path from "node:path";
import { stat } from "node:fs/promises";
import { createProject, newProject } from "./datapack-templates/createProject";
import {
  currentModel,
  findProjectRoot,
  findProjects,
  invokeCompiler,
  waitForModel,
} from "./projectModel";
import { registerProjectSync } from "./projectSync";
import { ProjectView, readDependencies } from "./projectView";
import { McfppTaskProvider, TaskName, taskTitles } from "./task/taskProvider";

async function chooseProject(
  uri?: vscode.Uri,
): Promise<vscode.Uri | undefined> {
  const active = uri ?? vscode.window.activeTextEditor?.document.uri;
  if (active) {
    const root = await findProjectRoot(active);
    if (root) return root;
  }
  const projects = await findProjects();
  if (!projects.length) {
    const create = vscode.l10n.t("Create Project…");
    if (
      (await vscode.window.showInformationMessage(
        vscode.l10n.t(
          "Open a folder containing mcfpp.toml or create an MCFPP project.",
        ),
        create,
      )) === create
    ) {
      await vscode.commands.executeCommand("mcfpp.project.new");
    }
    return;
  }
  if (projects.length === 1) return projects[0];
  const items = projects.map((root) => ({
    label: path.basename(root.fsPath),
    description: root.fsPath,
    root,
  }));
  return (
    await vscode.window.showQuickPick(items, { title: "Choose MCFPP Project" })
  )?.root;
}

async function dependencyArgs(
  root: vscode.Uri,
  add: boolean,
): Promise<string[] | undefined> {
  if (!add) {
    const deps = await readDependencies(root);
    if (!deps.length) {
      void vscode.window.showInformationMessage(
        "This project has no direct dependencies.",
      );
      return;
    }
    const options = deps.map((dep) => ({
      label: dep.id,
      description: [dep.version, dep.configuration || "MCFPP"].join(" · "),
      dep,
    }));
    const selected = (
      await vscode.window.showQuickPick(options, { title: "Remove Dependency" })
    )?.dep;
    if (selected)
      return [
        "remove",
        selected.id,
        ...(selected.configuration
          ? ["--mni", "--configuration", selected.configuration]
          : []),
      ];
    return;
  }
  const kind = await vscode.window.showQuickPick(
    ["MCFPP package", "Maven / Kotlin MNI dependency"],
    { title: "Add Dependency" },
  );
  if (!kind) return;
  const mni = kind !== "MCFPP package";
  const coordinate = await vscode.window.showInputBox({
    title: "Dependency Coordinate",
    placeHolder: mni ? "group:artifact:version" : "group:name@^1.0.0",
    validateInput: (value) =>
      (mni ? /^[^:\s]+:[^:\s]+:[^:\s]+$/ : /^[^:@\s]+:[^@\s]+@.+$/).test(
        value.trim(),
      )
        ? undefined
        : "Enter a complete dependency coordinate.",
  });
  if (!coordinate) return;
  if (!mni) return ["add", coordinate.trim()];
  const configuration = await vscode.window.showInputBox({
    title: "Gradle Configuration",
    value: "implementation",
    validateInput: (value) =>
      value.trim() ? undefined : "Enter a Gradle configuration.",
  });
  if (configuration)
    return [
      "add",
      coordinate.trim(),
      "--mni",
      "--configuration",
      configuration.trim(),
    ];
}

export function registerProjectWorkflows(context: vscode.ExtensionContext) {
  const view = new ProjectView();
  const tasks = new McfppTaskProvider(context);
  const output = vscode.window.createOutputChannel("MCFPP Projects");
  const watcher = vscode.workspace.createFileSystemWatcher(
    "**/.mcfpp/ide-model.json",
  );
  const schedule = registerProjectSync(context, output, () => view.refresh());
  context.subscriptions.push(
    view,
    output,
    watcher,
    vscode.window.registerTreeDataProvider("mcfpp.projects", view),
    vscode.tasks.registerTaskProvider("mcfpp", tasks),
    vscode.workspace.onDidChangeWorkspaceFolders(() => view.refresh()),
    watcher.onDidChange(() => view.refresh()),
    watcher.onDidCreate(() => view.refresh()),
    watcher.onDidDelete(() => view.refresh()),
  );

  // 注册 VSCode 命令
  function command(id: string, action: (uri?: vscode.Uri) => unknown) {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (uri?: vscode.Uri) => {
        try {
          return await action(uri);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          output.appendLine(message);
          void vscode.window.showErrorMessage(message);
        }
      }),
    );
  }
  const onProject = (id: string, action: (uri: vscode.Uri) => unknown) =>
    command("mcfpp.project." + id, async (uri) => {
      const root = await chooseProject(uri);
      if (root) return action(root);
    });
  command("mcfpp.project.new", (destination) =>
    newProject(
      context,
      destination instanceof vscode.Uri ? destination : undefined,
    ),
  );
  command("mcfpp.project.create", (destination) =>
    createProject(context, false, destination),
  );
  command("mcfpp.project.createMni", (destination) =>
    createProject(context, true, destination),
  );
  command("mcfpp.project.refresh", () => view.refresh());
  onProject("configureDeployment", async (root) => {
    const config = vscode.workspace.getConfiguration("mcfpp", root);
    const current = config.get<string>("deploy.directory")?.trim();
    if (current) {
      const action = await vscode.window.showQuickPick(
        ["Choose Directory…", "Disable Deployment"],
        { title: "Deploying builds to " + current },
      );
      if (!action) return;
      if (action === "Disable Deployment") {
        await config.update(
          "deploy.directory",
          "",
          vscode.ConfigurationTarget.WorkspaceFolder,
        );
        return;
      }
    }
    const selected = await vscode.window.showOpenDialog({
      title: "Choose World's datapacks Directory",
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
    });
    if (selected?.length) {
      await config.update(
        "deploy.directory",
        selected[0].fsPath,
        vscode.ConfigurationTarget.WorkspaceFolder,
      );
    }
  });
  for (const name of Object.keys(taskTitles) as TaskName[])
    onProject(name, (root) => tasks.run(root, name));
  for (const action of ["add", "remove"]) {
    onProject(action, async (root) => {
      const args = await dependencyArgs(root, action === "add");
      if (!args) return;
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "Updating MCFPP dependencies",
        },
        async () => {
          await waitForModel(root);
          output.append(await invokeCompiler(context, root, args));
          view.refresh();
          schedule(root, true);
        },
      );
    });
  }
  for (const [commandId, modelKey] of [
    ["revealDatapack", "datapackPath"],
    ["revealResourcepack", "resourcepackPath"],
  ] as const) {
    onProject(commandId, async (root) => {
      const model = await currentModel(context, root);
      if (
        !(await stat(model[modelKey]).catch(() => undefined))?.isDirectory()
      ) {
        void vscode.window.showInformationMessage(
          "No generated pack at " +
            model[modelKey] +
            ". Build the project to generate it.",
        );
        return;
      }
      await vscode.commands.executeCommand(
        "revealFileInOS",
        vscode.Uri.file(model[modelKey]),
      );
    });
  }
}
