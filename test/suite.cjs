const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(label, fn, timeout = 90000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeout) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await delay(500);
  }
  throw new Error(
    "Timed out waiting for " +
      label +
      (lastError ? ": " + lastError.message : ""),
  );
}

async function executeBuild(task) {
  let listener, timer;
  try {
    const ended = new Promise((resolve, reject) => {
      listener = vscode.tasks.onDidEndTaskProcess((e) => {
        if (
          e.execution.task.definition.type === "mcfpp" &&
          e.execution.task.definition.command === "build"
        )
          resolve(e.exitCode);
      });
      timer = setTimeout(
        () => reject(new Error("VS Code build did not finish.")),
        120000,
      );
    });
    await vscode.tasks.executeTask(task);
    assert.equal(await ended, 0);
  } finally {
    clearTimeout(timer);
    listener?.dispose();
  }
}

exports.run = async function () {
  const checks = [];
  const record = (message) => {
    checks.push(message);
    console.log(message);
  };
  const report = process.env.MCFPP_HOST_RESULT;
  try {
    const root = vscode.workspace.workspaceFolders[0].uri;
    const uri = vscode.Uri.joinPath(root, "src/main/mcfpp/main.mcfpp");
    const manifest = require("../package.json");
    const extension = vscode.extensions.getExtension(
      manifest.publisher + "." + manifest.name,
    );
    assert.ok(extension, "The extension was not loaded.");
    await extension.activate();
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document);
    assert.equal(document.languageId, "mcfpp");
    const call = new vscode.Position(8, 13);
    const query = (name, ...args) =>
      vscode.commands.executeCommand(
        "vscode.execute" + name + "Provider",
        uri,
        ...args,
      );
    const definitions = await until("go to definition", async () => {
      const locations = await query("Definition", call);
      return (
        locations?.some(
          (location) =>
            (location.targetSelectionRange || location.range).start.line === 3,
        ) && locations
      );
    });
    assert.ok(definitions.length > 0);
    const hover = await query("Hover", call);
    const help = hover
      .flatMap((entry) => entry.contents)
      .map((content) => (typeof content === "string" ? content : content.value))
      .join("\n");
    assert.ok(
      help.includes("doubleValue") || help.includes("Double the input value"),
      "Hover on the call: " + JSON.stringify(help),
    );
    const completion = await query(
      "CompletionItem",
      new vscode.Position(8, 17),
    );
    assert.ok(
      completion.items.some((item) =>
        (item.label.label || item.label).includes("doubleValue"),
      ),
    );
    const refs = await query("Reference", call);
    assert.ok(refs.some((ref) => ref.range.start.line === 8));
    const rename = await query("DocumentRename", call, "twice");
    assert.ok(rename.get(uri).length >= 2);
    record(
      "Opened .mcfpp; completion, hover, definition, references and rename resolved a source function.",
    );

    const suffix = "\nfunc broken( {";
    const end = document.positionAt(document.getText().length);
    await editor.edit((builder) => builder.insert(end, suffix));
    await until("syntax diagnostic for unsaved edit", () =>
      vscode.languages
        .getDiagnostics(uri)
        .some(
          (d) =>
            d.severity === vscode.DiagnosticSeverity.Error &&
            d.range.start.line >= end.line,
        ),
    );
    await editor.edit((builder) =>
      builder.delete(
        new vscode.Range(end, document.positionAt(document.getText().length)),
      ),
    );
    await until(
      "syntax error cleared",
      () =>
        !vscode.languages
          .getDiagnostics(uri)
          .some((d) => d.severity === vscode.DiagnosticSeverity.Error),
    );
    await document.save();
    record(
      "An unsaved syntax error appeared in Problems and cleared after correction.",
    );

    for (const [name, source, line] of [
      ["commands.mcfunction", "scoreboard obj\nnot_a_minecraft_command\n", 0],
      [
        "commands.mcfpp",
        "func commands() {\n    /{\n        scoreboard obj\n        not_a_minecraft_command\n    }\n}\n",
        2,
      ],
    ]) {
      const commandUri = vscode.Uri.joinPath(root, name);
      await vscode.workspace.fs.writeFile(commandUri, Buffer.from(source));
      const commandDocument =
        await vscode.workspace.openTextDocument(commandUri);
      await vscode.window.showTextDocument(commandDocument);
      const position = commandDocument.lineAt(line).range.end;
      await until(
        "Minecraft scoreboard subcommand completion in " + name,
        async () => {
          const list = await vscode.commands.executeCommand(
            "vscode.executeCompletionItemProvider",
            commandUri,
            position,
          );
          return list.items.some(
            (item) => (item.label.label || item.label) === "objectives",
          );
        },
      );
      await until("invalid Minecraft command diagnostic in " + name, () =>
        vscode.languages
          .getDiagnostics(commandUri)
          .some((d) => d.range.start.line === line + 1),
      );
      await vscode.commands.executeCommand(
        "workbench.action.closeActiveEditor",
      );
      await vscode.workspace.fs.delete(commandUri);
      await until(
        "deleted command file cleared from Problems",
        () =>
          !vscode.languages
            .getDiagnostics(commandUri)
            .some((diagnostic) => diagnostic.source === "Datapack Sandbox"),
      );
      record(
        "Minecraft subcommand completion and invalid command diagnostics worked in " +
          name +
          ".",
      );
    }
    await vscode.window.showTextDocument(document);

    const tasks = await vscode.tasks.fetchTasks({ type: "mcfpp" });
    for (const name of [
      "build",
      "test",
      "dumpIr",
      "lint",
      "formatCheck",
      "install",
      "update",
      "sync",
    ]) {
      assert.ok(
        tasks.some((t) => t.definition.command === name),
        "Missing task " + name,
      );
    }
    await executeBuild(
      tasks.find((task) => task.definition.command === "build"),
    );
    await fs.access(path.join(root.fsPath, "build/demo/pack.mcmeta"));
    record(
      "VS Code Build executed the bundled compiler and produced build/demo/pack.mcmeta.",
    );
    await vscode.commands.executeCommand("workbench.action.closePanel");

    await vscode.commands.executeCommand("workbench.view.extension.test");
    await vscode.commands.executeCommand("testing.refreshTests");
    const reports = path.join(root.fsPath, "build/tests/mcfpp");
    const getCases = async (file) =>
      JSON.parse(await fs.readFile(path.join(reports, file), "utf8")).tests;
    await until(
      "test discovery",
      async () => (await getCases("discovery.json")).length === 2,
    );
    await vscode.commands.executeCommand("testing.runAll");
    const results = await until(
      "Test Explorer results",
      () => getCases("results.json"),
      120000,
    );
    assert.equal(
      results.find((test) => test.id === "demo:doublesInput")?.status,
      "passed",
    );
    assert.equal(
      results.find((test) => test.id === "demo:skippedExample")?.status,
      "skipped",
    );
    record(
      "Test Explorer discovered two cases, ran a passing assertion in DSB and reported a disabled case.",
    );
    if (process.env.MCFPP_HOST_CAPTURE) {
      await vscode.window.showTextDocument(
        await vscode.workspace.openTextDocument(
          vscode.Uri.joinPath(root, "src/test/mcfpp/math.mcfpp"),
        ),
      );
      await vscode.commands.executeCommand("workbench.view.extension.test");
      await vscode.commands.executeCommand(
        "workbench.action.closeAuxiliaryBar",
      );
      await vscode.commands.executeCommand("workbench.action.closePanel");
      await vscode.commands.executeCommand("workbench.view.testing.focus");
      await vscode.commands.executeCommand("list.focusFirst");
      await vscode.commands.executeCommand("list.expand");
      await delay(500);
      await fs.writeFile(report + ".capture", "ready");
      await until(
        "workbench screenshot",
        async () => Boolean(await fs.stat(report + ".captured")),
        60000,
      );
    }
    await require("./resources.cjs")(root, until);
    record(
      "Resource definitions and typed completions resolved across source, commands, manifest and model JSON.",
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
