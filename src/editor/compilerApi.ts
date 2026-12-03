import * as path from "node:path";
import { readdir, stat } from "node:fs/promises";
import * as vscode from "vscode";
import { resolveCompiler } from "../projectRuntime";

async function distributionJar(directory: string): Promise<string | undefined> {
  const files = await readdir(directory).catch(() => []);
  const compiler = files.find(
    (name) =>
      /^mcfpp-(?:compiler-|cli-)?\d.*\.jar$/i.test(name) &&
      !/-(?:tests|sources|javadoc)\.jar$/i.test(name),
  );
  return compiler && path.join(directory, compiler);
}

async function compilerSources(): Promise<string[]> {
  const candidates = new Set<string>();
  if (process.env.MCFPP_HOME) candidates.add(process.env.MCFPP_HOME);
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    if (folder.uri.scheme !== "file") continue;
    let cursor = folder.uri.fsPath;
    for (let level = 0; level < 8; level++) {
      candidates.add(cursor);
      candidates.add(path.join(cursor, "MCFPP"));
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }
  const paths = [...candidates].flatMap((root) =>
    ["kotlin", "java"].map((language) => path.join(root, "src/main", language)),
  );
  const exists = await Promise.all(
    paths.map((dir) =>
      stat(dir).then(
        (info) => info.isDirectory(),
        () => false,
      ),
    ),
  );
  return paths.filter((_, index) => exists[index]);
}

export async function compilerApiArguments(
  context: vscode.ExtensionContext,
  scope: vscode.Uri | undefined,
) {
  let jar: string | undefined;
  try {
    const runtime = await resolveCompiler(context, scope);
    const lib =
      runtime.args[0] === "-classpath"
        ? path.dirname(runtime.args[1])
        : path.resolve(path.dirname(runtime.command), "../lib");
    jar =
      runtime.args[0] === "-jar" ? runtime.args[1] : await distributionJar(lib);
  } catch (error) {
    void vscode.window.showWarningMessage(
      `${String(error)} Using the bundled compiler API for editor features.`,
    );
  }
  const roots = await compilerSources();
  const args = [
    "-Dmcfpp.stdlib.jar=" +
      (jar ?? context.asAbsolutePath("server/mcfpp-cli.jar")),
  ];
  if (roots.length)
    args.push("-Dmcfpp.kotlin.source.roots=" + roots.join(path.delimiter));
  return args;
}
