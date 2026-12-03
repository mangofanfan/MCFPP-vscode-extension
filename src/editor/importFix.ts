import * as vscode from "vscode";

const identifier = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const isIdentifier = new RegExp("^" + identifier + "$", "u");
const namespace = identifier + "(?:\\." + identifier + ")*";
const declaration = new RegExp(
  String.raw`(?:\s|//[^\r\n]*(?:\r?\n|$))*` +
    `(?:namespace[ \\t]+(${namespace})|import[ \\t]+(${namespace}):(${identifier}|\\*)(?:[ \\t]+as[ \\t]+(${identifier}))?(?:[ \\t]+from[ \\t]+${identifier})?)` +
    String.raw`[ \t]*(?:;[ \t]*(?:(?://[^\r\n]*)?\r?\n)?|(?://[^\r\n]*)?(?:\r?\n|$))`,
  "uy",
);

function header(source: string) {
  const imports: { namespace: string; name: string; alias?: string }[] = [];
  let owner: string | undefined,
    offset = 0;
  declaration.lastIndex = 0;
  for (let match; (match = declaration.exec(source));) {
    if (match[1]) owner = match[1];
    else imports.push({ namespace: match[2], name: match[3], alias: match[4] });
    offset = declaration.lastIndex;
  }
  // Avoid inserting before a namespace or import whose layout we could not read.
  if (
    /^(?:\s|\/\/[^\r\n]*(?:\r?\n|$))*(?:namespace\b|import\b|#if\b)/u.test(
      source.slice(offset),
    )
  )
    return;
  return { namespace: owner, imports, offset };
}

type Query = (
  uri: string,
  name: string,
  namespace?: string,
) => Promise<string[] | undefined>;

export function registerImportFix(query: Query): vscode.Disposable {
  return vscode.languages.registerCodeActionsProvider(
    { scheme: "file", language: "mcfpp" },
    {
      async provideCodeActions(document, range, context, token) {
        if (
          context.only &&
          !context.only.contains(vscode.CodeActionKind.QuickFix)
        )
          return;
        const diagnostic = context.diagnostics.find(
          (d) =>
            d.source === "mcfpp" &&
            d.code === "mcfpp.undefined-symbol" &&
            d.range.intersection(range),
        );
        if (!diagnostic) return;
        const name = document.getText(diagnostic.range);
        if (!isIdentifier.test(name)) return;
        const before = document.getText(
          new vscode.Range(
            diagnostic.range.start.with(undefined, 0),
            diagnostic.range.start,
          ),
        );
        if (/[.:@]\s*$/.test(before)) return;
        const version = document.version;
        const source = document.getText();
        const head = header(source);
        if (
          !head ||
          head.imports.some((item) => (item.alias ?? item.name) === name)
        )
          return;
        const namespaces = await query(
          document.uri.toString(),
          name,
          head.namespace,
        );
        if (
          token.isCancellationRequested ||
          version !== document.version ||
          !namespaces
        )
          return;
        const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
        const prefix =
          head.offset && source[head.offset - 1] !== "\n" ? eol : "";
        return namespaces
          .filter(
            (owner) =>
              !head.imports.some(
                (item) =>
                  item.namespace === owner &&
                  (item.name === name || item.name === "*"),
              ),
          )
          .map((owner) => {
            const qualified = owner + ":" + name;
            const action = new vscode.CodeAction(
              "Import " + qualified,
              vscode.CodeActionKind.QuickFix,
            );
            action.diagnostics = [diagnostic];
            action.edit = new vscode.WorkspaceEdit();
            action.edit.insert(
              document.uri,
              document.positionAt(head.offset),
              prefix + "import " + qualified + eol,
            );
            return action;
          });
      },
    },
    { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
  );
}
