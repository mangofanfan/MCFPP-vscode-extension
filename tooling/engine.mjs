import path from "node:path";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { loadConfig, createIgnoreMatcher } from "./linter/config.mjs";
import { applyFixes, lint } from "./linter/lint.mjs";
export { organizeImportEdits } from "./organize-imports.mjs";

// As in IDEA, whitespace rules belong to formatting rather than live diagnostics.
const layoutRules = new Set([
  "no-trailing-whitespace",
  "no-mixed-indentation",
  "final-newline",
]);

async function diagnostics(source, filename) {
  const config = await loadConfig({ cwd: path.dirname(filename) });
  if (createIgnoreMatcher(config.ignore, config.baseDir)(filename)) return [];
  return lint(source, config.options);
}

export async function lintDocument(source, filename) {
  return (await diagnostics(source, filename)).filter(
    (item) => !layoutRules.has(item.ruleId),
  );
}

export async function fixDocument(source, filename) {
  return applyFixes(source, await diagnostics(source, filename));
}

function prettierIgnoreFiles(filename) {
  let folder = path.dirname(filename);
  while (true) {
    const candidate = path.join(folder, ".prettierignore");
    if (existsSync(candidate)) return [candidate];
    const parent = path.dirname(folder);
    if (parent === folder) return [];
    folder = parent;
  }
}

export async function formatDocument(source, filename, options = {}) {
  const prettier = await import("prettier");
  const { default: mcfppPlugin } = await import("./linter/prettier-plugin.mjs");
  const info = await prettier.getFileInfo(filename, {
    ignorePath: prettierIgnoreFiles(filename),
    resolveConfig: false,
  });
  if (info.ignored) return source;
  // An untrusted folder can still use the bundled formatter without loading JS from the project.
  const config =
    options.trusted === false
      ? {}
      : ((await prettier.resolveConfig(filename, {
          editorconfig: true,
          useCache: false,
        })) ?? {});
  const resolve = createRequire(filename).resolve;
  const plugins = (config.plugins ?? [])
    .filter(
      (item) => typeof item !== "string" || !item.includes("mcfpp-linter"),
    )
    .map((item) => (typeof item === "string" ? resolve(item) : item));
  return prettier.format(
    options.fix === false ? source : await fixDocument(source, filename),
    {
      tabWidth: options.tabSize ?? 4,
      useTabs: options.insertSpaces === false,
      printWidth: 100,
      endOfLine: "auto",
      ...config,
      plugins: [...plugins, mcfppPlugin],
      parser: "mcfpp",
      filepath: filename,
    },
  );
}
