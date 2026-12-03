import * as vscode from "vscode";
import type { ProvideDocumentFormattingEditsSignature } from "vscode-languageclient/node";

const engine = () => import("../../tooling/engine.mjs");
const selector: vscode.DocumentFilter = { language: "mcfpp", scheme: "file" };
const fixAll = vscode.CodeActionKind.SourceFixAll.append("mcfpp");
const organizeImports = vscode.CodeActionKind.SourceOrganizeImports;

function documentEdit(
  document: vscode.TextDocument,
  source: string,
  result: string,
): vscode.TextEdit[] {
  if (result === source) return [];
  const range = new vscode.Range(
    document.positionAt(0),
    document.positionAt(source.length),
  );
  return [vscode.TextEdit.replace(range, result)];
}

// The language client's document formatter delegates here. Range formatting stays with the server.
export async function provideDocumentFormattingEdits(
  document: vscode.TextDocument,
  options: vscode.FormattingOptions,
  token: vscode.CancellationToken,
  next: ProvideDocumentFormattingEditsSignature,
): Promise<vscode.TextEdit[] | null | undefined> {
  if (document.uri.scheme !== "file") return next(document, options, token);
  const version = document.version;
  const source = document.getText();
  const formatted = await (
    await engine()
  ).formatDocument(source, document.uri.fsPath, {
    tabSize: options.tabSize,
    insertSpaces: options.insertSpaces,
    trusted: vscode.workspace.isTrusted,
  });
  if (document.version !== version || token.isCancellationRequested) return [];
  return documentEdit(document, source, formatted);
}

export function activateTooling(context: vscode.ExtensionContext): void {
  const collection =
    vscode.languages.createDiagnosticCollection("mcfpp-linter");
  const output = vscode.window.createOutputChannel("MCFPP Linter", {
    log: true,
  });
  const scheduled = new Map<string, NodeJS.Timeout>();

  function cancel(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    clearTimeout(scheduled.get(key));
    scheduled.delete(key);
  }
  function schedule(document: vscode.TextDocument): void {
    if (!vscode.languages.match(selector, document)) return;
    cancel(document);
    if (
      !vscode.workspace
        .getConfiguration("mcfpp", document.uri)
        .get("lint.enabled", true)
    ) {
      collection.delete(document.uri);
      return;
    }
    const key = document.uri.toString();
    const timer = setTimeout(async () => {
      try {
        const result = await (
          await engine()
        ).lintDocument(document.getText(), document.uri.fsPath);
        if (scheduled.get(key) !== timer || document.isClosed) return;
        collection.set(
          document.uri,
          result.map((finding) => {
            const range = new vscode.Range(
              document.positionAt(finding.start),
              document.positionAt(finding.end),
            );
            const severity =
              finding.severity === "error"
                ? vscode.DiagnosticSeverity.Error
                : vscode.DiagnosticSeverity.Warning;
            const diagnostic = new vscode.Diagnostic(
              range,
              finding.message,
              severity,
            );
            diagnostic.code = finding.ruleId;
            diagnostic.source = "MCFPP Linter";
            return diagnostic;
          }),
        );
      } catch (error) {
        if (scheduled.get(key) === timer) {
          collection.delete(document.uri);
          output.error(String(error));
        }
      } finally {
        if (scheduled.get(key) === timer) scheduled.delete(key);
      }
    }, 200);
    scheduled.set(key, timer);
  }
  const refresh = () => vscode.workspace.textDocuments.forEach(schedule);
  const lintConfig = vscode.workspace.createFileSystemWatcher(
    "**/mcfpp-lint.config.json",
  );
  context.subscriptions.push(
    output,
    collection,
    lintConfig,
    lintConfig.onDidChange(refresh),
    lintConfig.onDidCreate(refresh),
    lintConfig.onDidDelete(refresh),
    vscode.workspace.onDidOpenTextDocument(schedule),
    vscode.workspace.onDidChangeTextDocument((event) =>
      schedule(event.document),
    ),
    vscode.workspace.onDidCloseTextDocument((document) => {
      cancel(document);
      collection.delete(document.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("mcfpp.lint.enabled")) refresh();
    }),
    vscode.languages.registerCodeActionsProvider(
      selector,
      {
        async provideCodeActions(document, _range, actionContext, token) {
          if (!actionContext.only?.contains(fixAll)) return [];
          const version = document.version;
          const source = document.getText();
          const result = await (
            await engine()
          ).fixDocument(source, document.uri.fsPath);
          if (
            source === result ||
            document.version !== version ||
            token.isCancellationRequested
          )
            return [];
          const action = new vscode.CodeAction(
            "Apply safe MCFPP Linter fixes",
            fixAll,
          );
          action.edit = new vscode.WorkspaceEdit();
          action.edit.set(document.uri, documentEdit(document, source, result));
          return [action];
        },
      },
      { providedCodeActionKinds: [fixAll] },
    ),
    vscode.languages.registerCodeActionsProvider(
      selector,
      {
        async provideCodeActions(document, _range, actionContext, token) {
          if (!actionContext.only?.contains(organizeImports)) return [];
          const tools = await engine();
          if (token.isCancellationRequested) return [];
          const edits = tools.organizeImportEdits(document.getText());
          if (!edits.length) return [];
          const action = new vscode.CodeAction(
            "Organize MCFPP Imports",
            organizeImports,
          );
          action.edit = new vscode.WorkspaceEdit();
          action.edit.set(
            document.uri,
            edits.map((edit) =>
              vscode.TextEdit.replace(
                new vscode.Range(
                  document.positionAt(edit.start),
                  document.positionAt(edit.end),
                ),
                edit.text,
              ),
            ),
          );
          return [action];
        },
      },
      { providedCodeActionKinds: [organizeImports] },
    ),
    {
      dispose() {
        scheduled.forEach(clearTimeout);
        scheduled.clear();
      },
    },
  );
  refresh();
}
