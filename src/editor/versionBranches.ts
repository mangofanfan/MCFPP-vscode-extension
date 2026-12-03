import * as vscode from "vscode";

interface OffsetRange {
  start: number;
  end: number;
}
type Query = (
  document: vscode.TextDocument,
) => Promise<OffsetRange[] | undefined>;

export function registerVersionBranches(
  context: vscode.ExtensionContext,
  query: Query,
): void {
  const decoration = vscode.window.createTextEditorDecorationType({
    opacity: "0.55",
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  const revisions = new Map<
    vscode.TextDocument,
    { version: number; result: Promise<vscode.Range[]> }
  >();
  const changes = new vscode.EventEmitter<void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ranges = (document: vscode.TextDocument): Promise<vscode.Range[]> => {
    let entry = revisions.get(document);
    if (!entry || entry.version !== document.version) {
      const result = /^(?:[ \t]*)#if\b/m.test(document.getText())
        ? query(document)
            .then((offsets) =>
              (offsets ?? []).map(
                (offset) =>
                  new vscode.Range(
                    document.positionAt(offset.start),
                    document.positionAt(offset.end),
                  ),
              ),
            )
            .catch(() => [])
        : Promise.resolve([]);
      entry = { version: document.version, result };
      revisions.set(document, entry);
    }
    return entry.result;
  };
  const update = async (editor: vscode.TextEditor) => {
    if (
      editor.document.languageId !== "mcfpp" ||
      editor.document.uri.scheme !== "file"
    )
      return;
    const result = ranges(editor.document);
    const highlights = await result;
    if (revisions.get(editor.document)?.result === result)
      editor.setDecorations(decoration, highlights);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      vscode.window.visibleTextEditors.forEach((editor) => void update(editor));
      changes.fire();
    }, 100);
  };
  const invalidate = () => {
    revisions.clear();
    schedule();
  };
  const watcher = vscode.workspace.createFileSystemWatcher(
    "**/{mcfpp.toml,mcfpp.json}",
  );
  context.subscriptions.push(
    decoration,
    changes,
    watcher,
    watcher.onDidChange(invalidate),
    watcher.onDidCreate(invalidate),
    watcher.onDidDelete(invalidate),
    vscode.window.onDidChangeVisibleTextEditors(schedule),
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (document.languageId === "mcfpp") schedule();
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      revisions.delete(document);
    }),
    new vscode.Disposable(() => clearTimeout(timer)),
    vscode.languages.registerFoldingRangeProvider(
      { language: "mcfpp", scheme: "file" },
      {
        onDidChangeFoldingRanges: changes.event,
        provideFoldingRanges: async (document, _context, token) => {
          const result = await ranges(document);
          if (token.isCancellationRequested) return;
          return result.flatMap((range) => {
            const endLine = range.end.character
              ? range.end.line
              : range.end.line - 1;
            const startLine = Math.max(0, range.start.line - 1);
            return endLine > startLine
              ? [
                  new vscode.FoldingRange(
                    startLine,
                    endLine,
                    vscode.FoldingRangeKind.Region,
                  ),
                ]
              : [];
          });
        },
      },
    ),
  );
  schedule();
}
