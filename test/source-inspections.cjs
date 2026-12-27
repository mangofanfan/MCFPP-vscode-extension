const assert = require("node:assert/strict");
const vscode = require("vscode");

module.exports = async function verifySourceInspections(root, until, capture) {
  const uri = vscode.Uri.joinPath(root, "src/main/mcfpp/inspections.mcfpp");
  await vscode.workspace.fs.writeFile(uri, Buffer.from([
    "import mcfpp.test:assertTrue // keep this comment",
    "@Run",
    "func inspect() {",
    "    var unused: int = 2",
    "    createMe(true)",
    "}",
    "",
  ].join("\n")));
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  const diagnostics = () => vscode.languages.getDiagnostics(uri);
  const byCode = code => diagnostics().find(item => item.code === code);
  const unused = await until("unused import diagnostic", () => byCode("mcfpp.unused-import"));
  assert.ok(unused.tags.includes(vscode.DiagnosticTag.Unnecessary));
  assert.equal(document.getText(byCode("mcfpp.unused-declaration").range), "unused");
  if (process.env.MCFPP_HOST_CAPTURE) {
    await vscode.commands.executeCommand("workbench.actions.view.problems");
    await capture("source-inspections");
    await vscode.commands.executeCommand("workbench.action.closePanel");
  }
  const fixes = range => vscode.commands.executeCommand("vscode.executeCodeActionProvider", uri, range, "quickfix");
  const removeImport = (await fixes(unused.range)).find(action => action.title === "Remove unused import");
  assert.ok(removeImport?.edit);
  await vscode.workspace.applyEdit(removeImport.edit);
  assert.match(document.getText(), /^\s*\/\/ keep this comment/);
  const missing = await until("missing function diagnostic", () => byCode("mcfpp.undefined-symbol"));
  const createFunction = (await fixes(missing.range)).find(action => action.title === "Create MCFPP function 'createMe'");
  assert.ok(createFunction?.edit);
  await vscode.workspace.applyEdit(createFunction.edit);
  assert.match(document.getText(), /func createMe\(arg1: bool\)/);
  await until("missing function resolved", () => !byCode("mcfpp.undefined-symbol"));
  const suffix = "\nfunc unclosed() {\n";
  const end = document.positionAt(document.getText().length);
  await editor.edit(edit => edit.insert(end, suffix));
  await until("standalone language server delimiter diagnostic", () =>
    diagnostics().some(item => item.source === "mcfpp" && item.severity === vscode.DiagnosticSeverity.Error));
  assert.ok(!diagnostics().some(item => item.code === "syntax/unmatched-delimiter"));
  const original = document.getText();
  await vscode.commands.executeCommand("editor.action.formatDocument");
  assert.equal(document.getText(), original, "Syntax errors must preserve the original text.");
  await editor.edit(edit => edit.delete(new vscode.Range(end, document.positionAt(document.getText().length))));
  await document.save();
};
