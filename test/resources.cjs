const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const vscode = require("vscode");

// Runs in the scratch CLI project created by test/run.cjs.
module.exports = async function checkResources(root, until) {
  const uri = (relative) => vscode.Uri.joinPath(root, relative);
  async function file(relative, contents) {
    const target = uri(relative);
    await vscode.workspace.fs.createDirectory(
      vscode.Uri.joinPath(target, ".."),
    );
    await vscode.workspace.fs.writeFile(target, Buffer.from(contents));
    return target;
  }
  const manifest = uri("mcfpp.toml");
  const original = await vscode.workspace.fs.readFile(manifest);
  await vscode.workspace.fs.writeFile(
    manifest,
    Buffer.concat([
      original,
      Buffer.from('\n[entrypoints]\n"demo:on_use" = "demo:handleUse"\n'),
    ]),
  );
  const cb = await file(
    "src/main/mcfpp/vanilla.mcfpp",
    "namespace demo\nfunc handleUse() {}\n",
  );
  const raw = await file(
    "src/main/resources/data/demo/function/raw.mcfunction",
    "say hello\n",
  );
  const caller = await file(
    "src/main/resources/data/demo/function/caller.mcfunction",
    "function demo:raw\nfunction demo:on_use\n",
  );
  const model = await file(
    "src/main/resources/assets/demo/models/item/wand.json",
    '{"parent":"minecraft:item/generated"}',
  );
  const item = await file(
    "src/main/resources/assets/demo/items/wand.json",
    '{"model":{"type":"minecraft:model","model":"demo:item/wand"}}',
  );
  const moved = uri("src/main/resources/data/demo/function/moved.mcfunction");
  try {
    await vscode.workspace.openTextDocument(cb);
    async function definition(source, target, text) {
      const doc = await vscode.workspace.openTextDocument(source);
      await vscode.window.showTextDocument(doc);
      const offset = doc.getText().indexOf(text);
      assert.notEqual(offset, -1);
      return until("resource definition of " + text, async () => {
        const locations = await vscode.commands.executeCommand(
          "vscode.executeDefinitionProvider",
          source,
          doc.positionAt(offset + 2),
        );
        return locations.some(
          (loc) => (loc.targetUri || loc.uri).fsPath === target.fsPath,
        );
      });
    }
    await definition(caller, raw, "demo:raw");
    await definition(caller, cb, "demo:on_use");
    await definition(manifest, cb, "demo:handleUse");
    await definition(item, model, "demo:item/wand");
    const declaration = await vscode.workspace.openTextDocument(cb);
    const rename = await vscode.commands.executeCommand(
      "vscode.executeDocumentRenameProvider",
      cb,
      declaration.positionAt(declaration.getText().indexOf("handleUse") + 2),
      "onUse",
    );
    assert.ok(
      rename
        .entries()
        .some(
          ([file, edits]) =>
            file.fsPath === manifest.fsPath &&
            edits.some((edit) => edit.newText === "demo:onUse"),
        ),
      "Renaming a callback updates the TOML target.",
    );
    const json = await vscode.workspace.openTextDocument(item);
    const list = await vscode.commands.executeCommand(
      "vscode.executeCompletionItemProvider",
      item,
      json.positionAt(
        json.getText().indexOf("demo:item/wand") + "demo:item/".length,
      ),
    );
    assert.ok(list.items.some((i) => i.label === "demo:item/wand"));
    assert.ok(!list.items.some((i) => i.label === "demo:raw"));
    const renameResource = new vscode.WorkspaceEdit();
    renameResource.renameFile(raw, moved);
    assert.ok(await vscode.workspace.applyEdit(renameResource));
    const commands = await vscode.workspace.openTextDocument(caller);
    await until("file rename updated the resource ID", () =>
      commands.getText().includes("function demo:moved"),
    );
    await definition(caller, moved, "demo:moved");
    const bad = new vscode.WorkspaceEdit();
    bad.insert(
      caller,
      commands.positionAt(commands.getText().length),
      "function demo:missing\n",
    );
    assert.ok(await vscode.workspace.applyEdit(bad));
    await until("missing resource diagnostic", () =>
      vscode.languages
        .getDiagnostics(caller)
        .some((d) => d.message === "Missing function resource: demo:missing"),
    );
  } finally {
    await vscode.workspace.fs.writeFile(manifest, original);
    for (const scratch of [cb, raw, moved, caller, item, model]) {
      try {
        await vscode.workspace.fs.delete(scratch);
      } catch (error) {
        if (error.code !== "FileNotFound") throw error;
      }
    }
  }
};

