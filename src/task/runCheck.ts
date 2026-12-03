import { spawnSync } from "node:child_process";
import { loadModel } from "../projectModelFile";

// A VS Code process task owns both children, so cancellation also stops the CLI and checker.
async function main() {
  const [checker, flag, compiler, ...prefix] = process.argv.slice(2);
  const root = process.cwd();
  let model = await loadModel(root, true);
  if (!model) {
    const result = spawnSync(compiler, [...prefix, "ide-model", "--json"], {
      stdio: ["ignore", "ignore", "inherit"],
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
    model = await loadModel(root, false);
    if (!model)
      throw new Error("MCFPP did not produce a compatible IDE project model.");
  }
  const result = spawnSync(
    process.execPath,
    [checker, flag, model.sourcePath],
    { stdio: "inherit", windowsHide: true },
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
