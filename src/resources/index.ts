import * as path from "node:path";
import { pathToFileURL } from "node:url";
import * as vscode from "vscode";
import { requestResource } from "../language-server";
import { findProjectRoot } from "../projectModel";

interface Key {
  kind: string;
  id: string;
}
interface Ref {
  key: Key;
  start: number;
  end: number;
  suffix: string;
  optional: boolean;
}
interface Span {
  start: { line: number; character: number };
  end: { line: number; character: number };
}
interface Target {
  key: Key;
  uri: string;
  range: Span;
  generated: boolean;
  dependency: boolean;
}
interface PackPath {
  path: string;
  directory: boolean;
}
interface Index {
  data: string;
  assets: string;
  source: string;
  namespace: string;
  version: string;
  entrypoints: Record<string, string>;
  overrides: string[];
  targets: Target[];
  packs: PackPath[];
}
interface Usage {
  location: { uri: string; range: Span };
  suffix: string;
  tag: boolean;
}
interface Project {
  manifest: string;
  config?: string;
  overlays?: Record<string, string>;
}
const indices = new Map<string, Promise<Index | undefined>>();
const selector: vscode.DocumentSelector = [
  "**/*.mcfpp",
  "**/*.mcfunction",
  "**/*.json",
  "**/mcfpp.toml",
].map((pattern) => ({ scheme: "file", pattern }));
const matches = (key: Key, other: Key) =>
  key.kind === other.kind && key.id === other.id;
const wire = (uri: vscode.Uri) => pathToFileURL(uri.fsPath).href;
const range = (r: Span) =>
  new vscode.Range(
    r.start.line,
    r.start.character,
    r.end.line,
    r.end.character,
  );
const location = (t: { uri: string; range: Span }) =>
  new vscode.Location(vscode.Uri.parse(t.uri), range(t.range));
const missing = (ref: Ref) =>
  "Missing " + ref.key.kind + " resource: " + ref.key.id;
const uriKey = (uri: vscode.Uri) =>
  process.platform === "win32" ? uri.fsPath.toLowerCase() : uri.fsPath;
const under = (parent: string, file: string) => {
  const relative = path.relative(parent, file);
  return (
    relative !== ".." &&
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative)
  );
};

function project(root: vscode.Uri, usages = false): Project {
  const config = vscode.Uri.joinPath(root, "mcfpp.toml");
  const overlay: Record<string, string> = {};
  let configText: string | undefined;
  for (const doc of vscode.workspace.textDocuments) {
    if (
      !doc.isDirty ||
      doc.uri.scheme !== "file" ||
      !under(root.fsPath, doc.uri.fsPath)
    )
      continue;
    if (uriKey(doc.uri) === uriKey(config)) configText = doc.getText();
    if (usages || path.basename(doc.uri.fsPath) === "sounds.json")
      overlay[doc.uri.fsPath] = doc.getText();
  }
  return { manifest: wire(config), config: configText, overlays: overlay };
}
async function resourceIndex(root: vscode.Uri) {
  const id = uriKey(root);
  let pending = indices.get(id);
  if (!pending) {
    pending = requestResource<Index>("mcfpp/resourceIndex", project(root));
    indices.set(id, pending);
  }
  try {
    const index = await pending;
    if (!index && indices.get(id) === pending) indices.delete(id);
    return index;
  } catch (error) {
    if (indices.get(id) === pending) indices.delete(id);
    throw error;
  }
}
async function callbacks(index: Index, document?: vscode.TextDocument) {
  return (
    (await requestResource<Target[]>("mcfpp/resourceCallbacks", {
      source: index.source,
      namespace: index.namespace,
      entrypoints: index.entrypoints,
      document:
        document?.languageId === "mcfpp" ? document.uri.toString() : undefined,
    })) ?? []
  );
}
function query(uri: vscode.Uri, text: string, index: Index) {
  return {
    uri: wire(uri),
    text,
    data: index.data,
    assets: index.assets,
    source: index.source,
    version: index.version,
  };
}
async function refs(
  document: vscode.TextDocument,
  index: Index,
  text = document.getText(),
) {
  return (
    (await requestResource<Ref[]>(
      "mcfpp/resourceReferences",
      query(document.uri, text, index),
    )) ?? []
  );
}
async function owner(uri: vscode.Uri, index: Index) {
  return requestResource<Key>("mcfpp/resourceOwner", query(uri, "", index));
}
async function scope(document: vscode.TextDocument) {
  const root = await findProjectRoot(document.uri);
  const index = root && (await resourceIndex(root));
  if (root && index) return { root, index };
  return undefined;
}
async function symbols(
  index: Index,
  kind: string,
  document?: vscode.TextDocument,
) {
  if (kind !== "function" && kind !== "callback") return index.targets;
  const generated = await callbacks(index, document);
  const generatedIds = new Set(
    generated.filter((t) => t.key.kind === "function").map((t) => t.key.id),
  );
  return [
    ...index.targets.filter(
      (t) =>
        !t.dependency ||
        t.key.kind !== "function" ||
        !generatedIds.has(t.key.id),
    ),
    ...generated,
  ];
}
async function usages(root: vscode.Uri, key: Key) {
  return (
    (await requestResource<Usage[]>("mcfpp/resourceUsages", {
      project: project(root, true),
      key,
    })) ?? []
  );
}
function editsForUsages(
  edit: vscode.WorkspaceEdit,
  usages: Usage[],
  id: string,
) {
  for (const usage of usages) {
    const loc = location(usage.location);
    edit.replace(
      loc.uri,
      loc.range,
      (usage.tag ? "#" : "") + id + usage.suffix,
    );
  }
}

