import { copyFile, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

console.log("Running scripts/sync-tools...");

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const support = resolve(
  process.env.MCFPP_LANGUAGE_SUPPORT_HOME ||
    resolve(root, "../mcfpp-language-support"),
);
const compiler = resolve(
  process.env.MCFPP_COMPILER_HOME || resolve(root, "../MCFPP"),
);
const lspJar = resolve(
  support,
  "language-server/build/libs/mcfpp-language-server.jar",
);
const cliJar = resolve(compiler, "build/libs/MCFPP-0.1.0.jar");
const sandboxJar = resolve(
  support,
  "intellij-plugin/src/main/resources/dps/datapack-sandbox-cli.jar",
);
for (const file of [lspJar, cliJar, sandboxJar]) {
  await access(file).catch(() => {
    throw new Error(
      "Missing " +
        file +
        ". Build the companion language-server shadowJar first.",
    );
  });
}
const result = spawnSync(
  process.execPath,
  [resolve(root, "server/toolchain.mjs"), "--sync", lspJar, cliJar],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
await copyFile(sandboxJar, resolve(root, "server/datapack-sandbox-cli.jar"));
console.log("Synchronized CLI, language server and Datapack Sandbox.");
