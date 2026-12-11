import * as vscode from "vscode";
import * as path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { findProjects, readProjectModel } from "./projectModel";
import { taskTitles, TaskName } from "./task/taskProvider";

export interface Dependency {
  id: string;
  version: string;
  configuration?: string;
}

export async function readDependencies(
  root: vscode.Uri,
): Promise<Dependency[]> {
  let text: string;
  try {
    text = await readFile(
      path.join(root.fsPath, "mcfpp-packages.json"),
      "utf8",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const packages = JSON.parse(text);
  const deps: Dependency[] = Object.entries(packages.mcfpp || {}).map(
    ([id, requirement]) => ({
      id,
      version:
        typeof requirement === "string"
          ? requirement
          : (requirement as { version: string }).version,
    }),
  );
  for (const value of packages.mni || []) {
    const coordinate: string = typeof value === "string" ? value : value.id;
    const last = coordinate.lastIndexOf(":");
    deps.push({
      id: coordinate.slice(0, last),
      version: coordinate.slice(last + 1),
      configuration: value.configuration || "implementation",
    });
  }
  return deps;
}

class ProjectItem extends vscode.TreeItem {
  constructor(
    label: string,
    readonly root: vscode.Uri,
    readonly section?: "project" | "tasks" | "dependencies",
  ) {
    super(
      label,
      section
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None,
    );
  }
}

export class ProjectView
  implements vscode.TreeDataProvider<ProjectItem>, vscode.Disposable
{
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  refresh() {
    this.changed.fire();
  }
  dispose() {
    this.changed.dispose();
  }
  getTreeItem(item: ProjectItem) {
    return item;
  }

  private action(
    root: vscode.Uri,
    label: string,
    action: string,
    icon: string,
    ...extra: unknown[]
  ) {
    const item = new ProjectItem(label, root);
    item.iconPath = new vscode.ThemeIcon(icon);
    item.command = {
      title: label,
      command: "mcfpp.project." + action,
      arguments: [root, ...extra],
    };
    return item;
  }

  async getChildren(parent?: ProjectItem): Promise<ProjectItem[]> {
    if (!parent) {
      return Promise.all(
        (await findProjects()).map(async (root) => {
          const model = await readProjectModel(root);
          const item = new ProjectItem(
            model?.name || path.basename(root.fsPath),
            root,
            "project",
          );
          item.description = vscode.workspace.asRelativePath(root, true);
          item.tooltip = root.fsPath;
          item.iconPath = new vscode.ThemeIcon("project");
          return item;
        }),
      );
    }
    const root = parent.root;
    if (parent.section === "project") {
      const model = await readProjectModel(root);
      const links = [
        "mcfpp.toml",
        "mcfpp-packages.json",
        "mcfpp.lock",
        "mcfpp-mni.lock",
      ].map((name) => ({
        name,
        uri: vscode.Uri.joinPath(root, name),
        directory: false,
      }));
      if (model) {
        for (const [name, folder] of [
          ["Sources", model.sourcePath],
          ["Data", model.dataPath],
          ["Assets", model.assetsPath],
        ]) {
          links.push({ name, uri: vscode.Uri.file(folder), directory: true });
        }
      }
      const files = await Promise.all(
        links.map(async (link) => {
          if (!(await stat(link.uri.fsPath).catch(() => undefined))) return;
          const item = new ProjectItem(link.name, root);
          item.resourceUri = link.uri;
          item.iconPath = link.directory
            ? vscode.ThemeIcon.Folder
            : vscode.ThemeIcon.File;
          item.tooltip = link.uri.fsPath;
          item.command = {
            command: link.directory ? "revealInExplorer" : "vscode.open",
            title: "Open " + link.name,
            arguments: [link.uri],
          };
          return item;
        }),
      );
      return [
        ...files.filter((item): item is ProjectItem => item !== undefined),
        new ProjectItem("Tasks", root, "tasks"),
        new ProjectItem("Dependencies", root, "dependencies"),
        this.action(root, "Data Pack", "revealDatapack", "package"),
        this.action(root, "Resource Pack", "revealResourcepack", "file-media"),
        this.action(
          root,
          "Configure Data Pack Deployment…",
          "configureDeployment",
          "folder-opened",
        ),
      ];
    }
    if (parent.section === "tasks") {
      return (Object.keys(taskTitles) as TaskName[]).map((name) =>
        this.action(root, taskTitles[name], name, "play"),
      );
    }
    if (parent.section === "dependencies") {
      const add = this.action(root, "Add Dependency…", "add", "add");
      try {
        const [deps, model] = await Promise.all([
          readDependencies(root),
          readProjectModel(root),
        ]);
        const packs = (model?.packs ?? []).map((pack) => {
          const item = new ProjectItem(pack.id, root);
          const kind =
            pack.kind === "datapack"
              ? vscode.l10n.t("Data Pack")
              : vscode.l10n.t("Resource Pack");
          item.description = kind + " · " + path.basename(pack.path);
          item.resourceUri = vscode.Uri.file(pack.path);
          item.tooltip = kind + "\n" + pack.path;
          item.iconPath = new vscode.ThemeIcon("package");
          item.command = {
            command: "revealFileInOS",
            title: vscode.l10n.t("Show Pack on Disk"),
            arguments: [item.resourceUri],
          };
          return item;
        });
        return [
          add,
          ...deps.map((dep) => {
            const item = new ProjectItem(dep.id, root);
            item.description = [dep.version, dep.configuration]
              .filter(Boolean)
              .join(" · ");
            item.iconPath = new vscode.ThemeIcon("package");
            item.tooltip = dep.id + " · " + (dep.configuration || "MCFPP");
            return item;
          }),
          ...packs,
          ...(deps.length
            ? [this.action(root, "Remove Dependency…", "remove", "remove")]
            : []),
        ];
      } catch (error) {
        return [add, new ProjectItem(String(error), root)];
      }
    }
    return [];
  }
}