module.exports.checkPackDependency = async function checkPackDependency(
  root,
  until,
) {
  const tree = vscode.Uri.joinPath(root, "..", "zip-fixture");
  for (const [file, contents] of Object.entries({
    "pack.mcmeta": JSON.stringify({
      pack: { pack_format: 81 },
      overlays: { entries: [{ directory: "current", formats: 81 }] },
    }),
    "data/vendor/function/imported.mcfunction": "say base\n",
    "current/data/vendor/function/imported.mcfunction": "say active overlay\n",
  })) {
    const uri = vscode.Uri.joinPath(tree, file);
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, ".."));
    await vscode.workspace.fs.writeFile(uri, Buffer.from(contents));
  }
  const pack = vscode.Uri.joinPath(root, "vendor.zip");
  const jar = process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, "bin", "jar")
    : "jar";
  const archive = () =>
    promisify(execFile)(jar, [
      "--create",
      "--file",
      pack.fsPath,
      "--no-manifest",
      "-C",
      tree.fsPath,
      ".",
    ]);
  await archive();
  const uri = vscode.Uri.joinPath(
    root,
    "src/main/resources/data/demo/function/call.mcfunction",
  );
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, ".."));
  await vscode.workspace.fs.writeFile(
    uri,
    Buffer.from("function vendor:imported\n"),
  );
  const doc = await vscode.workspace.openTextDocument(uri);
  const manifest = await vscode.workspace.openTextDocument(
    vscode.Uri.joinPath(root, "mcfpp.toml"),
  );
  const original = manifest.getText();
  async function save(text) {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      manifest.uri,
      new vscode.Range(
        manifest.positionAt(0),
        manifest.positionAt(manifest.getText().length),
      ),
      text,
    );
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.ok(await manifest.save());
  }
  const version = /^\s*["']?version["']?\s*=\s*"[^"]+"/m;
  assert.match(original, version);
  await save(
    original.replace(version, 'version = "1.21.8"') +
      '\n[[packs]]\nid = "vendor"\nkind = "datapack"\npath = "vendor.zip"\nbundle = false\n',
  );
  await vscode.window.showTextDocument(doc);
  const pos = doc.positionAt("function vendor:".length);
  const complete = async () =>
    (
      await vscode.commands.executeCommand(
        "vscode.executeCompletionItemProvider",
        uri,
        pos,
      )
    ).items.some(
      (item) => (item.label.label || item.label) === "vendor:imported",
    );
  const definition = async () =>
    (
      await vscode.commands.executeCommand(
        "vscode.executeDefinitionProvider",
        uri,
        pos,
      )
    ).map((location) => location.targetUri || location.uri);
  const pointsTo = (expected) =>
    until("definition points to " + expected, async () => {
      for (const target of await definition()) {
        if (
          (await vscode.workspace.openTextDocument(target)).getText().trim() ===
          expected
        )
          return true;
      }
      return false;
    });
  try {
    await until("dependency function completion after manifest save", complete);
    await pointsTo("say active overlay");
    await vscode.workspace.fs.writeFile(
      vscode.Uri.joinPath(
        tree,
        "current/data/vendor/function/imported.mcfunction",
      ),
      Buffer.from("say updated dependency\n"),
    );
    await archive();
    await pointsTo("say updated dependency");
  } finally {
    await save(original);
  }
  await until(
    "removed pack disappeared from definitions and completions",
    async () => (await definition()).length === 0 && !(await complete()),
  );
};
