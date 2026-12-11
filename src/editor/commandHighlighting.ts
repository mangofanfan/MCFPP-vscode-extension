import * as vscode from "vscode";
import { commandLines } from "../minecraft/commandLines";

// The server and this middleware emit indices into the same LSP legend.
const serverTypes = [
  "namespace",
  "type",
  "class",
  "enum",
  "interface",
  "struct",
  "typeParameter",
  "parameter",
  "variable",
  "property",
  "enumMember",
  "event",
  "function",
  "method",
  "macro",
  "keyword",
  "modifier",
  "comment",
  "string",
  "number",
  "regexp",
  "operator",
  "decorator",
  "error",
  "escape",
  "literal",
  "resourceLocation",
  "vector",
  "mniFunction",
  "smartCast",
];
const serverModifiers = [
  "declaration",
  "definition",
  "readonly",
  "static",
  "deprecated",
  "abstract",
  "async",
  "modification",
  "documentation",
  "defaultLibrary",
];

function* tokens(data: Uint32Array) {
  let line = 0;
  let start = 0;
  for (let index = 0; index < data.length; index += 5) {
    line += data[index];
    start = (data[index] ? 0 : start) + data[index + 1];
    yield {
      line,
      start,
      length: data[index + 2],
      type: data[index + 3],
      modifiers: data[index + 4],
    };
  }
}

export function registerCommandHighlighting(context: vscode.ExtensionContext) {
  const scheme = "mcfpp-command-tokens";
  const content = new Map<string, string>();
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent: (uri) => content.get(uri.toString()) ?? "",
    }),
  );

  return async (
    document: vscode.TextDocument,
    range: vscode.Range | undefined,
    cancellation: vscode.CancellationToken,
    base: vscode.SemanticTokens | null | undefined,
  ) => {
    if (
      cancellation.isCancellationRequested ||
      !vscode.extensions.getExtension("MinecraftCommands.syntax-mcfunction")
    )
      return base;
    const version = document.version;
    const source = commandLines(document.getText().split(/\r?\n/), false);
    const commands = [...source.values()].filter(
      (entry) =>
        entry.text &&
        !entry.text.includes("${") &&
        (!range ||
          (entry.line >= range.start.line && entry.line <= range.end.line)),
    );
    if (!commands.length) return base;
    const uri = vscode.Uri.from({
      scheme,
      path: "/commands.mcfunction",
      query: JSON.stringify([
        document.uri.toString(),
        version,
        commands[0].line,
        commands[commands.length - 1].line,
      ]),
    });
    const key = uri.toString();
    content.set(key, commands.map((entry) => entry.text).join("\n"));
    try {
      const virtual = await vscode.workspace.openTextDocument(uri);
      if (virtual.languageId !== "mcfunction")
        await vscode.languages.setTextDocumentLanguage(virtual, "mcfunction");
      const [legend, result] = await Promise.all([
        vscode.commands.executeCommand<vscode.SemanticTokensLegend>(
          "vscode.provideDocumentSemanticTokensLegend",
          uri,
        ),
        vscode.commands.executeCommand<vscode.SemanticTokens>(
          "vscode.provideDocumentSemanticTokens",
          uri,
        ),
      ]);
      if (
        !legend ||
        !result ||
        cancellation.isCancellationRequested ||
        document.version !== version
      )
        return base;
      const builder = new vscode.SemanticTokensBuilder();
      const occupied = new Map<number, { start: number; end: number }[]>();
      for (const token of tokens(base?.data ?? new Uint32Array())) {
        builder.push(
          token.line,
          token.start,
          token.length,
          token.type,
          token.modifiers,
        );
        const line = occupied.get(token.line) ?? [];
        line.push({ start: token.start, end: token.start + token.length });
        occupied.set(token.line, line);
      }
      const types = legend.tokenTypes.map((type) => serverTypes.indexOf(type));
      const bits = legend.tokenModifiers.map((modifier) =>
        serverModifiers.indexOf(modifier),
      );
      for (const token of tokens(result.data)) {
        const command = commands[token.line];
        const type = types[token.type];
        if (!command || type === undefined || type < 0) continue;
        const start = command.start + token.start;
        const end = start + token.length;
        if (
          range &&
          !range.contains(
            new vscode.Range(command.line, start, command.line, end),
          )
        )
          continue;
        if (
          occupied
            .get(command.line)
            ?.some((other) => other.start < end && start < other.end)
        )
          continue;
        let modifiers = 0;
        bits.forEach((bit, i) => {
          if (bit >= 0 && token.modifiers & (1 << i)) modifiers |= 1 << bit;
        });
        builder.push(command.line, start, token.length, type, modifiers);
      }
      return builder.build();
    } catch {
      // Keep server highlighting when the optional provider has no tokens for virtual documents.
      return base;
    } finally {
      content.delete(key);
    }
  };
}
