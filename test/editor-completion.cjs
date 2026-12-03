const assert = require("node:assert/strict");
const vscode = require("vscode");

module.exports = async function checkEditorCompletion(root, until) {
  const sources = vscode.Uri.joinPath(root, "src/main/mcfpp");
  async function source(name, text) {
    const uri = vscode.Uri.joinPath(sources, name);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(text));
    return vscode.workspace.openTextDocument(uri);
  }
  const helpers = await source(
    "helpers.mcfpp",
    "namespace helper\nfunc buildTotal(): int {\n    return 42\n}\n",
  );
  const caller = await source(
    "caller.mcfpp",
    "namespace demo\n\nfunc showTotal() {\n    print(buildTotal())\n}\n",
  );
  await vscode.window.showTextDocument(caller);
  const call = caller.getText().indexOf("buildTotal");
  const range = new vscode.Range(
    caller.positionAt(call),
    caller.positionAt(call + "buildTotal".length),
  );
  const issue = () =>
    vscode.languages
      .getDiagnostics(caller.uri)
      .some(
        (d) => d.range.intersection(range) && d.message.includes("buildTotal"),
      );
  await until("unresolved imported function diagnostic", issue);
  const fix = await until("import quick fix", async () => {
    const actions = await vscode.commands.executeCommand(
      "vscode.executeCodeActionProvider",
      caller.uri,
      range,
      "quickfix",
      20,
    );
    return actions.find(
      (action) => action.title === "Import helper:buildTotal",
    );
  });
  if (fix.edit) assert.ok(await vscode.workspace.applyEdit(fix.edit));
  if (fix.command)
    await vscode.commands.executeCommand(
      fix.command.command,
      ...(fix.command.arguments || []),
    );
  assert.match(
    caller.getText(),
    /^namespace demo\r?\n(?:\r?\n)?import helper:buildTotal\r?\n/,
  );
  const imported = caller.positionAt(
    caller.getText().lastIndexOf("buildTotal") + 1,
  );
  await until("resolved imported function", async () => {
    const locations = await vscode.commands.executeCommand(
      "vscode.executeDefinitionProvider",
      caller.uri,
      imported,
    );
    return (
      !vscode.languages
        .getDiagnostics(caller.uri)
        .some((d) => d.message.includes("buildTotal")) &&
      locations.some(
        (location) =>
          (location.targetUri || location.uri).fsPath === helpers.uri.fsPath,
      )
    );
  });
  const context = await source(
    "context.mcfpp",
    "func probe(ctx: EntityContext) {\n    ctx.tryFirst\n}\n",
  );
  const editor = await vscode.window.showTextDocument(context);
  const item = await until("tryFirstPassenger member completion", async () => {
    const list = await vscode.commands.executeCommand(
      "vscode.executeCompletionItemProvider",
      context.uri,
      context.lineAt(1).range.end,
    );
    return list.items.find(
      (item) => (item.label.label || item.label) === "tryFirstPassenger",
    );
  });
  assert.ok(
    item.insertText instanceof vscode.SnippetString,
    "Expected a callback snippet; received " + JSON.stringify(item.insertText),
  );
  assert.match(
    item.insertText.value,
    /\(\{ slot -> \$\{1:false\} \}\) \{ slot ->\s*\$0\s*\}/,
  );
  const partial = context.getWordRangeAtPosition(context.lineAt(1).range.end);
  assert.ok(await editor.insertSnippet(item.insertText, partial));
  assert.ok(
    context
      .getText()
      .includes("ctx.tryFirstPassenger({ slot -> false }) { slot ->"),
  );
  assert.equal(context.getText(editor.selection), "false");
};
