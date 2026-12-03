import * as vscode from "vscode";
import { access, readFile } from "node:fs/promises";
import * as path from "node:path";
import { findProjectRoot } from "../projectModel";
import { resolveSandbox } from "../debug/runtime";
import { CommandLine, commandLines } from "./commandLines";
import { Sandbox } from "./sandbox";

interface Suggestion {
  value: string;
  group: string;
  description: string;
  start: number;
  end: number;
  appendSpace: boolean;
}
interface CommandCheck {
  valid: boolean;
  code: string;
  message: string;
}
const languages = ["mcfunction", "mcfpp"];
const accepts = (doc: vscode.TextDocument) =>
  doc.uri.scheme === "file" && languages.includes(doc.languageId);

export function registerMinecraft(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("MCFPP Minecraft Commands");
  const diagnostics =
    vscode.languages.createDiagnosticCollection("MCFPP Minecraft");
  const services = new Map<string, Sandbox>();
  const profiles = new Map<string, Promise<string>>();
  const generations = new Map<string, number>();
  const timers = new Map<string, NodeJS.Timeout>();
  const cache = new WeakMap<
    vscode.TextDocument,
    { version: number; lines: Map<number, CommandLine> }
  >();
  const checks = new WeakMap<Sandbox, Map<string, CommandCheck>>();
  let nextRevision = 0;
  let disposed = false;

  function lines(doc: vscode.TextDocument) {
    const existing = cache.get(doc);
    if (existing?.version === doc.version) return existing.lines;
    const mapped = commandLines(
      doc.getText().split(/\r?\n/),
      doc.languageId === "mcfunction",
    );
    cache.set(doc, { version: doc.version, lines: mapped });
    return mapped;
  }

  async function service(uri: vscode.Uri) {
    const dir = path.dirname(uri.fsPath);
    let profile = profiles.get(dir);
    if (!profile) {
      profile = findProjectRoot(uri).then(async (root) => {
        if (!root) return "1.21.8";
        const toml = await readFile(
          path.join(root.fsPath, "mcfpp.toml"),
          "utf8",
        );
        const { parse } = await import("smol-toml");
        const version = parse(toml).version;
        return typeof version === "string" ? version : "1.21.8";
      });
      profiles.set(dir, profile);
    }
    const version = await profile;
    if (disposed) throw new Error("MCFPP Minecraft Commands stopped.");
    const { java, jar } = resolveSandbox(context, uri);
    const key = JSON.stringify([version, java, jar]);
    let current = services.get(key);
    if (!current) {
      const created = new Sandbox(
        java,
        jar,
        version,
        () => {
          if (services.get(key) === created) services.delete(key);
        },
        (text) => output.append(text),
      );
      services.set(key, created);
      checks.set(created, new Map());
      current = created;
    }
    return current;
  }

  function forget(uri: vscode.Uri) {
    const key = uri.toString();
    clearTimeout(timers.get(key));
    timers.delete(key);
    generations.delete(key);
    diagnostics.delete(uri);
  }

  function schedule(doc: vscode.TextDocument) {
    if (!accepts(doc)) return;
    const key = doc.uri.toString();
    const revision = ++nextRevision;
    generations.set(key, revision);
    const alive = () =>
      !disposed && !doc.isClosed && generations.get(key) === revision;
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(async () => {
        timers.delete(key);
        const results: vscode.Diagnostic[] = [];
        try {
          let active: Sandbox | undefined;
          for (const entry of lines(doc).values()) {
            if (!alive()) return;
            const command = (entry.prefix || "") + entry.text;
            if (
              !command ||
              entry.continues ||
              command.startsWith("$") ||
              command.includes("$" + "{")
            )
              continue;
            active ??= await service(doc.uri);
            const answers = checks.get(active)!;
            let result = answers.get(command);
            if (!result) {
              result = await active.request<CommandCheck>("checkCommand", {
                command,
              });
              if (answers.size >= 500)
                answers.delete(answers.keys().next().value!);
              answers.set(command, result);
            }
            if (
              !result.valid &&
              ["INPUT_FORMAT", "VERSION_MISMATCH"].includes(result.code)
            ) {
              const item = new vscode.Diagnostic(
                new vscode.Range(
                  entry.line,
                  entry.start,
                  entry.line,
                  entry.start + entry.text.length,
                ),
                result.message,
                vscode.DiagnosticSeverity.Error,
              );
              item.source = "Datapack Sandbox";
              results.push(item);
            }
          }
        } catch (err) {
          if (alive()) output.appendLine(String(err));
        }
        if (alive() && results.length && !doc.isDirty) {
          // VS Code may keep a deleted document open in the extension host.
          try {
            await access(doc.uri.fsPath);
          } catch {
            if (alive()) forget(doc.uri);
            return;
          }
        }
        if (alive()) diagnostics.set(doc.uri, results);
      }, 300),
    );
  }

  function refresh() {
    profiles.clear();
    for (const sandbox of services.values()) sandbox.dispose();
    services.clear();
    vscode.workspace.textDocuments.forEach(schedule);
  }
  const watcher = vscode.workspace.createFileSystemWatcher("**/mcfpp.toml");
  const removed = vscode.workspace.createFileSystemWatcher(
    "**/*.{mcfunction,mcfpp}",
    true,
    true,
    false,
  );
  const provider = vscode.languages.registerCompletionItemProvider(
    languages.map((language) => ({ language, scheme: "file" })),
    {
      async provideCompletionItems(doc, position, token) {
        const entry = lines(doc).get(position.line);
        if (!entry || position.character < entry.start) return;
        const prefix = entry.prefix || "";
        const buffer = prefix + entry.text;
        const cursor = prefix.length + position.character - entry.start;
        const before = buffer.slice(0, cursor);
        if (before.lastIndexOf("$" + "{") > before.lastIndexOf("}")) return;
        try {
          const version = doc.version;
          const sandbox = await service(doc.uri);
          const { suggestions } = await sandbox.request<{
            suggestions: Suggestion[];
          }>("completions", { buffer, cursor });
          if (token.isCancellationRequested || doc.version !== version) return;
          return suggestions
            .filter(
              (s) =>
                s.start >= prefix.length &&
                s.start <= cursor &&
                s.end >= cursor &&
                s.end <= buffer.length,
            )
            .map((s) => {
              const item = new vscode.CompletionItem(
                s.value,
                s.group === "selector"
                  ? vscode.CompletionItemKind.Field
                  : vscode.CompletionItemKind.Value,
              );
              item.detail = s.description;
              item.range = new vscode.Range(
                entry.line,
                entry.start + s.start - prefix.length,
                entry.line,
                entry.start + s.end - prefix.length,
              );
              item.insertText =
                s.value +
                (s.appendSpace && !/^\s/.test(buffer.slice(s.end)) ? " " : "");
              return item;
            });
        } catch (err) {
          output.appendLine(String(err));
          return;
        }
      },
    },
    " ",
    "@",
    "[",
    ",",
    "=",
    ":",
    "/",
  );
  context.subscriptions.push(
    output,
    diagnostics,
    provider,
    watcher,
    removed,
    removed.onDidDelete(forget),
    watcher.onDidCreate(refresh),
    watcher.onDidChange(refresh),
    watcher.onDidDelete(refresh),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration("mcfpp.sandbox.path") ||
        e.affectsConfiguration("mcfpp.java.executablePath")
      )
        refresh();
    }),
    vscode.workspace.onDidOpenTextDocument(schedule),
    vscode.workspace.onDidChangeTextDocument((e) => schedule(e.document)),
    vscode.workspace.onDidCloseTextDocument((d) => forget(d.uri)),
    {
      dispose() {
        disposed = true;
        for (const timer of timers.values()) clearTimeout(timer);
        for (const child of services.values()) child.dispose();
      },
    },
  );
  vscode.workspace.textDocuments.forEach(schedule);
}