/** LSP owns the language rename. Add the public-entrypoint target edits for each renamed declaration. */
export async function augmentCallbackRename(
  document: vscode.TextDocument,
  edit: vscode.WorkspaceEdit,
  newName: string,
) {
  const scoped = await scope(document);
  if (!scoped || Object.keys(scoped.index.entrypoints).length === 0) return;
  for (const target of await callbacks(scoped.index)) {
    if (
      target.key.kind !== "callback" ||
      !Object.values(scoped.index.entrypoints).includes(target.key.id)
    )
      continue;
    const loc = location(target);
    if (
      !edit
        .entries()
        .some(
          ([uri, changes]) =>
            uriKey(uri) === uriKey(loc.uri) &&
            changes.some((change) => change.range.isEqual(loc.range)),
        )
    )
      continue;
    const id = target.key.id.slice(0, target.key.id.indexOf(":") + 1) + newName;
    editsForUsages(edit, await usages(scoped.root, target.key), id);
  }
}

export function registerResources(context: vscode.ExtensionContext) {
  const subscriptions = context.subscriptions;
  const dependencyWatchers = new Map<string, Map<string, vscode.Disposable>>();
  const changedPacks = new Set<string>();
  let packTimer: NodeJS.Timeout | undefined;
  subscriptions.push(
    vscode.languages.registerDefinitionProvider(selector, {
      async provideDefinition(document, position) {
        const scoped = await scope(document);
        if (!scoped) return;
        const offset = document.offsetAt(position);
        const ref = (await refs(document, scoped.index)).find(
          (r) => r.start <= offset && offset <= r.end,
        );
        if (ref)
          return (await symbols(scoped.index, ref.key.kind))
            .filter((t) => matches(t.key, ref.key))
            .map(location);
        return undefined;
      },
    }),
    vscode.languages.registerCompletionItemProvider(
      selector,
      {
        async provideCompletionItems(document, position) {
          const scoped = await scope(document);
          if (!scoped) return;
          const text = document.getText(),
            offset = document.offsetAt(position);
          let start = offset,
            end = offset;
          const idChar = /[#a-z0-9_./:-]/i;
          while (start > 0 && idChar.test(text[start - 1])) start--;
          while (end < text.length && idChar.test(text[end])) end++;
          const tag = text[start] === "#" ? "#" : "";
          const marker = "mcfpp_completion:target";
          const parsed = await refs(
            document,
            scoped.index,
            text.slice(0, start) + tag + marker + text.slice(end),
          );
          const ref = parsed.find(
            (r) => r.start === start && r.key.id === marker,
          );
          if (!ref) return;
          const kind = ref.key.kind,
            seen = new Set<string>();
          const items: vscode.CompletionItem[] = [];
          for (const target of await symbols(scoped.index, kind)) {
            if (target.key.kind !== kind || seen.has(target.key.id)) continue;
            seen.add(target.key.id);
            const item = new vscode.CompletionItem(
              tag + target.key.id + ref.suffix,
              vscode.CompletionItemKind.Reference,
            );
            item.detail =
              target.generated || kind === "callback" ? "MCFPP function" : kind;
            item.range = new vscode.Range(
              document.positionAt(start),
              document.positionAt(end),
            );
            items.push(item);
          }
          return items;
        },
      },
      ":",
      "/",
      "#",
      '"',
    ),
    vscode.languages.registerReferenceProvider(selector, {
      async provideReferences(document, position, context) {
        const scoped = await scope(document);
        if (!scoped) return;
        const offset = document.offsetAt(position);
        const ref = (await refs(document, scoped.index)).find(
          (r) => r.start <= offset && offset <= r.end,
        );
        const key = ref?.key ?? (await owner(document.uri, scoped.index));
        if (!key) return;
        const results = (await usages(scoped.root, key)).map((usage) =>
          location(usage.location),
        );
        if (context.includeDeclaration)
          results.push(
            ...(await symbols(scoped.index, key.kind))
              .filter((t) => matches(t.key, key))
              .map(location),
          );
        return results;
      },
    }),
    vscode.workspace.onWillRenameFiles((event) => {
      event.waitUntil(
        (async () => {
          const edit = new vscode.WorkspaceEdit();
          for (const file of event.files) {
            const root = await findProjectRoot(file.oldUri);
            if (!root) continue;
            const index = await resourceIndex(root);
            if (!index) continue;
            const before = await owner(file.oldUri, index),
              after = await owner(file.newUri, index);
            if (
              before &&
              after &&
              before.kind === after.kind &&
              before.id !== after.id
            )
              editsForUsages(edit, await usages(root, before), after.id);
          }
          return edit;
        })(),
      );
    }),
  );
  const diagnostics =
    vscode.languages.createDiagnosticCollection("mcfpp-resources");
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let generation = 0;
  async function diagnose(
    doc: vscode.TextDocument,
    epoch: number,
    version: number,
  ) {
    const scoped = await scope(doc);
    const result: vscode.Diagnostic[] = [];
    if (scoped) {
      const { index } = scoped;
      if (epoch === generation) watchDependencies(scoped.root, index.packs);
      const references = await refs(doc, index);
      const definition = await owner(doc.uri, index);
      const needFunctions =
        definition?.kind === "function" ||
        references.some((r) => ["function", "callback"].includes(r.key.kind));
      const targets = needFunctions
        ? await symbols(index, "function", doc)
        : index.targets;
      const ids = new Set(targets.map((t) => t.key.kind + ":" + t.key.id));
      const namespaces = new Set([
        index.namespace,
        ...targets.map((t) => t.key.id.split(":")[0]),
      ]);
      for (const builtin of ["load", "tick", "init"])
        ids.add("function:" + index.namespace + ":" + builtin);
      for (const ref of references) {
        const ns = ref.key.id.split(":")[0];
        if (
          ref.optional ||
          ns === "minecraft" ||
          !namespaces.has(ns) ||
          ids.has(ref.key.kind + ":" + ref.key.id)
        )
          continue;
        result.push(
          new vscode.Diagnostic(
            new vscode.Range(
              doc.positionAt(ref.start),
              doc.positionAt(ref.end),
            ),
            missing(ref),
          ),
        );
      }
      if (definition) {
        const same = targets.filter((t) => matches(t.key, definition));
        const file = path
          .relative(index.data, doc.uri.fsPath)
          .split(path.sep)
          .join("/");
        const conflict =
          !definition.kind.startsWith("tag/") &&
          same.filter((t) => !t.generated).length > 1
            ? "Conflicting resource ID: "
            : same.some((t) => t.generated) && !index.overrides.includes(file)
              ? "Resource conflicts with compiler output: "
              : undefined;
        if (conflict)
          result.push(
            new vscode.Diagnostic(
              new vscode.Range(doc.positionAt(0), doc.positionAt(1)),
              conflict + definition.id,
            ),
          );
      }
    }
    if (epoch === generation && !doc.isClosed && version === doc.version)
      diagnostics.set(doc.uri, result);
  }
  function refresh() {
    const epoch = ++generation;
    for (const doc of vscode.workspace.textDocuments) {
      if (!vscode.languages.match(selector, doc)) continue;
      const id = uriKey(doc.uri);
      clearTimeout(timers.get(id));
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          void diagnose(doc, epoch, doc.version).catch((error) =>
            console.error("MCFPP resource diagnostics:", error),
          );
        }, 350),
      );
    }
  }
  function changed(uri: vscode.Uri, structure = false) {
    const parts = uri.fsPath.split(path.sep);
    if (
      parts.some(
        (part, index) =>
          part === ".mcfpp" && parts[index + 1] === "pack-sources",
      )
    )
      return;
    if (
      structure ||
      ["mcfpp.toml", "sounds.json"].includes(path.basename(uri.fsPath))
    )
      indices.clear();
    refresh();
  }
  function watchDependencies(root: vscode.Uri, packs: PackPath[]) {
    const key = uriKey(root);
    const watchers =
      dependencyWatchers.get(key) ?? new Map<string, vscode.Disposable>();
    const needed = new Set<string>();
    for (const pack of packs) {
      const id = JSON.stringify(pack);
      needed.add(id);
      if (watchers.has(id)) continue;
      // Also watch the immediate parent so replacing an archive or the directory itself refreshes its entries.
      const parent = vscode.Uri.file(path.dirname(pack.path));
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(parent, "*"),
      );
      const inside = pack.directory
        ? vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(pack.path), "**/*"),
          )
        : undefined;
      const invalidate = (uri: vscode.Uri) => {
        if (
          path.relative(pack.path, uri.fsPath) &&
          (!inside || !under(pack.path, uri.fsPath))
        )
          return;
        indices.delete(key);
        refresh();
        changedPacks.add(wire(vscode.Uri.file(pack.path)));
        clearTimeout(packTimer);
        packTimer = setTimeout(() => {
          const uris = [...changedPacks];
          changedPacks.clear();
          void requestResource("mcfpp/packChanged", { uris }).catch((error) =>
            console.error("MCFPP pack refresh:", error),
          );
        }, 150);
      };
      for (const item of [watcher, inside]) {
        item?.onDidChange(invalidate);
        item?.onDidCreate(invalidate);
        item?.onDidDelete(invalidate);
      }
      watchers.set(
        id,
        vscode.Disposable.from(watcher, ...(inside ? [inside] : [])),
      );
    }
    for (const [id, watcher] of watchers) {
      if (!needed.has(id)) {
        watcher.dispose();
        watchers.delete(id);
      }
    }
    if (watchers.size) dependencyWatchers.set(key, watchers);
    else dependencyWatchers.delete(key);
  }
  const watcher = vscode.workspace.createFileSystemWatcher(
    "**/{mcfpp.toml,*.mcfpp,*.mcfunction,*.json,*.png,*.ogg}",
  );
  subscriptions.push(
    diagnostics,
    watcher,
    watcher.onDidCreate((uri) => changed(uri, true)),
    watcher.onDidDelete((uri) => changed(uri, true)),
    watcher.onDidChange((uri) => changed(uri)),
    vscode.workspace.onDidChangeWorkspaceFolders((event) => {
      for (const [root, watchers] of dependencyWatchers) {
        if (!event.removed.some((folder) => under(uriKey(folder.uri), root)))
          continue;
        watchers.forEach((watcher) => watcher.dispose());
        dependencyWatchers.delete(root);
        indices.delete(root);
      }
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (vscode.languages.match(selector, doc)) refresh();
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (vscode.languages.match(selector, e.document)) changed(e.document.uri);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      if (!vscode.languages.match(selector, doc)) return;
      clearTimeout(timers.get(uriKey(doc.uri)));
      timers.delete(uriKey(doc.uri));
      diagnostics.delete(doc.uri);
      changed(doc.uri);
    }),
    {
      dispose() {
        generation++;
        indices.clear();
        clearTimeout(packTimer);
        dependencyWatchers.forEach((watchers) =>
          watchers.forEach((watcher) => watcher.dispose()),
        );
        dependencyWatchers.clear();
        for (const handle of timers.values()) clearTimeout(handle);
        timers.clear();
      },
    },
  );
  refresh();
  return refresh;
}
