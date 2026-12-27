// Sync the MCFPP language server, CLI compiler and Datapack Sandbox into server/.
// Run from any directory with Node.
//
// Usage:
//   node scripts/sync-tools.mjs [mcfpp-version]   (npm run sync-tools -- <mcfpp-version>)
//
// The MCFPP version is the single optional CLI argument. When omitted, it is read
// from scripts/.mcfpp-version (e.g. "0.2.0"). The resolved version is used both
// here and by the spawned `server/toolchain.mjs --sync <mcfpp-version>` to locate
// and copy the matching build artifacts (e.g. ../MCFPP/build/libs/MCFPP-<version>.jar).
// Do not hard-code version numbers in this file; pass one or rely on .mcfpp-version.
import {
  copyFile,
  access,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format } from "prettier";

console.log("Running scripts/sync-tools...");

const args = process.argv.slice(2);
if (args.length > 1) {
  throw new Error("Usage: node scripts/sync-tools.mjs [mcfpp-version]");
}
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const versionFile = resolve(root, "scripts/.mcfpp-version");
const version = (
  args.length ? args[0] : await readFile(versionFile, "utf8")
).trim();
if (!/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(version)) {
  throw new Error(
    `Invalid MCFPP version "${version}". Pass a version such as 0.2.0 or set it in scripts/.mcfpp-version.`,
  );
}
const support = resolve(
  process.env.MCFPP_LANGUAGE_SUPPORT_HOME ||
    resolve(root, "../mcfpp-language-support"),
);
const compiler = resolve(
  process.env.MCFPP_COMPILER_HOME || resolve(root, "../MCFPP"),
);
const linter = resolve(
  process.env.MCFPP_LINTER_HOME || resolve(root, "../MCFPP-Linter"),
);
const lspJar = resolve(
  support,
  "language-server/build/libs/mcfpp-language-server.jar",
);
const cliJar = resolve(compiler, `build/libs/MCFPP-${version}.jar`);
const sandboxJar = resolve(
  support,
  "intellij-plugin/src/main/resources/dps/datapack-sandbox-cli.jar",
);

for (const file of [lspJar, cliJar, sandboxJar]) {
  await access(file).catch(() => {
    throw new Error(
      "Missing " +
        file +
        `. Build the companion language server and compiler for MCFPP ${version} first.`,
    );
  });
}

const result = spawnSync(
  process.execPath,
  [resolve(root, "server/toolchain.mjs"), "--sync", version],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
await copyFile(sandboxJar, resolve(root, "server/datapack-sandbox-cli.jar"));
const linterSources = await readdir(resolve(linter, "src"), {
  withFileTypes: true,
});
await Promise.all(
  linterSources
    .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
    .map(async (entry) => {
      const source = await readFile(resolve(linter, "src", entry.name), "utf8");
      const bundled =
        entry.name === "lint.mjs"
          ? source.replace(
              /^(?:export )?function importSignature\(tokens\) \{[\s\S]*?^\}/m,
              'import { importSignature } from "./import-signature.mjs";\nexport { importSignature };',
            )
          : source;
      if (entry.name === "lint.mjs" && bundled === source) {
        throw new Error(
          "The linter import parser changed. Update its VS Code integration before syncing.",
        );
      }
      const filepath = resolve(root, "tooling/linter", entry.name);
      await writeFile(filepath, await format(bundled, { filepath }));
    }),
);
await copyFile(
  resolve(linter, "package.json"),
  resolve(root, "tooling/linter/package.json"),
);
console.log(
  `Synchronized CLI, language server, linter and Datapack Sandbox for MCFPP ${version}.`,
);
