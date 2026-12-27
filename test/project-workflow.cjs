const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const vscode = require("vscode");
const { checkPackDependency } = require("./resources.cjs");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const command = (id, ...args) => vscode.commands.executeCommand(id, ...args);
const label = (item) =>
  typeof item.label === "string" ? item.label : item.label.label;

async function until(description, action, timeout = 30000) {
  const start = Date.now();
  let error;
  while (Date.now() - start < timeout) {
    try {
      const value = await action();
      if (value) return value;
    } catch (current) {
      error = current;
    }
    await delay(300);
  }
  throw new Error(
    "Timed out waiting for " +
      description +
      (error ? " (" + error.message + ")" : ""),
  );
}

async function capture(name) {
  if (!process.env.MCFPP_HOST_CAPTURE) return;
  const report = process.env.MCFPP_HOST_RESULT;
  await delay(400);
  await fs.writeFile(report + ".capture", name);
  await until(
    "capture of " + name,
    async () => (await fs.readFile(report + ".captured", "utf8")) === name,
  );
}

async function write(root, file, text) {
  const uri = vscode.Uri.joinPath(root, file);
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, ".."));
  await vscode.workspace.fs.writeFile(uri, Buffer.from(text));
  return uri;
}

async function annotations(root) {
  const path = "src/main/mcfpp/registered.mcfpp";
  const uri = await write(
    root,
    path,
    [
      "import tools.checks:Validate as Check",
      '@Check("registered", "version")',
      "data Verified {}",
      "",
      "data Container {",
      "    @DataOnly",
      "    var value: int",
      "}",
      'func effect(@Resource("effect") id: string) {}',
      "@DataOnly",
      "func misplaced() {}",
      "",
    ].join("\n"),
  );
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  const pos = (text, columns = 0) => {
    const index = document.getText().indexOf(text);
    assert.notEqual(index, -1);
    return document.positionAt(index + columns);
  };
  const list = async (text, after) =>
    (
      await command(
        "vscode.executeCompletionItemProvider",
        uri,
        pos(text, after),
      )
    ).items;
  await until("parameter annotation completion", async () => {
    const items = await list("@Resource", 1);
    return (
      items.some((item) => label(item) === "@Resource") &&
      !items.some((item) => label(item) === "@Load")
    );
  });
  const kind = await list('"effect"', 3);
  assert.ok(
    kind.some((item) => label(item) === "effect"),
    "Resource kind completion",
  );
  const diagnostics = () =>
    vscode.languages.getDiagnostics(uri).map((item) => item.message);
  await until("diagnostic for unknown annotation", () =>
    diagnostics().some((message) =>
      /Unknown annotation '@Check'/.test(message),
    ),
  );
  const provider = await write(
    root,
    "src/main/kotlin/tools/Validator.kt",
    "package tools\nclass Validator\n",
  );
  await write(
    root,
    ".mcfpp/annotations.json",
    JSON.stringify([
      {
        namespace: "tools.checks",
        name: "Validate",
        targets: ["NAMED_DATA"],
        signatures: [
          [
            { name: "message", type: "string" },
            { name: "version", type: "string" },
          ],
        ],
        provider: "tools.Validator",
        sourceFile: "tools/Validator.kt",
        sourceMember: "Validator",
      },
    ]),
  );
  await until("watched catalog completion", async () =>
    (await list("@Check", 3)).some((item) => label(item) === "@Check"),
  );
  const sig = await command(
    "vscode.executeSignatureHelpProvider",
    uri,
    pos('"version"', 2),
  );
  assert.ok(
    sig.signatures[sig.activeSignature].label.includes("version: string"),
  );
  assert.equal(sig.activeParameter, 1);
  await until(
    "catalog-driven diagnostics refresh",
    () =>
      !diagnostics().some((message) =>
        /Unknown annotation '@Check'/.test(message),
      ) &&
      diagnostics().some((message) =>
        message.includes("@DataOnly is not allowed"),
      ),
  );
  await command("mcfpp.reloadApi");
  const locations = await until("go to annotation provider", async () => {
    const result = await command(
      "vscode.executeDefinitionProvider",
      uri,
      pos("@Check", 2),
    );
    return result.find(
      (loc) => (loc.targetUri || loc.uri).fsPath === provider.fsPath,
    );
  });
  const target = await vscode.workspace.openTextDocument(
    locations.targetUri || locations.uri,
  );
  assert.equal(
    target.getText(locations.targetSelectionRange || locations.range),
    "Validator",
  );
  editor.selection = new vscode.Selection(pos("@Check", 2), pos("@Check", 2));
  await command("editor.action.showHover");
  await capture("annotation");
  const formatUri = await write(
    root,
    "src/main/mcfpp/format.mcfpp",
    'func effect(@Resource("effect")id:string) {}\n',
  );
  const formatDoc = await vscode.workspace.openTextDocument(formatUri);
  await vscode.window.showTextDocument(formatDoc);
  await command("editor.action.formatDocument");
  assert.equal(
    formatDoc.getText().trim(),
    'func effect(@Resource("effect") id: string) {}',
  );
}

exports.run = async function () {
  const checks = [];
  const record = (text) => {
    checks.push(text);
    console.log(text);
  };
  const report = process.env.MCFPP_HOST_RESULT;
  try {
    const root = vscode.workspace.workspaceFolders[0].uri;
    const { publisher, name } = require("../package.json");
    await vscode.extensions.getExtension(publisher + "." + name).activate();
    await command("mcfpp.projects.focus");
    await command("workbench.action.closeAuxiliaryBar");
    await capture("empty");
    const creating = command("mcfpp.project.new", root);
    await delay(400);
    await capture("templates");
    await until("accept default project template", async () => {
      await command("workbench.action.acceptSelectedQuickOpenItem");
      return vscode.workspace.fs.stat(vscode.Uri.joinPath(root, "mcfpp.toml"));
    });
    await creating;
    const entry = vscode.Uri.joinPath(root, "src/main/mcfpp/main.mcfpp");
    await until(
      "generated entry point opened in the editor",
      () =>
        vscode.window.activeTextEditor?.document.uri.fsPath === entry.fsPath,
    );
    await vscode.workspace.fs.stat(vscode.Uri.joinPath(root, "mcfpp.toml"));
    await until("project synchronization", () =>
      vscode.workspace.fs.stat(
        vscode.Uri.joinPath(root, ".mcfpp/ide-model.json"),
      ),
    );
    await command("mcfpp.projects.focus");
    await command("list.focusFirst");
    await command("list.expand");
    await capture("created");
    record(
      "Created a CLI project from the empty Projects view command, opened its main source and synchronized it.",
    );
    await annotations(root);
    record(
      "Verified target-specific annotations, parameter hints, catalog refresh, provider navigation and formatting.",
    );
    await checkPackDependency(root, until);
    record(
      "Resolved the active ZIP overlay, refreshed its definition after replacing the archive and removed it after editing the manifest.",
    );
    await require("./editor-completion.cjs")(root, until);
    record(
      "Applied the cross-namespace import quick fix and checked the passenger member completion snippet.",
    );
    await require("./source-inspections.cjs")(root, until, capture);
    record(
      "Displayed unused source diagnostics, applied two Quick Fixes and preserved an invalid document when formatting.",
    );
    await fs.writeFile(report, JSON.stringify({ checks }));
  } catch (error) {
    await fs.writeFile(
      report,
      JSON.stringify({ checks, error: String(error.stack || error) }),
    );
    throw error;
  }
};
