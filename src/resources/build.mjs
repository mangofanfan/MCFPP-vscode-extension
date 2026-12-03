import { mkdirSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const classes = join(root, "out", "java");
mkdirSync(classes, { recursive: true });
const compiler = process.platform === "win32" ? "javac.exe" : "javac";
const executable = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, "bin", compiler)
  : compiler;
const dependencies = ["mcfpp-language-server.jar", "mcfpp-cli.jar"].map(
  (name) => join(root, "server", name),
);
const sources = [here, join(root, "src", "debug")].flatMap((dir) =>
  readdirSync(dir, { recursive: true })
    .filter((file) => file.endsWith(".java"))
    .map((file) => join(dir, file)),
);
const result = spawnSync(
  executable,
  [
    "--release",
    "25",
    "-encoding",
    "UTF-8",
    "-proc:none",
    "-cp",
    dependencies.join(delimiter),
    "-d",
    classes,
    ...sources,
  ],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
