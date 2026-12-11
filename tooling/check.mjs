import path from "node:path";
import { loadConfig } from "./linter/config.mjs";
import { collectFiles, readSource } from "./linter/files.mjs";
import { formatDocument, lintDocument } from "./engine.mjs";

async function check(mode, target) {
  if (!["--check-format", "--check-lint"].includes(mode)) {
    throw new Error(
      "Expected --check-format or --check-lint and a source directory.",
    );
  }
  const root = path.resolve(target ?? ".");
  const config = await loadConfig({ cwd: root });
  const { files, errors } = await collectFiles([root], config);
  let failed = errors.length > 0;
  for (const error of errors) console.error(error.message);
  for (const file of files) {
    try {
      const { source } = await readSource(file);
      if (mode === "--check-format") {
        if ((await formatDocument(source, file, { fix: false })) !== source) {
          failed = true;
          console.log(file + ":1:1: error: Formatting differs");
        }
      } else {
        for (const finding of await lintDocument(source, file)) {
          console.log(
            file +
              ":" +
              finding.line +
              ":" +
              finding.column +
              ": " +
              finding.severity +
              ": " +
              finding.message +
              " (" +
              finding.ruleId +
              ")",
          );
          if (finding.severity === "error") failed = true;
        }
      }
    } catch (error) {
      failed = true;
      console.error(file + ":1:1: error: " + error.message);
    }
  }
  console.log(failed ? "MCFPP check failed." : "MCFPP check passed.");
  return failed ? 1 : 0;
}

try {
  process.exitCode = await check(process.argv[2], process.argv[3]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
