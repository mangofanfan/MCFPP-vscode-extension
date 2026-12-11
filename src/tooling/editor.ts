import * as vscode from "vscode";
import type { ProvideDocumentFormattingEditsSignature } from "vscode-languageclient/node";
import type { LintFinding } from "../../tooling/engine.mjs" with {
  "resolution-mode": "import",
};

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
  const settings = vscode.workspace.getConfiguration("mcfpp", document.uri);
  let formatted: string;
  try {
    formatted = await (
      await engine()
    ).formatDocument(source, document.uri.fsPath, {
      tabSize: options.tabSize,
      insertSpaces: options.insertSpaces,
      trusted: vscode.workspace.isTrusted,
      fix: settings.get("format.safeFixes", true),
    });
  } catch (error) {
    if (error instanceof SyntaxError && "diagnostics" in error) return [];
    throw error;
  }
  if (document.version !== version || token.isCancellationRequested) return [];
  return documentEdit(document, source, formatted);
}

export function activateTooling(context: vscode.ExtensionContext) {
  const collection =
    vscode.languages.createDiagnosticCollection("mcfpp-linter");
  const output = vscode.window.createOutputChannel("MCFPP Linter", {
    log: true,
  });
  const scheduled = new Map<string, NodeJS.Timeout>();
  const fixes = new Map<
    string,
    {
      version: number;
      items: Map<vscode.Diagnostic, NonNullable<LintFinding["fix"]>>;
    }
  >();
  const serverDocuments = new Set<string>();

  function cancel(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    fixes.delete(key);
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
        const version = document.version;
        const result = await (
          await engine()
        ).lintDocument(document.getText(), document.uri.fsPath);
        if (
          scheduled.get(key) !== timer ||
          document.isClosed ||
          document.version !== version
        )
          return;
        const items = new Map<
          vscode.Diagnostic,
          NonNullable<LintFinding["fix"]>
        >();
        const findings = result.filter(
          (finding) =>
            !(
              serverDocuments.has(key) &&
              finding.ruleId === "syntax/unmatched-delimiter"
            ),
        );
        collection.set(
          document.uri,
          findings.map((finding) => {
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
            if (finding.fix) items.set(diagnostic, finding.fix);
            return diagnostic;
          }),
        );
        fixes.set(key, { version, items });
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
      serverDocuments.delete(document.uri.toString());
      collection.delete(document.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("mcfpp.lint.enabled")) refresh();
    }),
    vscode.languages.registerCodeActionsProvider(
      selector,
      {
        provideCodeActions(document, range, actionContext) {
          const result = fixes.get(document.uri.toString());
          if (result?.version !== document.version) return [];
          return [...result.items].flatMap(([diagnostic, fix]) => {
            if (
              !diagnostic.range.intersection(range) ||
              !actionContext.diagnostics.some(
                (item) =>
                  item.source === diagnostic.source &&
                  item.code === diagnostic.code &&
                  item.range.isEqual(diagnostic.range),
              )
            )
              return [];
            const action = new vscode.CodeAction(
              vscode.l10n.t("Apply safe MCFPP Linter fix"),
              vscode.CodeActionKind.QuickFix,
            );
            action.diagnostics = [diagnostic];
            action.edit = new vscode.WorkspaceEdit();
            action.edit.replace(
              document.uri,
              new vscode.Range(
                document.positionAt(fix.start),
                document.positionAt(fix.end),
              ),
              fix.text,
            );
            return [action];
          });
        },
      },
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
    ),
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
  return (uri?: vscode.Uri) => {
    if (!uri) return;
    const key = uri.toString();
    if (serverDocuments.has(key)) return;
    const document = vscode.workspace.textDocuments.find(
      (item) => item.uri.toString() === key,
    );
    if (!document) return;
    serverDocuments.add(key);
    schedule(document);
  };
}
